// Manager Dashboard — API Gateway, Static SSOT Loaders & Sync Lifecycle

function getApiUrl() {
  return "";
}

function getStaticMasterConfig() {
  if (typeof window !== 'undefined' && window.PMS_CLIENT_CONFIG && window.PMS_CLIENT_CONFIG.staticMaster) {
    return window.PMS_CLIENT_CONFIG.staticMaster;
  }
  return {};
}


let _isDashboardInitialized = false;
let _isSyncing = false;
let _isInitialSummaryFresh = false;
let _hasAppliedPinStatus = false;
let _syncSessionEpoch = 0;
let _dashboardSyncTimerId = null;
let _visibilityChangeHandler = null;
let _windowResizeHandler = null;
let _windowOnlineHandler = null;
let _isBackfillingDistributionGap = false;
let _dashboardLifecycleEpoch = 0;
let _boundariesLoadSeq = 0;
let _bulletinPrefetchTimerId = null;
let _lastHandledInvalidationAuthGen = -1;
let _staticMasterRecoveryPromise = null;
let _staticMasterRecoveryEpoch = null;

const _staticMasterLoadState = {
  addressMaster: { status: 'IDLE', inFlight: null, epoch: null },
  areaMapping: { status: 'IDLE', inFlight: null, epoch: null },
  boundaries: { status: 'IDLE', inFlight: null, epoch: null },
  electionTurnout: { status: 'IDLE', inFlight: null, epoch: null }
};

const DASHBOARD_SYNC_INTERVAL_MS = 30000;
let _dashboardSyncTimerLifecycleEpoch = null;
let _dashboardActiveSyncId = 0;
let _dashboardSyncSeq = 0;
let _pendingVisibilityResumeLifecycleEpoch = null;
let _lastHandledVisibilityState = null;


function isDashboardDocumentHidden() {
  return typeof document !== 'undefined' && document.visibilityState === 'hidden';
}

function stopDashboardSyncTimer() {
  if (_dashboardSyncTimerId !== null) {
    clearInterval(_dashboardSyncTimerId);
    _dashboardSyncTimerId = null;
  }
  _dashboardSyncTimerLifecycleEpoch = null;
}

function startDashboardSyncTimer(expectedLifecycleEpoch = _dashboardLifecycleEpoch) {
  if (!_isDashboardInitialized) return false;
  if (expectedLifecycleEpoch !== _dashboardLifecycleEpoch) return false;
  if (isDashboardDocumentHidden()) return false;
  if (_dashboardSyncTimerId !== null) {
    if (_dashboardSyncTimerLifecycleEpoch === expectedLifecycleEpoch) {
      return false;
    }
    stopDashboardSyncTimer();
  }
  const ownerLifecycleEpoch = expectedLifecycleEpoch;
  let timerId = null;
  timerId = setInterval(() => {
    if (
      !_isDashboardInitialized ||
      _dashboardLifecycleEpoch !== ownerLifecycleEpoch ||
      _dashboardSyncTimerId !== timerId ||
      _dashboardSyncTimerLifecycleEpoch !== ownerLifecycleEpoch ||
      isDashboardDocumentHidden()
    ) {
      return;
    }
    syncDashboardData();
  }, DASHBOARD_SYNC_INTERVAL_MS);
  _dashboardSyncTimerId = timerId;
  _dashboardSyncTimerLifecycleEpoch = ownerLifecycleEpoch;
  return true;
}

function requestVisibilityResumeSync(expectedLifecycleEpoch = _dashboardLifecycleEpoch) {
  if (!_isDashboardInitialized || expectedLifecycleEpoch !== _dashboardLifecycleEpoch) return;
  if (isDashboardDocumentHidden()) return;
  recoverMissingStaticMasters(expectedLifecycleEpoch);
  if (_isSyncing) {
    _pendingVisibilityResumeLifecycleEpoch = expectedLifecycleEpoch;
    return;
  }
  _pendingVisibilityResumeLifecycleEpoch = null;
  syncDashboardData();
}

function resetPeriodHistoryState(nextPeriodId = null) {
  _syncSessionEpoch += 1;
  _isBackfillingDistributionGap = false;
  DashboardState.activePeriodId = nextPeriodId || null;
  DashboardState.liveRecords = [];
  DashboardState.distributionRecords = [];
  DashboardState.distributionRecordsCursor = null;
  DashboardState.distributionRecordsHasMore = false;
  DashboardState.distributionRecordsTruncated = false;
  DashboardState.distributionRecordsTotalCount = 0;
  DashboardState.distributionRecordsLoading = false;
  DashboardState.distributionRecordsError = null;
  DashboardState.distributionRecordsExpanded = false;
  DashboardState.snapshotMeta = null;
  DashboardState.cityHistoryCache = {};
  DashboardState.staffHistoryCache = {};
  DashboardState.areaHistoryCache = {};
  DashboardState.expandedStaffId = null;
  resetPcLiveTickerState(nextPeriodId || null);
  _hasAppliedPinStatus = false;
}

function teardownDashboardLifecycle({ clearHistory = true } = {}) {
  stopPcLiveTickerAnimation();
  _dashboardLifecycleEpoch += 1;
  _boundariesLoadSeq += 1;
  _startupPinCaptureEpoch = null;
  _startupPinRenderEvidence = null;
  if (_bulletinPrefetchTimerId !== null) {
    clearTimeout(_bulletinPrefetchTimerId);
    _bulletinPrefetchTimerId = null;
  }
  stopDashboardSyncTimer();
  _pendingVisibilityResumeLifecycleEpoch = null;
  _dashboardActiveSyncId = 0;
  _lastHandledVisibilityState = null;
  if (typeof stopMobilePairingTimer === 'function') {
    stopMobilePairingTimer();
  }
  if (_visibilityChangeHandler && typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
    document.removeEventListener('visibilitychange', _visibilityChangeHandler);
  }
  _visibilityChangeHandler = null;
  if (_windowResizeHandler && typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
    window.removeEventListener('resize', _windowResizeHandler);
  }
  _windowResizeHandler = null;
  if (_windowOnlineHandler && typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
    window.removeEventListener('online', _windowOnlineHandler);
  }
  _windowOnlineHandler = null;
  _staticMasterRecoveryPromise = null;
  _staticMasterRecoveryEpoch = null;
  Object.keys(_staticMasterLoadState).forEach((k) => {
    const entry = _staticMasterLoadState[k];
    if (entry) {
      entry.inFlight = null;
      entry.epoch = null;
      if (entry.status === 'LOADING') {
        entry.status = 'IDLE';
      }
    }
  });
  if (typeof window !== 'undefined' && window.PcDashboardCharts && typeof window.PcDashboardCharts.disposeAll === 'function') {
    window.PcDashboardCharts.disposeAll();
  }
  _isDashboardInitialized = false;
  _isSyncing = false;
  if (clearHistory) {
    resetPeriodHistoryState(null);
  } else {
    _syncSessionEpoch += 1;
  }
}


async function fetchStaticDataFile(filename) {
  const candidates = [
    `../../data/${filename}`,
    `/data/${filename}`,
    `./data/${filename}`,
    `data/${filename}`
  ];
  let notFoundCount = 0;
  let hadNetworkError = false;
  let hadTransientOrServerError = false;
  let lastStatus = null;

  for (const path of candidates) {
    try {
      const res = await fetch(path);
      if (res.ok) return res;
      lastStatus = res.status;
      if (res.status === 404 || res.status === 410) {
        notFoundCount += 1;
      } else {
        hadTransientOrServerError = true;
      }
    } catch (e) {
      hadNetworkError = true;
    }
  }
  const err = new Error(`Failed to load static file: ${filename}`);
  err.status = lastStatus;
  err.isDefinitiveNotFound = Boolean(
    !hadNetworkError &&
    !hadTransientOrServerError &&
    notFoundCount === candidates.length
  );
  throw err;
}

function handleDashboardAuthInvalidation(params = {}) {
  const opts = (params && typeof params === 'object') ? params : {};
  if (
    typeof _isLoggingOut === 'boolean' &&
    _isLoggingOut &&
    (typeof _activeLogoutAuthGen !== 'number' || _activeLogoutAuthGen === _dashboardAuthGeneration)
  ) {
    return false;
  }
  if (typeof opts.expectedAuthGeneration === 'number' && opts.expectedAuthGeneration !== _dashboardAuthGeneration) {
    return false;
  }
  if (typeof opts.expectedLifecycleEpoch === 'number' && opts.expectedLifecycleEpoch !== _dashboardLifecycleEpoch) {
    return false;
  }
  if (typeof opts.expectedAuthGeneration === 'number' && _lastHandledInvalidationAuthGen === opts.expectedAuthGeneration) {
    return false;
  }

  const canonicalDistrictId = (typeof getCanonicalDistrictId === 'function') ? getCanonicalDistrictId() : '';
  const sentToken = typeof opts.sentToken === 'string' ? opts.sentToken.trim() : '';
  const currentToken = (canonicalDistrictId && typeof getDashboardSessionToken === 'function')
    ? (getDashboardSessionToken(canonicalDistrictId) || '')
    : '';
  if (sentToken && currentToken && currentToken !== sentToken) {
    return false;
  }

  _lastHandledInvalidationAuthGen = _dashboardAuthGeneration;
  _dashboardAuthGeneration += 1;

  const legacyDistrictNames = [];
  if (DashboardState && DashboardState.summary && DashboardState.summary.districtName) {
    legacyDistrictNames.push(DashboardState.summary.districtName);
  }
  if (DashboardState && DashboardState.districtCode && DashboardState.districtCode !== canonicalDistrictId) {
    legacyDistrictNames.push(DashboardState.districtCode);
  }

  if (typeof closeAllMobileSheets === 'function') {
    closeAllMobileSheets(false);
  }
  if (typeof clearDashboardSessionToken === 'function') {
    clearDashboardSessionToken(canonicalDistrictId, {
      legacyDistrictNames,
      matchingToken: sentToken
    });
  }
  teardownDashboardLifecycle({ clearHistory: true });
  if (typeof resetAuthenticatedDashboardData === 'function') {
    resetAuthenticatedDashboardData();
  }
  _isInitialSummaryFresh = false;
  if (typeof showManagerPinGate === 'function') {
    showManagerPinGate(opts.message || 'セッションの有効期限が切れました。再度PINを入力してください。');
  }
  return true;
}

