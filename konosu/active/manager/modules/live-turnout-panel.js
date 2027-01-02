// Manager Dashboard — KPI Panel, PC Live Ticker, Turnout & Area Detail History

function renderCurrentView() {
  const selected = DashboardState.selectedCity;
  const isAll = selected === 'ALL';
  const completedList = DashboardState.globalPinStatus.completed || [];
  const inProgressList = DashboardState.globalPinStatus.inProgress || [];

  const doneAreasEl = document.getElementById('fact-done-areas');
  const totalAreasEl = document.getElementById('fact-total-areas');
  const progressBadgeEl = document.getElementById('fact-progress-badge');
  const unallocatedEl = document.getElementById('fact-unallocated-areas');
  const inProgressEl = document.getElementById('fact-inprogress-areas');
  const completedEl = document.getElementById('fact-completed-areas');
  const districtLabelEl = document.getElementById('map-district-label');

  const mDoneAreasEl = document.getElementById('mobile-fact-done-areas');
  const mTotalAreasEl = document.getElementById('mobile-fact-total-areas');
  const mProgressBadgeEl = document.getElementById('mobile-fact-progress-badge');
  const mUnallocatedEl = document.getElementById('mobile-fact-unallocated-areas');
  const mInProgressEl = document.getElementById('mobile-fact-inprogress-areas');
  const mCompletedEl = document.getElementById('mobile-fact-completed-areas');

  const masterOk = DashboardState.masterLoadStatus === 'LOADED';

  if (DashboardState.masterLoadStatus === 'PENDING') {
  } else if (DashboardState.masterLoadStatus === 'ERROR') {
    if (doneAreasEl) doneAreasEl.textContent = 'ERR';
    if (totalAreasEl) totalAreasEl.textContent = 'ERR';
    if (progressBadgeEl) progressBadgeEl.textContent = '--';
    if (mDoneAreasEl) mDoneAreasEl.textContent = 'ERR';
    if (mTotalAreasEl) mTotalAreasEl.textContent = 'ERR';
    if (mProgressBadgeEl) mProgressBadgeEl.textContent = '--';
  } else {
    const completedSet = new Set(completedList);
    const inProgressSet = new Set(inProgressList);
    const targetPins = (!isAll && DashboardState.masterPins.length > 0)
      ? DashboardState.masterPins.filter(p => p.cityName === selected)
      : DashboardState.masterPins;

    const totalAreas = targetPins.length;
    // ① 配布実績ありエリア数（集合 P）
    const doneAreas = targetPins.filter(p => completedSet.has(p.rowId)).length;
    // ④ 作業中エリア数（area_active_locks）
    const progAreas = targetPins.filter(p => inProgressSet.has(p.rowId)).length;
    // ⑤ 未着手エリア数（重複安全: totalAreas - |Set(P) ∪ inProgress|、2周目作業中エリアの二重控除を完全防止）
    const touchedUnionCount = targetPins.filter(p => completedSet.has(p.rowId) || inProgressSet.has(p.rowId)).length;
    const unallocatedAreas = Math.max(0, totalAreas - touchedUnionCount);
    const progressPercent = totalAreas > 0 ? Math.round((doneAreas / totalAreas) * 100) : 0;
    const pcProgressRate = totalAreas > 0 ? Number(((doneAreas / totalAreas) * 100).toFixed(1)) : 0;

    const doneStr = doneAreas.toLocaleString();
    const totalStr = totalAreas.toLocaleString();
    const pcProgStr = `${pcProgressRate.toFixed(1)}%`;
    const mobileProgStr = `${progressPercent}%`;
    const unallocStr = unallocatedAreas.toLocaleString();
    const inProgStr = progAreas.toLocaleString();

    setKpiTextWithFeedback(doneAreasEl, doneStr);
    setKpiTextWithFeedback(totalAreasEl, totalStr);
    setKpiTextWithFeedback(progressBadgeEl, pcProgStr);
    setKpiTextWithFeedback(unallocatedEl, unallocStr);
    setKpiTextWithFeedback(inProgressEl, inProgStr);
    setKpiTextWithFeedback(completedEl, doneStr);

    setKpiTextWithFeedback(mDoneAreasEl, doneStr);
    setKpiTextWithFeedback(mTotalAreasEl, totalStr);
    setKpiTextWithFeedback(mProgressBadgeEl, mobileProgStr);
    setKpiTextWithFeedback(mUnallocatedEl, unallocStr);
    setKpiTextWithFeedback(mInProgressEl, inProgStr);
    setKpiTextWithFeedback(mCompletedEl, doneStr);

    const activeBarPct = totalAreas > 0 ? Math.min(100, Number(((doneAreas / totalAreas) * 100).toFixed(2))) : 0;
    const inProgOnlyAreas = Math.max(0, touchedUnionCount - doneAreas);
    const inProgBarPct = totalAreas > 0 ? Math.min(100 - activeBarPct, Number(((inProgOnlyAreas / totalAreas) * 100).toFixed(2))) : 0;
    const barActiveEl = document.getElementById('fact-bar-active');
    const barInProgEl = document.getElementById('fact-bar-inprogress');
    const mBarActiveEl = document.getElementById('mobile-fact-bar-active');
    const mBarInProgEl = document.getElementById('mobile-fact-bar-inprogress');
    if (barActiveEl) barActiveEl.style.width = `${activeBarPct}%`;
    if (barInProgEl) barInProgEl.style.width = `${inProgBarPct}%`;
    if (mBarActiveEl) mBarActiveEl.style.width = `${activeBarPct}%`;
    if (mBarInProgEl) mBarInProgEl.style.width = `${inProgBarPct}%`;

    if (districtLabelEl) {
      const districtCode = DashboardState.summary?.districtName;
      const labelPrefix = districtCode ? districtCode : '全域';
      districtLabelEl.textContent = isAll ? `${labelPrefix} (${totalAreas}エリア)` : `${selected} (${totalAreas}エリア)`;
    }
  }


  // ② 当期累計枚数 ＆ ③ 配布回数（集合 P 全件集計のみ・初期200件 liveRecords 代替禁止）
  // 優先順位: 1) Backend 全件 summary -> 2) 正常取得済み全件 areaRanking -> 3) 算出不能時は '--'（0置換禁止）
  const totalRecordsEl = document.getElementById('fact-total-records');
  const mTotalRecordsEl = document.getElementById('mobile-fact-total-records');
  const distCountEl = document.getElementById('fact-distribution-count');
  const mDistCountEl = document.getElementById('mobile-fact-distribution-count');

  let totalDelivered = null;
  let distributionCount = null;
  const summaryStatus = DashboardState.domainState ? DashboardState.domainState.summary : 'IDLE';
  const rankingStatus = DashboardState.domainState ? DashboardState.domainState.ranking : 'IDLE';
  const areaRankingAll = Array.isArray(DashboardState.areaRanking) ? DashboardState.areaRanking : [];
  const hasUsableAreaRanking =
    rankingStatus !== 'ERROR' &&
    (areaRankingAll.length > 0 || rankingStatus === 'SUCCESS' || rankingStatus === 'STALE');
  const hasUsableSummary =
    Boolean(DashboardState.summary) &&
    summaryStatus !== 'ERROR' &&
    DashboardState.summary.success !== false;

  if (isAll) {
    if (hasUsableSummary && typeof DashboardState.summary.totalDistributedQty === 'number' && Number.isFinite(DashboardState.summary.totalDistributedQty)) {
      totalDelivered = DashboardState.summary.totalDistributedQty;
    } else if (hasUsableAreaRanking) {
      totalDelivered = areaRankingAll.reduce((acc, item) => acc + (Number(item.totalDistributedQty ?? item.count) || 0), 0);
    }

    if (hasUsableSummary && typeof DashboardState.summary.distributionCount === 'number' && Number.isFinite(DashboardState.summary.distributionCount)) {
      distributionCount = DashboardState.summary.distributionCount;
    } else if (hasUsableAreaRanking) {
      distributionCount = areaRankingAll.reduce((acc, item) => acc + (Number(item.distributionCount) || 0), 0);
    }
  } else {
    const rawCitySummaries = hasUsableSummary ? DashboardState.summary.citySummaries : null;
    const citySummary = Array.isArray(rawCitySummaries)
      ? rawCitySummaries.find(c => c && c.cityName === selected)
      : (rawCitySummaries && rawCitySummaries[selected]);
    if (citySummary && typeof citySummary.totalDistributedQty === 'number' && Number.isFinite(citySummary.totalDistributedQty)) {
      totalDelivered = citySummary.totalDistributedQty;
      distributionCount = (typeof citySummary.distributionCount === 'number' && Number.isFinite(citySummary.distributionCount))
        ? citySummary.distributionCount
        : null;
    } else if (hasUsableAreaRanking) {
      const matchedAreas = areaRankingAll.filter(a => a.cityName === selected);
      totalDelivered = matchedAreas.reduce((acc, a) => acc + (Number(a.totalDistributedQty ?? a.count) || 0), 0);
      distributionCount = matchedAreas.reduce((acc, a) => acc + (Number(a.distributionCount) || 0), 0);
    }
  }

  const deliveredStr = typeof totalDelivered === 'number' && Number.isFinite(totalDelivered)
    ? totalDelivered.toLocaleString()
    : '--';
  const distCountStr = typeof distributionCount === 'number' && Number.isFinite(distributionCount)
    ? distributionCount.toLocaleString()
    : '--';
  const kpiErrorTitle = (totalDelivered === null && (summaryStatus === 'ERROR' || rankingStatus === 'ERROR'))
    ? '集計データの取得に失敗しました。再同期をお待ちください。'
    : '';
  [totalRecordsEl, mTotalRecordsEl, distCountEl, mDistCountEl].forEach(el => {
    if (el && typeof el.setAttribute === 'function') {
      if (kpiErrorTitle) el.setAttribute('title', kpiErrorTitle);
      else if (typeof el.removeAttribute === 'function') el.removeAttribute('title');
    }
  });
  setKpiTextWithFeedback(totalRecordsEl, deliveredStr);
  setKpiTextWithFeedback(mTotalRecordsEl, deliveredStr);
  setKpiTextWithFeedback(distCountEl, distCountStr);
  setKpiTextWithFeedback(mDistCountEl, distCountStr);

  renderStockFacts(DashboardState.stocks, selected);

  const totalRosterEl = document.getElementById('fact-total-roster');
  const mTotalRosterEl = document.getElementById('mobile-fact-total-roster');
  const rosterCount = (DashboardState.roster || []).length;
  const rosterStr = rosterCount.toLocaleString();
  setKpiTextWithFeedback(totalRosterEl, rosterStr);
  setKpiTextWithFeedback(mTotalRosterEl, rosterStr);

  renderLiveFeed(DashboardState.liveRecords);

  if (DashboardState.currentFocus === 'records') renderMainStageRecords(DashboardState.ranking);
  if (DashboardState.currentFocus === 'stocks') renderMainStageStocks(DashboardState.stocks);
  if (DashboardState.currentFocus === 'roster') renderMainStageRoster(DashboardState.roster);
  if (DashboardState.currentFocus === 'requests') renderMainStageRequests(DashboardState.requests);

  const turnoutTargetCity = DashboardState.selectedPin?.cityName
    ? DashboardState.selectedPin.cityName
    : (DashboardState.selectedCity || 'ALL');
  renderRightTopTurnout(turnoutTargetCity);
  renderRightBottomAreaStats(DashboardState.selectedPin);

  if (DashboardState.activeMobileSheet === 'status') {
    renderMobileStatusSheet();
  } else if (DashboardState.activeMobileSheet === 'pin' && DashboardState.selectedPin) {
    renderMobilePinSheet(DashboardState.selectedPin);
  }

  syncPcDashboardCharts();
}

