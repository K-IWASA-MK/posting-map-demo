// Manager Dashboard — Core State, Session Storage & Shared UI Utilities

const DashboardState = {
  summary: null,
  districtId: '',
  districtCode: '',
  activePeriodId: null,
  cities: [],
  stocks: [],
  ranking: [], // 個人ランキング (Set P)
  areaRanking: [], // エリアランキング (Set P・個人情報なし)
  roster: [],
  requests: [], // 受渡要請 (getTransferRequests)
  bulletinPosts: null, // 掲示板投稿キャッシュ (getBulletinPosts)
  liveRecords: [], // Backendから取得した最新配布実績レコード (SSOT)
  distributionRecords: [], // 全域・当期履歴 (Set H・0枚含む)
  distributionRecordsCursor: null,
  distributionRecordsHasMore: false,
  distributionRecordsTruncated: false,
  distributionRecordsTotalCount: 0,
  distributionRecordsLoading: false,
  distributionRecordsError: null,
  distributionRecordsExpanded: false,
  snapshotMeta: null,
  recordsTab: 'personal', // 'personal' | 'area' | 'history'
  expandedStaffId: null,
  cityHistoryCache: {}, // cityName -> { records, totalCount, hasMore, nextCursor, fetched, loading, error, stale, snapshotMeta }
  staffHistoryCache: {}, // staffId -> { records, totalCount, hasMore, nextCursor, fetched, loading, error, stale, snapshotMeta }
  areaHistoryCache: {}, // rowId -> { records, totalCount, positiveCount, totalDistributedQty, hasMore, nextCursor, fetched, loading, error, stale }
  selectedExportMonth: '', // 帳票出力専用年月セレクタ状態（センター表示へ影響させない）
  globalPinStatus: { inProgress: [], completed: [], zeroOnlyHistoryAreas: [] },
  masterPins: [], // SSOT マスターピン（config.js で指定された CSV から動的取得）
  masterLoadStatus: 'PENDING', // 'PENDING' | 'LOADED' | 'ERROR'
  areaMapping: null, // 新旧エリア対応表（実績・ステータス継承用）
  boundariesGeoJson: null, // 国勢調査小地域境界GeoJSON（純粋地理背景）
  boundariesLayer: null, // Leaflet GeoJSON レイヤー
  electionTurnout: null, // 国政・地方選 投票率SSOTデータ (data/election_history.json)
  selectedPin: null, // 現在MAP上で選択中のピン/エリアデータ (右下エリア統計連動)
  selectedCity: 'ALL',
  selectedTownId: 'ALL',
  desktopAreaSelectorView: 'CITIES',
  mobileAreaSelectorView: 'CITIES',
  currentFocus: 'areas',
  domainState: {
    summary: 'IDLE',
    ranking: 'IDLE',
    stocks: 'IDLE',
    roster: 'IDLE',
    requests: 'IDLE'
  },
  lastSuccessfulSyncTime: null,
  syncStatus: 'SYNCED',
  activeMobileSheet: null, // 'area' | 'status' | 'pin' | 'menu' | null
  mapTheme: 'dark', // 'dark' | 'standard'
  map: null,
  markersLayer: null
};
if (typeof window !== 'undefined') {
  window.DashboardState = DashboardState;
}

const AREA_STATUS_CONFIG = {
  COMPLETED: {
    statusKey: 'COMPLETED',
    statusText: '● 実績あり',
    color: '#EA5F08',
    strokeColor: '#fb923c',
    radius: 6,
    weight: 1.5,
    opacity: 0.9,
    fillOpacity: 0.9
  },
  IN_PROGRESS: {
    statusKey: 'IN_PROGRESS',
    statusText: '● 作業中',
    color: '#00B7FF',
    strokeColor: '#0284c7',
    radius: 5.5,
    weight: 1,
    opacity: 0.9,
    fillOpacity: 0.8
  },
  UNALLOCATED: {
    statusKey: 'UNALLOCATED',
    statusText: '○ 未着手',
    color: '#22C55E',
    strokeColor: '#16a34a',
    radius: 4.5,
    weight: 1,
    opacity: 0.9,
    fillOpacity: 0.8
  },
  UNKNOWN: {
    statusKey: 'UNKNOWN',
    statusText: '？ 状態不明',
    color: '#A8B3C7',
    strokeColor: '#64748b',
    radius: 4.5,
    weight: 1,
    opacity: 0.7,
    fillOpacity: 0.5
  }
};