// ==================== Region-Agnostic Demo Adapter (External API = 0) ====================
var _demoAdapterRawPromise = null;
var _demoAdapterRawJson = null;
var _demoAdapterAreaIndexPromise = null;
var _demoAdapterAreaIndex = null;

function _demoNormalizeEpochMs(raw) {
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
  if (typeof raw === 'string' && raw.trim()) {
    const parsed = Date.parse(raw.trim());
    if (Number.isFinite(parsed)) return parsed;
  }
  return 0;
}

function _demoFormatJstMmDdHhMm(epochMs) {
  if (!Number.isFinite(epochMs) || epochMs <= 0) return '';
  const jst = new Date(epochMs + 9 * 60 * 60 * 1000);
  const mm = String(jst.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(jst.getUTCDate()).padStart(2, '0');
  const hh = String(jst.getUTCHours()).padStart(2, '0');
  const min = String(jst.getUTCMinutes()).padStart(2, '0');
  return `${mm}/${dd} ${hh}:${min}`;
}

function _demoFormatJstYyyyMm(epochMs) {
  const jst = new Date(epochMs + 9 * 60 * 60 * 1000);
  return `${jst.getUTCFullYear()}-${String(jst.getUTCMonth() + 1).padStart(2, '0')}`;
}

function _demoFormatJstYyyyMmDd(raw) {
  const ms = _demoNormalizeEpochMs(raw);
  if (!ms) return '';
  const jst = new Date(ms + 9 * 60 * 60 * 1000);
  return `${jst.getUTCFullYear()}-${String(jst.getUTCMonth() + 1).padStart(2, '0')}-${String(jst.getUTCDate()).padStart(2, '0')}`;
}

async function _loadDemoRawJson() {
  if (_demoAdapterRawJson) return _demoAdapterRawJson;
  if (_demoAdapterRawPromise) return _demoAdapterRawPromise;
  _demoAdapterRawPromise = (async () => {
    const res = await fetchStaticDataFile('demo_activity.json');
    if (!res.ok) throw new Error(`Failed to load demo_activity.json: ${res.status}`);
    _demoAdapterRawJson = await res.json();
    return _demoAdapterRawJson;
  })();
  try {
    return await _demoAdapterRawPromise;
  } finally {
    _demoAdapterRawPromise = null;
  }
}

async function _ensureDemoAreaIndex() {
  if (typeof DashboardState !== 'undefined' && Array.isArray(DashboardState.masterPins) && DashboardState.masterPins.length > 0) {
    const byId = new Map();
    const cityOrder = [];
    const cityCounts = new Map();
    DashboardState.masterPins.forEach((p) => {
      const rid = Number(p.rowId);
      const city = String(p.cityName || '').trim();
      const town = String(p.townName || '').trim();
      if (!Number.isFinite(rid) || rid < 1) return;
      byId.set(rid, { rowId: rid, cityName: city, townName: town });
      if (city && !cityCounts.has(city)) {
        cityOrder.push(city);
        cityCounts.set(city, 0);
      }
      if (city) cityCounts.set(city, cityCounts.get(city) + 1);
    });
    return { totalAreas: byId.size, byId, cityOrder, cityCounts };
  }
  if (_demoAdapterAreaIndex) return _demoAdapterAreaIndex;
  if (_demoAdapterAreaIndexPromise) return _demoAdapterAreaIndexPromise;
  _demoAdapterAreaIndexPromise = (async () => {
    const cfg = getStaticMasterConfig();
    const csvFilename = cfg.addressCsvFilename || 'address_master.csv';
    const res = await fetchStaticDataFile(csvFilename);
    const text = await res.text();
    const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/).filter((l) => l.trim().length > 0);
    const byId = new Map();
    const cityOrder = [];
    const cityCounts = new Map();
    if (lines.length >= 2) {
      const headers = lines[0].split(',').map((h) => h.trim());
      const iRid = headers.indexOf('rowId');
      const iCity = headers.indexOf('city_name');
      const iTown = headers.indexOf('town_name');
      for (let i = 1; i < lines.length; i += 1) {
        const cols = lines[i].split(',');
        const rid = parseInt(cols[iRid], 10);
        if (!Number.isFinite(rid) || rid < 1) continue;
        const city = (cols[iCity] || '').trim();
        const town = (cols[iTown] || '').trim();
        byId.set(rid, { rowId: rid, cityName: city, townName: town });
        if (city && !cityCounts.has(city)) {
          cityOrder.push(city);
          cityCounts.set(city, 0);
        }
        if (city) cityCounts.set(city, cityCounts.get(city) + 1);
      }
    }
    _demoAdapterAreaIndex = { totalAreas: byId.size, byId, cityOrder, cityCounts };
    return _demoAdapterAreaIndex;
  })();
  try {
    return await _demoAdapterAreaIndexPromise;
  } finally {
    _demoAdapterAreaIndexPromise = null;
  }
}

function _assignDemoCompetitionRanks(sortedEntries, mapFn) {
  let rank = 0;
  let prevCount = null;
  return sortedEntries.map((entry, idx) => {
    if (prevCount === null || entry.count !== prevCount) {
      rank = idx + 1;
      prevCount = entry.count;
    }
    return mapFn(entry, rank);
  });
}