function syncPcDashboardCharts() {
  if (typeof window !== 'undefined' && window.PcDashboardCharts && typeof window.PcDashboardCharts.renderAll === 'function') {
    try {
      window.PcDashboardCharts.renderAll(DashboardState);
    } catch (err) {
      console.warn('[PcDashboardCharts Render Error]', err);
    }
  }
}

function getCityMasterIndex(location, masterCities) {
  if (!location || !masterCities || masterCities.length === 0) return 99999;
  
  const cityNames = masterCities.map(c => typeof c === 'string' ? c : (c.name || '')).filter(Boolean);

  const exactIdx = cityNames.indexOf(location);
  if (exactIdx !== -1) return exactIdx;

  for (let i = 0; i < cityNames.length; i++) {
    const city = cityNames[i];
    if (location.startsWith(city) || location.includes(city)) {
      return i;
    }
  }

  return 99999;
}

function renderStockFacts(stocks, selectedCity) {
  let totalStock = 0;

  stocks.forEach(s => {
    const loc = s.location || 'その他拠点';
    const count = Number(s.count) || 0;
    
    if (selectedCity === 'ALL' || loc === selectedCity) {
      totalStock += count;
    }
  });

  const totalStocksEl = document.getElementById('fact-total-stocks');
  const mTotalStocksEl = document.getElementById('mobile-fact-total-stocks');
  const stockStr = totalStock.toLocaleString();
  if (totalStocksEl) totalStocksEl.textContent = stockStr;
  if (mTotalStocksEl) mTotalStocksEl.textContent = stockStr;
}

const PC_LIVE_VISIBLE_SLOTS = 3;
const PC_LIVE_WINDOW_SLOTS = 5;
const PC_LIVE_CARD_DURATION_MS = 60000;
const PC_LIVE_FALLBACK_SLOT_WIDTH_PX = 300;
const PC_LIVE_MAX_FRAME_DELTA_MS = 1000;
const PC_LIVE_CURSOR_RESET_CODES = new Set([
  'CURSOR_EXPIRED',
  'CURSOR_SNAPSHOT_DRIFT',
  'CURSOR_PERIOD_MISMATCH',
  'INVALID_CURSOR'
]);

const PcLiveTickerState = {
  queue: [],
  activeSlots: [],
  lastFedKey: null,
  progress: 0,
  mode: 'empty',
  rafId: null,
  lastFrameTs: null,
  slotWidthPx: PC_LIVE_FALLBACK_SLOT_WIDTH_PX,
  mountedContainer: null,
  trackEl: null,
  backfillInFlight: false,
  backfillCursor: null,
  backfillHasMore: false,
  backfillComplete: false,
  backfillExpectedTotal: 0,
  backfillError: null,
  periodId: null
};

function isPcLiveViewport() {
  return typeof window !== 'undefined' && typeof window.innerWidth === 'number' && window.innerWidth >= 1024;
}

function isPcLiveDocumentVisible() {
  return typeof document === 'undefined' || document.visibilityState !== 'hidden';
}

function isPcLiveReducedMotion() {
  try {
    return typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches === true;
  } catch (_) {
    return false;
  }
}

function getPcLiveRecordKey(rec) {
  return getHistoryRecordKey(rec);
}