function getAreaStatusConfig(isCompleted, isInProgress) {
  if (isInProgress) return AREA_STATUS_CONFIG.IN_PROGRESS;
  if (isCompleted) return AREA_STATUS_CONFIG.COMPLETED;
  return AREA_STATUS_CONFIG.UNALLOCATED;
}

let _dashboardAuthGeneration = 0;

function normalizeDistrictIdentifier(value) {
  if (typeof value !== 'string') return '';
  return value.trim().toUpperCase();
}

function getCanonicalDistrictId() {
  const raw = (typeof window !== 'undefined' && window.PMS_CLIENT_CONFIG && window.PMS_CLIENT_CONFIG.districtId) || '';
  return normalizeDistrictIdentifier(raw);
}

function getResolvedDistrictCode() {
  return getCanonicalDistrictId();
}

function getLegacyHostDistrictCandidate() {
  if (typeof window !== 'undefined' && window.location && window.location.hostname) {
    const host = window.location.hostname.toLowerCase();
    if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.includes(':')) {
      return '';
    }
    const parts = host.split('.');
    if (parts.length >= 2 && parts[0] && parts[0] !== 'www' && parts[0] !== 'localhost' && !/^\d+$/.test(parts[0])) {
      return parts[0].toUpperCase();
    }
  }
  return '';
}

// ─── Dashboard サーバーサイドセッション管理 (SEC-001) ───────────
const DASHBOARD_SESSION_KEY_PREFIX = 'pm_dash_session_';

function getDashboardSessionToken(districtCode) {
  const canonicalCode = getCanonicalDistrictId();
  if (!canonicalCode) return '';
  const requestedCode = normalizeDistrictIdentifier(districtCode);
  if (requestedCode && requestedCode !== canonicalCode) return '';
  const key = DASHBOARD_SESSION_KEY_PREFIX + canonicalCode;
  try {
    return sessionStorage.getItem(key) || localStorage.getItem(key) || '';
  } catch (e) {
    return '';
  }
}

function setDashboardSessionToken(districtCode, token) {
  const canonicalCode = getCanonicalDistrictId();
  const cleanToken = typeof token === 'string' ? token.trim() : '';
  if (!canonicalCode || !cleanToken) return false;
  const requestedCode = normalizeDistrictIdentifier(districtCode);
  if (requestedCode && requestedCode !== canonicalCode) return false;
  const key = DASHBOARD_SESSION_KEY_PREFIX + canonicalCode;
  try {
    sessionStorage.setItem(key, cleanToken);
    localStorage.setItem(key, cleanToken);
    return true;
  } catch (e) {
    return false;
  }
}