function _buildDemoAggregatedState(rawJson, areaIndex) {
  const districtId = (typeof getCanonicalDistrictId === 'function' ? getCanonicalDistrictId() : '') ||
    (rawJson && rawJson.districtId) || 'DEMO';
  const districtName = (rawJson && rawJson.districtName) || districtId;
  const activePeriodId = (rawJson && rawJson.activePeriodId) || _demoFormatJstYyyyMm(Date.now());
  const productMode = (rawJson && rawJson.productMode) || 'MUNICIPAL_ELECTION';
  const periodPolicy = (rawJson && rawJson.periodPolicy) || 'CONTRACT_FIXED';
  const contractStartAt = (rawJson && rawJson.contractStartAt) || `${activePeriodId}-01T00:00:00+09:00`;
  const contractEndAt = (rawJson && rawJson.contractEndAt) || `${activePeriodId}-28T23:59:59+09:00`;

  const rawRoster = Array.isArray(rawJson && rawJson.roster) ? rawJson.roster : [];
  const rosterNameById = new Map();
  rawRoster.forEach((r) => {
    if (r && r.id) rosterNameById.set(String(r.id).trim(), String(r.name || r.id).trim());
  });

  const rawRecords = Array.isArray(rawJson && rawJson.records)
    ? rawJson.records
    : (Array.isArray(rawJson && rawJson.activityLogs) ? rawJson.activityLogs : []);

  const records = rawRecords.map((rec, idx) => {
    const rid = parseInt(rec.rowId, 10);
    const areaMeta = areaIndex.byId.get(rid) || {};
    const cityName = String(rec.cityName || areaMeta.cityName || '').trim();
    const townName = String(rec.townName || areaMeta.townName || '').trim();
    const staffId = String(rec.staffId || 'S001').trim();
    const staffName = String(rec.staffName || rosterNameById.get(staffId) || staffId).trim();
    const occurredAt = typeof rec.occurredAt === 'string' && rec.occurredAt.trim()
      ? rec.occurredAt.trim()
      : (typeof rec.timestamp === 'string' && rec.timestamp.trim() ? rec.timestamp.trim() : '');
    const epochMs = _demoNormalizeEpochMs(occurredAt || rec.timestamp);
    const count = Number.isFinite(Number(rec.count ?? rec.distributedQty))
      ? Math.max(0, Math.round(Number(rec.count ?? rec.distributedQty)))
      : 0;
    const activityId = String(rec.activityId || rec.recordId || `DEMO_ACT_${idx + 1}`).trim();
    const note = typeof rec.note === 'string' && rec.note.trim().length > 0 ? rec.note.trim() : null;
    return {
      activityId,
      recordId: activityId,
      rowId: Number.isFinite(rid) ? rid : 0,
      cityName,
      townName,
      time: rec.time || _demoFormatJstMmDdHhMm(epochMs),
      timestamp: epochMs,
      occurredAt: occurredAt || (epochMs ? new Date(epochMs).toISOString() : ''),
      recordedAt: rec.recordedAt || occurredAt || (epochMs ? new Date(epochMs).toISOString() : ''),
      count,
      distributedQty: count,
      isPositive: count > 0,
      staffId,
      staffName,
      note,
      gpsStatus: rec.gpsStatus || 'OK',
      photoStatus: rec.photoStatus || 'OK',
      isMe: false
    };
  }).filter((r) => r.rowId >= 1 && r.rowId <= areaIndex.totalAreas);

  records.sort((a, b) => {
    if (b.timestamp !== a.timestamp) return b.timestamp - a.timestamp;
    if (b.rowId !== a.rowId) return b.rowId - a.rowId;
    return b.activityId < a.activityId ? -1 : b.activityId > a.activityId ? 1 : 0;
  });

  // Aggregate strictly from Set H records (SSOT)
  const areaAgg = new Map();
  const staffAgg = new Map();
  let totalDistributedQty = 0;
  let totalPositiveCount = 0;

  records.forEach((rec) => {
    const aCur = areaAgg.get(rec.rowId) || {
      rowId: rec.rowId,
      cityName: rec.cityName,
      townName: rec.townName,
      historyCount: 0,
      positiveCount: 0,
      positiveQtySum: 0
    };
    aCur.historyCount += 1;
    if (rec.isPositive) {
      aCur.positiveCount += 1;
      aCur.positiveQtySum += rec.count;
      totalDistributedQty += rec.count;
      totalPositiveCount += 1;

      const sCur = staffAgg.get(rec.staffId) || {
        staffId: rec.staffId,
        name: rec.staffName || rec.staffId,
        count: 0,
        distributionCount: 0
      };
      sCur.count += rec.count;
      sCur.distributionCount += 1;
      staffAgg.set(rec.staffId, sCur);
    }
    areaAgg.set(rec.rowId, aCur);
  });

  const completedSet = new Set();
  const zeroOnlySet = new Set();
  const areaRankingRaw = [];
  const cityActiveMap = new Map();
  const cityQtyMap = new Map();
  const cityDistCountMap = new Map();

  areaAgg.forEach((a) => {
    if (a.positiveCount > 0 && a.positiveQtySum > 0) {
      completedSet.add(a.rowId);
      areaRankingRaw.push({
        rowId: a.rowId,
        cityName: a.cityName,
        townName: a.townName,
        count: a.positiveQtySum,
        distributionCount: a.positiveCount
      });
      cityActiveMap.set(a.cityName, (cityActiveMap.get(a.cityName) || 0) + 1);
      cityQtyMap.set(a.cityName, (cityQtyMap.get(a.cityName) || 0) + a.positiveQtySum);
      cityDistCountMap.set(a.cityName, (cityDistCountMap.get(a.cityName) || 0) + a.positiveCount);
    } else if (a.historyCount > 0) {
      zeroOnlySet.add(a.rowId);
    }
  });

  const completed = Array.from(completedSet).sort((a, b) => a - b);
  const zeroOnlyHistoryAreas = Array.from(zeroOnlySet).sort((a, b) => a - b);

  const rawInProgress = Array.isArray(rawJson && rawJson.inProgress) ? rawJson.inProgress : [];
  const inProgressSet = new Set();
  const cityInProgressMap = new Map();
  rawInProgress.forEach((idVal) => {
    const rid = parseInt(idVal, 10);
    if (Number.isFinite(rid) && rid >= 1 && rid <= areaIndex.totalAreas && !completedSet.has(rid)) {
      inProgressSet.add(rid);
      const meta = areaIndex.byId.get(rid);
      if (meta && meta.cityName) {
        cityInProgressMap.set(meta.cityName, (cityInProgressMap.get(meta.cityName) || 0) + 1);
      }
    }
  });
  const inProgress = Array.from(inProgressSet).sort((a, b) => a - b);

  const totalAreas = areaIndex.totalAreas;
  const activeAreas = completed.length;
  const inProgressAreas = inProgress.length;
  const touchedAreas = activeAreas + inProgressAreas;
  const untouchedAreas = Math.max(0, totalAreas - touchedAreas);
  const activeAreaRate = totalAreas > 0 ? Number(((activeAreas / totalAreas) * 100).toFixed(1)) : 0;

  const citySummaries = areaIndex.cityOrder.map((cityName, idx) => {
    const cTotal = areaIndex.cityCounts.get(cityName) || 0;
    const cActive = cityActiveMap.get(cityName) || 0;
    const cProg = cityInProgressMap.get(cityName) || 0;
    const cUntouched = Math.max(0, cTotal - cActive - cProg);
    const cRate = cTotal > 0 ? Number(((cActive / cTotal) * 100).toFixed(1)) : 0;
    return {
      cityName,
      displayOrder: idx + 1,
      totalAreas: cTotal,
      activeAreas: cActive,
      activeAreaRate: cRate,
      totalDistributedQty: cityQtyMap.get(cityName) || 0,
      distributionCount: cityDistCountMap.get(cityName) || 0,
      inProgressAreas: cProg,
      untouchedAreas: cUntouched
    };
  });

  const sortedStaff = Array.from(staffAgg.values()).sort((a, b) => {
    if (b.count !== a.count) return b.count - a.count;
    return a.staffId.localeCompare(b.staffId);
  });
  const ranking = _assignDemoCompetitionRanks(sortedStaff, (entry, rank) => ({
    rank,
    staffId: entry.staffId,
    name: entry.name,
    count: entry.count,
    distributionCount: entry.distributionCount,
    isMe: false
  }));

  const sortedAreas = areaRankingRaw.sort((a, b) => {
    if (b.count !== a.count) return b.count - a.count;
    return a.rowId - b.rowId;
  });
  const areaRanking = _assignDemoCompetitionRanks(sortedAreas, (entry, rank) => ({
    rank,
    rowId: entry.rowId,
    cityName: entry.cityName,
    townName: entry.townName,
    count: entry.count,
    distributionCount: entry.distributionCount
  }));

  const rawStocks = Array.isArray(rawJson && rawJson.stocks) ? rawJson.stocks : [];
  const stockByStaff = new Map();
  const stocks = rawStocks.map((s, idx) => {
    const qty = Number(s.count) || 0;
    const sid = s.staffId ? String(s.staffId).trim() : null;
    if (sid) stockByStaff.set(sid, (stockByStaff.get(sid) || 0) + qty);
    return {
      id: String(s.id || s.storageId || `STK_${idx + 1}`),
      staffId: sid,
      staffName: String(s.staffName || ''),
      location: String(s.location || ''),
      count: qty,
      updatedAt: String(s.updatedAt || ''),
      isMe: false
    };
  });

  const deliveredByStaff = new Map();
  ranking.forEach((r) => deliveredByStaff.set(r.staffId, r.count));

  const roster = rawRoster.map((r) => {
    const sid = String(r.id || '').trim();
    return {
      id: sid,
      name: String(r.name || sid),
      registeredAt: String(r.registeredAt || ''),
      stockTotal: stockByStaff.get(sid) || 0,
      deliveredTotal: deliveredByStaff.get(sid) || 0
    };
  });

  const transferRequests = Array.isArray(rawJson && rawJson.transferRequests)
    ? rawJson.transferRequests.map((t, idx) => ({
        rowNumber: Number(t.rowNumber) || idx + 1,
        requestTime: String(t.requestTime || ''),
        requesterName: String(t.requesterName || ''),
        requesterId: String(t.requesterId || ''),
        holderName: String(t.holderName || ''),
        holderId: String(t.holderId || ''),
        contactMethod: String(t.contactMethod || ''),
        contactValue: String(t.contactValue || ''),
        status: String(t.status || '要請中'),
        isMe: false
      }))
    : [];

  const bulletinPosts = Array.isArray(rawJson && rawJson.bulletinPosts)
    ? rawJson.bulletinPosts.map((p, idx) => ({
        id: String(p.id || `POST_${idx + 1}`),
        staffId: String(p.staffId || ''),
        staffName: String(p.staffName || ''),
        message: String(p.message || ''),
        updatedAt: String(p.updatedAt || '')
      }))
    : [];

  const summary = {
    success: true,
    districtId,
    districtName,
    total: totalAreas,
    done: activeAreas,
    percent: activeAreaRate,
    totalAreas,
    activeAreas,
    activeAreaRate,
    totalDistributedQty,
    distributionCount: totalPositiveCount,
    inProgressAreas,
    untouchedAreas,
    citySummaries,
    online: true,
    activePeriodId,
    productMode,
    periodPolicy,
    contractStatus: 'ACTIVE',
    contractStartAt,
    contractEndAt,
    contractStartDate: _demoFormatJstYyyyMmDd(contractStartAt),
    contractEndDate: _demoFormatJstYyyyMmDd(contractEndAt),
    currentYearMonth: _demoFormatJstYyyyMm(Date.now()),
    isExpired: false
  };

  return {
    districtId,
    districtName,
    activePeriodId,
    summary,
    stocks,
    ranking,
    areaRanking,
    inProgress,
    completed,
    zeroOnlyHistoryAreas,
    roster,
    transferRequests,
    records,
    totalHistoryCount: records.length,
    totalPositiveCount,
    totalDistributedQty,
    bulletinPosts
  };
}

