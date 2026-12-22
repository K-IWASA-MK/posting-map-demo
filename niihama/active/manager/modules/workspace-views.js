// Manager Dashboard — Stocks, Roster, Requests, Bulletin & Mobile QR Pairing

function renderMainStageStocks(stocks) {
  const contentEl = document.getElementById('main-stage-stocks-content');
  if (!contentEl) return;

  const stocksList = Array.isArray(stocks) ? stocks : [];
  const domainStatus = DashboardState.domainState ? DashboardState.domainState.stocks : 'IDLE';
  const selectedCity = DashboardState.selectedCity || 'ALL';

  const fp = JSON.stringify([domainStatus, selectedCity, stocksList.map(s => [s.location, s.staffId, s.staffName, s.count, s.updatedAt])]);
  if (shouldSkipRender('stocks', contentEl, fp)) return;

  if (stocksList.length === 0) {
    preserveScrollAndRender(contentEl, () => {
      if (domainStatus === 'IDLE' || domainStatus === 'LOADING') {
        contentEl.innerHTML = renderSkeletonList('保有チラシデータを取得中...');
      } else if (domainStatus === 'ERROR') {
        contentEl.innerHTML = `<div class="pm-empty-state text-xs text-statusRed"><svg class="pm-icon pm-icon--lg" aria-hidden="true"><use href="../shared/ui/icons.svg#pm-alert"></use></svg><span>保有チラシデータの取得に失敗しました</span><span class="text-[11px] text-textSub/70">再接続待機中</span></div>`;
      } else {
        contentEl.innerHTML = `<div class="pm-empty-state text-xs"><span>現在、保有チラシの登録データはありません</span></div>`;
      }
    });
    return;
  }

  const masterCities = DashboardState.cities || [];
  const sortedStocks = [...stocksList].sort((a, b) => {
    const idxA = getCityMasterIndex(a.location, masterCities);
    const idxB = getCityMasterIndex(b.location, masterCities);
    return idxA - idxB;
  });

  const totalQty = sortedStocks.reduce((sum, s) => sum + (Number(s.count) || 0), 0);
  const locTotals = new Map();
  sortedStocks.forEach(s => {
    const key = s.location || '保管拠点';
    locTotals.set(key, (locTotals.get(key) || 0) + (Number(s.count) || 0));
  });
  const maxLocQty = Array.from(locTotals.values()).reduce((m, v) => Math.max(m, v), 0);

  const summaryHtml = `
    <div class="pm-dash-summary-strip">
      <div class="pm-dash-summary-cell">
        <span class="text-[10px] font-bold text-textSub whitespace-nowrap">総保有数</span>
        <span class="text-base sm:text-lg font-black text-white font-mono pm-num whitespace-nowrap">${totalQty.toLocaleString()}<span class="text-[10px] font-normal text-textSub ml-0.5">枚</span></span>
      </div>
      <div class="pm-dash-summary-cell">
        <span class="text-[10px] font-bold text-textSub whitespace-nowrap">保管拠点</span>
        <span class="text-base sm:text-lg font-bold text-brandLight font-mono pm-num whitespace-nowrap">${locTotals.size.toLocaleString()}<span class="text-[10px] font-normal text-textSub ml-0.5">拠点</span></span>
      </div>
      <div class="pm-dash-summary-cell">
        <span class="text-[10px] font-bold text-textSub whitespace-nowrap">保有登録</span>
        <span class="text-base sm:text-lg font-bold text-white font-mono pm-num whitespace-nowrap">${sortedStocks.length.toLocaleString()}<span class="text-[10px] font-normal text-textSub ml-0.5">件</span></span>
      </div>
    </div>
  `;

  const comparisonHtml = locTotals.size > 1
    ? `
      <div class="pm-dash-entity-card mb-3 space-y-2">
        <div class="text-[11px] font-bold text-textSub">拠点別内訳</div>
        <div class="space-y-2">
          ${Array.from(locTotals.entries()).map(([loc, qty]) => {
            const pct = (maxLocQty > 0 && qty > 0) ? Math.max(4, Math.round((qty / maxLocQty) * 100)) : 0;
            return `
              <div class="space-y-1">
                <div class="flex flex-wrap items-center justify-between text-xs gap-x-2 gap-y-0.5">
                  <span class="pm-entity-wrap-text font-semibold text-white truncate min-w-0">${escapeHtml(loc)}</span>
                  <span class="font-mono font-bold text-white pm-num shrink-0 whitespace-nowrap">${qty.toLocaleString()}<span class="text-[10px] font-normal text-textSub ml-0.5">枚</span></span>
                </div>
                <div class="pm-turnout-bar-track" aria-hidden="true">
                  <div class="pm-turnout-bar-fill is-latest" style="width: ${pct}%;"></div>
                </div>
              </div>
            `;
          }).join('')}
        </div>
      </div>
    `
    : '';

  const renderStockCard = (s) => {
    const qty = Number(s.count) || 0;
    const stockStaffId = String(s.staffId || '').trim();
    const rawStockName = String(s.staffName || '').trim();
    const distinctStockName = (rawStockName && rawStockName !== stockStaffId) ? rawStockName : '';
    const staffBadgeHtml = stockStaffId ? `<span class="pm-dash-id-tag">${escapeHtml(stockStaffId)}</span>` : '';
    return `
      <div class="pm-dash-entity-card flex flex-col gap-2">
        <div class="pm-stock-card-top flex flex-wrap items-start justify-between gap-2">
          <div class="pm-stock-card-info min-w-0 flex-1">
            <div class="pm-entity-wrap-text text-xs font-bold text-brandLight truncate">${escapeHtml(s.location || '保管拠点')}</div>
            <div class="flex flex-wrap items-center gap-x-1.5 gap-y-1 mt-1 min-w-0">
              ${staffBadgeHtml}
              <span class="pm-entity-wrap-text font-semibold text-sm text-white truncate">${escapeHtml(distinctStockName || (stockStaffId ? '' : '未設定'))}</span>
            </div>
          </div>
          <div class="pm-stock-card-qty text-right shrink-0 pm-num whitespace-nowrap">
            <span class="text-lg font-black font-mono text-white">${qty.toLocaleString()}</span>
            <span class="text-xs text-textSub ml-0.5">枚</span>
          </div>
        </div>
        <div class="pt-2 border-t border-white/[0.06] flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 text-[11px] text-textSub">
          <span class="whitespace-nowrap">最終更新</span>
          <span class="font-mono pm-num whitespace-nowrap">${escapeHtml(s.updatedAt || '--')}</span>
        </div>
      </div>
    `;
  };

  const listHtml = sortedStocks.length === 1
    ? `<div class="pm-dash-spotlight-single">${renderStockCard(sortedStocks[0])}</div>`
    : `<div class="pm-dash-grid-2">${sortedStocks.map(renderStockCard).join('')}</div>`;

  preserveScrollAndRender(contentEl, () => {
    contentEl.innerHTML = renderDomainStateBanner('stocks') + summaryHtml + comparisonHtml + listHtml;
  });
}