function clearDashboardSessionToken(districtCode, options = {}) {
  const opts = (options && typeof options === 'object') ? options : {};
  const canonicalCode = getCanonicalDistrictId() || normalizeDistrictIdentifier(districtCode);
  const matchingToken = typeof opts.matchingToken === 'string' ? opts.matchingToken.trim() : '';
  const onlyIfMatchingToken = opts.onlyIfMatchingToken === true && Boolean(matchingToken);
  const legacyNames = Array.isArray(opts.legacyDistrictNames) ? opts.legacyDistrictNames : [];

  const readStoredTokens = (codeCandidate) => {
    const found = [];
    if (!codeCandidate) return found;
    const key = DASHBOARD_SESSION_KEY_PREFIX + codeCandidate;
    try {
      const sVal = sessionStorage.getItem(key);
      if (sVal) found.push(sVal.trim());
    } catch (e) {}
    try {
      const lVal = localStorage.getItem(key);
      if (lVal) found.push(lVal.trim());
    } catch (e) {}
    return found;
  };

  const hasMatchingStoredToken = (codeCandidate) => {
    if (!matchingToken || !codeCandidate) return false;
    return readStoredTokens(codeCandidate).includes(matchingToken);
  };

  if (onlyIfMatchingToken && canonicalCode) {
    const currentTokens = readStoredTokens(canonicalCode);
    if (currentTokens.length > 0 && !currentTokens.includes(matchingToken)) {
      return;
    }
  }

  const codesToClear = new Set();
  if (canonicalCode) {
    codesToClear.add(canonicalCode);
    const rawCfgId = (typeof window !== 'undefined' && window.PMS_CLIENT_CONFIG && typeof window.PMS_CLIENT_CONFIG.districtId === 'string')
      ? window.PMS_CLIENT_CONFIG.districtId.trim()
      : '';
    if (rawCfgId && rawCfgId !== canonicalCode && rawCfgId.toUpperCase() === canonicalCode) {
      codesToClear.add(rawCfgId);
    }
  }
  legacyNames.forEach((rawName) => {
    if (typeof rawName !== 'string') return;
    const trimmed = rawName.trim();
    if (!trimmed) return;
    codesToClear.add(trimmed);
    const upper = trimmed.toUpperCase();
    if (upper) codesToClear.add(upper);
  });

  let lastDistrict = '';
  try {
    lastDistrict = localStorage.getItem('pm_last_district') || '';
  } catch (e) {}

  const hostCandidate = getLegacyHostDistrictCandidate();
  if (hostCandidate) {
    const hostTokens = readStoredTokens(hostCandidate);
    const hostMatchesToken = hasMatchingStoredToken(hostCandidate);
    const hostMatchesLast = Boolean(lastDistrict && (lastDistrict === hostCandidate || lastDistrict.toUpperCase() === hostCandidate));
    let hostAuthOnly = false;
    try {
      hostAuthOnly = localStorage.getItem('pm_auth_' + hostCandidate) === 'true' && (hostTokens.length === 0 || hostMatchesToken);
    } catch (e) {}
    if (hostMatchesToken || hostMatchesLast || hostAuthOnly) {
      codesToClear.add(hostCandidate);
    }
  }

  let shouldClearLastDistrict = false;
  if (lastDistrict) {
    const lastUpper = lastDistrict.trim().toUpperCase();
    const lastMatchesToken = hasMatchingStoredToken(lastDistrict);
    if (
      (canonicalCode && lastUpper === canonicalCode) ||
      codesToClear.has(lastDistrict) ||
      codesToClear.has(lastUpper) ||
      lastMatchesToken
    ) {
      codesToClear.add(lastDistrict);
      shouldClearLastDistrict = true;
    }
  }

  codesToClear.forEach((code) => {
    const key = DASHBOARD_SESSION_KEY_PREFIX + code;
    try { sessionStorage.removeItem(key); } catch (e) {}
    try { localStorage.removeItem(key); } catch (e) {}
    try { localStorage.removeItem('pm_auth_' + code); } catch (e) {}
  });

  if (shouldClearLastDistrict) {
    try { localStorage.removeItem('pm_last_district'); } catch (e) {}
  }
}


function resetManagerViewportScroll() {
  if (typeof window !== 'undefined' && typeof window.scrollTo === 'function') {
    try { window.scrollTo(0, 0); } catch (e) {}
  }
  if (typeof document !== 'undefined') {
    if (document.documentElement && typeof document.documentElement.scrollTop === 'number') {
      try { document.documentElement.scrollTop = 0; } catch (e) {}
    }
    if (document.body && typeof document.body.scrollTop === 'number') {
      try { document.body.scrollTop = 0; } catch (e) {}
    }
  }
}

function syncDashViewAttribute(viewName) {
  const resolved = viewName || 'areas';
  if (typeof document !== 'undefined') {
    if (document.documentElement && typeof document.documentElement.setAttribute === 'function') {
      document.documentElement.setAttribute('data-dash-view', resolved);
    }
    if (document.body && typeof document.body.setAttribute === 'function') {
      document.body.setAttribute('data-dash-view', resolved);
    }
  }
}


function getHistoryRecordKey(rec) {
  if (!rec || typeof rec !== 'object') return '';
  const direct = String(rec.activityId || rec.recordId || '').trim();
  if (direct) return direct;
  return `${rec.rowId ?? ''}_${rec.occurredAt || rec.time || ''}_${rec.staffId || ''}_${rec.distributedQty ?? rec.count ?? ''}`;
}

function mergeUniqueHistoryRecords(headList, tailList) {
  const seen = new Set();
  const merged = [];
  const pushUnique = (list) => {
    if (!Array.isArray(list)) return;
    for (let i = 0; i < list.length; i++) {
      const rec = list[i];
      if (!rec) continue;
      const key = getHistoryRecordKey(rec);
      if (key) {
        if (seen.has(key)) continue;
        seen.add(key);
      }
      merged.push(rec);
    }
  };
  pushUnique(headList);
  pushUnique(tailList);
  return merged;
}