function _demoPaginateRecords(allRecords, limitRaw, cursorRaw, periodId, filtersObj, allowUnbounded = false) {
  const rawNum = parseInt(limitRaw, 10) || 200;
  const limitNum = allowUnbounded ? Math.max(rawNum, 1) : Math.min(Math.max(rawNum, 1), 200);
  const offset = cursorRaw && /^DEMO_OFFSET_(\d+)$/.test(String(cursorRaw))
    ? parseInt(String(cursorRaw).match(/^DEMO_OFFSET_(\d+)$/)[1], 10)
    : 0;
  const pageRecords = allRecords.slice(offset, offset + limitNum);
  const nextOffset = offset + pageRecords.length;
  const hasMore = nextOffset < allRecords.length;
  const positiveCount = allRecords.filter((r) => r.isPositive).length;
  const positiveQtySum = allRecords.reduce((sum, r) => sum + (r.isPositive ? r.count : 0), 0);
  return {
    records: pageRecords,
    totalCount: allRecords.length,
    positiveCount,
    positiveQtySum,
    hasMore,
    nextCursor: hasMore ? `DEMO_OFFSET_${nextOffset}` : null,
    snapshotMeta: {
      periodId,
      expectedTotalCount: allRecords.length,
      expectedPositiveCount: positiveCount,
      expectedPositiveQtySum: positiveQtySum,
      totalCount: allRecords.length,
      filters: filtersObj || {}
    }
  };
}

async function callApiPost(action, payload = {}, options = {}) {
  const rawJson = await _loadDemoRawJson();
  const areaIndex = await _ensureDemoAreaIndex();
  const agg = _buildDemoAggregatedState(rawJson, areaIndex);
  const req = (payload && typeof payload === 'object') ? payload : {};

  switch (action) {
    case 'verifyManagerPassword':
      try { sessionStorage.removeItem('pm_demo_logged_out'); } catch (e) {}
      return {
        success: true,
        dashboardSessionToken: 'demo-dash-session-token',
        districtId: agg.districtId,
        districtCode: agg.districtId
      };

    case 'logoutManager':
      try { sessionStorage.setItem('pm_demo_logged_out', '1'); } catch (e) {}
      return { success: true };

    case 'getSystemSummary':
      return agg.summary;

    case 'getDashboardSnapshot': {
      const snapshotMode = req.snapshotMode || 'v2_paginated';
      const latestPage = _demoPaginateRecords(
        agg.records,
        Math.max(agg.records.length, 1),
        null,
        agg.activePeriodId,
        {},
        true
      );
      return {
        success: true,
        status: 'SUCCESS',
        districtId: agg.districtId,
        snapshotMode,
        timestamp: new Date().toISOString(),
        snapshotMeta: latestPage.snapshotMeta,
        domains: {
          summary: agg.summary,
          flyerStock: {
            success: true,
            myStock: null,
            stocks: agg.stocks
          },
          ranking: {
            success: true,
            mySummary: null,
            ranking: agg.ranking,
            areaRanking: agg.areaRanking
          },
          pinStatus: {
            success: true,
            inProgress: agg.inProgress,
            completed: agg.completed,
            myInProgress: [],
            zeroOnlyHistoryAreas: agg.zeroOnlyHistoryAreas
          },
          roster: {
            success: true,
            roster: agg.roster
          },
          transfer: {
            success: true,
            requests: agg.transferRequests
          },
          latestDistribution: {
            success: true,
            records: latestPage.records,
            totalCount: agg.totalHistoryCount,
            positiveCount: agg.totalPositiveCount,
            truncated: latestPage.hasMore,
            hasMore: latestPage.hasMore,
            nextCursor: latestPage.nextCursor,
            snapshotMode,
            snapshotMeta: latestPage.snapshotMeta
          }
        },
        errors: {}
      };
    }

    case 'getDistributionRecords': {
      let filtered = agg.records;
      const rawRid = req.areaRowId !== undefined ? req.areaRowId : req.rowId;
      const areaRowId = rawRid !== undefined && rawRid !== null && rawRid !== '' ? parseInt(rawRid, 10) : null;
      const staffId = typeof req.staffId === 'string' && req.staffId.trim() ? req.staffId.trim() : null;
      const cityName = typeof req.cityName === 'string' && req.cityName.trim() ? req.cityName.trim() : null;
      const positiveOnly = req.positiveOnly === true || req.positiveOnly === 'true';
      const targetMonth = typeof req.targetMonth === 'string' && req.targetMonth.trim() ? req.targetMonth.trim() : null;

      if (areaRowId !== null && Number.isFinite(areaRowId)) {
        filtered = filtered.filter((r) => r.rowId === areaRowId);
      }
      if (staffId) {
        filtered = filtered.filter((r) => r.staffId === staffId);
      }
      if (cityName) {
        filtered = filtered.filter((r) => r.cityName === cityName);
      }
      if (positiveOnly) {
        filtered = filtered.filter((r) => r.isPositive);
      }
      if (targetMonth) {
        filtered = filtered.filter((r) => r.timestamp > 0 && _demoFormatJstYyyyMm(r.timestamp) === targetMonth);
      }

      const filtersObj = { areaRowId, staffId, cityName, positiveOnly, targetMonth };
      const page = _demoPaginateRecords(filtered, req.limit || 200, req.cursor || null, agg.activePeriodId, filtersObj);
      return {
        success: true,
        periodId: agg.activePeriodId,
        targetMonth,
        filters: filtersObj,
        totalCount: page.totalCount,
        positiveCount: page.positiveCount,
        positiveQtySum: page.positiveQtySum,
        records: page.records,
        hasMore: page.hasMore,
        nextCursor: page.nextCursor,
        snapshotMeta: page.snapshotMeta
      };
    }

    case 'getAreaActivityHistory': {
      const rid = parseInt(req.areaRowId !== undefined ? req.areaRowId : req.rowId, 10);
      const filtered = Number.isFinite(rid) ? agg.records.filter((r) => r.rowId === rid) : [];
      const page = _demoPaginateRecords(filtered, req.limit || 50, req.cursor || null, agg.activePeriodId, { areaRowId: rid });
      return {
        success: true,
        rowId: rid,
        totalCount: page.totalCount,
        positiveCount: page.positiveCount,
        positiveQtySum: page.positiveQtySum,
        totalDistributedQty: page.positiveQtySum,
        records: page.records,
        hasMore: page.hasMore,
        nextCursor: page.nextCursor
      };
    }

    case 'getBulletinPosts':
      return {
        success: true,
        posts: agg.bulletinPosts
      };

    case 'getRanking':
      return {
        success: true,
        mySummary: null,
        ranking: agg.ranking,
        areaRanking: agg.areaRanking
      };

    case 'getFlyerStock':
      return {
        success: true,
        myStock: null,
        stocks: agg.stocks
      };

    case 'getGlobalPinStatus':
      return {
        success: true,
        inProgress: agg.inProgress,
        completed: agg.completed,
        myInProgress: [],
        zeroOnlyHistoryAreas: agg.zeroOnlyHistoryAreas
      };

    default:
      return { success: true };
  }
}

function applyAreaMappingInheritanceToCompleted(completedList) {
  const base = Array.isArray(completedList) ? completedList : [];
  if (!DashboardState.areaMapping || !Array.isArray(DashboardState.areaMapping)) {
    return base.slice();
  }
  const completedSet = new Set(base);
  for (const entry of DashboardState.areaMapping) {
    if (completedSet.has(entry.old_rowId) && Array.isArray(entry.new_areas)) {
      for (const child of entry.new_areas) {
        if (child.inheritance && child.inheritance.status_inherited === 'COMPLETED') {
          completedSet.add(child.rowId);
        }
      }
    }
  }
  return Array.from(completedSet);
}