function renderMainStageRoster(roster) {
  const contentEl = document.getElementById('main-stage-roster-content');
  if (!contentEl) return;

  const rosterList = Array.isArray(roster) ? roster : [];
  const domainStatus = DashboardState.domainState ? DashboardState.domainState.roster : 'IDLE';

  const fp = JSON.stringify([domainStatus, rosterList.map(r => [r.id, r.name, r.registeredAt])]);
  if (shouldSkipRender('roster', contentEl, fp)) return;

  if (rosterList.length === 0) {
    preserveScrollAndRender(contentEl, () => {
      if (domainStatus === 'IDLE' || domainStatus === 'LOADING') {
        contentEl.innerHTML = renderSkeletonList('登録配布員データを取得中...');
      } else if (domainStatus === 'ERROR') {
        contentEl.innerHTML = `<div class="pm-empty-state text-xs text-statusRed"><svg class="pm-icon pm-icon--lg" aria-hidden="true"><use href="../shared/ui/icons.svg#pm-alert"></use></svg><span>登録配布員データの取得に失敗しました</span><span class="text-[11px] text-textSub/70">再接続待機中</span></div>`;
      } else {
        contentEl.innerHTML = `<div class="pm-empty-state text-xs"><span>現在、登録配布員データはありません</span></div>`;
      }
    });
    return;
  }

  const summaryHtml = `
    <div class="flex items-center justify-between px-3.5 py-2.5 mb-3 rounded-xl bg-appBg/80 border border-white/10 text-xs">
      <div class="inline-flex items-center gap-2 text-textSub font-semibold">
        <svg class="pm-icon pm-icon--sm text-brandLight" aria-hidden="true"><use href="../shared/ui/icons.svg#pm-users"></use></svg>
        <span>登録配布員</span>
      </div>
      <div class="font-mono font-bold text-white pm-num">${rosterList.length.toLocaleString()}<span class="text-[10px] font-normal text-textSub ml-0.5">名</span></div>
    </div>
  `;

  const renderRosterCard = (r) => {
    let formattedDate = '--';
    if (r.registeredAt) {
      const match = String(r.registeredAt).trim().match(/(?:^\d{4}[\/-])?(\d{1,2}[\/-]\d{1,2}\s+\d{1,2}:\d{2})/);
      formattedDate = match ? match[1].replace('-', '/') : String(r.registeredAt).substring(0, 16);
    }
    const initials = (r.name ? String(r.name).trim().slice(0, 1) : '') || (r.id ? String(r.id).slice(-2) : '--');
    return `
      <div class="pm-dash-entity-card pm-roster-card flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <div class="flex items-center gap-3 min-w-0 flex-1">
          <span class="pm-dash-avatar" aria-hidden="true">${escapeHtml(initials)}</span>
          <div class="min-w-0 flex-1">
            <div class="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 min-w-0">
              <span class="pm-dash-id-tag">${escapeHtml(r.id || '--')}</span>
              <span class="pm-entity-wrap-text font-bold text-sm text-white truncate">${escapeHtml(r.name || '')}</span>
            </div>
            <div class="text-[11px] text-textSub mt-1 font-mono pm-num whitespace-nowrap">登録: ${escapeHtml(formattedDate)}</div>
          </div>
        </div>
        <span class="text-[11px] text-statusGreen font-semibold px-2 py-0.5 rounded-full bg-statusGreen/10 border border-statusGreen/30 shrink-0 whitespace-nowrap">有効</span>
      </div>
    `;
  };

  const listHtml = rosterList.length === 1
    ? `<div class="pm-dash-spotlight-single">${renderRosterCard(rosterList[0])}</div>`
    : `<div class="pm-dash-grid-2">${rosterList.map(renderRosterCard).join('')}</div>`;

  preserveScrollAndRender(contentEl, () => {
    contentEl.innerHTML = renderDomainStateBanner('roster') + summaryHtml + listHtml;
  });
}

