// Manager Dashboard — Distribution Records Tabs, Ranking & Export Period Selector

function parseJstYearMonthFromAny(raw) {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (/^\d{4}-(0[1-9]|1[0-2])$/.test(trimmed)) return trimmed;
  const ymd = trimmed.match(/^(\d{4})[\/-](\d{2})[\/-]\d{2}$/);
  if (ymd) {
    const mm = Number(ymd[2]);
    if (mm >= 1 && mm <= 12) return `${ymd[1]}-${ymd[2]}`;
  }
  const ms = Date.parse(trimmed);
  if (!Number.isFinite(ms)) return null;
  const jst = new Date(ms + 9 * 60 * 60 * 1000);
  const yyyy = String(jst.getUTCFullYear()).padStart(4, '0');
  const mm = String(jst.getUTCMonth() + 1).padStart(2, '0');
  return `${yyyy}-${mm}`;
}

function buildContractYearMonthOptions(summary) {
  const s = summary || {};
  const isContractFixed =
    s.periodPolicy === 'CONTRACT_FIXED' || s.productMode === 'MUNICIPAL_ELECTION';
  const defaultLabel = isContractFixed ? '契約期間累計' : '当期累計';
  const options = [{ value: '', label: defaultLabel }];

  const startYm = parseJstYearMonthFromAny(s.contractStartAt || s.contractStartDate);
  const endYm = parseJstYearMonthFromAny(s.contractEndAt || s.contractEndDate);
  if (!startYm || !endYm || startYm > endYm) {
    return options;
  }

  const nowJstYm = (() => {
    const jst = new Date(Date.now() + 9 * 60 * 60 * 1000);
    return `${String(jst.getUTCFullYear()).padStart(4, '0')}-${String(jst.getUTCMonth() + 1).padStart(2, '0')}`;
  })();
  const currentYm =
    parseJstYearMonthFromAny(s.currentYearMonth) ||
    (!isContractFixed ? parseJstYearMonthFromAny(s.activePeriodId) : null) ||
    nowJstYm;
  const maxYm = currentYm < endYm ? currentYm : endYm;
  if (maxYm < startYm) {
    return options;
  }

  let minYm = startYm;
  if (!isContractFixed) {
    const maxY = Number(maxYm.slice(0, 4));
    const maxM = Number(maxYm.slice(5, 7));
    if (Number.isFinite(maxY) && Number.isFinite(maxM) && maxY > 1) {
      const prevYm = maxM === 1
        ? `${String(maxY - 1).padStart(4, '0')}-12`
        : `${String(maxY).padStart(4, '0')}-${String(maxM - 1).padStart(2, '0')}`;
      if (prevYm > minYm) {
        minYm = prevYm;
      }
    }
  }

  const months = [];
  let cursor = minYm;
  while (cursor <= maxYm) {
    months.push(cursor);
    const y = Number(cursor.slice(0, 4));
    const m = Number(cursor.slice(5, 7));
    if (!Number.isFinite(y) || y > 9999) break;
    cursor = m === 12
      ? `${String(y + 1).padStart(4, '0')}-01`
      : `${String(y).padStart(4, '0')}-${String(m + 1).padStart(2, '0')}`;
  }
  months.reverse();
  months.forEach(ym => {
    options.push({ value: ym, label: ym });
  });
  return options;
}

function populateExportMonthSelector() {
  if (typeof document === 'undefined' || typeof document.getElementById !== 'function') return;
  const selectEl = document.getElementById('records-export-month-select');
  if (!selectEl) return;

  const opts = buildContractYearMonthOptions(DashboardState.summary);
  const validValues = new Set(opts.map(o => o.value));
  const currentSelected = validValues.has(DashboardState.selectedExportMonth || '')
    ? (DashboardState.selectedExportMonth || '')
    : '';
  DashboardState.selectedExportMonth = currentSelected;

  selectEl.innerHTML = opts
    .map(o => `<option value="${escapeHtml(o.value)}"${o.value === currentSelected ? ' selected' : ''}>${escapeHtml(o.label)}</option>`)
    .join('');
  selectEl.value = currentSelected;
}

function onExportMonthChanged(value) {
  const normalized = typeof value === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(value.trim())
    ? value.trim()
    : '';
  DashboardState.selectedExportMonth = normalized;
}

function setRecordsTab(tab) {
  const valid = ['personal', 'area', 'history'];
  DashboardState.recordsTab = valid.includes(tab) ? tab : 'personal';
  renderMainStageRecords(DashboardState.ranking);
}

function toggleExpandedStaffHistory(staffId) {
  const nextId = DashboardState.expandedStaffId === staffId ? null : staffId;
  DashboardState.expandedStaffId = nextId;
  if (nextId && typeof callApiPost === 'function') {
    const existing = DashboardState.staffHistoryCache && DashboardState.staffHistoryCache[nextId];
    if (!existing || (existing.stale && !existing.loading)) {
      fetchStaffDistributionHistory(nextId, { forceRefresh: Boolean(existing && existing.stale) });
    }
  }
  renderMainStageRecords(DashboardState.ranking);
}