async function loadAddressMaster(expectedLifecycleEpoch = null, options = {}) {
  const opts = (options && typeof options === 'object') ? options : {};
  const capturedLifecycleEpoch = (expectedLifecycleEpoch !== null && expectedLifecycleEpoch !== undefined)
    ? expectedLifecycleEpoch
    : _dashboardLifecycleEpoch;
  const requireInitialized = expectedLifecycleEpoch !== null && expectedLifecycleEpoch !== undefined;
  const isCurrentLifecycle = () => _dashboardLifecycleEpoch === capturedLifecycleEpoch && (!requireInitialized || _isDashboardInitialized);

  const slot = _staticMasterLoadState.addressMaster;
  if (slot.status === 'LOADED' && DashboardState.masterLoadStatus === 'LOADED' && Array.isArray(DashboardState.masterPins) && DashboardState.masterPins.length > 0) {
    if (opts.forceRender && isCurrentLifecycle()) {
      const masterCities = (Array.isArray(DashboardState.cities) && DashboardState.cities.length > 0)
        ? DashboardState.cities
        : Array.from(new Set(DashboardState.masterPins.map(p => p.cityName).filter(Boolean)));
      if (masterCities.length > 0) {
        DashboardState.cities = masterCities;
        populateCitySelector(masterCities);
      }
      populateAreaSelector(DashboardState.masterPins);
      renderPinsOnMap(DashboardState.map, DashboardState.markersLayer, DashboardState.masterPins);
      if (
        typeof fitMapToMasterPins === 'function' &&
        !_hasInitialMapViewportFitted &&
        !(typeof _hasUserInteractedWithMap === 'boolean' && _hasUserInteractedWithMap) &&
        DashboardState.selectedCity === 'ALL' &&
        !DashboardState.selectedPin
      ) {
        fitMapToMasterPins(DashboardState.masterPins);
      }
    }
    return;
  }

  if (slot.inFlight && slot.epoch === capturedLifecycleEpoch) {
    return slot.inFlight;
  }

  slot.status = 'LOADING';
  slot.epoch = capturedLifecycleEpoch;
  let runPromise = null;
  runPromise = (async () => {
    try {
      const cfg = getStaticMasterConfig();
      const csvFilename = cfg.addressCsvFilename;
      if (!csvFilename) throw new Error('[Config Error] staticMaster.addressCsvFilename が未設定です');
      const res = await fetchStaticDataFile(csvFilename);
      if (!isCurrentLifecycle()) return;
      const text = await res.text();
      if (!isCurrentLifecycle()) return;

      if (typeof AddressMasterService === 'undefined') {
        throw new Error('AddressMasterService is required to parse address master CSV');
      }
      const parsedRows = AddressMasterService.getInstance().parseCsv(text);
      const pins = [];
      for (const row of parsedRows) {
        const rowId = Number(row.rowId);
        const lat = Number(row.latitude);
        const lng = Number(row.longitude);
        if (Number.isInteger(rowId) && Number.isFinite(lat) && Number.isFinite(lng)) {
          pins.push({
            rowId: rowId,
            cityName: row.city_name,
            townName: row.town_name,
            fullName: `${row.city_name} ${row.town_name}`,
            lat: lat,
            lng: lng,
            households: row.households,
            population: row.population,
            eStatCode: row.e_stat_code,
            detachedHouseholds: row.detached_households ?? null,
            apartmentHouseholds: row.apartment_households ?? null,
            mainHouseholds: row.main_households ?? null
          });
        }
      }

      if (!isCurrentLifecycle()) return;
      if (pins.length === 0) {
        throw new Error('Parsed address master is empty');
      }
      slot.status = 'LOADED';
      DashboardState.masterLoadStatus = 'LOADED';
      DashboardState.masterPins = pins;
      console.log(`[SSOT Master Pins Loaded] Total: ${pins.length} items`);

      const masterCities = Array.from(new Set(pins.map(p => p.cityName).filter(Boolean)));
      if (masterCities.length > 0) {
        DashboardState.cities = masterCities;
        populateCitySelector(masterCities);
      }
      populateAreaSelector(pins);
      renderPinsOnMap(DashboardState.map, DashboardState.markersLayer, pins);

      // 初回表示または未fit・未手動操作状態の復旧時のみ全体表示へfit（通常操作中の選択区域・Pan・Zoomは維持）
      const shouldFitInitialViewport = Boolean(
        !_hasInitialMapViewportFitted &&
        !(typeof _hasUserInteractedWithMap === 'boolean' && _hasUserInteractedWithMap) &&
        DashboardState.selectedCity === 'ALL' &&
        !DashboardState.selectedPin
      );
      if (shouldFitInitialViewport && typeof fitMapToMasterPins === 'function') {
        fitMapToMasterPins(pins);
      }

      if (opts.isRecovery && typeof renderCurrentView === 'function') {
        renderCurrentView();
      }

    } catch (err) {
      if (!isCurrentLifecycle()) return;
      console.error('[SSOT Load Error]', err);
      slot.status = 'ERROR';
      DashboardState.masterLoadStatus = 'ERROR';
    } finally {
      if (slot.inFlight === runPromise) {
        slot.inFlight = null;
        slot.epoch = null;
        if (slot.status === 'LOADING') {
          slot.status = 'IDLE';
        }
      }
    }
  })();

  slot.inFlight = runPromise;
  return runPromise;
}

function disposeBoundariesLayer(layer, mapInstance) {
  if (!layer || typeof layer !== 'object') return;
  try {
    if (mapInstance && typeof mapInstance.hasLayer === 'function' && mapInstance.hasLayer(layer)) {
      if (typeof mapInstance.removeLayer === 'function') {
        mapInstance.removeLayer(layer);
      } else if (typeof layer.remove === 'function') {
        layer.remove();
      }
    } else if (typeof layer.remove === 'function') {
      layer.remove();
    }
  } catch (e) {}

  try {
    if (typeof layer.eachLayer === 'function') {
      layer.eachLayer(child => {
        if (!child || typeof child !== 'object') return;
        try {
          if (typeof child.off === 'function') child.off();
        } catch (e) {}
        try {
          if (mapInstance && typeof mapInstance.hasLayer === 'function' && mapInstance.hasLayer(child) && typeof mapInstance.removeLayer === 'function') {
            mapInstance.removeLayer(child);
          } else if (typeof child.remove === 'function') {
            child.remove();
          }
        } catch (e) {}
      });
    }
  } catch (e) {}

  try {
    if (typeof layer.off === 'function') {
      layer.off();
    }
  } catch (e) {}

  try {
    if (typeof layer.clearLayers === 'function') {
      layer.clearLayers();
    }
  } catch (e) {}
}

async function loadBoundariesGeoJson(expectedLifecycleEpoch = null) {
  const capturedLifecycleEpoch = (expectedLifecycleEpoch !== null && expectedLifecycleEpoch !== undefined)
    ? expectedLifecycleEpoch
    : _dashboardLifecycleEpoch;
  const requireInitialized = expectedLifecycleEpoch !== null && expectedLifecycleEpoch !== undefined;

  const slot = _staticMasterLoadState.boundaries;
  if (slot.status === 'LOADED' && DashboardState.boundariesLayer) {
    if (_dashboardLifecycleEpoch === capturedLifecycleEpoch && (!requireInitialized || _isDashboardInitialized)) {
      updateBoundariesVisibility();
    }
    return;
  }
  if (slot.status === 'NOT_FOUND' || slot.status === 'SKIPPED') {
    return;
  }
  if (slot.inFlight && slot.epoch === capturedLifecycleEpoch) {
    return slot.inFlight;
  }

  const loadSeq = ++_boundariesLoadSeq;
  const isCurrent = () => (
    _boundariesLoadSeq === loadSeq &&
    _dashboardLifecycleEpoch === capturedLifecycleEpoch &&
    (!requireInitialized || _isDashboardInitialized)
  );

  slot.status = 'LOADING';
  slot.epoch = capturedLifecycleEpoch;
  let runPromise = null;
  runPromise = (async () => {
    try {
      const cfg = getStaticMasterConfig();
      const geojsonFilename = cfg.boundariesGeojsonFilename;
      if (!geojsonFilename) {
        slot.status = 'SKIPPED';
        console.warn('[Config] boundariesGeojsonFilename 未設定 - 境界線スキップ');
        return;
      }
      const res = await fetchStaticDataFile(geojsonFilename);
      if (!isCurrent()) return;
      const geojsonData = await res.json();
      if (!isCurrent()) return;
      if (!geojsonData || typeof geojsonData !== 'object') {
        throw new Error('Invalid boundaries GeoJSON');
      }

      const layer = L.geoJSON(geojsonData, {
        pane: 'boundariesPane',
        interactive: false, // 境界ポリゴン自体はクリックを奪わずピン操作を最優先
        style: () => ({
          color: '#475569',
          weight: 1.0,
          opacity: 0.55,
          fillColor: '#3B82F6',
          fillOpacity: 0.03
        })
      });

      if (!isCurrent()) {
        disposeBoundariesLayer(layer, DashboardState.map);
        return;
      }

      const prevLayer = DashboardState.boundariesLayer;
      DashboardState.boundariesGeoJson = geojsonData;
      DashboardState.boundariesLayer = layer;
      slot.status = 'LOADED';
      if (prevLayer && prevLayer !== layer) {
        disposeBoundariesLayer(prevLayer, DashboardState.map);
      }

      updateBoundariesVisibility();

      console.log('[Boundaries Layer Loaded] Pure geographic background layer initialized.');
    } catch (err) {
      if (isCurrent()) {
        slot.status = (err && err.isDefinitiveNotFound) ? 'NOT_FOUND' : 'ERROR';
      }
      console.warn('[Boundaries Load Error - Map continues normally]', err);
    } finally {
      if (slot.inFlight === runPromise) {
        slot.inFlight = null;
        slot.epoch = null;
        if (slot.status === 'LOADING') {
          slot.status = 'IDLE';
        }
      }
    }
  })();

  slot.inFlight = runPromise;
  return runPromise;
}

