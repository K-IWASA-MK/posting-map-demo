// Manager Dashboard — Composition Root (Auth, Routing, Event Delegation & Bootstrap)

let _isLoggingOut = false;
let _activeLogoutAuthGen = null;
let _isSubmittingPin = false;

function setManagerPinGateMessage(message) {
  if (typeof document === 'undefined' || typeof document.getElementById !== 'function') return;
  const errorEl = document.getElementById('manager-pin-error');
  if (errorEl) {
    errorEl.textContent = typeof message === 'string' ? message : '';
  }
}

async function checkManagerAuth() {
  const capturedAuthGen = _dashboardAuthGeneration;
  const capturedLifecycleEpoch = _dashboardLifecycleEpoch;
  const isCheckStillCurrent = () => (
    !_isDashboardInitialized &&
    !_isSubmittingPin &&
    _dashboardAuthGeneration === capturedAuthGen &&
    _dashboardLifecycleEpoch === capturedLifecycleEpoch
  );

  const districtId = getCanonicalDistrictId();
  DashboardState.districtId = districtId;
  DashboardState.districtCode = districtId;

  if (!districtId) {
    setManagerPinGateMessage('地区設定（districtId）が未設定のため利用できません。管理者にお問い合わせください。');
    return false;
  }

  // サーバーサイドセッショントークンが存在するか確認（デモモード起動時は未ログアウトなら自動セッション付与）
  const isDemoMode = Boolean(typeof window !== 'undefined' && window.PMS_CLIENT_CONFIG && window.PMS_CLIENT_CONFIG.environment === 'demo');
  let token = getDashboardSessionToken(districtId);
  if (!token && isDemoMode && sessionStorage.getItem('pm_demo_logged_out') !== '1') {
    token = 'demo-dash-session-token';
    setDashboardSessionToken(districtId, token);
  }
  if (!token) {
    // トークンが存在しない場合、localStorage改ざん（pm_auth_xxx=true）があっても拒否
    clearDashboardSessionToken(districtId);
    return false;
  }

  try {
    const summary = await callApiPost('getSystemSummary', { districtId }, { skipAuthInvalidation: true });
    if (!isCheckStillCurrent()) return false;
    if (summary && (summary.code === 'CONTRACT_EXPIRED' || summary.contractStatus === 'EXPIRED' || summary.isExpired === true)) {
      setManagerPinGateMessage(summary.message || '契約期間が終了しているため利用できません。');
      return false;
    }
    if (summary && summary.code === 'CONTRACT_PREPARING') {
      setManagerPinGateMessage(summary.message || '契約期間前のため利用できません。');
      return false;
    }
    if (summary && summary.code === 'CONTRACT_CHECK_FAILED') {
      setManagerPinGateMessage(summary.message || '契約状態の確認により現在利用できません。');
      return false;
    }
    if (summary && typeof summary === 'object') {
      // summary.districtName は表示専用とし、認証用地区識別子（DashboardState.districtCode / districtId）は上書きしない
      DashboardState.summary = summary;
      _isInitialSummaryFresh = true;
    }
    return true;
  } catch (err) {
    if (!isCheckStillCurrent() || (err && (err.isStaleSession || err.code === 'STALE_SESSION_RESPONSE'))) {
      return false;
    }
    const isTimeout = err && (err.isTimeout || err.name === 'TimeoutError' || err.code === 'API_TIMEOUT' || (err.message && err.message.includes('タイムアウト')));
    if (!isTimeout) {
      console.warn('[Manager Auth Check Error]', err);
    }
    const errCode = err && typeof err.code === 'string' ? err.code : '';
    const errStatus = err && typeof err.status === 'number' ? err.status : null;
    const isContractCode = (
      errCode === 'CONTRACT_EXPIRED' ||
      errCode === 'CONTRACT_PREPARING' ||
      errCode === 'CONTRACT_CHECK_FAILED'
    );
    const isAuthInvalidError = Boolean(
      errCode === 'UNAUTHORIZED' ||
      errCode === 'DISTRICT_MISMATCH' ||
      (errStatus === 401 && !isContractCode)
    );
    if (isAuthInvalidError) {
      clearDashboardSessionToken(districtId, { matchingToken: token, onlyIfMatchingToken: true });
      setManagerPinGateMessage((err && err.message) || 'セッションの有効期限が切れました。再度PINを入力してください。');
      return false;
    }
    if (isContractCode) {
      setManagerPinGateMessage((err && err.message) || '契約状態の確認により現在利用できません。');
      return false;
    }
    // 通信断・タイムアウト・HTTP 5xx・非認証系403では有効トークンを誤破棄しない
    setManagerPinGateMessage(
      isTimeout
        ? 'サーバーとの接続がタイムアウトしました。通信環境を確認のうえ再読み込みしてください。'
        : 'サーバーとの認証確認に失敗しました。通信環境を確認のうえ再読み込みまたは再ログインしてください。'
    );
    return false;
  }
}