async function loadMoreDistributionRecords({ retry = false } = {}) {
  if (DashboardState.distributionRecordsLoading) return;
  if (!retry && !DashboardState.distributionRecordsHasMore) return;
  if (typeof callApiPost !== 'function') return;

  const reqEpoch = _syncSessionEpoch;
  const reqLifecycleEpoch = (typeof _dashboardLifecycleEpoch === 'number' ? _dashboardLifecycleEpoch : 0);
  const reqAuthGen = (typeof _dashboardAuthGeneration === 'number' ? _dashboardAuthGeneration : 0);
  const isSameSession = () => (
    reqEpoch === _syncSessionEpoch &&
    (typeof _dashboardLifecycleEpoch !== 'number' || _dashboardLifecycleEpoch === reqLifecycleEpoch) &&
    (typeof _dashboardAuthGeneration !== 'number' || _dashboardAuthGeneration === reqAuthGen)
  );
  DashboardState.distributionRecordsLoading = true;
  DashboardState.distributionRecordsError = null;
  renderMainStageRecords(DashboardState.ranking);
  if (DashboardState.activeMobileSheet === 'status') {
    renderMobileStatusSheet();
  }

  const isCursorResetCode = (code) =>
    code === 'CURSOR_EXPIRED' ||
    code === 'CURSOR_SNAPSHOT_DRIFT' ||
    code === 'CURSOR_PERIOD_MISMATCH' ||
    code === 'INVALID_CURSOR';

  try {
    const existing = Array.isArray(DashboardState.distributionRecords) ? DashboardState.distributionRecords : [];
    const isInitialFromTruncated = !DashboardState.distributionRecordsCursor;
    const firstPayload = isInitialFromTruncated
      ? { limit: 200 }
      : { limit: 200, cursor: DashboardState.distributionRecordsCursor };

    let res;
    try {
      res = await callApiPost('getDistributionRecords', firstPayload);
    } catch (err) {
      if (!isSameSession()) return;
      if (!isInitialFromTruncated && isCursorResetCode(err && err.code)) {
        // 無効・期限切れカーソルから安全に先頭再取得
        res = await callApiPost('getDistributionRecords', { limit: 200 });
        if (!isSameSession()) return;
        DashboardState.distributionRecordsCursor = null;
      } else {
        throw err;
      }
    }

    if (!isSameSession()) return;
    if (!res || res.success !== true || !Array.isArray(res.records)) {
      const failErr = new Error((res && res.message) || '配布履歴の取得に失敗しました');
      failErr.code = (res && res.code) || 'HISTORY_FETCH_FAILED';
      throw failErr;
    }

    let currentRecords;
    const wasReset = !DashboardState.distributionRecordsCursor;
    if (isInitialFromTruncated || wasReset) {
      // 切り詰めスナップショットまたは再取得から正規ページネーションへ移行
      currentRecords = mergeUniqueHistoryRecords(res.records, []);
      let activeRes = res;
      const existingKeys = new Set(existing.map(getHistoryRecordKey).filter(Boolean));
      const hasNewOlderItems = currentRecords.some(r => !existingKeys.has(getHistoryRecordKey(r)));
      if (
        activeRes.hasMore &&
        activeRes.nextCursor &&
        (!hasNewOlderItems || currentRecords.length <= existing.length)
      ) {
        const page2Res = await callApiPost('getDistributionRecords', { limit: 200, cursor: activeRes.nextCursor });
        if (!isSameSession()) return;
        if (page2Res && page2Res.success && Array.isArray(page2Res.records)) {
          currentRecords = mergeUniqueHistoryRecords(currentRecords, page2Res.records);
          activeRes = page2Res;
        }
      }
      // 同期中に先頭へ到着していた新着レコードも欠落させず維持
      if (!isInitialFromTruncated && wasReset) {
        currentRecords = mergeUniqueHistoryRecords(currentRecords, existing);
      }
      res = activeRes;
    } else {
      currentRecords = mergeUniqueHistoryRecords(existing, res.records);
    }

    if (!isSameSession()) return;
    DashboardState.distributionRecords = currentRecords;
    DashboardState.distributionRecordsExpanded = true;
    DashboardState.distributionRecordsCursor = res.nextCursor || null;
    DashboardState.distributionRecordsHasMore = Boolean(res.hasMore && res.nextCursor);
    DashboardState.distributionRecordsTruncated = DashboardState.distributionRecordsHasMore;
    DashboardState.distributionRecordsError = null;
    if (res.snapshotMeta) DashboardState.snapshotMeta = res.snapshotMeta;
    const metaTotal = res.snapshotMeta?.expectedTotalCount ?? res.snapshotMeta?.totalCount ?? res.totalCount;
    if (typeof metaTotal === 'number') {
      DashboardState.distributionRecordsTotalCount = Math.max(metaTotal, currentRecords.length);
    }
  } catch (err) {
    if (!isSameSession()) return;
    console.warn('[loadMoreDistributionRecords Error]', err);
    DashboardState.distributionRecordsError = (err && err.message) || '履歴の取得に失敗しました';
  } finally {
    if (isSameSession()) {
      DashboardState.distributionRecordsLoading = false;
      renderMainStageRecords(DashboardState.ranking);
      if (DashboardState.activeMobileSheet === 'status') {
        renderMobileStatusSheet();
      }
    }
  }
}

function retryDistributionRecords() {
  return loadMoreDistributionRecords({ retry: true });
}

async function fetchCityDistributionHistory(cityName, { loadMore = false, forceRefresh = false } = {}) {
  if (!cityName || cityName === 'ALL' || typeof callApiPost !== 'function') return;
  if (!DashboardState.cityHistoryCache) DashboardState.cityHistoryCache = {};
  const existing = DashboardState.cityHistoryCache[cityName];
  if (!loadMore && !forceRefresh && existing && (existing.loading || (existing.fetched && !existing.stale && !existing.error))) return;
  if (loadMore && (!existing || !existing.hasMore || !existing.nextCursor || existing.loading)) return;

  const reqEpoch = _syncSessionEpoch;
  const reqLifecycleEpoch = (typeof _dashboardLifecycleEpoch === 'number' ? _dashboardLifecycleEpoch : 0);
  const reqAuthGen = (typeof _dashboardAuthGeneration === 'number' ? _dashboardAuthGeneration : 0);
  const isSameSession = () => (
    reqEpoch === _syncSessionEpoch &&
    (typeof _dashboardLifecycleEpoch !== 'number' || _dashboardLifecycleEpoch === reqLifecycleEpoch) &&
    (typeof _dashboardAuthGeneration !== 'number' || _dashboardAuthGeneration === reqAuthGen)
  );
  const preservePrev = (loadMore || forceRefresh) && existing && Array.isArray(existing.records);
  const entry = preservePrev
    ? { ...existing, loading: true, error: null, stale: false }
    : { records: [], totalCount: 0, hasMore: false, nextCursor: null, fetched: false, loading: true, error: null, stale: false, snapshotMeta: null };
  DashboardState.cityHistoryCache[cityName] = entry;
  renderMainStageRecords(DashboardState.ranking);

  const isCursorResetCode = (code) =>
    code === 'CURSOR_EXPIRED' ||
    code === 'CURSOR_SNAPSHOT_DRIFT' ||
    code === 'CURSOR_PERIOD_MISMATCH' ||
    code === 'INVALID_CURSOR';

  try {
    const payload = { cityName, limit: 200 };
    if (loadMore && existing.nextCursor) payload.cursor = existing.nextCursor;
    let res;
    let resetFromHead = false;
    try {
      res = await callApiPost('getDistributionRecords', payload);
    } catch (err) {
      if (!isSameSession()) return;
      if (loadMore && isCursorResetCode(err && err.code)) {
        res = await callApiPost('getDistributionRecords', { cityName, limit: 200 });
        if (!isSameSession()) return;
        resetFromHead = true;
      } else {
        throw err;
      }
    }
    if (!isSameSession()) return;
    if (!res || res.success !== true || !Array.isArray(res.records)) {
      throw new Error((res && res.message) || '自治体別履歴の取得に失敗しました');
    }

    let mergedRecords;
    let nextCursor = res.nextCursor || null;
    let hasMore = Boolean(res.hasMore && res.nextCursor);
    let snapshotMeta = res.snapshotMeta || null;
    if (loadMore && !resetFromHead) {
      mergedRecords = mergeUniqueHistoryRecords(existing.records, res.records);
    } else if (forceRefresh && existing && existing.records.length > res.records.length) {
      mergedRecords = mergeUniqueHistoryRecords(res.records, existing.records);
      nextCursor = existing.nextCursor;
      hasMore = Boolean(existing.hasMore && existing.nextCursor);
      snapshotMeta = existing.snapshotMeta || snapshotMeta;
    } else {
      mergedRecords = res.records.slice();
    }

    const metaTotal = res.snapshotMeta?.expectedTotalCount ?? res.snapshotMeta?.totalCount ?? res.totalCount;
    DashboardState.cityHistoryCache[cityName] = {
      records: mergedRecords,
      totalCount: typeof metaTotal === 'number' ? Math.max(metaTotal, mergedRecords.length) : mergedRecords.length,
      hasMore,
      nextCursor,
      fetched: true,
      loading: false,
      error: null,
      stale: false,
      snapshotMeta
    };
  } catch (err) {
    if (!isSameSession()) return;
    DashboardState.cityHistoryCache[cityName] = {
      ...entry,
      fetched: Boolean(existing && existing.fetched),
      loading: false,
      error: (err && err.message) || '自治体別履歴の取得に失敗しました',
      stale: false
    };
  } finally {
    if (isSameSession()) {
      renderMainStageRecords(DashboardState.ranking);
    }
  }
}