function getPcLiveRecordEpochMs(rec) {
  if (!rec || typeof rec !== 'object') return 0;
  if (typeof rec.timestamp === 'number' && Number.isFinite(rec.timestamp)) {
    return rec.timestamp;
  }
  if (typeof rec.occurredAt === 'string' && rec.occurredAt.trim()) {
    const parsed = Date.parse(rec.occurredAt.trim());
    if (Number.isFinite(parsed)) return parsed;
  }
  if (typeof rec.timestamp === 'string' && rec.timestamp.trim()) {
    const raw = rec.timestamp.trim();
    const normalized = raw.includes('/') ? raw.replace(/\//g, '-') : raw;
    const parsed = Date.parse(normalized);
    if (Number.isFinite(parsed)) return parsed;
  }
  return 0;
}

function comparePcLiveRecordsAsc(a, b) {
  const ta = getPcLiveRecordEpochMs(a);
  const tb = getPcLiveRecordEpochMs(b);
  if (ta !== tb) return ta - tb;
  const oa = String((a && (a.occurredAt || a.timestamp || a.time)) || '');
  const ob = String((b && (b.occurredAt || b.timestamp || b.time)) || '');
  if (oa !== ob) return oa < ob ? -1 : 1;
  const ra = Number(a && a.rowId) || 0;
  const rb = Number(b && b.rowId) || 0;
  if (ra !== rb) return ra - rb;
  const ka = getPcLiveRecordKey(a);
  const kb = getPcLiveRecordKey(b);
  if (ka !== kb) return ka < kb ? -1 : 1;
  return 0;
}

function findPcLiveRecordIndex(targetKey) {
  if (!targetKey) return -1;
  const q = PcLiveTickerState.queue;
  for (let i = 0; i < q.length; i++) {
    if (getPcLiveRecordKey(q[i]) === targetKey) return i;
  }
  return -1;
}

function stopPcLiveTickerAnimation() {
  if (PcLiveTickerState.rafId !== null) {
    if (typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(PcLiveTickerState.rafId);
    }
    PcLiveTickerState.rafId = null;
  }
  PcLiveTickerState.lastFrameTs = null;
}

function resetPcLiveTickerState(nextPeriodId = null) {
  stopPcLiveTickerAnimation();
  PcLiveTickerState.queue = [];
  PcLiveTickerState.activeSlots = [];
  PcLiveTickerState.lastFedKey = null;
  PcLiveTickerState.progress = 0;
  PcLiveTickerState.mode = 'empty';
  PcLiveTickerState.trackEl = null;
  PcLiveTickerState.backfillInFlight = false;
  PcLiveTickerState.backfillCursor = null;
  PcLiveTickerState.backfillHasMore = false;
  PcLiveTickerState.backfillComplete = false;
  PcLiveTickerState.backfillExpectedTotal = 0;
  PcLiveTickerState.backfillError = null;
  PcLiveTickerState.periodId = nextPeriodId || null;
  delete _renderFingerprints['live-feed'];
}

function initPcLiveActiveSlotsFromQueue() {
  const q = PcLiveTickerState.queue;
  const n = q.length;
  if (n === 0) {
    PcLiveTickerState.mode = 'empty';
    PcLiveTickerState.activeSlots = [];
    PcLiveTickerState.lastFedKey = null;
    PcLiveTickerState.progress = 0;
    return;
  }
  if (n < PC_LIVE_VISIBLE_SLOTS) {
    PcLiveTickerState.mode = 'static';
    PcLiveTickerState.activeSlots = q.slice().reverse();
    PcLiveTickerState.lastFedKey = getPcLiveRecordKey(q[n - 1]);
    PcLiveTickerState.progress = 0;
    return;
  }
  PcLiveTickerState.mode = 'loop';
  PcLiveTickerState.progress = 0;
  const incomingLeft = q[PC_LIVE_VISIBLE_SLOTS % n];
  PcLiveTickerState.activeSlots = [
    incomingLeft,
    q[2 % n],
    q[1 % n],
    q[0],
    q[n - 1]
  ];
  PcLiveTickerState.lastFedKey = getPcLiveRecordKey(incomingLeft);
}

function ingestPcLiveRecords(records, { isBackfill = false } = {}) {
  const list = Array.isArray(records) ? records.filter(Boolean) : [];
  if (list.length === 0) {
    if (!isBackfill && PcLiveTickerState.queue.length > 0) {
      resetPcLiveTickerState(DashboardState.activePeriodId || null);
      return { structureChanged: true };
    }
    return { structureChanged: false };
  }

  const dedupedIncoming = [];
  const incomingSeen = new Set();
  for (let i = 0; i < list.length; i++) {
    const rec = list[i];
    const key = getPcLiveRecordKey(rec);
    if (!key || incomingSeen.has(key)) continue;
    incomingSeen.add(key);
    dedupedIncoming.push(rec);
  }
  if (dedupedIncoming.length === 0) {
    return { structureChanged: false };
  }
  dedupedIncoming.sort(comparePcLiveRecordsAsc);

  if (
    !isBackfill &&
    DashboardState.activePeriodId &&
    PcLiveTickerState.periodId &&
    DashboardState.activePeriodId !== PcLiveTickerState.periodId
  ) {
    resetPcLiveTickerState(DashboardState.activePeriodId);
  }

  if (PcLiveTickerState.queue.length === 0) {
    PcLiveTickerState.periodId = DashboardState.activePeriodId || PcLiveTickerState.periodId;
    PcLiveTickerState.queue = dedupedIncoming.slice();
    initPcLiveActiveSlotsFromQueue();
    return { structureChanged: true };
  }

  const keyToIndex = new Map();
  for (let i = 0; i < PcLiveTickerState.queue.length; i++) {
    keyToIndex.set(getPcLiveRecordKey(PcLiveTickerState.queue[i]), i);
  }

  let hasOverlap = false;
  const newUnique = [];
  for (let i = 0; i < dedupedIncoming.length; i++) {
    const rec = dedupedIncoming[i];
    const key = getPcLiveRecordKey(rec);
    if (keyToIndex.has(key)) {
      hasOverlap = true;
      PcLiveTickerState.queue[keyToIndex.get(key)] = rec;
    } else {
      newUnique.push(rec);
    }
  }

  if (!isBackfill && !hasOverlap) {
    const latestExisting = PcLiveTickerState.queue[PcLiveTickerState.queue.length - 1];
    const oldestIncoming = dedupedIncoming[0];
    if (comparePcLiveRecordsAsc(oldestIncoming, latestExisting) <= 0) {
      resetPcLiveTickerState(DashboardState.activePeriodId || null);
      PcLiveTickerState.queue = dedupedIncoming.slice();
      initPcLiveActiveSlotsFromQueue();
      return { structureChanged: true };
    }
  }

  if (newUnique.length === 0) {
    return { structureChanged: false };
  }

  if (isBackfill) {
    PcLiveTickerState.queue = PcLiveTickerState.queue.concat(newUnique).sort(comparePcLiveRecordsAsc);
  } else {
    const latestExisting = PcLiveTickerState.queue[PcLiveTickerState.queue.length - 1];
    const olderNew = [];
    const tailNew = [];
    for (let i = 0; i < newUnique.length; i++) {
      if (comparePcLiveRecordsAsc(newUnique[i], latestExisting) >= 0) {
        tailNew.push(newUnique[i]);
      } else {
        olderNew.push(newUnique[i]);
      }
    }
    if (olderNew.length > 0) {
      PcLiveTickerState.queue = PcLiveTickerState.queue.concat(olderNew).sort(comparePcLiveRecordsAsc);
    }
    if (tailNew.length > 0) {
      PcLiveTickerState.queue = PcLiveTickerState.queue.concat(tailNew);
    }
  }

  if (PcLiveTickerState.mode === 'loop') {
    if (
      PcLiveTickerState.mountedContainer &&
      typeof PcLiveTickerState.mountedContainer.querySelector === 'function'
    ) {
      const vp = PcLiveTickerState.mountedContainer.querySelector('.pm-live-ticker-viewport');
      if (vp && typeof vp.setAttribute === 'function') {
        vp.setAttribute('data-live-total', String(PcLiveTickerState.queue.length));
      }
    }
    return { structureChanged: false };
  }

  initPcLiveActiveSlotsFromQueue();
  return { structureChanged: true };
}

function buildPcLiveCardHtml(rec) {
  const areaText = rec.cityName && rec.townName
    ? `${rec.cityName} ${rec.townName}`
    : (rec.townName || rec.cityName || `エリア #${rec.rowId}`);
  const qty = Number(rec.distributedQty ?? rec.count ?? 0);
  const isZero = rec.isPositive === false || qty <= 0;
  const countStr = qty.toLocaleString();
  const timeStr = rec.time || (rec.occurredAt ? formatManagerOccurredAtJst(rec.occurredAt) : '--:--');
  const recKey = getPcLiveRecordKey(rec);

  return `
    <div class="pm-live-ticker-slot" data-live-key="${escapeHtml(recKey)}">
      <div class="pm-live-ticker-card">
        <span class="w-1.5 h-1.5 rounded-full ${isZero ? 'bg-textSub/50' : 'bg-brand'} flex-shrink-0"></span>
        <span class="font-mono text-textSub text-[10px] whitespace-nowrap flex-shrink-0 pm-num">${escapeHtml(timeStr)}</span>
        <span class="pm-dash-id-tag">${escapeHtml(rec.staffId || '--')}</span>
        <span class="font-medium text-white truncate min-w-0 flex-1 text-[11px]">${escapeHtml(areaText)}</span>
        <span class="font-mono font-bold ${isZero ? 'text-textSub' : 'text-white'} text-[11px] flex-shrink-0 pm-num">${isZero ? '0枚記録' : `${countStr}<span class="text-[9px] font-normal text-textSub ml-0.5">枚</span>`}</span>
      </div>
    </div>
  `;
}

function measurePcLiveSlotWidth(containerEl) {
  if (!containerEl) return PcLiveTickerState.slotWidthPx || PC_LIVE_FALLBACK_SLOT_WIDTH_PX;
  let measured = 0;
  try {
    if (typeof containerEl.querySelector === 'function') {
      const slotEl = containerEl.querySelector('.pm-live-ticker-slot');
      if (slotEl && typeof slotEl.getBoundingClientRect === 'function') {
        const w = slotEl.getBoundingClientRect().width;
        if (Number.isFinite(w) && w > 0) measured = w;
      }
      if (measured <= 0) {
        const vpEl = containerEl.querySelector('.pm-live-ticker-viewport');
        if (vpEl && typeof vpEl.getBoundingClientRect === 'function') {
          const vw = vpEl.getBoundingClientRect().width;
          if (Number.isFinite(vw) && vw > 0) measured = vw / PC_LIVE_VISIBLE_SLOTS;
        }
      }
    }
    if (measured <= 0 && typeof containerEl.getBoundingClientRect === 'function') {
      const cw = containerEl.getBoundingClientRect().width;
      if (Number.isFinite(cw) && cw > 0) measured = cw / PC_LIVE_VISIBLE_SLOTS;
    }
  } catch (_) {
    // Keep fallback width
  }
  if (measured > 0) {
    PcLiveTickerState.slotWidthPx = measured;
  }
  return PcLiveTickerState.slotWidthPx || PC_LIVE_FALLBACK_SLOT_WIDTH_PX;
}

function applyPcLiveTickerTransform() {
  const trackEl = PcLiveTickerState.trackEl;
  if (!trackEl || !trackEl.style) return;
  if (PcLiveTickerState.mode !== 'loop' || isPcLiveReducedMotion()) {
    trackEl.style.transform = 'translate3d(0px, 0, 0)';
    return;
  }
  const slotW = PcLiveTickerState.slotWidthPx > 0 ? PcLiveTickerState.slotWidthPx : PC_LIVE_FALLBACK_SLOT_WIDTH_PX;
  const offsetPx = PcLiveTickerState.progress * slotW;
  trackEl.style.transform = `translate3d(${offsetPx.toFixed(3)}px, 0, 0)`;
}

function renderPcLiveTickerDom(containerEl) {
  if (!containerEl) return;
  PcLiveTickerState.mountedContainer = containerEl;

  if (PcLiveTickerState.mode === 'empty' || PcLiveTickerState.activeSlots.length === 0) {
    PcLiveTickerState.trackEl = null;
    if (shouldSkipRender('live-feed', containerEl, 'EMPTY')) return;
    containerEl.innerHTML = `<div class="text-[11px] text-textSub/60 py-0.5">配布実績データはありません</div>`;
    return;
  }

  const trackMod = PcLiveTickerState.mode === 'loop'
    ? 'pm-live-ticker-track--loop'
    : 'pm-live-ticker-track--static';
  const slotsHtml = PcLiveTickerState.activeSlots.map(buildPcLiveCardHtml).join('');
  containerEl.innerHTML = `<div class="pm-live-ticker-viewport" data-live-mode="${PcLiveTickerState.mode}" data-live-total="${PcLiveTickerState.queue.length}"><div class="pm-live-ticker-track ${trackMod}">${slotsHtml}</div></div>`;
  _renderFingerprints['live-feed'] = `ACTIVE:${PcLiveTickerState.mode}:${PcLiveTickerState.activeSlots.map(getPcLiveRecordKey).join('|')}`;
  PcLiveTickerState.trackEl = typeof containerEl.querySelector === 'function'
    ? containerEl.querySelector('.pm-live-ticker-track')
    : null;
  measurePcLiveSlotWidth(containerEl);
  applyPcLiveTickerTransform();
}

function shiftPcLiveTickerByOneCard() {
  const q = PcLiveTickerState.queue;
  if (!Array.isArray(q) || q.length < PC_LIVE_VISIBLE_SLOTS || PcLiveTickerState.activeSlots.length !== PC_LIVE_WINDOW_SLOTS) {
    return false;
  }
  const prevIdx = findPcLiveRecordIndex(PcLiveTickerState.lastFedKey);
  const nextIdx = prevIdx === -1 ? 0 : (prevIdx + 1) % q.length;
  const nextRec = q[nextIdx];
  const prevSlots = PcLiveTickerState.activeSlots;

  PcLiveTickerState.activeSlots = [
    nextRec,
    prevSlots[0],
    prevSlots[1],
    prevSlots[2],
    prevSlots[3]
  ];
  PcLiveTickerState.lastFedKey = getPcLiveRecordKey(nextRec);
  return true;
}

function advancePcLiveTickerFrame(dtMs, { clamp = true } = {}) {
  if (PcLiveTickerState.mode !== 'loop' || PcLiveTickerState.queue.length < PC_LIVE_VISIBLE_SLOTS) {
    return false;
  }
  const rawDt = Number.isFinite(dtMs) && dtMs > 0 ? dtMs : 0;
  const safeDt = clamp ? Math.min(rawDt, PC_LIVE_MAX_FRAME_DELTA_MS) : rawDt;
  if (safeDt <= 0) return false;

  PcLiveTickerState.progress += safeDt / PC_LIVE_CARD_DURATION_MS;
  let shifted = false;
  while (PcLiveTickerState.progress >= 1) {
    PcLiveTickerState.progress -= 1;
    if (shiftPcLiveTickerByOneCard()) {
      shifted = true;
    } else {
      PcLiveTickerState.progress = 0;
      break;
    }
  }

  if (shifted) {
    const containerEl = PcLiveTickerState.mountedContainer ||
      (typeof document !== 'undefined' && typeof document.getElementById === 'function'
        ? document.getElementById('live-feed-container')
        : null);
    if (containerEl) {
      renderPcLiveTickerDom(containerEl);
    }
  } else {
    applyPcLiveTickerTransform();
  }
  return shifted;
}

function shouldRunPcLiveTickerAnimation() {
  return (
    PcLiveTickerState.mode === 'loop' &&
    PcLiveTickerState.queue.length >= PC_LIVE_VISIBLE_SLOTS &&
    isPcLiveViewport() &&
    isPcLiveDocumentVisible() &&
    typeof requestAnimationFrame === 'function'
  );
}

function pcLiveTickerRafTick(nowMs) {
  PcLiveTickerState.rafId = null;
  if (!shouldRunPcLiveTickerAnimation()) {
    PcLiveTickerState.lastFrameTs = null;
    return;
  }
  const ts = typeof nowMs === 'number' && Number.isFinite(nowMs) ? nowMs : Date.now();
  if (PcLiveTickerState.lastFrameTs !== null) {
    const rawDt = ts - PcLiveTickerState.lastFrameTs;
    if (rawDt > 0) {
      advancePcLiveTickerFrame(rawDt, { clamp: true });
    }
  }
  PcLiveTickerState.lastFrameTs = ts;
  if (shouldRunPcLiveTickerAnimation()) {
    PcLiveTickerState.rafId = requestAnimationFrame(pcLiveTickerRafTick);
  }
}

function syncPcLiveTickerAnimation() {
  if (!shouldRunPcLiveTickerAnimation()) {
    stopPcLiveTickerAnimation();
    return;
  }
  if (PcLiveTickerState.rafId === null) {
    PcLiveTickerState.lastFrameTs = null;
    PcLiveTickerState.rafId = requestAnimationFrame(pcLiveTickerRafTick);
  }
}

function handlePcLiveTickerResize() {
  if (!isPcLiveViewport()) {
    stopPcLiveTickerAnimation();
    return;
  }
  if (PcLiveTickerState.mountedContainer) {
    measurePcLiveSlotWidth(PcLiveTickerState.mountedContainer);
    applyPcLiveTickerTransform();
  }
  syncPcLiveTickerAnimation();
  if (PcLiveTickerState.backfillHasMore && !PcLiveTickerState.backfillComplete && !PcLiveTickerState.backfillInFlight) {
    maybeBackfillPcLiveHistory(_syncSessionEpoch);
  }
}

function updatePcLiveBackfillMetadata(expectedTotal, truncated) {
  const safeTotal = Number.isFinite(Number(expectedTotal)) ? Number(expectedTotal) : PcLiveTickerState.queue.length;
  PcLiveTickerState.backfillExpectedTotal = Math.max(safeTotal, PcLiveTickerState.queue.length);
  if (!truncated && PcLiveTickerState.queue.length >= PcLiveTickerState.backfillExpectedTotal) {
    PcLiveTickerState.backfillHasMore = false;
    PcLiveTickerState.backfillComplete = true;
    PcLiveTickerState.backfillCursor = null;
    PcLiveTickerState.backfillError = null;
  } else if (PcLiveTickerState.queue.length < PcLiveTickerState.backfillExpectedTotal || (truncated && !PcLiveTickerState.backfillComplete)) {
    PcLiveTickerState.backfillHasMore = true;
    PcLiveTickerState.backfillComplete = false;
  }
}

async function maybeBackfillPcLiveHistory(expectedEpoch = _syncSessionEpoch) {
  if (PcLiveTickerState.backfillInFlight) return;
  if (!isPcLiveViewport()) return;
  if (!PcLiveTickerState.backfillHasMore || PcLiveTickerState.backfillComplete) return;
  if (typeof callApiPost !== 'function') return;
  if (expectedEpoch !== _syncSessionEpoch) return;

  PcLiveTickerState.backfillInFlight = true;
  PcLiveTickerState.backfillError = null;

  try {
    const hadCursor = Boolean(PcLiveTickerState.backfillCursor);
    const firstPayload = hadCursor
      ? { limit: 200, cursor: PcLiveTickerState.backfillCursor }
      : { limit: 200 };

    let res;
    try {
      res = await callApiPost('getDistributionRecords', firstPayload);
    } catch (err) {
      if (hadCursor && PC_LIVE_CURSOR_RESET_CODES.has(err && err.code)) {
        PcLiveTickerState.backfillCursor = null;
        if (expectedEpoch !== _syncSessionEpoch) return;
        res = await callApiPost('getDistributionRecords', { limit: 200 });
      } else {
        throw err;
      }
    }

    if (expectedEpoch !== _syncSessionEpoch) return;
    if (!res || res.success !== true || !Array.isArray(res.records)) {
      const failErr = new Error((res && res.message) || 'PC LIVE 過去履歴の取得に失敗しました');
      failErr.code = (res && res.code) || 'PC_LIVE_BACKFILL_FAILED';
      throw failErr;
    }

    let activeRes = res;
    const beforeCount = PcLiveTickerState.queue.length;
    const firstMerge = ingestPcLiveRecords(activeRes.records, { isBackfill: true });

    if (
      !hadCursor &&
      activeRes.hasMore &&
      activeRes.nextCursor &&
      PcLiveTickerState.queue.length === beforeCount
    ) {
      const page2Res = await callApiPost('getDistributionRecords', {
        limit: 200,
        cursor: activeRes.nextCursor
      });
      if (expectedEpoch !== _syncSessionEpoch) return;
      if (!page2Res || page2Res.success !== true || !Array.isArray(page2Res.records)) {
        const page2Err = new Error((page2Res && page2Res.message) || 'PC LIVE 過去履歴ページ2の取得に失敗しました');
        page2Err.code = (page2Res && page2Res.code) || 'PC_LIVE_BACKFILL_FAILED';
        throw page2Err;
      }
      activeRes = page2Res;
      const secondMerge = ingestPcLiveRecords(activeRes.records, { isBackfill: true });
      if (secondMerge.structureChanged && PcLiveTickerState.mountedContainer) {
        renderPcLiveTickerDom(PcLiveTickerState.mountedContainer);
      }
    } else if (firstMerge.structureChanged && PcLiveTickerState.mountedContainer) {
      renderPcLiveTickerDom(PcLiveTickerState.mountedContainer);
    }

    if (expectedEpoch !== _syncSessionEpoch) return;

    const metaTotal = activeRes.snapshotMeta?.expectedTotalCount ?? activeRes.snapshotMeta?.totalCount ?? activeRes.totalCount;
    if (typeof metaTotal === 'number' && Number.isFinite(metaTotal)) {
      PcLiveTickerState.backfillExpectedTotal = Math.max(metaTotal, PcLiveTickerState.queue.length);
    }

    const hasMore = Boolean(activeRes.hasMore && activeRes.nextCursor);
    PcLiveTickerState.backfillCursor = hasMore ? activeRes.nextCursor : null;
    PcLiveTickerState.backfillHasMore = hasMore;
    PcLiveTickerState.backfillComplete = !hasMore && PcLiveTickerState.queue.length >= PcLiveTickerState.backfillExpectedTotal;
    PcLiveTickerState.backfillError = null;
    syncPcLiveTickerAnimation();
  } catch (err) {
    if (expectedEpoch !== _syncSessionEpoch) return;
    if (PC_LIVE_CURSOR_RESET_CODES.has(err && err.code)) {
      PcLiveTickerState.backfillCursor = null;
    }
    PcLiveTickerState.backfillComplete = false;
    PcLiveTickerState.backfillHasMore = true;
    PcLiveTickerState.backfillError = (err && err.message) || 'PC LIVE 過去履歴の取得に失敗しました';
    console.warn('[maybeBackfillPcLiveHistory Error]', err);
  } finally {
    if (expectedEpoch === _syncSessionEpoch) {
      PcLiveTickerState.backfillInFlight = false;
    }
  }
}


function renderLiveFeed(liveRecords) {
  const containerEl = document.getElementById('live-feed-container');
  if (!containerEl) return;

  const records = Array.isArray(liveRecords) ? liveRecords : [];
  if (records.length === 0) {
    if (PcLiveTickerState.mode !== 'empty' || PcLiveTickerState.queue.length > 0) {
      resetPcLiveTickerState(DashboardState.activePeriodId || null);
    }
    renderPcLiveTickerDom(containerEl);
    return;
  }

  const mergeRes = ingestPcLiveRecords(records, { isBackfill: false });
  const containerEmpty = typeof containerEl.innerHTML !== 'string' || !containerEl.innerHTML.trim();
  const containerChanged = PcLiveTickerState.mountedContainer !== containerEl;
  const needsMount = mergeRes.structureChanged || containerEmpty || containerChanged || !containerEl.innerHTML.includes('pm-live-ticker-viewport');

  if (needsMount) {
    renderPcLiveTickerDom(containerEl);
  } else {
    measurePcLiveSlotWidth(containerEl);
    applyPcLiveTickerTransform();
  }
  syncPcLiveTickerAnimation();
}


function getLatestElection(electionData) {
  if (!electionData || !Array.isArray(electionData.elections) || electionData.elections.length === 0) {
    return null;
  }
  return electionData.elections.reduce((latest, current) => {
    if (!latest || !latest.electionDate) return current;
    if (!current || !current.electionDate) return latest;
    return String(current.electionDate) > String(latest.electionDate) ? current : latest;
  }, null);
}

function getMunicipalityTurnout(electionData, cityName) {
  const isAll = !cityName || cityName === 'ALL';
  const targetName = isAll ? '全域' : cityName;

  if (!electionData || !Array.isArray(electionData.elections) || electionData.elections.length === 0) {
    return {
      name: targetName,
      electionType: 'local',
      electionName: '選挙データ',
      electionDate: '--',
      turnout: '--',
      prevTurnout: '--',
      showDiff: false,
      diffPt: '±0.00',
      diffIcon: '',
      history: [],
      eligibleVoters: null,
      voters: null,
      nationalTurnout: '--',
      districtTurnout: '--'
    };
  }

  const elections = electionData.elections.slice().sort((a, b) => {
    const dateA = a && a.electionDate ? String(a.electionDate) : '';
    const dateB = b && b.electionDate ? String(b.electionDate) : '';
    if (dateA && dateB && dateA !== dateB) {
      return dateB > dateA ? 1 : -1;
    }
    return 0;
  });
  const currentElection = getLatestElection(electionData) || elections[0] || {};
  const prevElection = elections.find(e => e !== currentElection) || {};

  // 各選挙オブジェクトの electionType を優先（未指定時は national プロパティの有無で自動フォールバック）
  const electionType = currentElection.electionType || (currentElection.national !== undefined ? 'national' : 'local');

  const isSingleMunicipalityContext = !Array.isArray(DashboardState.cities) || DashboardState.cities.length <= 1;

  const getCityValue = (election) => {
    if (!election) return null;

    // A. Target = ALL (選挙区全域)
    if (isAll) {
      const pDistrict = parseTurnoutPercent(election.districtTurnout);
      if (pDistrict !== null) return pDistrict;
      const pTurnout = parseTurnoutPercent(election.turnout);
      if (pTurnout !== null) return pTurnout;
      const pDistrict3 = parseTurnoutPercent(election.district3);
      if (pDistrict3 !== null) return pDistrict3;
      return null;
    }

    // B & C. Target = 特定自治体名 (cityName)
    const munis = (election.municipalities && typeof election.municipalities === 'object') ? election.municipalities : null;
    if (munis) {
      const pExact = parseTurnoutPercent(munis[cityName]);
      if (pExact !== null) return pExact;
      const cleanTarget = cityName.replace(/（一部）/g, '').replace(/市|町|村|郡/g, '').trim();
      if (cleanTarget) {
        for (const [key, val] of Object.entries(munis)) {
          const cleanKey = key.replace(/（一部）/g, '').replace(/市|町|村|郡/g, '').trim();
          if (cleanKey && (cleanTarget.includes(cleanKey) || cleanKey.includes(cleanTarget))) {
            const pMatch = parseTurnoutPercent(val);
            if (pMatch !== null) return pMatch;
          }
        }
      }
    }

    if (Array.isArray(election.municipalitiesTurnout)) {
      const found = election.municipalitiesTurnout.find(m => {
        const mClean = (m.name || '').replace(/（一部）/g, '').trim();
        return mClean && (cityName.includes(mClean) || mClean.includes(cityName));
      });
      if (found) {
        const pArr = parseTurnoutPercent(found.turnout);
        if (pArr !== null) return pArr;
      }
    }

    // C. 単一自治体コンテキスト (DashboardState.cities.length <= 1) かつ自治体別構造が無い場合のみ election.turnout を許可
    const hasMunicipalityBreakdown = (munis && Object.keys(munis).length > 0) ||
      (Array.isArray(election.municipalitiesTurnout) && election.municipalitiesTurnout.length > 0);
    if (isSingleMunicipalityContext && !hasMunicipalityBreakdown) {
      const pSingle = parseTurnoutPercent(election.turnout);
      if (pSingle !== null) return pSingle;
    }

    // 複数自治体Dashboardで自治体値が見つからない場合、地区全体値 (districtTurnout / turnout) への偽Fallbackは禁止
    return null;
  };

  const currentVal = getCityValue(currentElection);
  const prevVal = elections.length >= 2 ? getCityValue(prevElection) : null;

  let diffPt = '±0.00';
  let diffIcon = '';
  let showDiff = false;
  if (elections.length >= 2 && currentVal !== null && prevVal !== null) {
    showDiff = true;
    const diff = Number((currentVal - prevVal).toFixed(2));
    if (diff > 0) {
      diffPt = `+${diff.toFixed(2)}`;
      diffIcon = '▲';
    } else if (diff < 0) {
      diffPt = `${diff.toFixed(2)}`;
      diffIcon = '▼';
    } else {
      diffPt = '±0.00';
      diffIcon = '';
    }
  }

  const history = elections.map(e => {
    const val = getCityValue(e);
    return {
      year: e.year || (e.electionDate ? e.electionDate.substring(0, 4) : '--'),
      turnout: val !== null ? val.toFixed(2) : '--'
    };
  });

  // 国政選挙フィールド（厳密欠損判定・空文字/null/範囲外の0.00%誤変換防止）
  const natRaw = currentElection.national !== undefined ? currentElection.national : currentElection.nationalTurnout;
  const natParsed = parseTurnoutPercent(natRaw);
  const natTurnout = natParsed !== null ? natParsed.toFixed(2) : '--';

  const distRaw = currentElection.districtTurnout !== undefined ? currentElection.districtTurnout : currentElection.district3;
  const distParsed = parseTurnoutPercent(distRaw);
  const distTurnout = distParsed !== null ? distParsed.toFixed(2) : '--';

  return {
    name: targetName,
    electionType: electionType,
    electionName: currentElection.electionName || '選挙',
    electionDate: currentElection.electionDate ? currentElection.electionDate.substring(0, 7).replace('-', '/') : '--',
    turnout: currentVal !== null ? currentVal.toFixed(2) : '--',
    prevTurnout: prevVal !== null ? prevVal.toFixed(2) : '--',
    showDiff: showDiff,
    diffPt: diffPt,
    diffIcon: diffIcon,
    history: history,
    eligibleVoters: currentElection.eligibleVoters !== undefined ? currentElection.eligibleVoters : null,
    voters: currentElection.voters !== undefined ? currentElection.voters : null,
    nationalTurnout: natTurnout,
    districtTurnout: distTurnout
  };
}

function parseTurnoutPercent(raw) {
  if (raw === null || raw === undefined || typeof raw === 'boolean') return null;
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (trimmed === '' || trimmed === '--') return null;
    const parsed = Number(trimmed);
    if (!Number.isFinite(parsed) || parsed < 0 || parsed > 100) return null;
    return parsed;
  }
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw) || raw < 0 || raw > 100) return null;
    return raw;
  }
  return null;
}