function syncPinSlotVisuals(isError = false) {
  if (typeof document === 'undefined') return;
  const inputEl = document.getElementById('manager-pin-input');
  const slotsContainer = document.getElementById('manager-pin-slots');
  if (!slotsContainer || typeof slotsContainer.querySelectorAll !== 'function') return;
  const val = inputEl ? String(inputEl.value || '') : '';
  const isFocused = typeof document.activeElement !== 'undefined' && document.activeElement === inputEl;
  const slots = slotsContainer.querySelectorAll('[data-pin-slot]');
  slots.forEach((slot, idx) => {
    const filled = idx < val.length;
    const active = isFocused && (idx === val.length || (val.length === 6 && idx === 5));
    if (slot && slot.classList) {
      if (filled) slot.classList.add('is-filled');
      else slot.classList.remove('is-filled');
      if (active) slot.classList.add('is-active');
      else slot.classList.remove('is-active');
      if (isError) slot.classList.add('is-error');
      else slot.classList.remove('is-error');
    }
  });
}

function triggerPinErrorFeedback() {
  syncPinSlotVisuals(true);
  if (typeof document === 'undefined') return;
  const cardEl = document.getElementById('manager-pin-card');
  if (cardEl && cardEl.classList) {
    cardEl.classList.remove('pm-pin-shake');
    if (typeof cardEl.offsetWidth === 'number') void cardEl.offsetWidth;
    cardEl.classList.add('pm-pin-shake');
    setTimeout(() => {
      if (cardEl && cardEl.classList) cardEl.classList.remove('pm-pin-shake');
    }, 360);
  }
}

let _pinSlotListenersBound = false;
function initPinSlotListeners() {
  if (_pinSlotListenersBound || typeof document === 'undefined') return;
  const inputEl = document.getElementById('manager-pin-input');
  if (!inputEl || typeof inputEl.addEventListener !== 'function') return;
  _pinSlotListenersBound = true;
  inputEl.addEventListener('input', () => {
    const digits = String(inputEl.value || '').replace(/\D/g, '').slice(0, 6);
    if (inputEl.value !== digits) inputEl.value = digits;
    syncPinSlotVisuals(false);
  });
  inputEl.addEventListener('focus', () => syncPinSlotVisuals(false));
  inputEl.addEventListener('blur', () => syncPinSlotVisuals(false));
  syncPinSlotVisuals(false);
}

function showManagerPinGate(customMessage) {
  initPinSlotListeners();
  const gateEl = document.getElementById('manager-pin-gate');
  if (gateEl) {
    gateEl.classList.remove('hidden');
    const errorEl = document.getElementById('manager-pin-error');
    if (errorEl && typeof customMessage === 'string') {
      errorEl.textContent = customMessage;
    }
    const inputEl = document.getElementById('manager-pin-input');
    if (inputEl) {
      inputEl.value = '';
      syncPinSlotVisuals(false);
      setTimeout(() => inputEl.focus(), 100);
    }
  }
}


function hideManagerPinGate() {
  const inputEl = document.getElementById('manager-pin-input');
  if (inputEl && typeof inputEl.blur === 'function') {
    try { inputEl.blur(); } catch (e) {}
  }
  const gateEl = document.getElementById('manager-pin-gate');
  if (gateEl) {
    gateEl.classList.add('hidden');
  }
  resetManagerViewportScroll();
}