function renderMainStageRequests(requests) {
  const contentEl = document.getElementById('main-stage-requests-content');
  if (!contentEl) return;

  const reqList = Array.isArray(requests) ? requests : [];
  const domainStatus = DashboardState.domainState ? DashboardState.domainState.requests : 'IDLE';

  const fp = JSON.stringify([domainStatus, reqList.map(req => [req.requesterId, req.requesterName, req.holderId, req.holderName, req.contactMethod, req.contactValue, req.requestTime, req.status])]);
  if (shouldSkipRender('requests', contentEl, fp)) return;

  if (reqList.length === 0) {
    preserveScrollAndRender(contentEl, () => {
      if (domainStatus === 'IDLE' || domainStatus === 'LOADING') {
        contentEl.innerHTML = renderSkeletonList('受渡要請データを取得中...');
      } else if (domainStatus === 'ERROR') {
        contentEl.innerHTML = `<div class="pm-empty-state text-xs text-statusRed"><svg class="pm-icon pm-icon--lg" aria-hidden="true"><use href="../shared/ui/icons.svg#pm-alert"></use></svg><span>受渡要請データの取得に失敗しました</span><span class="text-[11px] text-textSub/70">再接続待機中</span></div>`;
      } else {
        contentEl.innerHTML = `<div class="pm-empty-state text-xs"><span>現在、受渡要請はありません</span></div>`;
      }
    });
    return;
  }

  const summaryHtml = `
    <div class="flex items-center justify-between px-3.5 py-2.5 mb-3 rounded-xl bg-appBg/80 border border-white/10 text-xs">
      <div class="inline-flex items-center gap-2 text-textSub font-semibold">
        <svg class="pm-icon pm-icon--sm text-brandLight" aria-hidden="true"><use href="../shared/ui/icons.svg#pm-arrow-left-right"></use></svg>
        <span>チラシ受渡要請</span>
      </div>
      <div class="font-mono font-bold text-white pm-num">${reqList.length.toLocaleString()}<span class="text-[10px] font-normal text-textSub ml-0.5">件</span></div>
    </div>
  `;

  const renderRequestCard = (req) => {
    let formattedDate = '--';
    if (req.requestTime) {
      const match = String(req.requestTime).trim().match(/(?:^\d{4}[\/-])?(\d{1,2}[\/-]\d{1,2}\s+\d{1,2}:\d{2})/);
      formattedDate = match ? match[1].replace('-', '/') : String(req.requestTime).substring(0, 16);
    }
    const reqIdStr = String(req.requesterId || '').trim();
    const rawReqName = String(req.requesterName || '').trim();
    const distinctReqName = (rawReqName && rawReqName !== reqIdStr) ? rawReqName : '';
    const holdIdStr = String(req.holderId || '').trim();
    const rawHoldName = String(req.holderName || '').trim();
    const distinctHoldName = (rawHoldName && rawHoldName !== holdIdStr) ? rawHoldName : '';
    const requesterBadge = reqIdStr ? `<span class="pm-dash-id-tag">${escapeHtml(reqIdStr)}</span>` : '';
    const holderBadge = holdIdStr ? `<span class="pm-dash-id-tag">${escapeHtml(holdIdStr)}</span>` : '';
    const statusBadge = req.status
      ? `<span class="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-white/[0.05] border border-white/10 text-textSub">${escapeHtml(req.status)}</span>`
      : '';

    return `
      <div class="pm-dash-entity-card flex flex-col gap-2.5">
        <div class="flex flex-wrap items-center justify-between gap-2 text-[11px] text-textSub">
          <span class="font-mono pm-num whitespace-nowrap">${escapeHtml(formattedDate)}</span>
          ${statusBadge}
        </div>
        <!-- 要請者 → 保管者 フロー構図 -->
        <div class="pm-req-flow grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2 p-2.5 rounded-xl bg-appBg/70 border border-white/[0.06]">
          <div class="min-w-0 space-y-1">
            <div class="text-[10px] text-textSub">要請者</div>
            <div class="flex flex-wrap items-center gap-x-1.5 gap-y-1 min-w-0">
              ${requesterBadge}
              <span class="pm-entity-wrap-text font-bold text-xs sm:text-sm text-white truncate">${escapeHtml(distinctReqName || '--')}</span>
            </div>
          </div>
          <div class="pm-req-flow-arrow w-6 h-6 rounded-full bg-white/[0.05] border border-white/10 flex items-center justify-center text-brandLight flex-shrink-0" aria-hidden="true">
            <svg class="pm-icon pm-icon--sm"><use href="../shared/ui/icons.svg#pm-chevron-right"></use></svg>
          </div>
          <div class="min-w-0 space-y-1">
            <div class="text-[10px] text-textSub">保管者</div>
            <div class="flex flex-wrap items-center gap-x-1.5 gap-y-1 min-w-0">
              ${holderBadge}
              <span class="pm-entity-wrap-text font-bold text-xs sm:text-sm text-white truncate">${escapeHtml(distinctHoldName || '--')}</span>
            </div>
          </div>
        </div>
        <!-- 連絡手段・連絡先 -->
        <div class="flex items-start justify-between gap-2 text-xs text-textSub pt-1">
          <span class="pm-req-contact inline-flex items-start gap-1.5 min-w-0 flex-1 leading-relaxed">
            <svg class="pm-icon pm-icon--sm flex-shrink-0 mt-0.5" aria-hidden="true"><use href="../shared/ui/icons.svg#pm-phone"></use></svg>
            <span class="min-w-0">連絡先: ${req.contactMethod ? `<span class="text-white/80 font-semibold whitespace-nowrap">[${escapeHtml(req.contactMethod)}]</span> ` : ''}<span class="text-white font-mono select-all break-all">${escapeHtml(req.contactValue || '--')}</span></span>
          </span>
        </div>
      </div>
    `;
  };

  const listHtml = reqList.length === 1
    ? `<div class="pm-dash-spotlight-single">${renderRequestCard(reqList[0])}</div>`
    : `<div class="pm-dash-grid-2">${reqList.map(renderRequestCard).join('')}</div>`;

  preserveScrollAndRender(contentEl, () => {
    contentEl.innerHTML = renderDomainStateBanner('requests') + summaryHtml + listHtml;
  });
}