function buildTurnoutHistoryBarsHtml(history) {
  if (!Array.isArray(history) || history.length === 0) return '';
  const scrollStyle = history.length > 3 ? ' style="max-height: 96px; overflow-y: auto; padding-right: 4px;"' : '';
  return `
    <div class="pt-2 border-t border-white/10">
      <div class="text-xs font-bold text-textSub mb-1.5 flex items-center justify-between">
        <span>投票率の推移</span>
        <span class="text-[11px] font-normal text-textSub/70">過去${history.length}回</span>
      </div>
      <div class="pm-turnout-bars"${scrollStyle}>
        ${history.map((h, idx) => {
          const pct = parseTurnoutPercent(h ? h.turnout : null);
          const yearStr = h && h.year !== undefined && h.year !== null && String(h.year).trim() !== '' ? String(h.year) : '--';
          const valueLabel = pct !== null ? `${escapeHtml(String(h.turnout).trim())}%` : '--';
          const fillHtml = pct !== null
            ? `<div class="pm-turnout-bar-fill ${idx === 0 ? 'is-latest' : ''}" style="width: ${pct}%;"></div>`
            : '';
          return `
            <div class="pm-turnout-bar-row">
              <span class="pm-turnout-bar-year">${escapeHtml(yearStr)}年</span>
              <div class="pm-turnout-bar-track" aria-hidden="true">${fillHtml}</div>
              <span class="pm-turnout-bar-val">${valueLabel}</span>
            </div>
          `;
        }).join('')}
      </div>
    </div>
  `;
}