async function handleManagerPinSubmit(event) {
  if (event) event.preventDefault();
  if (_isSubmittingPin) return;
  const inputEl = document.getElementById('manager-pin-input');
  const errorEl = document.getElementById('manager-pin-error');
  const btnText = document.getElementById('manager-pin-btn-text');
  const btnSpinner = document.getElementById('manager-pin-btn-spinner');
  const btn = document.getElementById('manager-pin-btn');

  if (!inputEl) return;
  const pin = inputEl.value.trim();
  if (pin.length !== 6) {
    if (errorEl) errorEl.textContent = '6桁のパスワードを入力してください';
    inputEl.focus();
    triggerPinErrorFeedback();
    return;
  }

  const canonicalDistrictId = getCanonicalDistrictId();
  if (!canonicalDistrictId) {
    if (errorEl) errorEl.textContent = '地区設定（districtId）が未設定のためログインできません。管理者にお問い合わせください。';
    triggerPinErrorFeedback();
    return;
  }

  if (errorEl) errorEl.textContent = '';
  syncPinSlotVisuals(false);
  _isSubmittingPin = true;
  if (btn) btn.disabled = true;
  if (btnText) btnText.textContent = '照合中...';
  if (btnSpinner) btnSpinner.classList.remove('hidden');

  try {
    const res = await callApiPost(
      'verifyManagerPassword',
      { password: pin, districtId: canonicalDistrictId },
      { timeoutMs: 20000 }
    );
    if (res && res.success && res.dashboardSessionToken) {
      const serverDistrictCode = normalizeDistrictIdentifier(res.districtCode || res.districtId || '');
      if (!serverDistrictCode || serverDistrictCode !== canonicalDistrictId) {
        clearDashboardSessionToken(canonicalDistrictId);
        if (errorEl) errorEl.textContent = '地区設定とサーバー応答が一致しないためログインできません。';
        inputEl.focus();
        triggerPinErrorFeedback();
        return;
      }

      if (_isDashboardInitialized) {
        teardownDashboardLifecycle({ clearHistory: true });
        if (typeof resetAuthenticatedDashboardData === 'function') {
          resetAuthenticatedDashboardData();
        }
      }

      const saved = setDashboardSessionToken(canonicalDistrictId, res.dashboardSessionToken);
      if (!saved) {
        if (errorEl) errorEl.textContent = 'セッション情報の保存に失敗しました。ブラウザ設定をご確認ください。';
        inputEl.focus();
        triggerPinErrorFeedback();
        return;
      }

      _dashboardAuthGeneration += 1;
      DashboardState.districtId = canonicalDistrictId;
      DashboardState.districtCode = canonicalDistrictId;
      hideManagerPinGate();
      await startDashboardLifecycle();
    } else {
      if (errorEl) errorEl.textContent = (res && res.message) || '認証コードが正しくありません';
      inputEl.focus();
      triggerPinErrorFeedback();
    }
  } catch (err) {
    if (err && (err.isTimeout || err.name === 'TimeoutError' || err.code === 'API_TIMEOUT' || (err.message && err.message.includes('タイムアウト')))) {
      if (errorEl) errorEl.textContent = '通信がタイムアウトしました。もう一度お試しください';
    } else {
      if (errorEl) errorEl.textContent = (err && err.message) || '通信エラーが発生しました';
    }
    inputEl.focus();
    triggerPinErrorFeedback();
  } finally {
    _isSubmittingPin = false;
    if (btn) btn.disabled = false;
    if (btnText) btnText.textContent = 'ログイン';
    if (btnSpinner) btnSpinner.classList.add('hidden');
  }
}

async function handleManagerLogout() {
  // 2. 二重実行防止（同一認証世代での多重ログアウトを抑止）
  if (_isLoggingOut && _activeLogoutAuthGen === _dashboardAuthGeneration) return;

  // 1. 正規地区識別子・現在のトークン・認証世代を退避
  const canonicalDistrictId = getCanonicalDistrictId();
  const capturedToken = canonicalDistrictId ? getDashboardSessionToken(canonicalDistrictId) : '';
  const legacyDistrictNames = [];
  if (DashboardState && DashboardState.summary && DashboardState.summary.districtName) {
    legacyDistrictNames.push(DashboardState.summary.districtName);
  }
  if (DashboardState && DashboardState.districtCode && DashboardState.districtCode !== canonicalDistrictId) {
    legacyDistrictNames.push(DashboardState.districtCode);
  }
  const logoutAuthGen = ++_dashboardAuthGeneration;
  _isLoggingOut = true;
  _activeLogoutAuthGen = logoutAuthGen;

  try {
    // 3. PINゲートを表示し、既存Lifecycleを停止
    if (typeof closeAllMobileSheets === 'function') {
      closeAllMobileSheets(false);
    }
    teardownDashboardLifecycle({ clearHistory: true });
    showManagerPinGate(
      capturedToken
        ? '端末からログアウトしました。サーバー側セッションを失効処理中...'
        : '端末からログアウトしました。（有効なセッション情報はありませんでした）'
    );

    // 4. 端末側の対象セッション・認証フラグを即時削除（API通信完了を待たない）
    clearDashboardSessionToken(canonicalDistrictId, {
      legacyDistrictNames,
      matchingToken: capturedToken
    });

    // 5. 認証済みState・DOM・描画・履歴・キャッシュを解放
    if (typeof resetAuthenticatedDashboardData === 'function') {
      resetAuthenticatedDashboardData();
    }
    _isInitialSummaryFresh = false;

    // 6. 退避したトークンを明示的に指定して既存logoutManager APIを呼ぶ
    if (!capturedToken || !canonicalDistrictId) {
      return;
    }

    try {
      const res = await callApiPost(
        'logoutManager',
        { districtId: canonicalDistrictId, dashboardSessionToken: capturedToken },
        { retry: false, skipAuthInvalidation: true, explicitSessionToken: true }
      );
      if (_dashboardAuthGeneration !== logoutAuthGen || _isDashboardInitialized) return;
      // 7. サーバー側失効成功を通知
      if (res && res.success !== false) {
        setManagerPinGateMessage('ログアウトしました。（サーバー側セッションを失効しました）');
      } else {
        setManagerPinGateMessage('端末からログアウトしましたが、サーバー側セッションの失効を確認できませんでした。');
      }
    } catch (err) {
      if (_dashboardAuthGeneration !== logoutAuthGen || _isDashboardInitialized) return;
      const errCode = err && typeof err.code === 'string' ? err.code : '';
      const errStatus = err && typeof err.status === 'number' ? err.status : null;
      const isContractCode = (
        errCode === 'CONTRACT_EXPIRED' ||
        errCode === 'CONTRACT_PREPARING' ||
        errCode === 'CONTRACT_CHECK_FAILED'
      );
      // 7. 既失効 vs 確認不能を明確に区別して通知
      if (errCode === 'UNAUTHORIZED' || (errStatus === 401 && !isContractCode)) {
        setManagerPinGateMessage('端末からログアウトしました。（サーバー側セッションはすでに失効済みです）');
      } else {
        setManagerPinGateMessage('端末からログアウトしましたが、サーバー側セッションの失効を確認できませんでした。通信環境をご確認ください。');
      }
    }
  } finally {
    if (_activeLogoutAuthGen === logoutAuthGen) {
      _isLoggingOut = false;
      _activeLogoutAuthGen = null;
    }
  }
}