function loadMoreCityHistory(cityName) {
  return fetchCityDistributionHistory(cityName, { loadMore: true });
}

function retryCityHistory(cityName) {
  const existing = DashboardState.cityHistoryCache && DashboardState.cityHistoryCache[cityName];
  const shouldLoadMore = Boolean(existing && existing.fetched && existing.hasMore && existing.nextCursor && existing.records.length > 0);
  if (existing) existing.error = null;
  return fetchCityDistributionHistory(cityName, { loadMore: shouldLoadMore, forceRefresh: !shouldLoadMore });
}

async function fetchStaffDistributionHistory(staffId, { loadMore = false, forceRefresh = false } = {}) {
  if (!staffId || typeof callApiPost !== 'function') return;
  if (!DashboardState.staffHistoryCache) DashboardState.staffHistoryCache = {};
  const existing = DashboardState.staffHistoryCache[staffId];
  if (!loadMore && !forceRefresh && existing && (existing.loading || (existing.fetched && !existing.stale && !existing.error))) return;
  if (loadMore && (!existing || !existing.hasMore || !existing.nextCursor || existing.loading)) return;

  const reqEpoch = _syncSessionEpoch;
  const reqLifecycleEpoch = (typeof _dashboardLifecycleEpoch === 'number' ? _dashboardLifecycleEpoch : 0);
  const reqAuthGen = (typeof _dashboardAuthGeneration === 'number' ? _dashboardAuthGeneration : 0);
  const isSameSession = () => (
    reqEpoch === _syncSessionEpoch &&
    (typeof _dashboardLifecycleEpoch !== 'number' || _dashboardLifecycleEpoch === reqLifecycleEpoch) &&
    (typeof _dashboardAuthGeneration !== 'number' || _dashboardAuthGeneration === reqAuthGen)
  );
  const preservePrev = (loadMore || forceRefresh) && existing && Array.isArray(existing.records);
  const entry = preservePrev
    ? { ...existing, loading: true, error: null, stale: false }
    : { records: [], totalCount: 0, hasMore: false, nextCursor: null, fetched: false, loading: true, error: null, stale: false, snapshotMeta: null };
  DashboardState.staffHistoryCache[staffId] = entry;
  renderMainStageRecords(DashboardState.ranking);

  const isCursorResetCode = (code) =>
    code === 'CURSOR_EXPIRED' ||
    code === 'CURSOR_SNAPSHOT_DRIFT' ||
    code === 'CURSOR_PERIOD_MISMATCH' ||
    code === 'INVALID_CURSOR';

  try {
    const payload = { staffId, limit: 200 };
    if (loadMore && existing.nextCursor) payload.cursor = existing.nextCursor;
    let res;
    let resetFromHead = false;
    try {
      res = await callApiPost('getDistributionRecords', payload);
    } catch (err) {
      if (!isSameSession()) return;
      if (loadMore && isCursorResetCode(err && err.code)) {
        res = await callApiPost('getDistributionRecords', { staffId, limit: 200 });
        if (!isSameSession()) return;
        resetFromHead = true;
      } else {
        throw err;
      }
    }
    if (!isSameSession()) return;
    if (!res || res.success !== true || !Array.isArray(res.records)) {
      throw new Error((res && res.message) || '個人履歴の取得に失敗しました');
    }

    let mergedRecords;
    let nextCursor = res.nextCursor || null;
    let hasMore = Boolean(res.hasMore && res.nextCursor);
    let snapshotMeta = res.snapshotMeta || null;
    if (loadMore && !resetFromHead) {
      mergedRecords = mergeUniqueHistoryRecords(existing.records, res.records);
    } else if (forceRefresh && existing && existing.records.length > res.records.length) {
      mergedRecords = mergeUniqueHistoryRecords(res.records, existing.records);
      nextCursor = existing.nextCursor;
      hasMore = Boolean(existing.hasMore && existing.nextCursor);
      snapshotMeta = existing.snapshotMeta || snapshotMeta;
    } else {
      mergedRecords = res.records.slice();
    }

    const metaTotal = res.snapshotMeta?.expectedTotalCount ?? res.snapshotMeta?.totalCount ?? res.totalCount;
    DashboardState.staffHistoryCache[staffId] = {
      records: mergedRecords,
      totalCount: typeof metaTotal === 'number' ? Math.max(metaTotal, mergedRecords.length) : mergedRecords.length,
      hasMore,
      nextCursor,
      fetched: true,
      loading: false,
      error: null,
      stale: false,
      snapshotMeta
    };
  } catch (err) {
    if (!isSameSession()) return;
    DashboardState.staffHistoryCache[staffId] = {
      ...entry,
      fetched: Boolean(existing && existing.fetched),
      loading: false,
      error: (err && err.message) || '個人履歴の取得に失敗しました',
      stale: false
    };
  } finally {
    if (isSameSession()) {
      renderMainStageRecords(DashboardState.ranking);
    }
  }
}

function loadMoreStaffHistory(staffId) {
  return fetchStaffDistributionHistory(staffId, { loadMore: true });
}

function retryStaffHistory(staffId) {
  const existing = DashboardState.staffHistoryCache && DashboardState.staffHistoryCache[staffId];
  const shouldLoadMore = Boolean(existing && existing.fetched && existing.hasMore && existing.nextCursor && existing.records.length > 0);
  if (existing) existing.error = null;
  return fetchStaffDistributionHistory(staffId, { loadMore: shouldLoadMore, forceRefresh: !shouldLoadMore });
}


function getFilteredAreaRanking() {
  const selectedCity = DashboardState.selectedCity || 'ALL';
  const rawList = Array.isArray(DashboardState.areaRanking) ? DashboardState.areaRanking : [];
  const filtered = selectedCity === 'ALL'
    ? rawList.slice()
    : rawList.filter(item => item.cityName === selectedCity);

  filtered.sort((a, b) => {
    const qtyA = Number(a.totalDistributedQty ?? a.count ?? 0);
    const qtyB = Number(b.totalDistributedQty ?? b.count ?? 0);
    if (qtyB !== qtyA) return qtyB - qtyA;
    return Number(a.rowId || 0) - Number(b.rowId || 0);
  });

  // Standard Competition Ranking (1, 2, 2, 4)
  let currentRank = 0;
  let prevQty = null;
  return filtered.map((item, idx) => {
    const qty = Number(item.totalDistributedQty ?? item.count ?? 0);
    if (prevQty === null || qty !== prevQty) {
      currentRank = idx + 1;
      prevQty = qty;
    }
    return { ...item, rank: currentRank, totalDistributedQty: qty };
  });
}