async function loadAreaMapping(expectedLifecycleEpoch = null, options = {}) {
  const opts = (options && typeof options === 'object') ? options : {};
  const capturedLifecycleEpoch = (expectedLifecycleEpoch !== null && expectedLifecycleEpoch !== undefined)
    ? expectedLifecycleEpoch
    : _dashboardLifecycleEpoch;
  const requireInitialized = expectedLifecycleEpoch !== null && expectedLifecycleEpoch !== undefined;
  const isCurrentLifecycle = () => _dashboardLifecycleEpoch === capturedLifecycleEpoch && (!requireInitialized || _isDashboardInitialized);

  const slot = _staticMasterLoadState.areaMapping;
  if (slot.status === 'LOADED' || slot.status === 'NOT_FOUND') {
    return;
  }
  if (slot.inFlight && slot.epoch === capturedLifecycleEpoch) {
    return slot.inFlight;
  }

  slot.status = 'LOADING';
  slot.epoch = capturedLifecycleEpoch;
  let runPromise = null;
  runPromise = (async () => {
    try {
      const res = await fetchStaticDataFile('area_mapping.json');
      if (!isCurrentLifecycle()) return;
      const mappingData = await res.json();
      if (!isCurrentLifecycle()) return;
      DashboardState.areaMapping = mappingData;
      slot.status = 'LOADED';
      console.log('[Area Mapping Loaded] Total mapped parent areas:', Array.isArray(mappingData) ? mappingData.length : 0);

      if (opts.isRecovery && DashboardState.globalPinStatus && Array.isArray(DashboardState.globalPinStatus.completed)) {
        const beforeLen = DashboardState.globalPinStatus.completed.length;
        const nextCompleted = applyAreaMappingInheritanceToCompleted(DashboardState.globalPinStatus.completed);
        if (nextCompleted.length !== beforeLen) {
          DashboardState.globalPinStatus.completed = nextCompleted;
          if (DashboardState.map && DashboardState.markersLayer && Array.isArray(DashboardState.masterPins) && DashboardState.masterPins.length > 0) {
            renderPinsOnMap(DashboardState.map, DashboardState.markersLayer, DashboardState.masterPins);
          }
          if (typeof renderCurrentView === 'function') {
            renderCurrentView();
          }
        }
      }
    } catch (err) {
      if (!isCurrentLifecycle()) return;
      slot.status = (err && err.isDefinitiveNotFound) ? 'NOT_FOUND' : 'ERROR';
      console.warn('[Area Mapping Load Info - None loaded or not found]', err.message);
    } finally {
      if (slot.inFlight === runPromise) {
        slot.inFlight = null;
        slot.epoch = null;
        if (slot.status === 'LOADING') {
          slot.status = 'IDLE';
        }
      }
    }
  })();

  slot.inFlight = runPromise;
  return runPromise;
}

function hasRecoverableStaticMasterGap() {
  const isNeedsRetry = (entry) => entry && (entry.status === 'ERROR' || entry.status === 'IDLE');
  const addrEntry = _staticMasterLoadState.addressMaster;
  const addrNeeds = addrEntry.status !== 'LOADING' && (
    isNeedsRetry(addrEntry) ||
    DashboardState.masterLoadStatus === 'ERROR' ||
    !Array.isArray(DashboardState.masterPins) ||
    DashboardState.masterPins.length === 0
  );
  return Boolean(
    addrNeeds ||
    isNeedsRetry(_staticMasterLoadState.areaMapping) ||
    isNeedsRetry(_staticMasterLoadState.boundaries) ||
    isNeedsRetry(_staticMasterLoadState.electionTurnout)
  );
}

function recoverMissingStaticMasters(expectedLifecycleEpoch = _dashboardLifecycleEpoch) {
  if (!_isDashboardInitialized || expectedLifecycleEpoch !== _dashboardLifecycleEpoch) return null;
  if (isDashboardDocumentHidden()) return null;
  if (!hasRecoverableStaticMasterGap()) return null;
  if (_staticMasterRecoveryPromise && _staticMasterRecoveryEpoch === expectedLifecycleEpoch) {
    return _staticMasterRecoveryPromise;
  }

  const ownerEpoch = expectedLifecycleEpoch;
  let recoveryPromise = null;
  recoveryPromise = (async () => {
    try {
      const isActive = () => _isDashboardInitialized && _dashboardLifecycleEpoch === ownerEpoch && !isDashboardDocumentHidden();
      if (!isActive()) return;

      if (_staticMasterLoadState.addressMaster.status !== 'LOADED' || !Array.isArray(DashboardState.masterPins) || DashboardState.masterPins.length === 0) {
        await loadAddressMaster(ownerEpoch, { isRecovery: true });
      }
      if (!isActive()) return;

      if (_staticMasterLoadState.areaMapping.status === 'ERROR' || _staticMasterLoadState.areaMapping.status === 'IDLE') {
        await loadAreaMapping(ownerEpoch, { isRecovery: true });
      }
      if (!isActive()) return;

      if (_staticMasterLoadState.boundaries.status === 'ERROR' || _staticMasterLoadState.boundaries.status === 'IDLE') {
        await loadBoundariesGeoJson(ownerEpoch);
      }
      if (!isActive()) return;

      if (_staticMasterLoadState.electionTurnout.status === 'ERROR' || _staticMasterLoadState.electionTurnout.status === 'IDLE') {
        await loadElectionTurnoutData(ownerEpoch, { isRecovery: true });
      }
    } finally {
      if (_staticMasterRecoveryPromise === recoveryPromise) {
        _staticMasterRecoveryPromise = null;
        _staticMasterRecoveryEpoch = null;
      }
    }
  })();

  _staticMasterRecoveryPromise = recoveryPromise;
  _staticMasterRecoveryEpoch = ownerEpoch;
  return recoveryPromise;
}


async function backfillDistributionRecordsGap(existingAnchorKeys, expectedEpoch) {
  if (_isBackfillingDistributionGap || typeof callApiPost !== 'function') return;
  if (!existingAnchorKeys || existingAnchorKeys.size === 0) return;
  const expectedLifecycleEpoch = _dashboardLifecycleEpoch;
  const expectedAuthGen = _dashboardAuthGeneration;
  const isSameGapSession = () => (
    expectedEpoch === _syncSessionEpoch &&
    expectedLifecycleEpoch === _dashboardLifecycleEpoch &&
    expectedAuthGen === _dashboardAuthGeneration
  );
  _isBackfillingDistributionGap = true;
  try {
    let cursor = null;
    const seenCursors = new Set();
    const collected = [];
    let overlapFound = false;

    while (!overlapFound) {
      if (!isSameGapSession()) return;
      const payload = { limit: 200 };
      if (cursor) payload.cursor = cursor;
      const res = await callApiPost('getDistributionRecords', payload);
      if (!isSameGapSession()) return;
      if (!res || res.success !== true || !Array.isArray(res.records) || res.records.length === 0) {
        break;
      }
      for (const rec of res.records) {
        const key = getHistoryRecordKey(rec);
        if (key && existingAnchorKeys.has(key)) {
          overlapFound = true;
          break;
        }
        collected.push(rec);
      }
      if (overlapFound || !res.hasMore || !res.nextCursor || seenCursors.has(res.nextCursor)) {
        break;
      }
      seenCursors.add(res.nextCursor);
      cursor = res.nextCursor;
    }

    if (!isSameGapSession()) return;
    if (collected.length > 0) {
      DashboardState.distributionRecords = mergeUniqueHistoryRecords(collected, DashboardState.distributionRecords);
      DashboardState.distributionRecordsTotalCount = Math.max(
        Number(DashboardState.distributionRecordsTotalCount || 0),
        DashboardState.distributionRecords.length
      );
      renderMainStageRecords(DashboardState.ranking);
      if (DashboardState.activeMobileSheet === 'status') {
        renderMobileStatusSheet();
      }
    }
  } catch (err) {
    if (!isSameGapSession()) return;
    console.warn('[backfillDistributionRecordsGap Error]', err);
  } finally {
    if (isSameGapSession()) {
      _isBackfillingDistributionGap = false;
    }
  }
}