function initManagerDomEventBindings() {
  if (typeof document === 'undefined' || typeof document.getElementById !== 'function') return;

  const ALLOWED_VIEWS = new Set(['areas', 'records', 'stocks', 'roster', 'requests', 'mail', 'mobile', 'bulletin']);
  const ALLOWED_MOBILE_MENU_VIEWS = new Set(['roster', 'requests', 'mail', 'bulletin', 'mobile']);
  const ALLOWED_RECORDS_TABS = new Set(['personal', 'area', 'history']);
  const ALLOWED_MAP_THEMES = new Set(['dark', 'standard']);

  const bindOnce = (el, flag, eventName, handler) => {
    if (!el || typeof el.addEventListener !== 'function' || el[flag]) return;
    el[flag] = true;
    el.addEventListener(eventName, handler);
  };

  bindOnce(document.getElementById('manager-pin-form'), '__pmPinSubmitBound', 'submit', (e) => {
    handleManagerPinSubmit(e);
  });
  bindOnce(document.getElementById('mobile-city-selector-trigger'), '__pmClickBound', 'click', (e) => {
    openMobileAreaModal(e);
  });
  bindOnce(document.getElementById('city-selector-trigger'), '__pmClickBound', 'click', () => {
    toggleCityDropdown();
  });

  const sitBar = document.getElementById('mobile-situation-bar');
  bindOnce(sitBar, '__pmSitClickBound', 'click', (e) => {
    openMobileStatusSheet(e);
  });
  bindOnce(sitBar, '__pmSitKeyBound', 'keydown', (e) => {
    if (e && (e.key === 'Enter' || e.key === ' ')) {
      if (typeof e.preventDefault === 'function') e.preventDefault();
      openMobileStatusSheet(e);
    }
  });

  const exportMonthSel = document.getElementById('records-export-month-select');
  bindOnce(exportMonthSel, '__pmChangeBound', 'change', () => {
    onExportMonthChanged(exportMonthSel.value);
  });
  bindOnce(document.getElementById('btn-export-records-pdf'), '__pmClickBound', 'click', () => {
    downloadRecordsReportPdf();
  });
  bindOnce(document.getElementById('btn-export-records-csv'), '__pmClickBound', 'click', () => {
    downloadRecordsCsv();
  });

  bindOnce(document.getElementById('mobile-nav-menu-trigger'), '__pmClickBound', 'click', (e) => {
    openMobileMenuSheet(e);
  });
  bindOnce(document.getElementById('mobile-area-modal-back'), '__pmClickBound', 'click', (e) => {
    backToMobileMunicipalityList(e);
  });
  bindOnce(document.getElementById('mobile-area-modal-close'), '__pmClickBound', 'click', (e) => {
    closeMobileAreaModal(e);
  });
  bindOnce(document.getElementById('mobile-status-modal-close'), '__pmClickBound', 'click', (e) => {
    closeMobileStatusSheet(e);
  });
  bindOnce(document.getElementById('mobile-pin-deselect-btn'), '__pmClickBound', 'click', () => {
    closeAreaDetail();
  });
  bindOnce(document.getElementById('mobile-pin-modal-close'), '__pmClickBound', 'click', (e) => {
    closeMobilePinSheet(e);
  });
  bindOnce(document.getElementById('mobile-menu-modal-close'), '__pmClickBound', 'click', (e) => {
    closeMobileMenuSheet(e);
  });

  const mobileAreaModal = document.getElementById('mobile-area-modal');
  bindOnce(mobileAreaModal, '__pmBackdropBound', 'click', (e) => {
    if (e && e.target === mobileAreaModal) closeMobileAreaModal(e);
  });
  const mobileStatusModal = document.getElementById('mobile-status-modal');
  bindOnce(mobileStatusModal, '__pmBackdropBound', 'click', (e) => {
    if (e && e.target === mobileStatusModal) closeMobileStatusSheet(e);
  });
  const mobilePinModal = document.getElementById('mobile-pin-modal');
  bindOnce(mobilePinModal, '__pmBackdropBound', 'click', (e) => {
    if (e && e.target === mobilePinModal) closeMobilePinSheet(e);
  });
  const mobileMenuModal = document.getElementById('mobile-menu-modal');
  bindOnce(mobileMenuModal, '__pmBackdropBound', 'click', (e) => {
    if (e && e.target === mobileMenuModal) closeMobileMenuSheet(e);
  });

  bindOnce(document, '__pmManagerDelegationBound', 'click', (e) => {
    const target = e && e.target && typeof e.target.closest === 'function' ? e.target : null;
    if (!target) return;

    const navBtn = target.closest('[data-nav-view]');
    if (navBtn) {
      const view = navBtn.dataset ? navBtn.dataset.navView : navBtn.getAttribute('data-nav-view');
      if (ALLOWED_VIEWS.has(view)) switchView(view);
      if (
        e &&
        e.detail > 0 &&
        typeof window !== 'undefined' &&
        window.innerWidth >= 1024 &&
        typeof navBtn.closest === 'function' &&
        navBtn.closest('#nav-menu-card') &&
        typeof navBtn.blur === 'function'
      ) {
        navBtn.blur();
      }
      return;
    }

    const mobileMenuBtn = target.closest('[data-mobile-menu-view]');
    if (mobileMenuBtn) {
      const view = mobileMenuBtn.dataset ? mobileMenuBtn.dataset.mobileMenuView : mobileMenuBtn.getAttribute('data-mobile-menu-view');
      if (ALLOWED_MOBILE_MENU_VIEWS.has(view)) selectMobileMenuView(view);
      return;
    }

    const themeBtn = target.closest('[data-map-theme]');
    if (themeBtn) {
      const theme = themeBtn.dataset ? themeBtn.dataset.mapTheme : themeBtn.getAttribute('data-map-theme');
      if (ALLOWED_MAP_THEMES.has(theme)) setMapTheme(theme);
      return;
    }

    const staticActionBtn = target.closest('[data-manager-action]');
    if (staticActionBtn) {
      const act = staticActionBtn.dataset ? staticActionBtn.dataset.managerAction : staticActionBtn.getAttribute('data-manager-action');
      if (act === 'logout') handleManagerLogout();
      else if (act === 'close-area-detail') closeAreaDetail();
      else if (act === 'refresh-bulletin') renderMainStageBulletin({ force: true });
      return;
    }

    const dynBtn = target.closest('[data-mgr-action]');
    if (!dynBtn || dynBtn.disabled) return;
    const dynAct = dynBtn.dataset ? dynBtn.dataset.mgrAction : dynBtn.getAttribute('data-mgr-action');

    if (dynAct === 'retry-distribution-records') {
      retryDistributionRecords();
    } else if (dynAct === 'load-more-distribution-records') {
      loadMoreDistributionRecords();
    } else if (dynAct === 'retry-area-history') {
      const rid = Number(dynBtn.dataset ? dynBtn.dataset.rowId : dynBtn.getAttribute('data-row-id'));
      if (Number.isFinite(rid)) retryManagerAreaHistory(rid);
    } else if (dynAct === 'load-more-area-history') {
      const rid = Number(dynBtn.dataset ? dynBtn.dataset.rowId : dynBtn.getAttribute('data-row-id'));
      if (Number.isFinite(rid)) loadMoreManagerAreaHistory(rid);
    } else if (dynAct === 'toggle-note') {
      const noteId = dynBtn.dataset ? dynBtn.dataset.noteId : dynBtn.getAttribute('data-note-id');
      if (noteId) toggleDashboardNote(noteId, dynBtn);
    } else if (dynAct === 'set-records-tab') {
      const tab = dynBtn.dataset ? dynBtn.dataset.recordsTab : dynBtn.getAttribute('data-records-tab');
      if (ALLOWED_RECORDS_TABS.has(tab)) setRecordsTab(tab);
    } else if (dynAct === 'retry-city-history') {
      const city = dynBtn.dataset ? dynBtn.dataset.cityName : dynBtn.getAttribute('data-city-name');
      if (city) retryCityHistory(city);
    } else if (dynAct === 'load-more-city-history') {
      const city = dynBtn.dataset ? dynBtn.dataset.cityName : dynBtn.getAttribute('data-city-name');
      if (city) loadMoreCityHistory(city);
    } else if (dynAct === 'retry-staff-history') {
      const sid = dynBtn.dataset ? dynBtn.dataset.staffId : dynBtn.getAttribute('data-staff-id');
      if (sid) retryStaffHistory(sid);
    } else if (dynAct === 'load-more-staff-history') {
      const sid = dynBtn.dataset ? dynBtn.dataset.staffId : dynBtn.getAttribute('data-staff-id');
      if (sid) loadMoreStaffHistory(sid);
    } else if (dynAct === 'toggle-staff-history') {
      const sid = dynBtn.dataset ? dynBtn.dataset.staffId : dynBtn.getAttribute('data-staff-id');
      if (sid) toggleExpandedStaffHistory(sid);
    } else if (dynAct === 'regenerate-mobile-qr') {
      if (typeof regenerateMobileQR === 'function') {
        regenerateMobileQR();
      }
    }
  });

  initMobileFixedBarMetrics();
}