const _renderFingerprints = Object.create(null);

function clearRenderFingerprints() {
  Object.keys(_renderFingerprints).forEach((slotKey) => {
    delete _renderFingerprints[slotKey];
  });
}

function resetAuthenticatedDashboardData() {
  // 1. 認証済みStateを正規の初期値へ戻す（静的マスター・地図背景・ユーザー設定は維持）
  const canonicalId = getCanonicalDistrictId();
  DashboardState.districtId = canonicalId;
  DashboardState.districtCode = canonicalId;
  DashboardState.summary = null;
  DashboardState.activePeriodId = null;
  DashboardState.stocks = [];
  DashboardState.ranking = [];
  DashboardState.areaRanking = [];
  DashboardState.roster = [];
  DashboardState.requests = [];
  DashboardState.bulletinPosts = null;
  DashboardState.currentMailTemplates = [];
  DashboardState.selectedMailTabIndex = 0;
  DashboardState.selectedExportMonth = '';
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
  DashboardState.recordsTab = 'personal';
  DashboardState.expandedStaffId = null;
  DashboardState.cityHistoryCache = {};
  DashboardState.staffHistoryCache = {};
  DashboardState.areaHistoryCache = {};
  DashboardState.globalPinStatus = { inProgress: [], completed: [], zeroOnlyHistoryAreas: [] };
  DashboardState.selectedPin = null;
  DashboardState.selectedCity = 'ALL';
  DashboardState.selectedTownId = 'ALL';
  DashboardState.desktopAreaSelectorView = 'CITIES';
  DashboardState.mobileAreaSelectorView = 'CITIES';
  DashboardState.currentFocus = 'areas';
  DashboardState.domainState = {
    summary: 'IDLE',
    ranking: 'IDLE',
    stocks: 'IDLE',
    roster: 'IDLE',
    requests: 'IDLE'
  };
  DashboardState.lastSuccessfulSyncTime = null;
  DashboardState.syncStatus = 'SYNCED';
  DashboardState.activeMobileSheet = null;

  // 2. 各モジュールの認証済みキャッシュ・比較状態・チャート・LIVEティッカー・マーカー解放
  clearRenderFingerprints();
  if (typeof resetRankingComparisonState === 'function') {
    resetRankingComparisonState();
  }
  if (typeof resetBulletinCache === 'function') {
    resetBulletinCache();
  }
  if (typeof clearAuthenticatedMapOverlayAndMarkers === 'function') {
    clearAuthenticatedMapOverlayAndMarkers();
  }
  if (typeof resetPcLiveTickerState === 'function') {
    resetPcLiveTickerState(null);
  }
  if (typeof window !== 'undefined' && window.PcDashboardCharts && typeof window.PcDashboardCharts.disposeAll === 'function') {
    try { window.PcDashboardCharts.disposeAll(); } catch (e) {}
  }

  // 3. 認証済みDOM領域のみを正規初期値へ戻す（イベント登録済みの永続DOM骨格は破壊しない）
  if (typeof document === 'undefined' || typeof document.getElementById !== 'function') return;

  const setTextSafe = (id, text) => {
    const el = document.getElementById(id);
    if (el) el.textContent = text;
  };
  const clearHtmlSafe = (id) => {
    const el = document.getElementById(id);
    if (el) el.innerHTML = '';
  };

  [
    'main-stage-records-content',
    'main-stage-stocks-content',
    'main-stage-roster-content',
    'main-stage-requests-content',
    'main-stage-mail-content',
    'main-stage-bulletin-content',
    'main-stage-mobile-content',
    'right-slot-bottom',
    'mobile-status-sheet-body',
    'mobile-pin-sheet-body',
    'pc-records-donut-legend'
  ].forEach(clearHtmlSafe);

  const liveFeedEl = document.getElementById('live-feed-container');
  if (liveFeedEl) {
    liveFeedEl.innerHTML = '<div class="text-[11px] text-textSub/60">配布実績データを読み込み中...</div>';
  }

  const exportMonthSel = document.getElementById('records-export-month-select');
  if (exportMonthSel) {
    exportMonthSel.innerHTML = '<option value="">当期累計</option>';
    exportMonthSel.value = '';
  }

  [
    'fact-done-areas', 'fact-total-areas', 'fact-unallocated-areas', 'fact-inprogress-areas', 'fact-completed-areas',
    'fact-total-records', 'fact-distribution-count', 'fact-total-stocks', 'fact-total-roster',
    'mobile-fact-done-areas', 'mobile-fact-total-areas', 'mobile-fact-unallocated-areas', 'mobile-fact-inprogress-areas', 'mobile-fact-completed-areas',
    'mobile-fact-total-records', 'mobile-fact-distribution-count', 'mobile-fact-total-stocks', 'mobile-fact-total-roster',
    'pc-donut-legend-active', 'pc-donut-legend-inprogress', 'pc-donut-legend-untouched',
    'pc-kpi-qty-meta', 'pc-kpi-count-meta'
  ].forEach((id) => setTextSafe(id, '--'));

  setTextSafe('fact-progress-badge', '--%');
  setTextSafe('mobile-fact-progress-badge', '--%');
  setTextSafe('map-district-label', '全域');
  setTextSafe('pc-donut-city-badge', '全域');
  setTextSafe('pc-records-donut-scope-badge', '全域');
  setTextSafe('pc-areas-daily-scope-badge', '読み込み中...');
  setTextSafe('pc-records-combo-scope-badge', '読み込み中...');
  setTextSafe('sync-clock', '--:--:--');
  setTextSafe('mobile-sync-clock', '--:--');
  setTextSafe('live-status-text', '現場データ同期');
  setTextSafe('mobile-sync-state-label', '同期正常');

  ['fact-bar-active', 'fact-bar-inprogress', 'mobile-fact-bar-active', 'mobile-fact-bar-inprogress'].forEach((id) => {
    const el = document.getElementById(id);
    if (el && el.style) el.style.width = '0%';
  });

  ['fact-total-records', 'mobile-fact-total-records', 'fact-distribution-count', 'mobile-fact-distribution-count'].forEach((id) => {
    const el = document.getElementById(id);
    if (el && typeof el.removeAttribute === 'function') el.removeAttribute('title');
  });

  [
    'pc-areas-daily-trend-overlay',
    'pc-records-combo-overlay',
    'pc-records-area-donut-overlay',
    'pc-area-progress-donut-overlay'
  ].forEach((id) => {
    const el = document.getElementById(id);
    if (el) {
      el.textContent = '';
      if (el.classList) el.classList.add('hidden');
    }
  });
}