async function syncDashboardData() {
  if (_isSyncing) return;
  _isSyncing = true;
  const requestLifecycleEpoch = _dashboardLifecycleEpoch;
  const requestEpoch = _syncSessionEpoch;
  const requestAuthGeneration = _dashboardAuthGeneration;
  const syncId = ++_dashboardSyncSeq;
  _dashboardActiveSyncId = syncId;
  let activeEpoch = requestEpoch;
  const isCurrentSyncSession = () => (
    requestLifecycleEpoch === _dashboardLifecycleEpoch &&
    activeEpoch === _syncSessionEpoch &&
    requestAuthGeneration === _dashboardAuthGeneration
  );
  try {
    const districtId = (typeof getCanonicalDistrictId === 'function') ? getCanonicalDistrictId() : '';
    const snapshotRes = await callApiPost('getDashboardSnapshot', { districtId, snapshotMode: 'v2_paginated' })
      .catch(e => ({ success: false, code: e && e.code, message: e && e.message, error: e && e.message }));

    if (!isCurrentSyncSession() || (snapshotRes && snapshotRes.code === 'STALE_SESSION_RESPONSE')) {
      return;
    }

    if (snapshotRes && (snapshotRes.code === 'CONTRACT_EXPIRED' || snapshotRes.code === 'CONTRACT_CHECK_FAILED' || snapshotRes.code === 'CONTRACT_PREPARING')) {
      teardownDashboardLifecycle({ clearHistory: true });
      if (typeof resetAuthenticatedDashboardData === 'function') {
        resetAuthenticatedDashboardData();
      }
      showManagerPinGate(snapshotRes.message || '契約期間が終了しているため利用できません。');
      return;
    }

    // 初回取得失敗した未取得静的マスターのみ必要時に再取得（正常取得済みは再取得しない）
    if (!isDashboardDocumentHidden() && hasRecoverableStaticMasterGap()) {
      recoverMissingStaticMasters(requestLifecycleEpoch);
    }

    if (!snapshotRes || !snapshotRes.domains) {
      if (DashboardState.domainState) {
        DashboardState.domainState.summary = DashboardState.summary ? 'STALE' : 'ERROR';
        ['ranking', 'stocks', 'roster', 'requests'].forEach(d => {
          DashboardState.domainState[d] = (DashboardState[d] && DashboardState[d].length > 0) ? 'STALE' : 'ERROR';
        });
      }
      setSyncStatus('FAILED');
      renderCurrentView();
      return;
    }

    const domains = snapshotRes.domains;
    const summaryRes = domains.summary;
    const stockRes = domains.flyerStock;
    const rankRes = domains.ranking;
    const pinStatusRes = domains.pinStatus;
    const rosterRes = domains.roster;
    const reqRes = domains.transfer;
    const latestDistRes = domains.latestDistribution;

    if (summaryRes && (
      summaryRes.code === 'CONTRACT_EXPIRED' ||
      summaryRes.code === 'CONTRACT_PREPARING' ||
      summaryRes.code === 'CONTRACT_CHECK_FAILED' ||
      summaryRes.contractStatus === 'EXPIRED' ||
      summaryRes.isExpired === true
    )) {
      teardownDashboardLifecycle({ clearHistory: true });
      if (typeof resetAuthenticatedDashboardData === 'function') {
        resetAuthenticatedDashboardData();
      }
      showManagerPinGate(summaryRes.message || '契約期間が終了しているため利用できません。');
      return;
    }

    const isSummaryOk = Boolean(summaryRes && summaryRes.success);
    const isStockOk = Boolean(stockRes && stockRes.success);
    const isRankOk = Boolean(rankRes && rankRes.success);
    const isPinStatusOk = Boolean(pinStatusRes && pinStatusRes.success);
    const isRosterOk = Boolean(rosterRes && rosterRes.success);
    const isReqOk = Boolean(reqRes && reqRes.success);
    const isLatestDistOk = Boolean(latestDistRes && latestDistRes.success);

    // activePeriodId 変更（月次ロールオーバー等）時は旧期間の履歴・カーソル・関連キャッシュを完全リセット
    const incomingPeriodId =
      (isSummaryOk && summaryRes.activePeriodId) ||
      (isLatestDistOk && latestDistRes.snapshotMeta && latestDistRes.snapshotMeta.periodId) ||
      (snapshotRes.snapshotMeta && snapshotRes.snapshotMeta.periodId) ||
      null;
    let periodChanged = false;
    if (incomingPeriodId && DashboardState.activePeriodId && incomingPeriodId !== DashboardState.activePeriodId) {
      resetPeriodHistoryState(incomingPeriodId);
      periodChanged = true;
    } else if (incomingPeriodId && !DashboardState.activePeriodId) {
      DashboardState.activePeriodId = incomingPeriodId;
    }
    activeEpoch = _syncSessionEpoch;

    // 成功ドメインのみ上書き、失敗ドメインは既存表示を保持 (Partial Failure 設計)
    if (isSummaryOk) {
      DashboardState.summary = summaryRes;
    }

    if (isStockOk) {
      DashboardState.stocks = stockRes.stocks || [];
    }

    if (isRosterOk) {
      DashboardState.roster = rosterRes.roster || [];
    }

    if (isReqOk) {
      DashboardState.requests = reqRes.requests || [];
    }

    const changedAreaIds = new Set();
    let pinStatusChanged = false;
    if (periodChanged) {
      pinStatusChanged = true;
    }
    if (isPinStatusOk) {
      let inProgress = (pinStatusRes.inProgress || []).map(id => parseInt(id, 10)).filter(id => !isNaN(id));
      let completed = (pinStatusRes.completed || []).map(id => parseInt(id, 10)).filter(id => !isNaN(id));
      const nextZeroOnly = Array.isArray(pinStatusRes.zeroOnlyHistoryAreas)
        ? pinStatusRes.zeroOnlyHistoryAreas.map(id => parseInt(id, 10)).filter(id => !isNaN(id))
        : [];

      // areaMapping による分割子エリアへのステータス継承
      completed = applyAreaMappingInheritanceToCompleted(completed);

      const prevCompleted = DashboardState.globalPinStatus.completed || [];
      const prevInProgress = DashboardState.globalPinStatus.inProgress || [];
      const prevZeroOnly = DashboardState.globalPinStatus.zeroOnlyHistoryAreas || [];
      const prevCompSet = new Set(prevCompleted);
      const nextCompSet = new Set(completed);
      const prevZeroSet = new Set(prevZeroOnly);
      const nextZeroSet = new Set(nextZeroOnly);

      for (const id of nextCompSet) {
        if (!prevCompSet.has(id)) changedAreaIds.add(id);
      }
      for (const id of prevCompSet) {
        if (!nextCompSet.has(id)) changedAreaIds.add(id);
      }
      for (const id of nextZeroSet) {
        if (!prevZeroSet.has(id)) changedAreaIds.add(id);
      }
      for (const id of prevZeroSet) {
        if (!nextZeroSet.has(id)) changedAreaIds.add(id);
      }

      if (!_hasAppliedPinStatus || prevCompleted.length !== completed.length || prevInProgress.length !== inProgress.length) {
        pinStatusChanged = true;
        _hasAppliedPinStatus = true;
      } else {
        const prevProgSet = new Set(prevInProgress);
        const compSame = completed.every(id => prevCompSet.has(id));
        const progSame = inProgress.every(id => prevProgSet.has(id));
        if (!compSame || !progSame) {
          pinStatusChanged = true;
        }
      }

      DashboardState.globalPinStatus.inProgress = inProgress;
      DashboardState.globalPinStatus.completed = completed;
      DashboardState.globalPinStatus.zeroOnlyHistoryAreas = nextZeroOnly;
    }

    if (isRankOk) {
      DashboardState.ranking = rankRes.ranking || [];
      DashboardState.areaRanking = Array.isArray(rankRes.areaRanking) ? rankRes.areaRanking : [];
    }

    if (DashboardState.domainState) {
      DashboardState.domainState.summary = isSummaryOk ? 'SUCCESS' : (DashboardState.summary ? 'STALE' : 'ERROR');
      DashboardState.domainState.stocks = isStockOk ? 'SUCCESS' : ((DashboardState.stocks && DashboardState.stocks.length > 0) ? 'STALE' : 'ERROR');
      DashboardState.domainState.roster = isRosterOk ? 'SUCCESS' : ((DashboardState.roster && DashboardState.roster.length > 0) ? 'STALE' : 'ERROR');
      DashboardState.domainState.requests = isReqOk ? 'SUCCESS' : ((DashboardState.requests && DashboardState.requests.length > 0) ? 'STALE' : 'ERROR');
      DashboardState.domainState.ranking = isRankOk ? 'SUCCESS' : (((DashboardState.ranking && DashboardState.ranking.length > 0) || (DashboardState.areaRanking && DashboardState.areaRanking.length > 0)) ? 'STALE' : 'ERROR');
    }

    const changedCities = new Set();
    const changedStaffIds = new Set();
    let gapDetected = false;
    let pcLiveExpectedTotal = 0;
    let pcLiveTruncated = false;

    if (isLatestDistOk && Array.isArray(latestDistRes.records)) {
      const incoming = latestDistRes.records;
      const existing = Array.isArray(DashboardState.distributionRecords) ? DashboardState.distributionRecords : [];
      const existingKeySet = new Set(existing.map(getHistoryRecordKey).filter(Boolean));
      const newArrivals = incoming.filter(r => {
        const k = getHistoryRecordKey(r);
        return k && !existingKeySet.has(k);
      });

      newArrivals.forEach(rec => {
        if (rec && Number.isFinite(Number(rec.rowId))) changedAreaIds.add(Number(rec.rowId));
        if (rec && rec.cityName) changedCities.add(String(rec.cityName));
        if (rec && rec.staffId) changedStaffIds.add(String(rec.staffId));
      });

      DashboardState.liveRecords = latestDistRes.records;

      const snapTotalCount = typeof latestDistRes.totalCount === 'number'
        ? latestDistRes.totalCount
        : (typeof latestDistRes.snapshotMeta?.expectedTotalCount === 'number'
          ? latestDistRes.snapshotMeta.expectedTotalCount
          : (typeof latestDistRes.snapshotMeta?.totalCount === 'number'
            ? latestDistRes.snapshotMeta.totalCount
            : incoming.length));
      pcLiveExpectedTotal = snapTotalCount;
      pcLiveTruncated = Boolean(latestDistRes.truncated || snapTotalCount > incoming.length);

      const preserveExpandedHistory = Boolean(
        !periodChanged &&
        (DashboardState.distributionRecordsExpanded ||
          existing.length > incoming.length ||
          DashboardState.distributionRecordsCursor)
      );

      if (!preserveExpandedHistory) {
        DashboardState.distributionRecords = incoming.slice();
        DashboardState.distributionRecordsCursor = latestDistRes.nextCursor || null;
        DashboardState.distributionRecordsTruncated = Boolean(latestDistRes.truncated);
        DashboardState.distributionRecordsTotalCount = snapTotalCount;
        DashboardState.distributionRecordsHasMore = Boolean(
          (latestDistRes.hasMore && latestDistRes.nextCursor) ||
          latestDistRes.truncated ||
          snapTotalCount > incoming.length
        );
        DashboardState.distributionRecordsError = null;
        DashboardState.snapshotMeta = latestDistRes.snapshotMeta || snapshotRes.snapshotMeta || null;
      } else {
        // ページ展開中の履歴・既存カーソル・スナップショット境界を保持し、新着のみ activityId 基準で重複なく先頭統合
        const hasOverlap =
          incoming.length === 0 ||
          existing.length === 0 ||
          incoming.some(r => existingKeySet.has(getHistoryRecordKey(r)));
        gapDetected = existing.length > 0 && incoming.length > 0 && !hasOverlap;

        if (newArrivals.length > 0) {
          DashboardState.distributionRecords = mergeUniqueHistoryRecords(newArrivals, existing);
        }
        DashboardState.distributionRecordsTotalCount = Math.max(
          snapTotalCount,
          DashboardState.distributionRecords.length
        );
        DashboardState.distributionRecordsHasMore = Boolean(
          DashboardState.distributionRecordsHasMore ||
          DashboardState.distributionRecordsCursor ||
          DashboardState.distributionRecordsTotalCount > DashboardState.distributionRecords.length
        );
        DashboardState.distributionRecordsTruncated = DashboardState.distributionRecordsHasMore;
        if (gapDetected) {
          backfillDistributionRecordsGap(existingKeySet, activeEpoch);
        }
      }
    }

    // 選択中エリア・開いている自治体/個人履歴のみ鮮度管理（全エリア一斉取得禁止）
    if (!periodChanged && (changedAreaIds.size > 0 || gapDetected)) {
      if (DashboardState.areaHistoryCache) {
        Object.keys(DashboardState.areaHistoryCache).forEach(k => {
          const rid = Number(k);
          if (gapDetected || changedAreaIds.has(rid)) {
            DashboardState.areaHistoryCache[k].stale = true;
          }
        });
      }
      if (DashboardState.selectedPin) {
        const selRid = Number(DashboardState.selectedPin.rowId);
        const selEntry = DashboardState.areaHistoryCache && DashboardState.areaHistoryCache[selRid];
        if (hasAreaHistory(selRid) && (!selEntry || (selEntry.stale && !selEntry.loading))) {
          fetchManagerAreaHistory(selRid, { forceRefresh: true });
        }
      }
    }

    if (!periodChanged && (changedCities.size > 0 || gapDetected) && DashboardState.cityHistoryCache) {
      Object.keys(DashboardState.cityHistoryCache).forEach(cityKey => {
        if (gapDetected || changedCities.has(cityKey)) {
          DashboardState.cityHistoryCache[cityKey].stale = true;
        }
      });
    }

    if (!periodChanged && (changedStaffIds.size > 0 || gapDetected) && DashboardState.staffHistoryCache) {
      Object.keys(DashboardState.staffHistoryCache).forEach(staffKey => {
        if (gapDetected || changedStaffIds.has(staffKey)) {
          DashboardState.staffHistoryCache[staffKey].stale = true;
        }
      });
    }

    if (isSummaryOk && typeof populateExportMonthSelector === 'function') {
      populateExportMonthSelector();
    }

    renderCurrentView();

    if (isLatestDistOk && Array.isArray(latestDistRes.records)) {
      updatePcLiveBackfillMetadata(pcLiveExpectedTotal, pcLiveTruncated);
      if (isPcLiveViewport()) {
        maybeBackfillPcLiveHistory(activeEpoch);
      }
    }

    if (DashboardState.currentFocus === 'mail') {
      renderMainStageMail(DashboardState.selectedMailTabIndex || 0);
    }

    if (pinStatusChanged && DashboardState.map && DashboardState.markersLayer) {
      renderPinsOnMap(DashboardState.map, DashboardState.markersLayer, DashboardState.masterPins);
    }

    const allOk = isSummaryOk && isStockOk && isPinStatusOk && isRankOk && isRosterOk && isReqOk && isLatestDistOk;
    const anyOk = isSummaryOk || isStockOk || isPinStatusOk || isRankOk || isRosterOk || isReqOk || isLatestDistOk;

    if (allOk) {
      setSyncStatus('SYNCED');
    } else if (anyOk) {
      setSyncStatus('PARTIAL');
    } else {
      setSyncStatus('FAILED');
    }

  } catch (err) {
    if (!isCurrentSyncSession()) {
      return;
    }
    console.error('[Dashboard Sync Error]', err);
    if (DashboardState.domainState) {
      DashboardState.domainState.summary = DashboardState.summary ? 'STALE' : 'ERROR';
      ['ranking', 'stocks', 'roster', 'requests'].forEach(d => {
        DashboardState.domainState[d] = (DashboardState[d] && DashboardState[d].length > 0) ? 'STALE' : 'ERROR';
      });
    }
    setSyncStatus('FAILED');
    renderCurrentView();
  } finally {
    const isCurrentSyncOwner = (
      _dashboardActiveSyncId === syncId &&
      _dashboardLifecycleEpoch === requestLifecycleEpoch &&
      _dashboardAuthGeneration === requestAuthGeneration
    );
    if (isCurrentSyncOwner) {
      _isSyncing = false;
      _dashboardActiveSyncId = 0;
      const shouldRunResumeSync = (
        _pendingVisibilityResumeLifecycleEpoch === requestLifecycleEpoch &&
        _isDashboardInitialized &&
        _dashboardLifecycleEpoch === requestLifecycleEpoch &&
        !isDashboardDocumentHidden()
      );
      if (_pendingVisibilityResumeLifecycleEpoch === requestLifecycleEpoch) {
        _pendingVisibilityResumeLifecycleEpoch = null;
      }
      if (shouldRunResumeSync) {
        syncDashboardData();
      }
    }
  }
}