let _mobileBarMetricsInitialized = false;
let _mobileBarMetricsObserver = null;
let _lastMobileHeaderH = 0;
let _lastMobileDockH = 0;
let _mobileMetricsMapRaf = 0;

function initMobileFixedBarMetrics() {
  if (_mobileBarMetricsInitialized || typeof document === 'undefined' || typeof window === 'undefined') return;
  const headerEl = document.querySelector('header.lg\\:hidden');
  const dockEl = document.getElementById('mobile-bottom-dock');
  if (!headerEl && !dockEl) return;
  _mobileBarMetricsInitialized = true;

  const rootStyle = document.documentElement && document.documentElement.style;
  if (!rootStyle) return;

  const sync = () => {
    if (window.innerWidth >= 1024) return;
    let changed = false;
    if (headerEl && typeof headerEl.getBoundingClientRect === 'function') {
      const nextH = Math.ceil(headerEl.getBoundingClientRect().height);
      if (nextH > 0 && nextH !== _lastMobileHeaderH) {
        _lastMobileHeaderH = nextH;
        rootStyle.setProperty('--pm-mobile-header-h', `${nextH}px`);
        changed = true;
      }
    }
    if (dockEl && typeof dockEl.getBoundingClientRect === 'function') {
      const nextD = Math.ceil(dockEl.getBoundingClientRect().height);
      if (nextD > 0 && nextD !== _lastMobileDockH) {
        _lastMobileDockH = nextD;
        rootStyle.setProperty('--pm-mobile-dock-h', `${nextD}px`);
        changed = true;
      }
    }
    if (
      changed &&
      typeof DashboardState === 'object' &&
      DashboardState &&
      DashboardState.currentFocus === 'areas' &&
      DashboardState.map &&
      typeof DashboardState.map.invalidateSize === 'function'
    ) {
      if (typeof requestAnimationFrame === 'function') {
        if (_mobileMetricsMapRaf && typeof cancelAnimationFrame === 'function') {
          cancelAnimationFrame(_mobileMetricsMapRaf);
        }
        _mobileMetricsMapRaf = requestAnimationFrame(() => {
          _mobileMetricsMapRaf = 0;
          if (DashboardState.map && DashboardState.currentFocus === 'areas') {
            DashboardState.map.invalidateSize(false);
          }
        });
      }
    }
  };

  sync();
  if (typeof ResizeObserver === 'function') {
    _mobileBarMetricsObserver = new ResizeObserver(sync);
    if (headerEl) _mobileBarMetricsObserver.observe(headerEl);
    if (dockEl) _mobileBarMetricsObserver.observe(dockEl);
  }
  if (typeof window.addEventListener === 'function') {
    window.addEventListener('resize', sync);
  }
}