function renderRightTopTurnout(selectedCity) {
  const containerEl = document.getElementById('right-slot-top');
  if (!containerEl) return;

  const data = getMunicipalityTurnout(DashboardState.electionTurnout, selectedCity);
  const fp = JSON.stringify([selectedCity || 'ALL', data]);
  if (shouldSkipRender('right-slot-top', containerEl, fp)) return;

  const historyHtml = buildTurnoutHistoryBarsHtml(data.history);

  // 中段比較行の切り替え:
  // local または (eligibleVoters/voters が存在する場合) は「有権者 / 投票者」
  // national の場合は「全国 / 全域」
  let subInfoHtml = '';
  if (data.electionType === 'local' || (data.eligibleVoters != null && data.voters != null)) {
    const evText = data.eligibleVoters != null ? Number(data.eligibleVoters).toLocaleString() + '人' : '--';
    const vText = data.voters != null ? Number(data.voters).toLocaleString() + '人' : '--';
    subInfoHtml = `
      <div class="pt-2 border-t border-white/10 flex items-center justify-between text-xs text-textSub font-mono pm-num">
        <div>有権者: <span class="text-white font-semibold">${evText}</span></div>
        <div>投票者: <span class="text-white font-semibold">${vText}</span></div>
      </div>
    `;
  } else {
    const natPct = parseTurnoutPercent(data.nationalTurnout);
    const distPct = parseTurnoutPercent(data.districtTurnout);
    const natText = natPct !== null ? `${escapeHtml(String(data.nationalTurnout).trim())}%` : '--';
    const distText = distPct !== null ? `${escapeHtml(String(data.districtTurnout).trim())}%` : '--';
    subInfoHtml = `
      <div class="pt-2 border-t border-white/10 flex items-center justify-between text-xs text-textSub font-mono pm-num">
        <div>全国: <span class="text-white font-semibold">${natText}</span></div>
        <div>全域: <span class="text-white font-semibold">${distText}</span></div>
      </div>
    `;
  }

  // 前回比バッジ（履歴が1件しかない場合は非表示）
  const diffBadgeHtml = data.showDiff
    ? `
      <span class="inline-flex items-center gap-1 text-xs font-mono font-medium text-textSub bg-white/[0.04] border border-white/10 px-2.5 py-1 rounded whitespace-nowrap flex-shrink-0 pm-num">
        前回比 ${escapeHtml(data.diffPt)}pt <span>${escapeHtml(data.diffIcon)}</span>
      </span>
    `
    : '';

  const mainPct = parseTurnoutPercent(data.turnout);
  const mainTurnoutHtml = mainPct !== null
    ? `${escapeHtml(String(data.turnout).trim())}<span class="text-base font-normal text-textSub ml-0.5">%</span>`
    : '--';

  containerEl.innerHTML = `
    <div class="flex flex-col justify-between h-full">
      <!-- セクション1: ヘッダー -->
      <div class="flex items-center justify-between pb-2 border-b border-white/10">
        <div class="flex items-center gap-1.5 text-sm font-bold text-white tracking-wide">
          <svg class="pm-icon pm-icon--md text-brandLight" aria-hidden="true"><use href="../shared/ui/icons.svg#pm-bar-chart"></use></svg>
          <span>投票率データ</span>
        </div>
        <span class="text-xs font-bold text-brandLight bg-brand/10 border border-brand/25 px-2.5 py-0.5 rounded">${escapeHtml(data.name)}</span>
      </div>

      <!-- セクション2: メイン投票率 + 選挙名 -->
      <div>
        <div class="flex items-center justify-between gap-2">
          <div class="text-[28px] font-mono font-bold text-white tracking-tight leading-none pm-num">
            ${mainTurnoutHtml}
          </div>
          <div class="text-right flex-shrink-0">
            ${diffBadgeHtml}
          </div>
        </div>
        <div class="text-xs text-textSub mt-1.5 font-medium truncate" title="${escapeHtml(data.electionName)} (${escapeHtml(data.electionDate)})">
          ${escapeHtml(data.electionName)} <span class="font-mono">(${escapeHtml(data.electionDate)})</span>
        </div>
      </div>

      <!-- セクション3: 有権者・投票者 -->
      ${subInfoHtml}

      <!-- セクション4: 投票率の推移 (0-100% 同一尺度ミニ比例バー) -->
      ${historyHtml}
    </div>
  `;
}