function renderManagerRecordTimelineRow(rec, noteIdPrefix, idx) {
  const areaName = [rec.cityName, rec.townName].filter(Boolean).join(' ') || `エリア #${rec.rowId || ''}`;
  const qty = Number(rec.distributedQty ?? rec.count ?? 0);
  const isZero = rec.isPositive === false || qty <= 0;
  const gpsStatus = rec.gpsStatus === "OK" ? "OK" : "NO";
  const photoStatus = rec.photoStatus === "OK" ? "OK" : "NO";
  const recStaffId = String(rec.staffId || '').trim();
  const recStaffName = String(rec.staffName || '').trim();
  const distinctRecName = (recStaffName && recStaffName !== recStaffId) ? recStaffName : '';
  const staffLabel = [recStaffId, distinctRecName].filter(Boolean).join(' ') || '--';
  const hasNote = typeof rec.note === 'string' && rec.note.trim().length > 0;
  const noteId = `${noteIdPrefix}-${idx}`;
  const noteHtml = hasNote
    ? `
      <div class="mt-1">
        <button type="button" data-mgr-action="toggle-note" data-note-id="${noteId}" aria-expanded="${idx === 0 ? 'true' : 'false'}" class="pm-note-toggle">
          <svg class="pm-icon pm-icon--sm" aria-hidden="true"><use href="../shared/ui/icons.svg#pm-memo"></use></svg>
          <span data-note-label>${idx === 0 ? 'メモを閉じる' : 'メモを見る'}</span>
          <svg class="pm-icon pm-icon--sm" aria-hidden="true"><use href="../shared/ui/icons.svg#pm-chevron-down"></use></svg>
        </button>
        <div id="${noteId}" class="pm-note-body select-text mt-1 ${idx === 0 ? '' : 'is-collapsed'}">${escapeHtml(rec.note)}</div>
      </div>
    `
    : '';

  return `
    <div class="pm-timeline-item ${isZero ? 'is-zero' : ''}">
      <span class="pm-timeline-dot ${isZero ? 'is-zero' : ''}"></span>
      <div class="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 min-w-0">
        <div class="pm-rec-tl-left flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5 min-w-0 flex-1">
          <span class="pm-num text-[11px] text-textSub whitespace-nowrap">${escapeHtml(rec.time || formatManagerOccurredAtJst(rec.occurredAt))}</span>
          <span class="pm-rec-tl-area font-bold text-xs text-white truncate">${escapeHtml(areaName)}</span>
          <span class="pm-rec-tl-staff text-[11px] text-textSub truncate">${escapeHtml(staffLabel)}</span>
        </div>
        <div class="pm-rec-tl-right flex flex-wrap items-center gap-x-2 gap-y-0.5 shrink-0 pm-num text-xs">
          <span class="font-bold whitespace-nowrap ${isZero ? 'text-textSub' : 'text-white'}">${isZero ? '0枚記録' : `${qty.toLocaleString()}枚`}</span>
          <span class="text-[11px] whitespace-nowrap ${gpsStatus === 'OK' ? 'text-textSub' : 'text-statusRed font-bold'}">GPS:${gpsStatus}</span>
          <span class="text-[11px] whitespace-nowrap ${photoStatus === 'OK' ? 'text-textSub' : 'text-statusRed font-bold'}">写真:${photoStatus}</span>
        </div>
      </div>
      ${noteHtml}
    </div>
  `;
}

let _prevPersonalRanks = Object.create(null);
let _prevAreaRanks = Object.create(null);

function resetRankingComparisonState() {
  _prevPersonalRanks = Object.create(null);
  _prevAreaRanks = Object.create(null);
}