function shouldSkipRender(slotKey, containerEl, fingerprint) {
  if (!containerEl) return true;
  const currentHtml = typeof containerEl.innerHTML === 'string' ? containerEl.innerHTML.trim() : '';
  if (!currentHtml) {
    _renderFingerprints[slotKey] = fingerprint;
    return false;
  }
  if (_renderFingerprints[slotKey] === fingerprint) {
    return true;
  }
  _renderFingerprints[slotKey] = fingerprint;
  return false;
}

function preserveScrollAndRender(containerEl, renderFn) {
  const prevScrollTop = (containerEl && typeof containerEl.scrollTop === 'number') ? containerEl.scrollTop : 0;
  renderFn();
  if (containerEl && typeof containerEl.scrollTop === 'number' && prevScrollTop > 0) {
    containerEl.scrollTop = prevScrollTop;
  }
}

function setKpiTextWithFeedback(el, newText) {
  if (!el) return;
  const next = String(newText);
  const prev = el.textContent;
  if (prev === next) return;
  el.textContent = next;
  if (prev && prev !== '--' && prev !== 'ERR' && el.classList && typeof el.classList.add === 'function') {
    el.classList.remove('pm-kpi-updated');
    if (typeof el.offsetWidth === 'number') void el.offsetWidth;
    el.classList.add('pm-kpi-updated');
  }
}


function normalizeStatNumber(val) {
  if (val === null || val === undefined || val === '') return null;
  const num = Number(val);
  return Number.isFinite(num) ? num : null;
}