let _activeBulletinPromise = null;
let _activeBulletinEpoch = 0;
let _activeBulletinLifecycleEpoch = -1;
let _activeBulletinAuthGen = -1;
let _bulletinSessionEpoch = 0;
let _lastBulletinFetchTime = 0;
const BULLETIN_TTL_MS = 30000;

function resetBulletinCache() {
  _bulletinSessionEpoch += 1;
  _activeBulletinPromise = null;
  _activeBulletinEpoch = 0;
  _activeBulletinLifecycleEpoch = -1;
  _activeBulletinAuthGen = -1;
  _lastBulletinFetchTime = 0;
  if (typeof DashboardState !== 'undefined' && DashboardState) {
    DashboardState.bulletinPosts = null;
  }
}

function renderMainStageBulletin(options = {}) {
  const force = options && options.force === true;
  const contentEl = document.getElementById('main-stage-bulletin-content');
  if (!contentEl) return;

  const reqBulletinEpoch = _bulletinSessionEpoch;
  const reqLifecycleEpoch = (typeof _dashboardLifecycleEpoch === 'number' ? _dashboardLifecycleEpoch : 0);
  const reqAuthGen = (typeof _dashboardAuthGeneration === 'number' ? _dashboardAuthGeneration : 0);
  const isCurrentBulletinSession = () => (
    reqBulletinEpoch === _bulletinSessionEpoch &&
    (typeof _dashboardLifecycleEpoch !== 'number' || _dashboardLifecycleEpoch === reqLifecycleEpoch) &&
    (typeof _dashboardAuthGeneration !== 'number' || _dashboardAuthGeneration === reqAuthGen) &&
    (typeof _isDashboardInitialized !== 'boolean' || _isDashboardInitialized)
  );
  if (!isCurrentBulletinSession()) return;

  const hasCache = DashboardState.bulletinPosts !== null;
  const isFresh = !force && hasCache && (Date.now() - _lastBulletinFetchTime < BULLETIN_TTL_MS);

  // ① 既存キャッシュがあれば即座に一覧を描画（真っ白化・ちらつき防止）
  if (hasCache) {
    drawBulletinList(DashboardState.bulletinPosts);
    if (isFresh) {
      return;
    }
  } else {
    // キャッシュがない初回のみスピナー表示
    contentEl.innerHTML = `
      <div class="flex items-center justify-center py-12">
        <div class="w-6 h-6 rounded-full border-2 border-brand/40 border-t-brand animate-spin"></div>
      </div>
    `;
  }

  // ② in-flight通信の多重化防止（同一認証世代のみ再利用）
  if (
    _activeBulletinPromise &&
    _activeBulletinEpoch === reqBulletinEpoch &&
    _activeBulletinLifecycleEpoch === reqLifecycleEpoch &&
    _activeBulletinAuthGen === reqAuthGen
  ) {
    return _activeBulletinPromise;
  }

  // ③ API通信 (Stale-While-Revalidate + 認証世代保護)
  let pendingPromise = null;
  pendingPromise = callApiPost('getBulletinPosts', {})
    .then(res => {
      if (!isCurrentBulletinSession()) return;
      const posts = (res && res.success && Array.isArray(res.posts)) ? res.posts : [];
      DashboardState.bulletinPosts = posts;
      _lastBulletinFetchTime = Date.now();

      // 取得完了時、現在 bulletin 表示中なら最新データで更新描画
      if (DashboardState.currentFocus === 'bulletin') {
        drawBulletinList(posts);
      }
    })
    .catch((err) => {
      if (!isCurrentBulletinSession()) return;
      console.warn('[Bulletin Fetch Warning]', err);
      // 失敗時でも既存キャッシュを絶対に消失させない
      if (DashboardState.bulletinPosts !== null) {
        if (DashboardState.currentFocus === 'bulletin') {
          drawBulletinList(DashboardState.bulletinPosts, { isStale: true });
        }
        return;
      }
      if (DashboardState.currentFocus === 'bulletin') {
        contentEl.innerHTML = `<div class="pm-empty-state text-xs text-statusRed"><svg class="pm-icon pm-icon--lg" aria-hidden="true"><use href="../shared/ui/icons.svg#pm-alert"></use></svg><span>掲示板データの取得に失敗しました</span><span class="text-[11px] text-textSub/70">再接続待機中</span></div>`;
      }
    })
    .finally(() => {
      if (
        _activeBulletinPromise === pendingPromise &&
        _activeBulletinEpoch === reqBulletinEpoch &&
        _activeBulletinLifecycleEpoch === reqLifecycleEpoch &&
        _activeBulletinAuthGen === reqAuthGen
      ) {
        _activeBulletinPromise = null;
        _activeBulletinEpoch = 0;
        _activeBulletinLifecycleEpoch = -1;
        _activeBulletinAuthGen = -1;
      }
    });

  _activeBulletinPromise = pendingPromise;
  _activeBulletinEpoch = reqBulletinEpoch;
  _activeBulletinLifecycleEpoch = reqLifecycleEpoch;
  _activeBulletinAuthGen = reqAuthGen;
  return _activeBulletinPromise;
}