function hasAreaHistory(rowId) {
  const rid = Number(rowId);
  if (!Number.isFinite(rid)) return false;
  const completedList = (DashboardState.globalPinStatus && DashboardState.globalPinStatus.completed) || [];
  const zeroOnlyList = (DashboardState.globalPinStatus && DashboardState.globalPinStatus.zeroOnlyHistoryAreas) || [];
  return completedList.includes(rid) || zeroOnlyList.includes(rid);
}


function resolveAreaLatestResultState(rowId) {
  const rid = Number(rowId);
  const cached = (DashboardState.areaHistoryCache && Number.isFinite(rid))
    ? DashboardState.areaHistoryCache[rid]
    : null;
  const liveRec = (DashboardState.liveRecords || []).find(r => Number(r.rowId) === rid) || null;

  if (cached && cached.fetched) {
    const rec = Array.isArray(cached.records) && cached.records.length > 0 ? cached.records[0] : null;
    return { status: rec ? 'READY' : 'EMPTY', record: rec, source: 'areaHistory' };
  }
  if (cached && cached.loading) {
    if (liveRec) {
      return { status: 'READY', record: liveRec, source: 'provisionalLive', loading: true };
    }
    return { status: 'LOADING', record: null, source: 'areaHistory' };
  }
  if (cached && cached.error) {
    if (liveRec) {
      return { status: 'READY', record: liveRec, source: 'provisionalLive', error: cached.error };
    }
    return { status: 'ERROR', record: null, source: 'areaHistory', error: cached.error };
  }
  if (liveRec) {
    return { status: 'READY', record: liveRec, source: 'provisionalLive' };
  }
  return { status: 'UNFETCHED', record: null, source: 'none' };
}

function renderManagerAreaHistoryHtml(rowId, entry, options = {}) {
  if (!entry) return '';
  if (entry.loading && (!entry.records || entry.records.length === 0)) {
    return `<div class="mt-2 pt-2 border-t border-borderNormal/60 text-[11px] text-textSub flex items-center gap-1.5"><svg class="pm-icon pm-icon--sm" aria-hidden="true"><use href="../shared/ui/icons.svg#pm-history"></use></svg><span>配布履歴を読み込み中...</span></div>`;
  }
  if (entry.error && (!entry.records || entry.records.length === 0)) {
    return `
      <div class="mt-2 pt-2 border-t border-borderNormal/60 text-[11px] text-statusRed flex items-center justify-between gap-2">
        <span class="inline-flex items-center gap-1.5"><svg class="pm-icon pm-icon--sm" aria-hidden="true"><use href="../shared/ui/icons.svg#pm-alert"></use></svg><span>配布履歴の取得に失敗しました</span></span>
        <button type="button" data-mgr-action="retry-area-history" data-row-id="${Number(rowId)}" class="px-2 py-0.5 rounded bg-white/10 text-white text-[10px] font-bold cursor-pointer shrink-0">再読み込み</button>
      </div>
    `;
  }
  const records = Array.isArray(entry.records) ? entry.records : [];
  if (records.length === 0) return '';

  const firstWithNoteIdx = records.findIndex(r => r && typeof r.note === 'string' && r.note.trim().length > 0);
  const itemsHtml = records.map((rec, idx) => {
    const qty = Number(rec.distributedQty ?? rec.count ?? 0);
    const isZero = rec.isPositive === false || qty <= 0;
    const timeStr = rec.time || formatManagerOccurredAtJst(rec.occurredAt);
    const recStaffId = String(rec.staffId || '').trim();
    const recStaffName = String(rec.staffName || '').trim();
    const distinctRecName = (recStaffName && recStaffName !== recStaffId) ? recStaffName : '';
    const staffLabel = [recStaffId, distinctRecName].filter(Boolean).join(' ') || '--';
    const hasNote = typeof rec.note === 'string' && rec.note.trim().length > 0;
    const noteId = `mgr-area-note-${rowId}-${idx}`;
    const isExpanded = hasNote && idx === firstWithNoteIdx;
    const noteHtml = hasNote
      ? `
        ${idx !== firstWithNoteIdx ? `
          <button type="button" data-mgr-action="toggle-note" data-note-id="${noteId}" aria-expanded="false" class="pm-note-toggle mt-1">
            <svg class="pm-icon pm-icon--sm" aria-hidden="true"><use href="../shared/ui/icons.svg#pm-memo"></use></svg>
            <span data-note-label>メモを見る</span>
            <svg class="pm-icon pm-icon--sm" aria-hidden="true"><use href="../shared/ui/icons.svg#pm-chevron-down"></use></svg>
          </button>
        ` : `<div class="text-[10px] text-textSub/80 mt-0.5 flex items-center gap-1"><svg class="pm-icon pm-icon--sm" aria-hidden="true"><use href="../shared/ui/icons.svg#pm-memo"></use></svg><span>最新の引き継ぎメモ</span></div>`}
        <div id="${noteId}" class="pm-note-body select-text ${isExpanded ? '' : 'is-collapsed'}">${escapeHtml(rec.note)}</div>
      `
      : '';

    return `
      <div class="pm-timeline-item ${isZero ? 'is-zero' : ''}">
        <span class="pm-timeline-dot ${isZero ? 'is-zero' : ''}"></span>
        <div class="pm-timeline-meta">
          <div class="pm-timeline-left">
            <span class="pm-timeline-time">${escapeHtml(timeStr)}</span>
            <span class="pm-timeline-staff" title="${escapeHtml(staffLabel)}">${escapeHtml(staffLabel)}</span>
          </div>
          <span class="pm-timeline-qty ${isZero ? 'is-zero' : ''}">${isZero ? '0枚記録' : `${qty.toLocaleString()}枚`}</span>
        </div>
        ${noteHtml}
      </div>
    `;
  }).join('');

  const inlineErrHtml = entry.error
    ? `<div class="mt-1.5 text-[11px] text-statusRed flex items-center justify-between gap-2"><span>履歴の読み込みに失敗しました</span><button type="button" data-mgr-action="retry-area-history" data-row-id="${Number(rowId)}" class="px-2 py-0.5 rounded bg-white/10 text-white text-[10px] font-bold cursor-pointer">再読み込み</button></div>`
    : '';
  const loadMoreHtml = entry.hasMore && entry.nextCursor
    ? `<button type="button" data-mgr-action="load-more-area-history" data-row-id="${Number(rowId)}" class="pm-load-more-btn mt-1.5" ${entry.loading ? 'disabled' : ''}>${entry.loading ? '読み込み中...' : 'さらに読み込む'}</button>`
    : '';

  const timelineClass = options && options.unbounded ? 'pm-timeline pm-timeline--unbounded' : 'pm-timeline';
  const timelineStyle = options && options.unbounded ? '' : ' style="max-height: 150px;"';

  return `
    <div class="mt-1 pt-2.5 border-t border-borderNormal/60">
      <div class="flex items-center justify-between text-[11px] font-bold text-textSub mb-1.5">
        <span class="inline-flex items-center gap-1.5"><svg class="pm-icon pm-icon--sm" aria-hidden="true"><use href="../shared/ui/icons.svg#pm-history"></use></svg><span>配布履歴（${records.length}/${entry.totalCount || records.length}件）</span></span>
        <span class="pm-num text-white">${Number(entry.totalDistributedQty || 0).toLocaleString()}枚</span>
      </div>
      <div class="${timelineClass}"${timelineStyle}>${itemsHtml}</div>
      ${inlineErrHtml}
      ${loadMoreHtml}
    </div>
  `;
}