function switchView(type) {
  const views = ['areas', 'records', 'stocks', 'roster', 'requests', 'mail', 'mobile', 'bulletin'];
  const targetView = views.includes(type) ? type : 'areas';
  const prevView = DashboardState.currentFocus;

  if (targetView !== 'mobile' && typeof stopMobilePairingTimer === 'function') {
    stopMobilePairingTimer();
  }

  closeAllMobileSheets(false);

  views.forEach(v => {
    const el = document.getElementById(`main-view-${v}`);
    if (el) {
      if (v === targetView) {
        el.classList.remove('hidden');
      } else {
        el.classList.add('hidden');
      }
    }
  });

  DashboardState.currentFocus = targetView;
  if (prevView !== targetView) {
    resetManagerViewportScroll();
  }
  syncDashViewAttribute(targetView);
  updateNavHighlight(targetView);

  if (prevView !== targetView) {
    resetManagerViewportScroll();
  }

  if (targetView === 'areas') {
    if (DashboardState.map) {
      const switchLifecycleEpoch = _dashboardLifecycleEpoch;
      setTimeout(() => {
        if (!_isDashboardInitialized || _dashboardLifecycleEpoch !== switchLifecycleEpoch || DashboardState.currentFocus !== 'areas' || !DashboardState.map) {
          return;
        }
        DashboardState.map.invalidateSize();
        renderPinsOnMap(DashboardState.map, DashboardState.markersLayer, DashboardState.masterPins);
        if (
          typeof fitMapToMasterPins === 'function' &&
          !_hasInitialMapViewportFitted &&
          !(typeof _hasUserInteractedWithMap === 'boolean' && _hasUserInteractedWithMap) &&
          DashboardState.selectedCity === 'ALL' &&
          !DashboardState.selectedPin &&
          Array.isArray(DashboardState.masterPins) &&
          DashboardState.masterPins.length > 0
        ) {
          fitMapToMasterPins(DashboardState.masterPins);
        }
      }, 50);
    }
  } else if (targetView === 'records') {
    populateExportMonthSelector();
    renderMainStageRecords(DashboardState.ranking);
  } else if (targetView === 'stocks') {
    renderMainStageStocks(DashboardState.stocks);
  } else if (targetView === 'roster') {
    renderMainStageRoster(DashboardState.roster);
  } else if (targetView === 'requests') {
    renderMainStageRequests(DashboardState.requests);
  } else if (targetView === 'mail') {
    renderMainStageMail(DashboardState.selectedMailTabIndex || 0);
  } else if (targetView === 'mobile') {
    renderMainStageMobile();
  } else if (targetView === 'bulletin') {
    renderMainStageBulletin();
  }

  syncPcDashboardCharts();
  if (typeof window !== 'undefined' && window.innerWidth >= 1024 && (targetView === 'areas' || targetView === 'records')) {
    setTimeout(() => {
      if (_isDashboardInitialized && DashboardState.currentFocus === targetView) {
        syncPcDashboardCharts();
        if (window.PcDashboardCharts && typeof window.PcDashboardCharts.handleResize === 'function') {
          window.PcDashboardCharts.handleResize(DashboardState);
        }
      }
    }, 60);
  }
}