async function loadElectionTurnoutData(expectedLifecycleEpoch = null, options = {}) {
  const opts = (options && typeof options === 'object') ? options : {};
  const capturedLifecycleEpoch = (expectedLifecycleEpoch !== null && expectedLifecycleEpoch !== undefined)
    ? expectedLifecycleEpoch
    : _dashboardLifecycleEpoch;
  const requireInitialized = expectedLifecycleEpoch !== null && expectedLifecycleEpoch !== undefined;
  const isCurrentLifecycle = () => _dashboardLifecycleEpoch === capturedLifecycleEpoch && (!requireInitialized || _isDashboardInitialized);

  const slot = _staticMasterLoadState.electionTurnout;
  if (slot.status === 'LOADED') {
    if (opts.forceRender && isCurrentLifecycle()) {
      const turnoutTarget = DashboardState.selectedPin?.cityName ? DashboardState.selectedPin.cityName : (DashboardState.selectedCity || 'ALL');
      renderRightTopTurnout(turnoutTarget);
    }
    return;
  }
  if (slot.status === 'NOT_FOUND') {
    if (opts.forceRender && isCurrentLifecycle()) {
      const turnoutTarget = DashboardState.selectedPin?.cityName ? DashboardState.selectedPin.cityName : (DashboardState.selectedCity || 'ALL');
      renderRightTopTurnout(turnoutTarget);
    }
    return;
  }
  if (slot.inFlight && slot.epoch === capturedLifecycleEpoch) {
    return slot.inFlight;
  }

  slot.status = 'LOADING';
  slot.epoch = capturedLifecycleEpoch;
  let runPromise = null;
  runPromise = (async () => {
    try {
      const cfg = getStaticMasterConfig();
      const filename = cfg.electionHistoryFilename || 'election_history.json';
      const res = await fetchStaticDataFile(filename);
      if (!isCurrentLifecycle()) return;
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      if (!isCurrentLifecycle()) return;
      slot.status = 'LOADED';
      DashboardState.electionTurnout = data;
      const turnoutTarget = DashboardState.selectedPin?.cityName ? DashboardState.selectedPin.cityName : (DashboardState.selectedCity || 'ALL');
      renderRightTopTurnout(turnoutTarget);
      if (opts.isRecovery && DashboardState.activeMobileSheet === 'status' && typeof renderMobileStatusSheet === 'function') {
        renderMobileStatusSheet();
      }
    } catch (err) {
      if (!isCurrentLifecycle()) return;
      slot.status = (err && err.isDefinitiveNotFound) ? 'NOT_FOUND' : 'ERROR';
      console.warn('[Election Turnout Load Warning - fallback enabled]', err);
      DashboardState.electionTurnout = null;
      const turnoutTarget = DashboardState.selectedPin?.cityName ? DashboardState.selectedPin.cityName : (DashboardState.selectedCity || 'ALL');
      renderRightTopTurnout(turnoutTarget);
    } finally {
      if (slot.inFlight === runPromise) {
        slot.inFlight = null;
        slot.epoch = null;
        if (slot.status === 'LOADING') {
          slot.status = 'IDLE';
        }
      }
    }
  })();

  slot.inFlight = runPromise;
  return runPromise;
}