function refreshSelectedAreaUiAfterHistoryUpdate(rid) {
  if (!DashboardState.selectedPin || Number(DashboardState.selectedPin.rowId) !== rid) return;
  renderRightBottomAreaStats(DashboardState.selectedPin);
  const mobileSlot = document.getElementById('selected-area-history-slot');
  if (mobileSlot) {
    mobileSlot.innerHTML = renderManagerAreaHistoryHtml(rid, DashboardState.areaHistoryCache[rid]);
  }
  const resultColEl = document.getElementById('selected-area-result-col');
  if (resultColEl) {
    renderCompactAreaResultCol(DashboardState.selectedPin);
  }
  if (DashboardState.activeMobileSheet === 'pin') {
    renderMobilePinSheet(DashboardState.selectedPin);
  }
}

function fetchManagerAreaHistory(rowId, { loadMore = false, forceRefresh = false } = {}) {
  const rid = Number(rowId);
  if (!Number.isFinite(rid) || typeof callApiPost !== 'function') return;
  if (!DashboardState.areaHistoryCache) DashboardState.areaHistoryCache = {};
  const existing = DashboardState.areaHistoryCache[rid];
  if (!loadMore && !forceRefresh && existing && (existing.loading || (existing.fetched && !existing.stale && !existing.error))) return;
  if (loadMore && (!existing || !existing.hasMore || !existing.nextCursor || existing.loading)) return;

  const reqEpoch = _syncSessionEpoch;
  const preservePrevRecords = (loadMore || forceRefresh) && existing && Array.isArray(existing.records);
  const entry = preservePrevRecords
    ? { ...existing, loading: true, error: null, stale: false }
    : { records: [], totalCount: 0, positiveCount: 0, totalDistributedQty: 0, hasMore: false, nextCursor: null, fetched: false, loading: true, error: null, stale: false };
  DashboardState.areaHistoryCache[rid] = entry;

  const payload = { rowId: rid, limit: 50 };
  if (loadMore && existing.nextCursor) payload.cursor = existing.nextCursor;

  const handleSuccess = (res, isLoadMoreMode, baseRecords) => {
    if (reqEpoch !== _syncSessionEpoch) return;
    if (!res || res.success !== true || !Array.isArray(res.records)) {
      const failErr = new Error((res && res.message) || '履歴取得失敗');
      failErr.code = (res && res.code) || 'AREA_HISTORY_FAILED';
      throw failErr;
    }
    const mergedRecords = isLoadMoreMode
      ? mergeUniqueHistoryRecords(baseRecords, res.records)
      : res.records.slice();
    const computedPositive = mergedRecords.filter(r => r && r.isPositive !== false && Number(r.distributedQty ?? r.count ?? 0) > 0);
    const computedQty = computedPositive.reduce((sum, r) => sum + Number(r.distributedQty ?? r.count ?? 0), 0);
    const resolvedQtySum = typeof res.positiveQtySum === 'number'
      ? res.positiveQtySum
      : (typeof res.totalDistributedQty === 'number' ? res.totalDistributedQty : computedQty);
    DashboardState.areaHistoryCache[rid] = {
      records: mergedRecords,
      totalCount: Number(res.totalCount ?? mergedRecords.length),
      positiveCount: typeof res.positiveCount === 'number' ? res.positiveCount : computedPositive.length,
      totalDistributedQty: resolvedQtySum,
      hasMore: Boolean(res.hasMore && res.nextCursor),
      nextCursor: res.nextCursor || null,
      fetched: true,
      loading: false,
      error: null,
      stale: false
    };
    refreshSelectedAreaUiAfterHistoryUpdate(rid);
  };

  const baseRecordsForLoadMore = loadMore && existing && Array.isArray(existing.records) ? existing.records : [];

  return callApiPost('getAreaActivityHistory', payload)
    .then(res => handleSuccess(res, loadMore, baseRecordsForLoadMore))
    .catch(err => {
      if (reqEpoch !== _syncSessionEpoch) return;
      const errCode = err && typeof err.code === 'string' ? err.code : '';
      const isCursorResetError = loadMore && (
        errCode === 'CURSOR_EXPIRED' ||
        errCode === 'CURSOR_SNAPSHOT_DRIFT' ||
        errCode === 'CURSOR_PERIOD_MISMATCH' ||
        errCode === 'INVALID_CURSOR'
      );
      if (isCursorResetError) {
        // 無効・期限切れカーソルから安全に先頭再取得
        return callApiPost('getAreaActivityHistory', { rowId: rid, limit: 50 })
          .then(freshRes => handleSuccess(freshRes, false, []))
          .catch(retryErr => {
            if (reqEpoch !== _syncSessionEpoch) return;
            DashboardState.areaHistoryCache[rid] = {
              ...entry,
              fetched: Boolean(existing && existing.fetched),
              loading: false,
              error: retryErr ? retryErr.message : 'ERROR',
              stale: false
            };
            refreshSelectedAreaUiAfterHistoryUpdate(rid);
          });
      }
      DashboardState.areaHistoryCache[rid] = {
        ...entry,
        fetched: Boolean(existing && existing.fetched),
        loading: false,
        error: err ? err.message : 'ERROR',
        stale: false
      };
      refreshSelectedAreaUiAfterHistoryUpdate(rid);
    });
}

function loadMoreManagerAreaHistory(rowId) {
  return fetchManagerAreaHistory(rowId, { loadMore: true });
}

function retryManagerAreaHistory(rowId) {
  const rid = Number(rowId);
  if (!Number.isFinite(rid)) return;
  const existing = DashboardState.areaHistoryCache && DashboardState.areaHistoryCache[rid];
  const shouldLoadMore = Boolean(existing && existing.fetched && existing.hasMore && existing.nextCursor && Array.isArray(existing.records) && existing.records.length > 0);
  if (existing) existing.error = null;
  const p = fetchManagerAreaHistory(rid, { loadMore: shouldLoadMore, forceRefresh: !shouldLoadMore });
  refreshSelectedAreaUiAfterHistoryUpdate(rid);
  return p;
}

function toggleDashboardNote(noteId, btnEl) {
  const body = document.getElementById(noteId);
  if (!body) return;
  const willExpand = body.classList.contains('is-collapsed');
  body.classList.toggle('is-collapsed', !willExpand);
  if (btnEl) {
    btnEl.setAttribute('aria-expanded', willExpand ? 'true' : 'false');
    const labelEl = btnEl.querySelector('[data-note-label]') || btnEl.querySelectorAll('span')[1] || btnEl.querySelector('span');
    if (labelEl) labelEl.textContent = willExpand ? 'メモを閉じる' : 'メモを見る';
  }
}