function drawBulletinList(posts, options = {}) {
  const contentEl = document.getElementById('main-stage-bulletin-content');
  if (!contentEl) return;

  const isStale = options && options.isStale === true;
  const list = Array.isArray(posts) ? posts : [];
  const fp = JSON.stringify([isStale, list.map(p => [p.id, p.staffId, p.staffName, p.message, p.updatedAt])]);
  if (shouldSkipRender('bulletin', contentEl, fp)) return;

  const staleBanner = isStale
    ? `<div class="mb-2 px-3 py-1.5 rounded-lg bg-statusYellow/10 border border-statusYellow/30 text-statusYellow text-xs flex items-center gap-1.5"><svg class="pm-icon pm-icon--sm flex-shrink-0" aria-hidden="true"><use href="../shared/ui/icons.svg#pm-alert"></use></svg><span>最新投稿の取得に失敗したため、前回取得データを表示しています</span></div>`
    : '';

  if (list.length === 0) {
    preserveScrollAndRender(contentEl, () => {
      contentEl.innerHTML = staleBanner + `<div class="pm-empty-state text-xs"><span>現在、掲示板の投稿はありません</span></div>`;
    });
    return;
  }

  let html = staleBanner + '<div class="pm-dash-thread-stream">';
  list.forEach(post => {
    let formattedDate = '--';
    if (post.updatedAt) {
      const match = String(post.updatedAt).trim().match(/(?:^\d{4}[\/-])?(\d{1,2}[\/-]\d{1,2}\s+\d{1,2}:\d{2})/);
      formattedDate = match ? match[1].replace('-', '/') : String(post.updatedAt).substring(0, 16);
    }

    const postStaffId = String(post.staffId || '').trim();
    const rawPostName = String(post.staffName || '').trim();
    const distinctPostName = (rawPostName && rawPostName !== postStaffId) ? rawPostName : '';
    const staffBadge = postStaffId
      ? `<span class="pm-dash-id-tag">${escapeHtml(postStaffId)}</span>`
      : '';
    const initials = (distinctPostName ? distinctPostName.slice(0, 1) : '') || (postStaffId ? postStaffId.slice(-2) : '配');

    html += `
      <div class="pm-dash-thread-item">
        <span class="pm-dash-avatar mt-0.5" aria-hidden="true">${escapeHtml(initials)}</span>
        <div class="flex-1 min-w-0 space-y-1.5">
          <div class="pm-bulletin-meta-row flex flex-wrap items-baseline justify-between gap-x-2 gap-y-1 min-w-0">
            <div class="pm-bulletin-author flex flex-wrap items-center gap-x-1.5 gap-y-0.5 min-w-0">
              ${staffBadge}
              <span class="pm-entity-wrap-text font-bold text-white truncate text-sm">${escapeHtml(distinctPostName)}</span>
            </div>
            <span class="pm-bulletin-date font-mono text-[11px] text-textSub pm-num shrink-0 whitespace-nowrap">${escapeHtml(formattedDate)}</span>
          </div>
          <div class="text-xs sm:text-sm text-white/90 whitespace-pre-wrap break-words leading-relaxed select-text">${escapeHtml(post.message || '')}</div>
        </div>
      </div>
    `;
  });
  html += '</div>';
  preserveScrollAndRender(contentEl, () => {
    contentEl.innerHTML = html;
  });
}