function renderMainStageRecords(ranking) {
  const contentEl = document.getElementById('main-stage-records-content');
  if (!contentEl) return;

  const rankingList = Array.isArray(ranking) ? ranking : [];
  const allHistoryList = Array.isArray(DashboardState.distributionRecords) && DashboardState.distributionRecords.length > 0
    ? DashboardState.distributionRecords
    : (DashboardState.liveRecords || []);
  const areaRankingList = getFilteredAreaRanking();
  const domainStatus = DashboardState.domainState ? DashboardState.domainState.ranking : 'IDLE';
  const activeTab = DashboardState.recordsTab || 'personal';
  const selectedCity = DashboardState.selectedCity || 'ALL';

  // D-09: 自治体選択時の履歴タブでは全域履歴とは独立してサーバー側 cityName 検索を実行
  if (activeTab === 'history' && selectedCity !== 'ALL' && typeof callApiPost === 'function') {
    if (!DashboardState.cityHistoryCache) DashboardState.cityHistoryCache = {};
    const existingCity = DashboardState.cityHistoryCache[selectedCity];
    if (!existingCity || (existingCity.stale && !existingCity.loading)) {
      fetchCityDistributionHistory(selectedCity, { forceRefresh: Boolean(existingCity && existingCity.stale) });
    }
  }

  // D-08: 個人詳細履歴展開時に stale なキャッシュがあれば再同期
  const expandedStaffId = DashboardState.expandedStaffId || null;
  if (activeTab === 'personal' && expandedStaffId && typeof callApiPost === 'function') {
    if (!DashboardState.staffHistoryCache) DashboardState.staffHistoryCache = {};
    const existingStaff = DashboardState.staffHistoryCache[expandedStaffId];
    if (!existingStaff || (existingStaff.stale && !existingStaff.loading)) {
      fetchStaffDistributionHistory(expandedStaffId, { forceRefresh: Boolean(existingStaff && existingStaff.stale) });
    }
  }

  const activeCityEntry = (selectedCity !== 'ALL' && DashboardState.cityHistoryCache)
    ? DashboardState.cityHistoryCache[selectedCity]
    : null;
  const activeStaffEntry = (expandedStaffId && DashboardState.staffHistoryCache)
    ? DashboardState.staffHistoryCache[expandedStaffId]
    : null;

  const fp = JSON.stringify([
    domainStatus,
    activeTab,
    selectedCity,
    expandedStaffId,
    Boolean(DashboardState.distributionRecordsLoading),
    Boolean(DashboardState.distributionRecordsHasMore),
    DashboardState.distributionRecordsError || null,
    DashboardState.distributionRecordsTotalCount || 0,
    rankingList.map(r => [r.staffId, r.name, r.rank, r.count, r.distributionCount]),
    areaRankingList.map(a => [a.rowId, a.cityName, a.townName, a.rank, a.totalDistributedQty, a.distributionCount]),
    allHistoryList.length,
    allHistoryList[0] ? getHistoryRecordKey(allHistoryList[0]) : null,
    allHistoryList.length > 0 ? getHistoryRecordKey(allHistoryList[allHistoryList.length - 1]) : null,
    activeCityEntry ? [activeCityEntry.fetched, activeCityEntry.loading, activeCityEntry.error, activeCityEntry.hasMore, activeCityEntry.totalCount, activeCityEntry.records.length, activeCityEntry.records[0] ? getHistoryRecordKey(activeCityEntry.records[0]) : null] : null,
    activeStaffEntry ? [activeStaffEntry.fetched, activeStaffEntry.loading, activeStaffEntry.error, activeStaffEntry.hasMore, activeStaffEntry.totalCount, activeStaffEntry.records.length, activeStaffEntry.records[0] ? getHistoryRecordKey(activeStaffEntry.records[0]) : null] : null
  ]);
  if (shouldSkipRender('records', contentEl, fp)) {
    if (DashboardState.currentFocus === 'records') syncPcDashboardCharts();
    return;
  }

  const hasCityHistoryData = Boolean(activeCityEntry && (activeCityEntry.loading || activeCityEntry.error || activeCityEntry.records.length > 0));
  if (rankingList.length === 0 && areaRankingList.length === 0 && allHistoryList.length === 0 && !hasCityHistoryData) {
    preserveScrollAndRender(contentEl, () => {
      if (domainStatus === 'IDLE' || domainStatus === 'LOADING') {
        contentEl.innerHTML = renderSkeletonList('配布実績データを取得中...');
      } else if (domainStatus === 'ERROR') {
        contentEl.innerHTML = `<div class="pm-empty-state text-xs text-statusRed"><svg class="pm-icon pm-icon--lg" aria-hidden="true"><use href="../shared/ui/icons.svg#pm-alert"></use></svg><span>配布実績データの取得に失敗しました</span><span class="text-[11px] text-textSub/70">再接続待機中</span></div>`;
      } else {
        contentEl.innerHTML = `<div class="pm-empty-state text-xs"><span>現在、登録されている配布実績はありません</span></div>`;
      }
    });
    if (DashboardState.currentFocus === 'records') syncPcDashboardCharts();
    return;
  }

  const totalQtySum = rankingList.reduce((acc, r) => acc + (Number(r.count) || 0), 0);
  const totalAreaCount = areaRankingList.length;
  const totalStaffCount = rankingList.length;
  const summaryStripHtml = `
    <div class="pm-dash-summary-strip">
      <div class="pm-dash-summary-cell">
        <span class="text-[10px] font-bold text-textSub whitespace-nowrap">配布累計</span>
        <span class="text-base sm:text-lg font-black text-white font-mono pm-num whitespace-nowrap">${totalQtySum.toLocaleString()}<span class="text-[10px] font-normal text-textSub ml-0.5">枚</span></span>
      </div>
      <div class="pm-dash-summary-cell">
        <span class="text-[10px] font-bold text-textSub whitespace-nowrap">実績メンバー</span>
        <span class="text-base sm:text-lg font-bold text-brandLight font-mono pm-num whitespace-nowrap">${totalStaffCount.toLocaleString()}<span class="text-[10px] font-normal text-textSub ml-0.5">名</span></span>
      </div>
      <div class="pm-dash-summary-cell">
        <span class="text-[10px] font-bold text-textSub whitespace-nowrap">実績エリア</span>
        <span class="text-base sm:text-lg font-bold text-white font-mono pm-num whitespace-nowrap">${totalAreaCount.toLocaleString()}<span class="text-[10px] font-normal text-textSub ml-0.5">件</span></span>
      </div>
    </div>
  `;

  const tabsHtml = `
    <div class="pm-segmented w-full mb-3" role="tablist" aria-label="配布実績ビュー切替">
      <button type="button" role="tab" data-mgr-action="set-records-tab" data-records-tab="personal" aria-selected="${activeTab === 'personal' ? 'true' : 'false'}" class="pm-segmented-btn ${activeTab === 'personal' ? 'is-active' : ''}">
        <span class="inline-flex flex-wrap items-center justify-center"><span class="pm-ph">個人</span><span class="pm-ph">ランキング</span></span>
      </button>
      <button type="button" role="tab" data-mgr-action="set-records-tab" data-records-tab="area" aria-selected="${activeTab === 'area' ? 'true' : 'false'}" class="pm-segmented-btn ${activeTab === 'area' ? 'is-active' : ''}">
        <span class="inline-flex flex-wrap items-center justify-center"><span class="pm-ph">エリア</span><span class="pm-ph">ランキング</span></span>
      </button>
      <button type="button" role="tab" data-mgr-action="set-records-tab" data-records-tab="history" aria-selected="${activeTab === 'history' ? 'true' : 'false'}" class="pm-segmented-btn ${activeTab === 'history' ? 'is-active' : ''}">
        <span class="inline-flex flex-wrap items-center justify-center"><span class="pm-ph">全件</span><span class="pm-ph">配布履歴</span></span>
      </button>
    </div>
  `;

  let bodyHtml = '';

  if (activeTab === 'area') {
    if (areaRankingList.length === 0) {
      bodyHtml = `<div class="pm-empty-state text-xs"><span>該当エリアの配布実績はありません</span></div>`;
    } else {
      const maxAreaQty = areaRankingList.reduce((m, a) => Math.max(m, Number(a.totalDistributedQty || 0)), 0);
      const nextAreaRanks = Object.create(null);

      const renderAreaRow = (item, idx, isSpotlight = false) => {
        const rank = item.rank || (idx + 1);
        const key = String(item.rowId || `${item.cityName}_${item.townName}`);
        nextAreaRanks[key] = rank;
        const prevRank = _prevAreaRanks[key];
        const delta = (typeof prevRank === 'number' && prevRank !== rank) ? (prevRank - rank) : 0;
        const deltaBadge = delta > 0
          ? `<span class="text-[10px] font-mono font-bold text-statusGreen pm-num">▲${delta}</span>`
          : (delta < 0 ? `<span class="text-[10px] font-mono font-bold text-statusYellow pm-num">▼${Math.abs(delta)}</span>` : '');
        const rankBadgeHtml = rank <= 3
          ? `<span class="pm-rank-badge pm-rank-badge--${rank}" aria-label="${rank}位"><svg class="pm-icon pm-icon--sm" aria-hidden="true"><use href="../shared/ui/icons.svg#pm-award"></use></svg><span>${rank}</span></span>`
          : `<span class="pm-rank-badge">${rank}</span>`;
        const areaLabel = [item.cityName, item.townName].filter(Boolean).join(' ') || `エリア #${item.rowId || ''}`;
        const distCount = Number(item.distributionCount || 0);
        const qty = Number(item.totalDistributedQty || 0);
        const barPct = maxAreaQty > 0 ? Math.max(4, Math.min(100, Math.round((qty / maxAreaQty) * 100))) : 0;
        const barFillClass = rank <= 3 ? 'pm-rank-bar-fill' : 'pm-rank-bar-fill pm-rank-bar-fill--subtle';

        if (isSpotlight) {
          return `
            <div class="pm-dash-podium-card pm-ar-card ${rank === 1 ? 'pm-dash-podium-card--1' : ''} ${delta !== 0 ? 'pm-rank-shifted' : ''}">
              <div class="pm-ar-card-body contents">
                <div class="pm-ar-top-row flex flex-wrap items-center justify-between gap-2">
                  <div class="pm-ar-rank-wrap flex items-center gap-1.5">${rankBadgeHtml}${deltaBadge}</div>
                  <span class="pm-ar-count-cell text-[11px] text-textSub pm-num whitespace-nowrap">
                    <span class="lg:hidden">配布 ${distCount.toLocaleString()}回</span>
                    <span class="hidden lg:block text-[11px] text-textSub leading-tight">配布回数</span>
                    <span class="hidden lg:inline-flex items-baseline justify-center gap-0.5 leading-tight"><span class="text-base font-bold text-white font-mono">${distCount.toLocaleString()}</span><span class="text-xs text-textSub">回</span></span>
                  </span>
                </div>
                <div class="pm-rank-name font-bold text-sm text-white truncate" title="${escapeHtml(areaLabel)}">${escapeHtml(areaLabel)}</div>
                <div class="pm-ar-qty-cell pm-num flex items-baseline gap-1 whitespace-nowrap">
                  <span class="hidden lg:block text-[11px] text-textSub leading-tight">配布枚数</span>
                  <span class="pm-ar-qty-val contents lg:inline-flex lg:items-baseline lg:justify-center lg:gap-0.5 leading-tight">
                    <span class="text-xl font-black text-white font-mono">${qty.toLocaleString()}</span>
                    <span class="text-xs text-textSub">枚</span>
                  </span>
                </div>
              </div>
              <div class="pm-rank-bar-track" aria-hidden="true"><div class="${barFillClass}" style="width: ${barPct}%;"></div></div>
            </div>
          `;
        }

        return `
          <div class="pm-rank-row pm-ar-row ${delta !== 0 ? 'pm-rank-shifted' : ''}">
            <div class="records-panel-row pm-ar-summary">
              <div class="pm-rank-identity flex items-center gap-2.5 min-w-0 flex-1">
                ${rankBadgeHtml}
                <div class="pm-ar-identity-body min-w-0 flex-1">
                  <div class="pm-rank-id-name flex flex-wrap items-center gap-x-1.5 gap-y-0.5 min-w-0">
                    <span class="pm-rank-name font-bold text-sm text-white truncate" title="${escapeHtml(areaLabel)}">${escapeHtml(areaLabel)}</span>
                    ${deltaBadge}
                  </div>
                  <div class="pm-ar-count-cell text-[11px] text-textSub pm-num whitespace-nowrap">
                    <span class="lg:hidden">配布 ${distCount.toLocaleString()}回</span>
                    <span class="hidden lg:block text-[11px] text-textSub leading-tight">配布回数</span>
                    <span class="hidden lg:inline-flex items-baseline justify-center gap-0.5 leading-tight"><span class="text-sm font-semibold text-white font-mono">${distCount.toLocaleString()}</span><span class="text-xs text-textSub">回</span></span>
                  </div>
                </div>
              </div>
              <div class="pm-rank-metrics pm-ar-qty-cell pm-num text-right shrink-0 whitespace-nowrap">
                <span class="hidden lg:block text-[11px] text-textSub leading-tight">配布枚数</span>
                <span class="pm-ar-qty-val lg:inline-flex lg:items-baseline lg:justify-center lg:gap-0.5 leading-tight">
                  <span class="text-base font-bold text-white">${qty.toLocaleString()}</span>
                  <span class="text-xs text-textSub ml-0.5 lg:ml-0">枚</span>
                </span>
              </div>
            </div>
            <div class="pm-rank-bar-track" aria-hidden="true">
              <div class="${barFillClass}" style="width: ${barPct}%;"></div>
            </div>
          </div>
        `;
      };

      if (areaRankingList.length === 1) {
        bodyHtml = `<div class="pm-dash-spotlight-single">${renderAreaRow(areaRankingList[0], 0, true)}</div>`;
      } else if (areaRankingList.length <= 3) {
        const gridMod = areaRankingList.length === 2 ? 'pm-dash-podium-grid--2' : 'pm-dash-podium-grid--3';
        bodyHtml = `<div class="pm-dash-podium-grid ${gridMod}">${areaRankingList.map((item, idx) => renderAreaRow(item, idx, true)).join('')}</div>`;
      } else {
        const top3 = areaRankingList.slice(0, 3);
        const rest = areaRankingList.slice(3);
        bodyHtml = `
          <div class="pm-dash-podium-grid pm-dash-podium-grid--3">${top3.map((item, idx) => renderAreaRow(item, idx, true)).join('')}</div>
          <div class="pm-rank-list">${rest.map((item, idx) => renderAreaRow(item, idx + 3, false)).join('')}</div>
        `;
      }
      _prevAreaRanks = nextAreaRanks;
    }
  } else if (activeTab === 'history') {
    if (selectedCity !== 'ALL') {
      const cityEscAttr = escapeHtml(selectedCity);
      const cityEntry = activeCityEntry;
      if (cityEntry && cityEntry.loading && cityEntry.records.length === 0) {
        bodyHtml = renderSkeletonList(`${selectedCity} の配布履歴を取得中...`);
      } else if (cityEntry && cityEntry.error && cityEntry.records.length === 0) {
        bodyHtml = `
          <div class="pm-empty-state text-xs text-statusRed gap-2">
            <svg class="pm-icon pm-icon--lg" aria-hidden="true"><use href="../shared/ui/icons.svg#pm-alert"></use></svg>
            <span>${escapeHtml(selectedCity)} の配布履歴の取得に失敗しました</span>
            <button type="button" data-mgr-action="retry-city-history" data-city-name="${cityEscAttr}" class="px-3 py-1.5 rounded-lg bg-white/10 border border-white/15 text-white font-bold cursor-pointer">再読み込み</button>
          </div>
        `;
      } else {
        const cityRecords = cityEntry ? cityEntry.records : allHistoryList.filter(r => r.cityName === selectedCity);
        const cityTotal = cityEntry && typeof cityEntry.totalCount === 'number' ? cityEntry.totalCount : cityRecords.length;
        const cityTotalLabel = `${selectedCity}: 表示中 ${cityRecords.length.toLocaleString()} / 全 ${cityTotal.toLocaleString()}件（0枚記録含む）`;
        if (cityRecords.length === 0) {
          bodyHtml = `<div class="pm-empty-state text-xs"><span>${escapeHtml(selectedCity)} に該当する配布履歴はありません</span></div>`;
        } else {
          const listHtml = cityRecords.map((rec, idx) => renderManagerRecordTimelineRow(rec, 'mgr-city-hist-note', idx)).join('');
          const cityErrInline = (cityEntry && cityEntry.error)
            ? `<div class="mt-2 px-3 py-1.5 rounded-lg bg-statusRed/10 border border-statusRed/30 text-xs text-statusRed flex items-center justify-between gap-2"><span>追加履歴の取得に失敗しました</span><button type="button" data-mgr-action="retry-city-history" data-city-name="${cityEscAttr}" class="px-2.5 py-1 rounded bg-white/10 text-white font-bold cursor-pointer">再読み込み</button></div>`
            : '';
          const loadMoreCityBtn = (cityEntry && cityEntry.hasMore && cityEntry.nextCursor)
            ? `<button type="button" data-mgr-action="load-more-city-history" data-city-name="${cityEscAttr}" class="pm-load-more-btn mt-2" ${cityEntry.loading ? 'disabled' : ''}>${cityEntry.loading ? '読み込み中...' : 'さらに読み込む'}</button>`
            : '';
          bodyHtml = `
            <div class="text-[11px] text-textSub pm-num mb-2">${escapeHtml(cityTotalLabel)}</div>
            <div class="pm-timeline pm-timeline--unbounded">${listHtml}</div>
            ${cityErrInline}
            ${loadMoreCityBtn}
          `;
        }
      }
    } else {
      const totalExpectedCount = DashboardState.distributionRecordsTotalCount
        || DashboardState.snapshotMeta?.expectedTotalCount
        || DashboardState.snapshotMeta?.totalCount;
      const totalLabel = typeof totalExpectedCount === 'number' && totalExpectedCount > 0
        ? `表示中 ${allHistoryList.length.toLocaleString()} / 全 ${totalExpectedCount.toLocaleString()}件（0枚記録含む）`
        : `表示中 ${allHistoryList.length.toLocaleString()}件（0枚記録含む）`;

      if (allHistoryList.length === 0) {
        bodyHtml = DashboardState.distributionRecordsError
          ? `<div class="pm-empty-state text-xs text-statusRed gap-2"><span>配布履歴の取得に失敗しました</span><button type="button" data-mgr-action="retry-distribution-records" class="px-3 py-1.5 rounded-lg bg-white/10 border border-white/15 text-white font-bold cursor-pointer">再読み込み</button></div>`
          : `<div class="pm-empty-state text-xs"><span>該当する配布履歴はありません</span></div>`;
      } else {
        const listHtml = allHistoryList.map((rec, idx) => renderManagerRecordTimelineRow(rec, 'mgr-hist-note', idx)).join('');
        const errInline = DashboardState.distributionRecordsError
          ? `<div class="mt-2 px-3 py-1.5 rounded-lg bg-statusRed/10 border border-statusRed/30 text-xs text-statusRed flex items-center justify-between gap-2"><span>追加履歴の取得に失敗しました</span><button type="button" data-mgr-action="retry-distribution-records" class="px-2.5 py-1 rounded bg-white/10 text-white font-bold cursor-pointer">再読み込み</button></div>`
          : '';
        const loadMoreBtn = DashboardState.distributionRecordsHasMore
          ? `<button type="button" data-mgr-action="load-more-distribution-records" class="pm-load-more-btn mt-2" ${DashboardState.distributionRecordsLoading ? 'disabled' : ''}>${DashboardState.distributionRecordsLoading ? '読み込み中...' : 'さらに読み込む'}</button>`
          : '';
        bodyHtml = `
          <div class="text-[11px] text-textSub pm-num mb-2">${escapeHtml(totalLabel)}</div>
          <div class="pm-timeline pm-timeline--unbounded">${listHtml}</div>
          ${errInline}
          ${loadMoreBtn}
        `;
      }
    }
  } else {
    if (rankingList.length === 0) {
      if (domainStatus === 'IDLE' || domainStatus === 'LOADING') {
        bodyHtml = renderSkeletonList('配布実績データを取得中...');
      } else if (domainStatus === 'ERROR') {
        bodyHtml = `<div class="pm-empty-state text-xs text-statusRed"><svg class="pm-icon pm-icon--lg" aria-hidden="true"><use href="../shared/ui/icons.svg#pm-alert"></use></svg><span>配布実績データの取得に失敗しました</span><span class="text-[11px] text-textSub/70">再接続待機中</span></div>`;
      } else {
        bodyHtml = `<div class="pm-empty-state text-xs"><span>現在、登録されている配布実績はありません</span></div>`;
      }
    } else {
      const maxPersonalQty = rankingList.reduce((m, r) => Math.max(m, Number(r.count || 0)), 0);
      const nextPersonalRanks = Object.create(null);

      const renderPersonalItem = (item, index, asCard = false) => {
        const rank = item.rank || (index + 1);
        const key = String(item.staffId || `idx_${index}`);
        nextPersonalRanks[key] = rank;
        const prevRank = _prevPersonalRanks[key];
        const delta = (typeof prevRank === 'number' && prevRank !== rank) ? (prevRank - rank) : 0;
        const deltaBadge = delta > 0
          ? `<span class="text-[10px] font-mono font-bold text-statusGreen pm-num">▲${delta}</span>`
          : (delta < 0 ? `<span class="text-[10px] font-mono font-bold text-statusYellow pm-num">▼${Math.abs(delta)}</span>` : '');

        const rankBadgeHtml = rank <= 3
          ? `<span class="pm-rank-badge pm-rank-badge--${rank}" aria-label="${rank}位"><svg class="pm-icon pm-icon--sm" aria-hidden="true"><use href="../shared/ui/icons.svg#pm-award"></use></svg><span>${rank}</span></span>`
          : `<span class="pm-rank-badge">${rank}</span>`;

        const isExpanded = DashboardState.expandedStaffId === item.staffId;
        const hasDistCount = typeof item.distributionCount === 'number' && Number.isFinite(item.distributionCount);
        const distCountNum = hasDistCount ? item.distributionCount.toLocaleString() : '--';
        const distCountLabel = `${distCountNum}回`;
        const qty = Number(item.count) || 0;
        const barPct = maxPersonalQty > 0 ? Math.max(4, Math.min(100, Math.round((qty / maxPersonalQty) * 100))) : 0;
        const barFillClass = rank <= 3 ? 'pm-rank-bar-fill' : 'pm-rank-bar-fill pm-rank-bar-fill--subtle';

        let expandedHistoryHtml = '';
        if (isExpanded) {
          const staffIdSafe = escapeHtml(item.staffId || '');
          const staffEntry = (DashboardState.staffHistoryCache && DashboardState.staffHistoryCache[item.staffId]) || null;
          if (staffEntry && staffEntry.loading && staffEntry.records.length === 0) {
            expandedHistoryHtml = `<div class="w-full pt-2.5 mt-1 border-t border-white/10 text-xs text-textSub py-1">詳細履歴を読み込み中...</div>`;
          } else if (staffEntry && staffEntry.error && staffEntry.records.length === 0) {
            expandedHistoryHtml = `
              <div class="w-full pt-2.5 mt-1 border-t border-white/10 text-xs text-statusRed flex items-center justify-between gap-2">
                <span>詳細履歴の取得に失敗しました</span>
                <button type="button" data-mgr-action="retry-staff-history" data-staff-id="${staffIdSafe}" class="px-2 py-0.5 rounded bg-white/10 text-white text-[11px] font-bold cursor-pointer">再読み込み</button>
              </div>
            `;
          } else {
            const staffRecords = staffEntry ? staffEntry.records : [];
            const staffTotal = staffEntry && typeof staffEntry.totalCount === 'number' ? staffEntry.totalCount : staffRecords.length;
            const staffErrInline = (staffEntry && staffEntry.error)
              ? `<div class="mt-1.5 text-[11px] text-statusRed flex items-center justify-between gap-2"><span>追加履歴の取得に失敗しました</span><button type="button" data-mgr-action="retry-staff-history" data-staff-id="${staffIdSafe}" class="px-2 py-0.5 rounded bg-white/10 text-white text-[10px] font-bold cursor-pointer">再読み込み</button></div>`
              : '';
            const staffLoadMore = (staffEntry && staffEntry.hasMore && staffEntry.nextCursor)
              ? `<button type="button" data-mgr-action="load-more-staff-history" data-staff-id="${staffIdSafe}" class="pm-load-more-btn mt-1.5" ${staffEntry.loading ? 'disabled' : ''}>${staffEntry.loading ? '読み込み中...' : 'さらに読み込む'}</button>`
              : '';
            expandedHistoryHtml = `
              <div class="w-full pt-2.5 mt-1 border-t border-white/10">
                ${staffRecords.length > 0
                  ? `<div class="text-[10px] text-textSub pm-num mb-1.5">表示中 ${staffRecords.length.toLocaleString()} / 全 ${staffTotal.toLocaleString()}件（0枚記録含む）</div>
                     <div class="pm-timeline pm-timeline--unbounded">${staffRecords.map((rec, idx) => renderManagerRecordTimelineRow(rec, `mgr-staff-${item.staffId}`, idx)).join('')}</div>
                     ${staffErrInline}
                     ${staffLoadMore}`
                  : '<div class="text-xs text-textSub py-1">詳細履歴はありません</div>'}
              </div>
            `;
          }
        }

        const itemStaffId = String(item.staffId || '').trim();
        const rawItemName = String(item.name || '').trim();
        const distinctItemName = (rawItemName && rawItemName !== itemStaffId) ? rawItemName : '';

        if (asCard) {
          return `
            <div class="pm-dash-podium-card pm-pr-card ${rank === 1 ? 'pm-dash-podium-card--1' : ''} ${delta !== 0 ? 'pm-rank-shifted' : ''}">
              <div class="pm-pr-summary pm-pr-summary--podium contents">
                <div class="pm-pr-top-row flex flex-wrap items-center justify-between gap-2">
                  <div class="pm-pr-rank-id flex flex-wrap items-center gap-1.5 min-w-0">
                    ${rankBadgeHtml}
                    <span class="pm-pr-id-wrap inline-flex items-center gap-1.5 min-w-0">
                      <span class="pm-dash-id-tag">${escapeHtml(itemStaffId || '--')}</span>
                      ${deltaBadge}
                    </span>
                  </div>
                  <button type="button" data-mgr-action="toggle-staff-history" data-staff-id="${escapeHtml(itemStaffId)}" aria-expanded="${isExpanded ? 'true' : 'false'}" class="pm-pr-history-btn px-2 py-1 rounded-lg bg-white/[0.05] border border-white/10 hover:border-white/25 text-[11px] font-bold text-textSub hover:text-white cursor-pointer inline-flex items-center gap-1 shrink-0 whitespace-nowrap">
                    <span>${isExpanded ? '閉じる' : '履歴'}</span>
                    <svg class="pm-icon pm-icon--sm" aria-hidden="true"><use href="../shared/ui/icons.svg#pm-chevron-down"></use></svg>
                  </button>
                </div>
                <div class="pm-pr-name-count min-w-0">
                  <div class="pm-rank-name font-bold text-sm text-white truncate" title="${escapeHtml(distinctItemName)}">${escapeHtml(distinctItemName || '--')}</div>
                  <div class="pm-pr-count-cell text-[11px] text-textSub pm-num whitespace-nowrap">
                    <span class="lg:hidden">配布 ${distCountLabel}</span>
                    <span class="hidden lg:block text-[11px] text-textSub leading-tight">配布回数</span>
                    <span class="hidden lg:inline-flex items-baseline justify-center gap-0.5 leading-tight"><span class="text-base font-bold text-white font-mono">${distCountNum}</span><span class="text-xs text-textSub">回</span></span>
                  </div>
                </div>
                <div class="pm-pr-qty-cell pm-num flex items-baseline gap-1 whitespace-nowrap">
                  <span class="hidden lg:block text-[11px] text-textSub leading-tight">配布枚数</span>
                  <span class="pm-pr-qty-val contents lg:inline-flex lg:items-baseline lg:justify-center lg:gap-0.5 leading-tight">
                    <span class="text-xl font-black text-white font-mono">${qty.toLocaleString()}</span>
                    <span class="text-xs text-textSub">枚</span>
                  </span>
                </div>
              </div>
              <div class="pm-rank-bar-track" aria-hidden="true">
                <div class="${barFillClass}" style="width: ${barPct}%;"></div>
              </div>
              ${expandedHistoryHtml}
            </div>
          `;
        }

        return `
          <div class="pm-rank-row pm-pr-row ${delta !== 0 ? 'pm-rank-shifted' : ''}">
            <div class="records-panel-row pm-pr-summary pm-pr-summary--list">
              <div class="pm-rank-identity flex items-center gap-2 min-w-0 flex-1">
                ${rankBadgeHtml}
                <div class="pm-pr-identity-body min-w-0 flex-1">
                  <div class="pm-rank-id-name flex flex-wrap items-center gap-x-1.5 gap-y-0.5 min-w-0">
                    <span class="pm-pr-id-wrap inline-flex items-center gap-1.5 shrink-0">
                      <span class="pm-dash-id-tag">${escapeHtml(itemStaffId || '--')}</span>
                      ${deltaBadge}
                    </span>
                    ${distinctItemName ? `<span class="pm-rank-name text-xs sm:text-sm font-semibold text-white truncate" title="${escapeHtml(distinctItemName)}">${escapeHtml(distinctItemName)}</span>` : ''}
                  </div>
                  <div class="pm-pr-count-cell text-[11px] text-textSub pm-num mt-0.5 whitespace-nowrap">
                    <span class="lg:hidden">配布 ${distCountLabel}</span>
                    <span class="hidden lg:block text-[11px] text-textSub leading-tight">配布回数</span>
                    <span class="hidden lg:inline-flex items-baseline justify-center gap-0.5 leading-tight"><span class="text-sm font-semibold text-white font-mono">${distCountNum}</span><span class="text-xs text-textSub">回</span></span>
                  </div>
                </div>
              </div>

              <div class="pm-rank-metrics flex items-center gap-2.5 shrink-0">
                <div class="pm-pr-qty-cell text-right pm-num whitespace-nowrap">
                  <span class="hidden lg:block text-[11px] text-textSub leading-tight">配布枚数</span>
                  <span class="pm-pr-qty-val lg:inline-flex lg:items-baseline lg:justify-center lg:gap-0.5 leading-tight">
                    <span class="text-base sm:text-lg font-bold text-white">${qty.toLocaleString()}</span>
                    <span class="text-xs text-textSub ml-0.5 lg:ml-0">枚</span>
                  </span>
                </div>
                <button type="button" data-mgr-action="toggle-staff-history" data-staff-id="${escapeHtml(item.staffId || '')}" aria-expanded="${isExpanded ? 'true' : 'false'}" class="pm-pr-history-btn px-2.5 py-1 rounded-lg bg-white/[0.04] border border-white/10 hover:border-white/25 text-[11px] font-bold text-textSub hover:text-white cursor-pointer inline-flex items-center gap-1 whitespace-nowrap shrink-0">
                  <span>${isExpanded ? '閉じる' : '履歴'}</span>
                  <svg class="pm-icon pm-icon--sm" aria-hidden="true"><use href="../shared/ui/icons.svg#pm-chevron-down"></use></svg>
                </button>
              </div>
            </div>
            <div class="pm-rank-bar-track" aria-hidden="true">
              <div class="${barFillClass}" style="width: ${barPct}%;"></div>
            </div>
            ${expandedHistoryHtml}
          </div>
        `;
      };

      if (rankingList.length === 1) {
        bodyHtml = `<div class="pm-dash-spotlight-single">${renderPersonalItem(rankingList[0], 0, true)}</div>`;
      } else if (rankingList.length <= 3) {
        const gridMod = rankingList.length === 2 ? 'pm-dash-podium-grid--2' : 'pm-dash-podium-grid--3';
        bodyHtml = `<div class="pm-dash-podium-grid ${gridMod}">${rankingList.map((item, idx) => renderPersonalItem(item, idx, true)).join('')}</div>`;
      } else {
        const top3 = rankingList.slice(0, 3);
        const rest = rankingList.slice(3);
        bodyHtml = `
          <div class="pm-dash-podium-grid pm-dash-podium-grid--3">${top3.map((item, idx) => renderPersonalItem(item, idx, true)).join('')}</div>
          <div class="pm-rank-list">${rest.map((item, idx) => renderPersonalItem(item, idx + 3, false)).join('')}</div>
        `;
      }
      _prevPersonalRanks = nextPersonalRanks;
    }
  }

  preserveScrollAndRender(contentEl, () => {
    contentEl.innerHTML = renderDomainStateBanner('ranking') + summaryStripHtml + tabsHtml + bodyHtml;
  });
  if (DashboardState.currentFocus === 'records') {
    syncPcDashboardCharts();
  }
}