function renderRightBottomAreaStats(selectedPin) {
  const containerEl = document.getElementById('right-slot-bottom');
  if (!containerEl) return;

  if (!selectedPin) {
    if (shouldSkipRender('right-slot-bottom', containerEl, 'EMPTY')) return;
    containerEl.innerHTML = `
      <div class="area-stats-empty flex flex-col justify-between h-full min-h-0 overflow-hidden">
        <div class="flex items-center justify-between pb-2 border-b border-borderNormal flex-shrink-0">
          <div class="flex items-center gap-1.5 text-sm font-bold text-white tracking-wide">
            <svg class="pm-icon pm-icon--md text-brandLight" aria-hidden="true"><use href="../shared/ui/icons.svg#pm-users"></use></svg>
            <span>エリア統計</span>
          </div>
        </div>
        <div class="area-stats-empty-content flex-1 min-h-0 flex flex-col items-center justify-center text-center p-2 gap-2">
          <span class="pm-empty-icon"><svg class="pm-icon pm-icon--lg" aria-hidden="true"><use href="../shared/ui/icons.svg#pm-map"></use></svg></span>
          <span class="text-xs text-textSub font-medium leading-relaxed">地図上のピンを<br>選択して詳細を表示</span>
        </div>
      </div>
    `;
    return;
  }

  const completedList = DashboardState.globalPinStatus.completed || [];
  const inProgressList = DashboardState.globalPinStatus.inProgress || [];
  const isCompleted = completedList.includes(selectedPin.rowId);
  const isInProgress = inProgressList.includes(selectedPin.rowId);
  const areaHasHistory = hasAreaHistory(selectedPin.rowId);

  if (areaHasHistory) {
    if (!DashboardState.areaHistoryCache) DashboardState.areaHistoryCache = {};
    const existingCache = DashboardState.areaHistoryCache[selectedPin.rowId];
    if ((!existingCache || (existingCache.stale && !existingCache.loading)) && typeof callApiPost === 'function') {
      fetchManagerAreaHistory(selectedPin.rowId, { forceRefresh: Boolean(existingCache && existingCache.stale) });
    }
  }

  const latestState = (isCompleted || areaHasHistory) ? resolveAreaLatestResultState(selectedPin.rowId) : { status: 'EMPTY', record: null };
  const latestRec = latestState.record;
  const resolvedStaffId = (latestRec && latestRec.staffId) ? String(latestRec.staffId).trim() : '--';
  const rawLatestName = (latestRec && latestRec.staffName) ? String(latestRec.staffName).trim() : '';
  const resolvedRosterStaff = resolvedStaffId !== '--' ? (DashboardState.roster || []).find(rs => rs.id === resolvedStaffId) : null;
  const rawRosterName = (resolvedRosterStaff && resolvedRosterStaff.name) ? String(resolvedRosterStaff.name).trim() : '';
  const resolvedStaffName = (rawLatestName && rawLatestName !== resolvedStaffId) ? rawLatestName : ((rawRosterName && rawRosterName !== resolvedStaffId) ? rawRosterName : '');
  const cachedHist = (areaHasHistory && DashboardState.areaHistoryCache) ? DashboardState.areaHistoryCache[selectedPin.rowId] : null;
  const fp = JSON.stringify([
    selectedPin.rowId,
    selectedPin.households,
    selectedPin.population,
    selectedPin.detachedHouseholds ?? null,
    selectedPin.apartmentHouseholds ?? null,
    selectedPin.mainHouseholds ?? null,
    isCompleted,
    isInProgress,
    areaHasHistory,
    latestState.status,
    latestState.source,
    latestRec ? [resolvedStaffId, resolvedStaffName, latestRec.distributedQty ?? latestRec.count, latestRec.isPositive, latestRec.time || latestRec.occurredAt] : null,
    cachedHist ? [cachedHist.fetched, cachedHist.loading, cachedHist.error, cachedHist.stale, cachedHist.totalCount, (cachedHist.records || []).length, cachedHist.totalDistributedQty] : null
  ]);
  if (shouldSkipRender('right-slot-bottom', containerEl, fp)) return;

  const statusCfg = getAreaStatusConfig(isCompleted, isInProgress);
  const statusBadgeHtml = `<span class="text-xs font-mono font-bold px-2.5 py-0.5 rounded" style="color: ${statusCfg.color}; background-color: ${statusCfg.color}1A; border: 1px solid ${statusCfg.color}33;">${statusCfg.statusText}</span>`;

  const households = normalizeStatNumber(selectedPin.households);
  const population = normalizeStatNumber(selectedPin.population);
  const householdsStr = households !== null ? households.toLocaleString() : '--';
  const populationStr = population !== null ? population.toLocaleString() : '--';
  const housing = (typeof AddressMasterService !== 'undefined' && typeof AddressMasterService.computeHousingComposition === 'function')
    ? AddressMasterService.computeHousingComposition(selectedPin)
    : {
        hasHousingStats: false,
        detachedText: '--',
        apartmentText: '--',
        ratioText: '--',
        ratioTier: 'none',
        sourceNote: '国勢調査・住宅の建て方別一般世帯数／集合住宅比率＝共同住宅世帯数÷主世帯数'
      };
  const detachedValueHtml = housing.hasHousingStats
    ? `${escapeHtml(housing.detachedText)} <span class="text-xs font-normal text-textSub">世帯</span>`
    : '<span class="text-textSub">--</span>';
  const apartmentValueHtml = housing.hasHousingStats
    ? `${escapeHtml(housing.apartmentText)} <span class="text-xs font-normal text-textSub">世帯</span>`
    : '<span class="text-textSub">--</span>';

  let resultSectionHtml = '';
  if (isInProgress) {
    resultSectionHtml = `
      <div class="area-stats-result pt-2.5 border-t border-borderNormal text-center">
        <span class="text-[13px] text-brandBlue font-medium py-1 inline-flex items-center gap-1.5"><svg class="pm-icon pm-icon--sm" aria-hidden="true"><use href="../shared/ui/icons.svg#pm-clock"></use></svg><span>担当スタッフ作業中...</span></span>
      </div>
    `;
  } else if (isCompleted || areaHasHistory) {
    if (latestState.status === 'LOADING') {
      resultSectionHtml = `
        <div class="area-stats-result pt-2.5 border-t border-borderNormal">
          <div class="text-[12px] font-bold text-textSub mb-1.5 flex items-center gap-1.5">
            <svg class="pm-icon pm-icon--sm text-brandLight" aria-hidden="true"><use href="../shared/ui/icons.svg#pm-bar-chart"></use></svg><span>最新実績</span>
          </div>
          <div class="text-xs text-textSub py-1">最新実績を読み込み中...</div>
        </div>
      `;
    } else if (latestState.status === 'ERROR') {
      resultSectionHtml = `
        <div class="area-stats-result pt-2.5 border-t border-borderNormal">
          <div class="text-[12px] font-bold text-textSub mb-1.5 flex items-center justify-between gap-1.5">
            <span class="inline-flex items-center gap-1.5"><svg class="pm-icon pm-icon--sm text-brandLight" aria-hidden="true"><use href="../shared/ui/icons.svg#pm-bar-chart"></use></svg><span>最新実績</span></span>
            <button type="button" data-mgr-action="retry-area-history" data-row-id="${Number(selectedPin.rowId)}" class="px-2 py-0.5 rounded bg-white/10 text-white text-[10px] font-bold cursor-pointer">再読み込み</button>
          </div>
          <div class="text-xs text-statusRed">最新実績の取得に失敗しました</div>
        </div>
      `;
    } else {
      const staffId = resolvedStaffId;
      const staffName = resolvedStaffName;
      const doneTime = (latestRec && (latestRec.time || (latestRec.occurredAt ? formatManagerOccurredAtJst(latestRec.occurredAt) : ''))) || '--';
      const rawQty = latestRec ? (latestRec.distributedQty ?? latestRec.count) : null;
      const isCountValid = rawQty !== undefined && rawQty !== null && !isNaN(Number(rawQty));
      const qtyNum = isCountValid ? Number(rawQty) : null;
      const isZeroLatest = isCountValid && (latestRec.isPositive === false || qtyNum === 0);
      const doneCountStr = isCountValid ? qtyNum.toLocaleString() : '--';
      const zeroBadgeHtml = isZeroLatest ? '<span class="text-[10px] font-normal text-textSub ml-1">(0枚記録)</span>' : '';

      resultSectionHtml = `
        <div class="area-stats-result pt-2.5 border-t border-borderNormal">
          <div class="text-[12px] font-bold text-textSub mb-1.5 flex items-center gap-1.5">
            <svg class="pm-icon pm-icon--sm text-brandLight" aria-hidden="true"><use href="../shared/ui/icons.svg#pm-bar-chart"></use></svg><span>最新実績</span>
          </div>
          <div class="space-y-1.5 text-[13px]">
            <div class="flex justify-between items-center">
              <span class="text-textSub">投函枚数</span>
              <span class="font-bold ${isZeroLatest ? 'text-textSub' : 'text-white'} font-mono text-[15px] pm-num">${doneCountStr} <span class="text-xs font-normal text-textSub">枚</span>${zeroBadgeHtml}</span>
            </div>
            <div class="flex justify-between items-center">
              <span class="text-textSub">担当</span>
              <span class="text-white">${escapeHtml(staffId)}${staffName ? ' ' + escapeHtml(staffName) : ''}</span>
            </div>
            <div class="flex justify-between items-center">
              <span class="text-textSub">日時</span>
              <span class="text-textSub font-mono text-xs">${escapeHtml(doneTime)}</span>
            </div>
          </div>
        </div>
      `;
    }
  }

  let historyHtml = '';
  if (areaHasHistory) {
    historyHtml = renderManagerAreaHistoryHtml(selectedPin.rowId, DashboardState.areaHistoryCache[selectedPin.rowId], { unbounded: true });
  }

  containerEl.innerHTML = `
    <div class="flex flex-col gap-2.5 h-full overflow-y-auto pr-0.5">
      <div>
        <div class="flex items-center justify-between pb-2 border-b border-borderNormal">
          <div class="flex items-center gap-1.5 text-sm font-bold text-white tracking-wide">
            <svg class="pm-icon pm-icon--md text-brandLight" aria-hidden="true"><use href="../shared/ui/icons.svg#pm-users"></use></svg>
            <span>エリア統計</span>
          </div>
          ${statusBadgeHtml}
        </div>

        <div class="area-stats-body mt-2.5 space-y-1.5 lg:space-y-2">
          <div class="flex justify-between items-center gap-2 text-[13px]">
            <span class="text-textSub flex items-center gap-1.5"><svg class="pm-icon pm-icon--sm" aria-hidden="true"><use href="../shared/ui/icons.svg#pm-home"></use></svg><span>推定世帯数</span></span>
            <span class="font-mono font-bold text-white text-[15px] pm-num">${householdsStr} <span class="text-xs font-normal text-textSub">世帯</span></span>
          </div>
          <div class="pm-dash-housing-tree" role="group" title="${escapeHtml(housing.sourceNote)}" aria-label="${escapeHtml(housing.sourceNote)}">
            <div class="flex justify-between items-center gap-2 text-[12px]">
              <span class="text-textSub flex items-center gap-1.5 min-w-0"><svg class="pm-icon pm-icon--sm" aria-hidden="true"><use href="../shared/ui/icons.svg#pm-home"></use></svg><span>一戸建て</span></span>
              <span class="font-mono font-bold text-white text-[13.5px] pm-num flex-shrink-0 text-right">${detachedValueHtml}</span>
            </div>
            <div class="space-y-1">
              <div class="flex justify-between items-center gap-2 text-[12px]">
                <span class="text-textSub flex items-center gap-1.5 min-w-0"><svg class="pm-icon pm-icon--sm" aria-hidden="true"><use href="../shared/ui/icons.svg#pm-building"></use></svg><span>マンション・アパート</span></span>
                <span class="font-mono font-bold text-white text-[13.5px] pm-num flex-shrink-0 text-right">${apartmentValueHtml}</span>
              </div>
              <div class="flex justify-end">
                <span class="pm-housing-ratio-pill pm-housing-ratio-pill--${escapeHtml(housing.ratioTier)}">${escapeHtml(housing.ratioText)}</span>
              </div>
            </div>
          </div>
          <div class="flex justify-between items-center gap-2 text-[13px]">
            <span class="text-textSub flex items-center gap-1.5"><svg class="pm-icon pm-icon--sm" aria-hidden="true"><use href="../shared/ui/icons.svg#pm-users"></use></svg><span>推定人口</span></span>
            <span class="font-mono font-bold text-white text-[15px] pm-num">${populationStr} <span class="text-xs font-normal text-textSub">人</span></span>
          </div>
        </div>
      </div>

      ${resultSectionHtml}
      ${historyHtml}
    </div>
  `;
}