function updateNavHighlight(activeType) {
  const navTypes = ['mail', 'roster', 'stocks', 'requests', 'records', 'areas', 'mobile', 'bulletin'];
  const dockTypes = ['areas', 'records', 'stocks'];
  const menuTypes = ['roster', 'requests', 'mail', 'bulletin', 'mobile'];

  navTypes.forEach(t => {
    const el = document.getElementById(`nav-${t}`);
    if (el) {
      if (t === activeType) {
        el.className = 'nav-item nav-item-active w-full h-8 flex items-center gap-2.5 px-2.5 rounded-xl border border-white/15 text-white font-semibold text-left cursor-pointer';
      } else {
        el.className = 'nav-item w-full h-8 flex items-center gap-2.5 px-2.5 rounded-xl text-textSub border border-transparent hover:text-white hover:bg-white/5 text-left font-medium cursor-pointer';
      }
    }
  });

  dockTypes.forEach(t => {
    const mEl = document.getElementById(`mobile-nav-${t}`);
    if (mEl) {
      mEl.className = t === activeType
        ? 'pm-dock-btn mobile-nav-item mobile-nav-active'
        : 'pm-dock-btn mobile-nav-item';
    }
  });

  const menuTriggerEl = document.getElementById('mobile-nav-menu-trigger');
  if (menuTriggerEl) {
    const isMenuViewActive = menuTypes.includes(activeType);
    menuTriggerEl.className = isMenuViewActive
      ? 'pm-dock-btn mobile-nav-item mobile-nav-active'
      : 'pm-dock-btn mobile-nav-item';
  }

  menuTypes.forEach(t => {
    const rowEl = document.getElementById(`mobile-nav-${t}`);
    if (rowEl) {
      rowEl.className = t === activeType
        ? 'pm-menu-sheet-row is-active'
        : 'pm-menu-sheet-row';
    }
  });
}


async function initDashboard() {
  initManagerDomEventBindings();
  const urlParams = new URLSearchParams(window.location.search);
  const pairKey = urlParams.get('pair');
  if (pairKey) {
    history.replaceState(null, '', window.location.pathname);
  }

  const initAuthGen = _dashboardAuthGeneration;
  const initLifecycleEpoch = _dashboardLifecycleEpoch;
  const isAuth = await checkManagerAuth();
  if (_isDashboardInitialized || _isSubmittingPin || _dashboardAuthGeneration !== initAuthGen || _dashboardLifecycleEpoch !== initLifecycleEpoch) {
    return;
  }
  if (!isAuth) {
    showManagerPinGate();
    return;
  }

  hideManagerPinGate();
  await startDashboardLifecycle();
}