function formatManagerOccurredAtJst(isoStr) {
  if (!isoStr) return '--';
  const raw = String(isoStr).trim();
  const ms = Date.parse(raw);
  if (Number.isNaN(ms)) return raw.slice(5, 16).replace('-', '/').replace('T', ' ');
  const jst = new Date(ms + 9 * 60 * 60 * 1000);
  const mm = String(jst.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(jst.getUTCDate()).padStart(2, '0');
  const hh = String(jst.getUTCHours()).padStart(2, '0');
  const mi = String(jst.getUTCMinutes()).padStart(2, '0');
  return `${mm}/${dd} ${hh}:${mi}`;
}


function renderDomainStateBanner(domainKey) {
  const state = DashboardState.domainState ? DashboardState.domainState[domainKey] : 'SUCCESS';
  if (state === 'STALE') {
    return `
      <div class="mb-2 px-3 py-1.5 rounded-lg bg-statusYellow/10 border border-statusYellow/30 text-statusYellow text-xs flex items-center justify-between">
        <div class="flex items-center gap-1.5">
          <svg class="pm-icon pm-icon--sm flex-shrink-0" aria-hidden="true"><use href="../shared/ui/icons.svg#pm-alert"></use></svg>
          <span>最新データの取得に失敗したため、前回データを表示しています</span>
        </div>
      </div>
    `;
  }
  return '';
}


function renderSkeletonList(messageText) {
  return `
    <div class="pm-empty-state text-xs gap-3 py-6">
      <div class="w-full max-w-md space-y-2.5 px-2" aria-hidden="true">
        <div class="pm-v2-skel h-10 w-full"></div>
        <div class="pm-v2-skel h-12 w-full"></div>
        <div class="pm-v2-skel h-12 w-5/6"></div>
      </div>
      <span class="text-textSub font-medium">${escapeHtml(messageText)}</span>
    </div>
  `;
}


function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

function setSyncStatus(status) {
  const dot = document.getElementById('live-dot');
  const text = document.getElementById('live-status-text');
  const clock = document.getElementById('sync-clock');

  const mDot = document.getElementById('mobile-live-dot');
  const mClock = document.getElementById('mobile-sync-clock');
  const mStateDot = document.getElementById('mobile-sync-state-dot');
  const mStateLabel = document.getElementById('mobile-sync-state-label');

  const isSuccess = status === 'SYNCED' || status === true;
  const isPartial = status === 'PARTIAL';
  DashboardState.syncStatus = isSuccess ? 'SYNCED' : (isPartial ? 'PARTIAL' : 'FAILED');

  if (dot) dot.className = isSuccess ? 'w-2 h-2 rounded-full bg-statusGreen' : 'w-2 h-2 rounded-full bg-statusYellow';
  if (mDot) mDot.className = isSuccess ? 'w-2 h-2 rounded-full bg-statusGreen flex-shrink-0' : 'w-2 h-2 rounded-full bg-statusYellow flex-shrink-0';
  if (mStateDot) mStateDot.className = isSuccess ? 'w-1.5 h-1.5 rounded-full bg-statusGreen' : 'w-1.5 h-1.5 rounded-full bg-statusYellow';

  if (text) {
    if (isSuccess) text.textContent = '現場データ同期';
    else if (isPartial) text.textContent = '一部データ遅延';
    else text.textContent = '再接続待機中';
  }
  if (mStateLabel) {
    if (isSuccess) mStateLabel.textContent = '同期正常';
    else if (isPartial) mStateLabel.textContent = '一部データ遅延';
    else mStateLabel.textContent = '再接続待機中';
  }

  if (isSuccess) {
    const now = new Date();
    DashboardState.lastSuccessfulSyncTime = now;
    const timeStr = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}:${String(now.getSeconds()).padStart(2, '0')}`;
    const shortTimeStr = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;

    if (clock) clock.textContent = timeStr;
    if (mClock) mClock.textContent = shortTimeStr;
  } else {
    // 部分取得失敗(PARTIAL)または同期失敗(FAILED): 最終成功時刻を保持し、未成功なら「未同期」と表示
    if (DashboardState.lastSuccessfulSyncTime) {
      const last = DashboardState.lastSuccessfulSyncTime;
      const timeStr = `${String(last.getHours()).padStart(2, '0')}:${String(last.getMinutes()).padStart(2, '0')}:${String(last.getSeconds()).padStart(2, '0')}`;
      const shortTimeStr = `${String(last.getHours()).padStart(2, '0')}:${String(last.getMinutes()).padStart(2, '0')}`;
      if (clock) clock.textContent = timeStr;
      if (mClock) mClock.textContent = shortTimeStr;
    } else {
      if (clock) clock.textContent = '未同期';
      if (mClock) mClock.textContent = '未同期';
    }
  }

  if (DashboardState.activeMobileSheet === 'status') {
    renderMobileStatusSheet();
  }
}