let _mobilePairingTimer = null;
let _mobileQrRegenerateHandler = null;

function stopMobilePairingTimer() {
  if (_mobilePairingTimer) {
    clearInterval(_mobilePairingTimer);
    _mobilePairingTimer = null;
  }
  _mobileQrRegenerateHandler = null;
}

function regenerateMobileQR() {
  if (typeof _mobileQrRegenerateHandler === 'function') {
    _mobileQrRegenerateHandler();
  }
}

function renderMainStageMobile() {
  const container = document.getElementById('main-stage-mobile-content');
  if (!container) return;

  stopMobilePairingTimer();

  function generatePairingData() {
    const baseUrl = window.location.origin + window.location.pathname;
    const pairKey = 'PAIR_' + Math.random().toString(36).substring(2, 10).toUpperCase() + '_' + Date.now().toString(36).toUpperCase();
    const targetUrl = `${baseUrl}?pair=${pairKey}`;
    let qrImgUrl = '';
    let qrError = false;
    try {
      const qrFactory = (typeof window !== 'undefined' && typeof window.qrcode === 'function')
        ? window.qrcode
        : (typeof qrcode === 'function' ? qrcode : null);
      if (!qrFactory) {
        throw new Error('QR library unavailable');
      }
      const qr = qrFactory(0, 'M');
      qr.addData(targetUrl, 'Byte');
      qr.make();
      const dataUrl = qr.createDataURL(6);
      if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/')) {
        throw new Error('Invalid local QR data URL');
      }
      qrImgUrl = dataUrl;
    } catch (_err) {
      qrImgUrl = '';
      qrError = true;
    }
    return { targetUrl, qrImgUrl, pairKey, qrError };
  }

  let remainingSec = 30;
  let isExpired = false;
  let currentPairing = generatePairingData();

  function updateDisplay() {
    const pct = (isExpired || currentPairing.qrError) ? 0 : Math.round((remainingSec / 30) * 100);
    const statusDotClass = (isExpired || currentPairing.qrError) ? 'bg-statusRed' : 'bg-statusGreen';
    const headerLabel = currentPairing.qrError
      ? '管理画面URL QRコード (生成エラー)'
      : isExpired
        ? '管理画面URL QRコード (表示期限切れ)'
        : '管理画面URL QRコード';
    const timerValueText = currentPairing.qrError
      ? '生成失敗'
      : isExpired
        ? '期限切れ'
        : `残り ${remainingSec} 秒`;
    const captionText = currentPairing.qrError
      ? '端末内でのQRコード生成に失敗しました。外部サービスへURLは送信されません。'
      : isExpired
        ? 'QRコードの表示時間（30秒）が終了しました'
        : '覗き見防止のため30秒で表示を終了します（認証の有効期限ではありません）';
    const qrMediaHtml = currentPairing.qrError
      ? `
          <div id="mobile-qr-error" role="alert" class="w-[200px] h-[200px] flex flex-col items-center justify-center p-4 text-center bg-white text-black rounded-lg">
            <svg class="pm-icon pm-icon--lg text-statusRed mb-2" aria-hidden="true"><use href="../shared/ui/icons.svg#pm-shield"></use></svg>
            <span class="text-xs font-bold text-black">QR生成エラー</span>
            <span class="text-[11px] text-black/70 mt-1 leading-relaxed">端末内でQRコードを生成できませんでした。再発行をお試しください。</span>
          </div>
        `
      : `
          <img id="mobile-qr-image" src="${currentPairing.qrImgUrl}" alt="管理画面URLのQRコード" class="w-[200px] h-[200px] object-contain block ${isExpired ? 'opacity-20 filter blur-[2px]' : ''}" style="image-rendering: pixelated;">
          ${isExpired ? `
            <div class="absolute inset-0 flex flex-col items-center justify-center p-2 text-center bg-black/75 rounded-xl">
              <svg class="pm-icon pm-icon--lg text-white mb-1" aria-hidden="true"><use href="../shared/ui/icons.svg#pm-clock"></use></svg>
              <span class="text-xs font-bold text-white">表示期限切れ</span>
              <span class="text-[10px] text-white/75 mt-0.5">下のボタンで再発行してください</span>
            </div>
          ` : ''}
        `;
    container.innerHTML = `
      <div class="flex flex-col lg:flex-row lg:items-start justify-center gap-8 p-4 sm:p-6 max-w-4xl mx-auto w-full my-auto">
        <!-- 左: QR提示エリア（単層、白QR面のみメディア境界） -->
        <div class="w-full max-w-xs mx-auto lg:mx-0 flex flex-col items-center flex-shrink-0">
          <div class="text-xs font-bold text-textSub uppercase tracking-wider mb-3 flex items-center gap-1.5">
            <span class="w-2 h-2 rounded-full ${statusDotClass}"></span>
            <span>${headerLabel}</span>
          </div>

          <div class="relative p-3 bg-white rounded-xl mb-4 overflow-hidden border border-borderNormal">
            ${qrMediaHtml}
          </div>

          <div class="w-full space-y-2 text-center">
            <div class="flex items-center justify-between text-xs font-mono pm-num">
              <span class="text-textSub">表示期限</span>
              <span id="qr-timer-text" class="font-bold ${(isExpired || currentPairing.qrError) ? 'text-statusRed' : remainingSec <= 5 ? 'text-statusRed' : 'text-brandLight'}">
                ${timerValueText}
              </span>
            </div>
            <div class="w-full h-1.5 bg-white/10 rounded-full overflow-hidden">
              <div id="qr-timer-bar" class="h-full ${(isExpired || currentPairing.qrError) ? 'bg-statusRed' : 'bg-brand'} transition-all duration-1000 ease-linear rounded-full" style="width: ${pct}%;"></div>
            </div>
            <p class="text-[11px] text-textSub/75 pt-1">${captionText}</p>
          </div>

          <button type="button" data-mgr-action="regenerate-mobile-qr" class="mt-4 min-h-[40px] px-5 py-2 rounded-xl ${(isExpired || currentPairing.qrError) ? 'pm-dash-action-btn font-bold' : 'pm-dash-ghost-btn font-semibold'} text-xs cursor-pointer inline-flex items-center gap-1.5">
            <svg class="pm-icon pm-icon--sm" aria-hidden="true"><use href="../shared/ui/icons.svg#pm-refresh"></use></svg>
            <span>${(isExpired || currentPairing.qrError) ? 'QRコードを再発行する' : '今すぐ更新'}</span>
          </button>
        </div>

        <!-- 右: 番号付きエディトリアル連携手順（ネストカード廃止・ヘアライン区切り） -->
        <div class="flex-1 max-w-md mx-auto lg:mx-0 flex flex-col justify-between lg:border-l lg:border-borderNormal lg:pl-8">
          <div>
            <h3 class="text-sm font-bold text-white flex items-center gap-2 pb-3 border-b border-borderNormal">
              <svg class="pm-icon pm-icon--md text-brandLight" aria-hidden="true"><use href="../shared/ui/icons.svg#pm-smartphone"></use></svg>
              <span>スマートフォン連携手順</span>
            </h3>

            <div class="flex flex-col">
              <div class="pm-editorial-row flex items-start gap-3">
                <span class="pm-editorial-index pt-0.5">01</span>
                <div>
                  <div class="font-semibold text-sm text-white">標準カメラで読み取り</div>
                  <div class="text-xs text-textSub mt-1 leading-relaxed">スマートフォンのカメラでQRコードを読み取ります。</div>
                </div>
              </div>

              <div class="pm-editorial-row flex items-start gap-3">
                <span class="pm-editorial-index pt-0.5">02</span>
                <div>
                  <div class="font-semibold text-sm text-white">ブラウザで開き、PIN認証</div>
                  <div class="text-xs text-textSub mt-1 leading-relaxed">SafariまたはChromeで管理画面が開きます。新しい端末や未認証のブラウザでは6桁の管理者PIN入力が必要です。</div>
                </div>
              </div>

              <div class="pm-editorial-row flex items-start gap-3">
                <span class="pm-editorial-index pt-0.5">03</span>
                <div>
                  <div class="font-semibold text-sm text-white">ホーム画面に追加</div>
                  <div class="text-xs text-textSub mt-1 leading-relaxed">ブラウザの「ホーム画面に追加」を使うと、次回からすぐ開けます。</div>
                </div>
              </div>
            </div>
          </div>

          <div class="pt-3 mt-3 border-t border-borderNormal flex items-center justify-between text-xs flex-shrink-0">
            <div class="flex items-center gap-2 text-textSub">
              <svg class="pm-icon pm-icon--md text-statusGreen" aria-hidden="true"><use href="../shared/ui/icons.svg#pm-shield"></use></svg>
              <span>端末セキュリティ</span>
            </div>
            <span class="font-mono text-[11px] text-textSub/80">端末内QR生成・PIN認証必須</span>
          </div>
        </div>
      </div>
    `;
  }

  function startTimer() {
    if (_mobilePairingTimer) {
      clearInterval(_mobilePairingTimer);
      _mobilePairingTimer = null;
    }
    if (currentPairing.qrError) {
      return;
    }
    _mobilePairingTimer = setInterval(() => {
      remainingSec--;
      if (remainingSec <= 0) {
        clearInterval(_mobilePairingTimer);
        _mobilePairingTimer = null;
        isExpired = true;
        updateDisplay();
      } else {
        const timerText = document.getElementById('qr-timer-text');
        const timerBar = document.getElementById('qr-timer-bar');
        if (timerText) {
          timerText.textContent = `残り ${remainingSec} 秒`;
          if (remainingSec <= 5) {
            timerText.className = 'font-bold text-statusRed animate-pulse';
          } else {
            timerText.className = 'font-bold text-brand';
          }
        }
        if (timerBar) {
          const pct = Math.round((remainingSec / 30) * 100);
          timerBar.style.width = `${pct}%`;
        }
      }
    }, 1000);
  }

  _mobileQrRegenerateHandler = () => {
    remainingSec = 30;
    isExpired = false;
    currentPairing = generatePairingData();
    updateDisplay();
    startTimer();
  };

  updateDisplay();
  startTimer();
}