async function startDashboardLifecycle() {
  if (_isDashboardInitialized) return;
  _isDashboardInitialized = true;
  const lifecycleEpoch = ++_dashboardLifecycleEpoch;
  const isLifecycleActive = () => _isDashboardInitialized && _dashboardLifecycleEpoch === lifecycleEpoch;

  initPinSlotListeners();
  initMobileSheetInteractions();

  // 非地図ビューからの再ログイン時も初期表示ビュー('areas')とDOM表示状態を確実に同期
  const initialView = 'areas';
  DashboardState.currentFocus = initialView;
  ['areas', 'records', 'stocks', 'roster', 'requests', 'mail', 'mobile', 'bulletin'].forEach((v) => {
    const viewEl = document.getElementById(`main-view-${v}`);
    if (viewEl && viewEl.classList) {
      if (v === initialView) viewEl.classList.remove('hidden');
      else viewEl.classList.add('hidden');
    }
  });
  syncDashViewAttribute(initialView);
  resetManagerViewportScroll();
  updateNavHighlight(initialView);

  initMap();
  initMapTheme();
  
  _startupPinRenderEvidence = null;
  _startupPinCaptureEpoch = lifecycleEpoch;
  try {
    await loadAddressMaster(lifecycleEpoch, { forceRender: true });
  } finally {
    if (_startupPinCaptureEpoch === lifecycleEpoch) {
      _startupPinCaptureEpoch = null;
    }
  }
  if (!isLifecycleActive()) {
    _startupPinRenderEvidence = null;
    return;
  }

  await loadAreaMapping(lifecycleEpoch);
  if (!isLifecycleActive()) {
    _startupPinRenderEvidence = null;
    return;
  }

  loadBoundariesGeoJson(lifecycleEpoch);

  await loadElectionTurnoutData(lifecycleEpoch, { forceRender: true });
  if (!isLifecycleActive()) {
    _startupPinRenderEvidence = null;
    return;
  }

  renderCurrentView();
  const startupPinEvidence = _startupPinRenderEvidence;
  _startupPinRenderEvidence = null;
  if (DashboardState.map && DashboardState.markersLayer) {
    if (
      startupPinEvidence &&
      startupPinEvidence.completed === true &&
      startupPinEvidence.map === DashboardState.map &&
      startupPinEvidence.layerGroup === DashboardState.markersLayer &&
      typeof DashboardState.map.getZoom === 'function' &&
      startupPinEvidence.syncedZoom !== DashboardState.map.getZoom()
    ) {
      updatePinsRadiusOnZoom(DashboardState.map, DashboardState.markersLayer, startupPinEvidence);
    }
    if (!isStartupPinRenderEquivalent(startupPinEvidence, lifecycleEpoch, DashboardState.map, DashboardState.markersLayer, DashboardState.masterPins)) {
      renderPinsOnMap(DashboardState.map, DashboardState.markersLayer, DashboardState.masterPins);
    }
  }

  syncDashboardData().finally(() => {
    if (!isLifecycleActive()) return;
    if (_bulletinPrefetchTimerId !== null) {
      clearTimeout(_bulletinPrefetchTimerId);
    }
    _bulletinPrefetchTimerId = setTimeout(() => {
      _bulletinPrefetchTimerId = null;
      if (!isLifecycleActive()) return;
      renderMainStageBulletin();
    }, 0);
  });

  stopDashboardSyncTimer();
  _pendingVisibilityResumeLifecycleEpoch = null;
  const initialVisibilityState = (typeof document !== 'undefined' && typeof document.visibilityState === 'string')
    ? document.visibilityState
    : 'visible';
  _lastHandledVisibilityState = initialVisibilityState;
  if (initialVisibilityState !== 'hidden') {
    startDashboardSyncTimer(lifecycleEpoch);
  }

  if (_visibilityChangeHandler && typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
    document.removeEventListener('visibilitychange', _visibilityChangeHandler);
  }
  _visibilityChangeHandler = () => {
    if (!isLifecycleActive()) return;
    const nextState = (typeof document !== 'undefined' && typeof document.visibilityState === 'string')
      ? document.visibilityState
      : null;
    if (nextState === null || nextState === _lastHandledVisibilityState) return;
    const prevState = _lastHandledVisibilityState;
    _lastHandledVisibilityState = nextState;

    if (nextState === 'hidden') {
      stopDashboardSyncTimer();
      _pendingVisibilityResumeLifecycleEpoch = null;
      stopPcLiveTickerAnimation();
      return;
    }

    if (nextState === 'visible' && prevState === 'hidden') {
      syncPcLiveTickerAnimation();
      requestVisibilityResumeSync(lifecycleEpoch);
      startDashboardSyncTimer(lifecycleEpoch);
    }
  };
  if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
    document.addEventListener('visibilitychange', _visibilityChangeHandler);
  }

  if (_windowResizeHandler && typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
    window.removeEventListener('resize', _windowResizeHandler);
  }
  let _lastWasPcViewport = typeof window !== 'undefined' && window.innerWidth >= 1024;
  _windowResizeHandler = () => {
    const isNowPc = typeof window !== 'undefined' && window.innerWidth >= 1024;
    if (isNowPc) {
      closeAllMobileSheets(false);
    }
    if (DashboardState.map) DashboardState.map.invalidateSize();
    if (isNowPc !== _lastWasPcViewport) {
      _lastWasPcViewport = isNowPc;
      if (DashboardState.map && DashboardState.markersLayer && Array.isArray(DashboardState.masterPins) && DashboardState.masterPins.length > 0) {
        renderPinsOnMap(DashboardState.map, DashboardState.markersLayer, DashboardState.masterPins);
      }
    }
    if (typeof window !== 'undefined' && window.PcDashboardCharts && typeof window.PcDashboardCharts.handleResize === 'function') {
      window.PcDashboardCharts.handleResize(DashboardState);
    }
    handlePcLiveTickerResize();
  };
  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('resize', _windowResizeHandler);
  }

  if (_windowOnlineHandler && typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
    window.removeEventListener('online', _windowOnlineHandler);
  }
  _windowOnlineHandler = () => {
    if (!isLifecycleActive() || isDashboardDocumentHidden()) return;
    recoverMissingStaticMasters(lifecycleEpoch);
    if (!_isSyncing) {
      syncDashboardData();
    }
  };
  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('online', _windowOnlineHandler);
  }
}


if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initDashboard);
} else {
  initDashboard();
}
