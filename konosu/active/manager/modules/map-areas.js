// Manager Dashboard — Leaflet Map, Themes, Pins, Area Selectors & Mobile Sheets

let _startupPinCaptureEpoch = null;
let _startupPinRenderEvidence = null;
let _hasInitialMapViewportFitted = false;
let _hasUserInteractedWithMap = false;
let _isProgrammaticMapMove = false;

function fitMapToMasterPins(pins, options = {}) {
  const mapInstance = DashboardState.map;
  if (!mapInstance || !Array.isArray(pins) || pins.length === 0) return false;
  if (DashboardState.currentFocus && DashboardState.currentFocus !== 'areas') {
    return false;
  }
  const rawContainer = (typeof mapInstance.getContainer === 'function') ? mapInstance.getContainer() : null;
  const containerEl = (rawContainer && typeof rawContainer === 'object')
    ? rawContainer
    : (typeof document !== 'undefined' && typeof document.getElementById === 'function' ? document.getElementById('map') : null);
  if (
    containerEl &&
    typeof containerEl.offsetWidth === 'number' &&
    typeof containerEl.offsetHeight === 'number' &&
    (containerEl.offsetWidth <= 0 || containerEl.offsetHeight <= 0)
  ) {
    return false;
  }
  const validCoords = pins
    .filter(p => p && isFinite(p.lat) && isFinite(p.lng) && p.lat !== 0 && p.lng !== 0)
    .map(p => [p.lat, p.lng]);
  if (validCoords.length === 0) return false;
  const bounds = L.latLngBounds(validCoords);
  _isProgrammaticMapMove = true;
  try {
    if (typeof mapInstance.invalidateSize === 'function') {
      mapInstance.invalidateSize(false);
    }
    mapInstance.fitBounds(bounds, {
      padding: options.padding || [20, 20],
      maxZoom: typeof options.maxZoom === 'number' ? options.maxZoom : 13
    });
    _hasInitialMapViewportFitted = true;
    return true;
  } finally {
    _isProgrammaticMapMove = false;
  }
}

function clearAuthenticatedMapOverlayAndMarkers() {
  if (typeof closeAllMobileSheets === 'function') {
    closeAllMobileSheets(false);
  }
  _startupPinCaptureEpoch = null;
  _startupPinRenderEvidence = null;
  _hasInitialMapViewportFitted = false;
  _hasUserInteractedWithMap = false;
  DashboardState.selectedPin = null;
  DashboardState.selectedTownId = 'ALL';
  DashboardState.selectedCity = 'ALL';
  DashboardState.desktopAreaSelectorView = 'CITIES';
  DashboardState.mobileAreaSelectorView = 'CITIES';

  if (DashboardState.markersLayer && typeof DashboardState.markersLayer.clearLayers === 'function') {
    try { DashboardState.markersLayer.clearLayers(); } catch (e) {}
  }

  if (typeof document === 'undefined' || typeof document.getElementById !== 'function') return;

  const detailEl = document.getElementById('map-area-detail');
  if (detailEl && detailEl.classList) detailEl.classList.add('hidden');

  const nameEl = document.getElementById('selected-area-name');
  if (nameEl) nameEl.textContent = '--';
  const statusEl = document.getElementById('selected-area-status');
  if (statusEl) {
    statusEl.textContent = '--';
    if (statusEl.style) statusEl.style.color = '';
  }
  const turnoutCityEl = document.getElementById('selected-area-turnout-city');
  if (turnoutCityEl) turnoutCityEl.textContent = '';
  const turnoutValEl = document.getElementById('selected-area-turnout-val');
  if (turnoutValEl) turnoutValEl.textContent = '';
  const householdsEl = document.getElementById('selected-area-households');
  if (householdsEl) householdsEl.textContent = '';
  const metaEl = document.getElementById('selected-area-meta');
  if (metaEl) metaEl.textContent = '';
  const resultColEl = document.getElementById('selected-area-result-col');
  if (resultColEl) resultColEl.innerHTML = '';
  const histSlotEl = document.getElementById('selected-area-history-slot');
  if (histSlotEl) histSlotEl.innerHTML = '';

  const mPinTitle = document.getElementById('mobile-pin-sheet-title');
  if (mPinTitle) mPinTitle.textContent = '--';
  const mPinStatus = document.getElementById('mobile-pin-sheet-status');
  if (mPinStatus) {
    mPinStatus.textContent = '--';
    if (mPinStatus.style) mPinStatus.style.color = '';
  }
  const mPinTurnout = document.getElementById('mobile-pin-sheet-turnout');
  if (mPinTurnout) mPinTurnout.textContent = '';

  const currentCityLabelEl = document.getElementById('city-selector-current');
  if (currentCityLabelEl) currentCityLabelEl.textContent = '全域';
  const mobileCityLabelEl = document.getElementById('mobile-city-selector-current');
  if (mobileCityLabelEl) mobileCityLabelEl.textContent = '全域';

  if (Array.isArray(DashboardState.masterPins) && DashboardState.masterPins.length > 0) {
    if (Array.isArray(DashboardState.cities) && DashboardState.cities.length > 0) {
      populateCitySelector(DashboardState.cities);
    }
    populateAreaSelector(DashboardState.masterPins);
  }
}

function getZoomScaledRadius(baseRadius, currentZoom) {
  const scale = 0.50 * Math.pow(2, (currentZoom - 11) * 0.52);
  const radius = baseRadius * scale;
  return Math.max(1.2, Math.min(24.0, Math.round(radius * 10) / 10));
}

function updatePinsRadiusOnZoom(mapInstance, layerGroup, targetEvidence = _startupPinRenderEvidence) {
  if (!mapInstance || !layerGroup) return;
  const currentZoom = typeof mapInstance.getZoom === 'function' ? mapInstance.getZoom() : 11;
  let updatedCount = 0;
  layerGroup.eachLayer(layer => {
    if (layer instanceof L.CircleMarker && layer.options && layer.options._baseRadius) {
      const newRadius = getZoomScaledRadius(layer.options._baseRadius, currentZoom);
      layer.setRadius(newRadius);
      updatedCount += 1;
    }
  });
  if (
    targetEvidence &&
    targetEvidence.completed === true &&
    targetEvidence.map === mapInstance &&
    targetEvidence.layerGroup === layerGroup &&
    updatedCount === targetEvidence.renderedCount
  ) {
    targetEvidence.syncedZoom = currentZoom;
  }
}


function updateBoundariesVisibility() {
  if (!DashboardState.map || !DashboardState.boundariesLayer) return;
  const currentZoom = typeof DashboardState.map.getZoom === 'function' ? DashboardState.map.getZoom() : 11;

  if (currentZoom >= 12) {
    if (!DashboardState.map.hasLayer(DashboardState.boundariesLayer)) {
      DashboardState.boundariesLayer.addTo(DashboardState.map);
    }
  } else {
    if (DashboardState.map.hasLayer(DashboardState.boundariesLayer)) {
      DashboardState.map.removeLayer(DashboardState.boundariesLayer);
    }
  }
}


function toggleCityDropdown(event) {
  if (event) event.stopPropagation();
  const listEl = document.getElementById('city-selector-list');
  const triggerEl = document.getElementById('city-selector-trigger');
  if (!listEl) return;

  const isHidden = listEl.classList.contains('hidden');
  if (isHidden) {
    listEl.classList.remove('hidden');
    if (triggerEl) triggerEl.setAttribute('aria-expanded', 'true');
  } else {
    listEl.classList.add('hidden');
    if (triggerEl) triggerEl.setAttribute('aria-expanded', 'false');
  }
}

// ドロップダウン外部クリック時に自動で閉じる (PC専用)
document.addEventListener('click', (e) => {
  ['city-selector'].forEach(suffix => {
    const listEl = document.getElementById(`${suffix}-list`);
    const triggerEl = document.getElementById(`${suffix}-trigger`);
    if (listEl && !listEl.classList.contains('hidden')) {
      if (!listEl.contains(e.target) && !triggerEl?.contains(e.target)) {
        listEl.classList.add('hidden');
        if (triggerEl) triggerEl.setAttribute('aria-expanded', 'false');
      }
    }
  });
});

function selectCity(cityName) {
  DashboardState.selectedPin = null;
  DashboardState.selectedTownId = 'ALL';
  DashboardState.selectedCity = cityName;
  if (typeof closeAreaDetail === 'function') {
    const detailEl = document.getElementById('map-area-detail');
    if (detailEl) detailEl.classList.add('hidden');
  }

  const labelText = cityName === 'ALL' ? '全域' : cityName;

  const currentLabelEl = document.getElementById('city-selector-current');
  if (currentLabelEl) currentLabelEl.textContent = labelText;

  const mobileLabelEl = document.getElementById('mobile-city-selector-current');
  if (mobileLabelEl) {
    const cities = (Array.isArray(DashboardState.cities) && DashboardState.cities.length > 0)
      ? DashboardState.cities
      : Array.from(new Set((DashboardState.masterPins || []).map(p => p.cityName).filter(Boolean)));
    const isMultiMunicipality = cities.length > 1;
    if (!isMultiMunicipality || cityName === 'ALL') {
      mobileLabelEl.textContent = '全域';
    } else {
      mobileLabelEl.textContent = `${cityName} / 全域`;
    }
  }

  updateCitySelectorHighlight(cityName);
  onCitySelected(cityName);
  renderDesktopAreaSelector(DashboardState.masterPins);
}

function updateCitySelectorHighlight(selectedCity) {
  ['city-selector-list'].forEach(listId => {
    const listEl = document.getElementById(listId);
    if (!listEl) return;

    const buttons = listEl.querySelectorAll('button[data-city-val]');
    buttons.forEach(btn => {
      const val = btn.getAttribute('data-city-val');
      if (val === selectedCity) {
        btn.className = 'w-full text-left px-2.5 py-1.5 rounded-lg text-xs font-bold transition-colors flex items-center justify-between bg-white/10 text-white border border-white/15';
        const checkSpan = btn.querySelector('.city-check');
        if (checkSpan) checkSpan.textContent = '✓';
      } else {
        btn.className = 'w-full text-left px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors flex items-center justify-between text-textSub hover:text-white hover:bg-white/5 border border-transparent';
        const checkSpan = btn.querySelector('.city-check');
        if (checkSpan) checkSpan.textContent = '';
      }
    });
  });
}

function populateCitySelector(cities) {
  const currentVal = DashboardState.selectedCity || 'ALL';
  const labelText = currentVal === 'ALL' ? '全域' : currentVal;

  const currentLabelEl = document.getElementById('city-selector-current');
  if (currentLabelEl) currentLabelEl.textContent = labelText;

  ['city-selector-list'].forEach(listId => {
    const listEl = document.getElementById(listId);
    if (!listEl) return;
    listEl.innerHTML = '';

    const allBtn = document.createElement('button');
    allBtn.type = 'button';
    allBtn.setAttribute('data-city-val', 'ALL');
    allBtn.onclick = (e) => { e.stopPropagation(); selectCity('ALL'); };
    allBtn.innerHTML = `<span>全域</span><span class="city-check text-[11px] font-bold">${currentVal === 'ALL' ? '✓' : ''}</span>`;
    allBtn.className = currentVal === 'ALL'
      ? 'w-full text-left px-2.5 py-1.5 rounded-lg text-xs font-bold transition-colors flex items-center justify-between bg-white/10 text-white border border-white/15'
      : 'w-full text-left px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors flex items-center justify-between text-textSub hover:text-white hover:bg-white/5 border border-transparent';
    listEl.appendChild(allBtn);

    cities.forEach(cityName => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.setAttribute('data-city-val', cityName);
      btn.onclick = (e) => { e.stopPropagation(); selectCity(cityName); };
      btn.innerHTML = `<span>${escapeHtml(cityName)}</span><span class="city-check text-[11px] font-bold">${currentVal === cityName ? '✓' : ''}</span>`;
      btn.className = currentVal === cityName
        ? 'w-full text-left px-2.5 py-1.5 rounded-lg text-xs font-bold transition-colors flex items-center justify-between bg-white/10 text-white border border-white/15'
        : 'w-full text-left px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors flex items-center justify-between text-textSub hover:text-white hover:bg-white/5 border border-transparent';
      listEl.appendChild(btn);
    });
  });
}

function updateDesktopAreaSelectorHeader(mode, cityName, count) {
  const countEl = document.getElementById('area-selector-count');
  if (countEl && count !== undefined && count !== null) {
    countEl.textContent = count;
  }

  let titleEl = null;
  if (countEl && countEl.previousElementSibling) {
    titleEl = countEl.previousElementSibling;
  } else {
    const cardEl = document.getElementById('area-selector-card');
    if (cardEl && typeof cardEl.querySelector === 'function') {
      titleEl = cardEl.querySelector('span');
    }
  }
  if (!titleEl) return;

  if (mode === 'TOWNS' && cityName && cityName !== 'ALL') {
    titleEl.className = 'pm-area-header-towns text-xs font-bold text-white tracking-wide flex items-center gap-1.5 min-w-0 cursor-pointer transition-colors';
    titleEl.onclick = (e) => backToDesktopMunicipalityList(e);
    titleEl.innerHTML = `<span class="pm-area-back-btn" aria-hidden="true">‹</span><span class="truncate text-xs font-bold text-white min-w-0">${escapeHtml(cityName)}</span>`;
  } else {
    titleEl.className = 'text-xs font-bold text-white tracking-wide flex items-center gap-1.5';
    titleEl.onclick = null;
    titleEl.innerHTML = `<svg class="pm-icon pm-icon--sm text-brandLight" aria-hidden="true"><use href="../shared/ui/icons.svg#pm-pin"></use></svg><span>エリア選択</span>`;
  }
}

function ensureDesktopAreasViewOnAreaSelect() {
  if (typeof window === 'undefined' || typeof window.innerWidth !== 'number' || window.innerWidth < 1024) {
    return false;
  }
  if (!DashboardState || DashboardState.currentFocus === 'areas') {
    return false;
  }
  if (typeof switchView === 'function') {
    switchView('areas');
  }
  if (DashboardState.map && typeof DashboardState.map.invalidateSize === 'function') {
    DashboardState.map.invalidateSize({ pan: false, animate: false });
  }
  return true;
}

function selectDesktopMunicipality(cityName) {
  ensureDesktopAreasViewOnAreaSelect();
  if (!cityName || cityName === 'ALL') {
    DashboardState.desktopAreaSelectorView = 'CITIES';
    selectCity('ALL');
    return;
  }
  DashboardState.desktopAreaSelectorView = 'TOWNS';
  selectCity(cityName);
}

function backToDesktopMunicipalityList(event) {
  if (event && typeof event.stopPropagation === 'function') {
    event.stopPropagation();
  }
  DashboardState.desktopAreaSelectorView = 'CITIES';
  renderDesktopAreaSelector(DashboardState.masterPins);
}

function selectDesktopMunicipalityAll() {
  ensureDesktopAreasViewOnAreaSelect();
  const currentCity = DashboardState.selectedCity;
  if (!currentCity || currentCity === 'ALL') {
    selectCity('ALL');
    return;
  }

  DashboardState.selectedPin = null;
  DashboardState.selectedTownId = 'ALL';

  const detailEl = document.getElementById('map-area-detail');
  if (detailEl) detailEl.classList.add('hidden');

  updateAreaSelectorHighlight('ALL');

  if (DashboardState.map && Array.isArray(DashboardState.masterPins)) {
    const cityPins = DashboardState.masterPins.filter(
      p => p.cityName === currentCity && isFinite(p.lat) && isFinite(p.lng) && p.lat !== 0 && p.lng !== 0
    );
    if (cityPins.length > 0) {
      const bounds = L.latLngBounds(cityPins.map(p => [p.lat, p.lng]));
      DashboardState.map.fitBounds(bounds, { padding: [30, 30], maxZoom: 13 });
    }
  }

  renderCurrentView();
}

/** PC左サイドバーの上段エリア選択行ボタンを生成する */
function createDesktopAreaOptionButton({ attrName, attrVal, checkClass, labelText, isSelected, isAll, onClick }) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.setAttribute(attrName, String(attrVal));
  btn.onclick = onClick;
  btn.className = isSelected ? 'pm-area-option is-selected' : 'pm-area-option';
  btn.innerHTML = `<span class="pm-area-option-pill"><span class="pm-area-option-label${isAll ? ' is-all' : ''}">${escapeHtml(labelText)}</span><span class="${checkClass}">${isSelected ? '✓' : ''}</span></span>`;
  return btn;
}

function renderDesktopAreaSelector(pins) {
  const pcListEl = document.getElementById('area-selector-list');
  const pinList = Array.isArray(pins) ? pins : (DashboardState.masterPins || []);
  const cities = (Array.isArray(DashboardState.cities) && DashboardState.cities.length > 0)
    ? DashboardState.cities
    : Array.from(new Set(pinList.map(p => p.cityName).filter(Boolean)));

  const isMultiMunicipality = cities.length > 1;
  const currentSelectedTown = DashboardState.selectedTownId || 'ALL';
  const currentSelectedCity = DashboardState.selectedCity || 'ALL';

  if (!isMultiMunicipality) {
    updateDesktopAreaSelectorHeader('SINGLE', null, pinList.length);
    if (!pcListEl) return;
    pcListEl.innerHTML = '';

    pcListEl.appendChild(createDesktopAreaOptionButton({
      attrName: 'data-town-id',
      attrVal: 'ALL',
      checkClass: 'town-check',
      labelText: '全域',
      isSelected: currentSelectedTown === 'ALL',
      isAll: true,
      onClick: (e) => {
        e.stopPropagation();
        ensureDesktopAreasViewOnAreaSelect();
        selectTownArea('ALL');
      }
    }));

    pinList.forEach(pin => {
      pcListEl.appendChild(createDesktopAreaOptionButton({
        attrName: 'data-town-id',
        attrVal: pin.rowId,
        checkClass: 'town-check',
        labelText: pin.townName,
        isSelected: String(currentSelectedTown) === String(pin.rowId),
        isAll: false,
        onClick: (e) => {
          e.stopPropagation();
          ensureDesktopAreasViewOnAreaSelect();
          selectTownArea(pin.rowId);
        }
      }));
    });
    return;
  }

  const viewMode = (DashboardState.desktopAreaSelectorView === 'TOWNS' && currentSelectedCity !== 'ALL')
    ? 'TOWNS'
    : 'CITIES';
  DashboardState.desktopAreaSelectorView = viewMode;

  if (viewMode === 'CITIES') {
    updateDesktopAreaSelectorHeader('CITIES', null, cities.length);
    if (!pcListEl) return;
    pcListEl.innerHTML = '';

    pcListEl.appendChild(createDesktopAreaOptionButton({
      attrName: 'data-city-val',
      attrVal: 'ALL',
      checkClass: 'city-check',
      labelText: '全域',
      isSelected: currentSelectedCity === 'ALL',
      isAll: true,
      onClick: (e) => {
        e.stopPropagation();
        selectDesktopMunicipality('ALL');
      }
    }));

    cities.forEach(cityName => {
      pcListEl.appendChild(createDesktopAreaOptionButton({
        attrName: 'data-city-val',
        attrVal: cityName,
        checkClass: 'city-check',
        labelText: cityName,
        isSelected: currentSelectedCity === cityName,
        isAll: false,
        onClick: (e) => {
          e.stopPropagation();
          selectDesktopMunicipality(cityName);
        }
      }));
    });
    return;
  }

  const cityPins = pinList.filter(p => p.cityName === currentSelectedCity);
  updateDesktopAreaSelectorHeader('TOWNS', currentSelectedCity, cityPins.length);
  if (!pcListEl) return;
  pcListEl.innerHTML = '';

  pcListEl.appendChild(createDesktopAreaOptionButton({
    attrName: 'data-town-id',
    attrVal: 'ALL',
    checkClass: 'town-check',
    labelText: `${currentSelectedCity} 全域`,
    isSelected: currentSelectedTown === 'ALL',
    isAll: true,
    onClick: (e) => {
      e.stopPropagation();
      selectDesktopMunicipalityAll();
    }
  }));

  cityPins.forEach(pin => {
    pcListEl.appendChild(createDesktopAreaOptionButton({
      attrName: 'data-town-id',
      attrVal: pin.rowId,
      checkClass: 'town-check',
      labelText: pin.townName,
      isSelected: String(currentSelectedTown) === String(pin.rowId),
      isAll: false,
      onClick: (e) => {
        e.stopPropagation();
        ensureDesktopAreasViewOnAreaSelect();
        selectTownArea(pin.rowId);
      }
    }));
  });
}

/**
 * モバイル 4 種ボトムシート単一排他コントローラ
 * 対象: 'area' | 'status' | 'pin' | 'menu'
 * - 同時展開は最大1つのみ
 * - シート切替 / 背景タップ / 下スワイプ / Esc は表示終了のみ行い selectedPin / selectedCity / タブ / スクロールを破壊しない
 * - 明示的選択解除のみ closeAreaDetail() が DashboardState.selectedPin = null を実行する
 */
const MOBILE_SHEET_MAP = {
  area: { modalId: 'mobile-area-modal', panelId: 'mobile-area-sheet', triggerId: 'mobile-city-selector-trigger', closeBtnId: 'mobile-area-modal-close' },
  status: { modalId: 'mobile-status-modal', panelId: 'mobile-status-sheet', triggerId: 'mobile-situation-bar', closeBtnId: 'mobile-status-modal-close' },
  pin: { modalId: 'mobile-pin-modal', panelId: 'mobile-pin-sheet', triggerId: null, closeBtnId: 'mobile-pin-modal-close' },
  menu: { modalId: 'mobile-menu-modal', panelId: 'mobile-menu-sheet', triggerId: 'mobile-nav-menu-trigger', closeBtnId: 'mobile-menu-modal-close' }
};
let _activeSheetReturnFocusEl = null;
let _mobileSheetInteractionsBound = false;

function _setAriaExpandedSafe(el, expanded) {
  if (el && typeof el.setAttribute === 'function') {
    el.setAttribute('aria-expanded', expanded ? 'true' : 'false');
  }
}

function _hideMobileSheetVisualOnly(sheetId) {
  const cfg = MOBILE_SHEET_MAP[sheetId];
  if (!cfg || typeof document === 'undefined') return;
  const modalEl = document.getElementById(cfg.modalId);
  const panelEl = document.getElementById(cfg.panelId);
  const triggerEl = cfg.triggerId ? document.getElementById(cfg.triggerId) : null;
  if (modalEl && modalEl.classList) modalEl.classList.add('hidden');
  if (panelEl) {
    if (panelEl.classList) panelEl.classList.remove('pm-sheet-enter');
    if (panelEl.style) {
      panelEl.style.transform = '';
      panelEl.style.transition = '';
    }
  }
  _setAriaExpandedSafe(triggerEl, false);
}

function closeAllMobileSheets(restoreFocus = false, exceptSheetId = null) {
  const prevSheet = DashboardState.activeMobileSheet;
  Object.keys(MOBILE_SHEET_MAP).forEach(id => {
    if (id !== exceptSheetId) {
      _hideMobileSheetVisualOnly(id);
    }
  });
  if (!exceptSheetId || prevSheet !== exceptSheetId) {
    DashboardState.activeMobileSheet = exceptSheetId || null;
  }
  if (restoreFocus && !exceptSheetId) {
    const returnEl = _activeSheetReturnFocusEl;
    _activeSheetReturnFocusEl = null;
    if (returnEl && typeof returnEl.focus === 'function') {
      try { returnEl.focus(); } catch (e) {}
    }
  } else if (!exceptSheetId) {
    _activeSheetReturnFocusEl = null;
  }
}

function _openMobileSheetInternal(sheetId, triggerOverride) {
  const cfg = MOBILE_SHEET_MAP[sheetId];
  if (!cfg || typeof document === 'undefined') return false;
  const modalEl = document.getElementById(cfg.modalId);
  if (!modalEl) return false;

  // 他シートを非破壊で閉じる (selectedPin / selectedCity 等は保持)
  closeAllMobileSheets(false, sheetId);

  const triggerEl = triggerOverride || (cfg.triggerId ? document.getElementById(cfg.triggerId) : null);
  if (triggerEl) {
    _activeSheetReturnFocusEl = triggerEl;
  } else if (typeof document.activeElement !== 'undefined' && document.activeElement) {
    _activeSheetReturnFocusEl = document.activeElement;
  }

  DashboardState.activeMobileSheet = sheetId;
  if (modalEl.classList) modalEl.classList.remove('hidden');
  const panelEl = document.getElementById(cfg.panelId);
  if (panelEl && panelEl.classList) {
    panelEl.classList.remove('pm-sheet-enter');
    if (typeof panelEl.offsetWidth === 'number') void panelEl.offsetWidth;
    panelEl.classList.add('pm-sheet-enter');
  }
  _setAriaExpandedSafe(cfg.triggerId ? document.getElementById(cfg.triggerId) : null, true);

  const closeBtn = cfg.closeBtnId ? document.getElementById(cfg.closeBtnId) : null;
  if (closeBtn && typeof closeBtn.focus === 'function') {
    try { closeBtn.focus(); } catch (e) {}
  }
  return true;
}

function initMobileSheetInteractions() {
  if (_mobileSheetInteractionsBound || typeof document === 'undefined') return;
  _mobileSheetInteractionsBound = true;

  // Esc キーで現在開いているシートを非破壊クローズ＆フォーカス復帰
  document.addEventListener('keydown', (e) => {
    if (e && e.key === 'Escape' && DashboardState.activeMobileSheet) {
      e.preventDefault();
      closeAllMobileSheets(true);
    }
  });

  if (typeof document.querySelectorAll !== 'function') return;
  const modals = document.querySelectorAll('[data-mobile-sheet]');
  modals.forEach(modalEl => {
    if (!modalEl || typeof modalEl.addEventListener !== 'function') return;
    const panelEl = typeof modalEl.querySelector === 'function' ? modalEl.querySelector('[data-sheet-panel]') : null;
    const scrollEl = typeof modalEl.querySelector === 'function' ? modalEl.querySelector('[data-sheet-scroll]') : null;

    // 背景スクリム上のスクロール・タッチを背面ページ / Leaflet へ貫通させない
    modalEl.addEventListener('touchmove', (e) => {
      if (!panelEl || !panelEl.contains(e.target)) {
        if (e.cancelable) e.preventDefault();
      }
      e.stopPropagation();
    }, { passive: false });

    modalEl.addEventListener('wheel', (e) => {
      if (!panelEl || !panelEl.contains(e.target)) {
        if (e.cancelable) e.preventDefault();
      }
      e.stopPropagation();
    }, { passive: false });

    if (!panelEl || typeof panelEl.addEventListener !== 'function') return;

    // パネル内のホイール・スワイプ伝播抑止＋グラバー下スワイプで非破壊クローズ
    let dragStartY = null;
    let dragDeltaY = 0;
    let isDraggingSheet = false;

    panelEl.addEventListener('touchstart', (e) => {
      if (!e.touches || e.touches.length !== 1) return;
      const inGrabber = e.target && typeof e.target.closest === 'function' && Boolean(e.target.closest('[data-sheet-grabber]'));
      const atTop = !scrollEl || scrollEl.scrollTop <= 0;
      if (inGrabber || atTop) {
        dragStartY = e.touches[0].clientY;
        dragDeltaY = 0;
        isDraggingSheet = inGrabber;
      } else {
        dragStartY = null;
        isDraggingSheet = false;
      }
    }, { passive: true });

    panelEl.addEventListener('touchmove', (e) => {
      e.stopPropagation();
      if (!e.touches || e.touches.length !== 1) return;
      if (dragStartY !== null) {
        const delta = e.touches[0].clientY - dragStartY;
        const atTop = !scrollEl || scrollEl.scrollTop <= 0;
        if (delta > 0 && (isDraggingSheet || atTop)) {
          isDraggingSheet = true;
          dragDeltaY = delta;
          if (e.cancelable) e.preventDefault();
          panelEl.style.transition = 'none';
          panelEl.style.transform = `translateY(${Math.min(delta, 240)}px)`;
          return;
        } else if (isDraggingSheet) {
          dragDeltaY = 0;
          panelEl.style.transition = 'none';
          panelEl.style.transform = 'translateY(0)';
        }
        // スクロール最下端からの押し上げ貫通防止
        if (delta < 0 && scrollEl) {
          const atBottom = scrollEl.scrollTop + scrollEl.clientHeight >= scrollEl.scrollHeight - 1;
          if (atBottom && e.cancelable) {
            e.preventDefault();
          }
        }
      }
    }, { passive: false });

    const finishDrag = () => {
      if (isDraggingSheet) {
        if (dragDeltaY >= 72) {
          panelEl.style.transform = '';
          panelEl.style.transition = '';
          closeAllMobileSheets(true);
        } else {
          panelEl.style.transition = 'transform 180ms cubic-bezier(0.22, 1, 0.36, 1)';
          panelEl.style.transform = 'translateY(0)';
          setTimeout(() => {
            panelEl.style.transition = '';
            panelEl.style.transform = '';
          }, 190);
        }
      }
      dragStartY = null;
      dragDeltaY = 0;
      isDraggingSheet = false;
    };

    panelEl.addEventListener('touchend', finishDrag, { passive: true });
    panelEl.addEventListener('touchcancel', finishDrag, { passive: true });

    panelEl.addEventListener('wheel', (e) => {
      e.stopPropagation();
      if (!scrollEl) {
        if (e.cancelable) e.preventDefault();
        return;
      }
      const atTop = scrollEl.scrollTop <= 0 && e.deltaY < 0;
      const atBottom = scrollEl.scrollTop + scrollEl.clientHeight >= scrollEl.scrollHeight - 1 && e.deltaY > 0;
      if ((atTop || atBottom) && e.cancelable) {
        e.preventDefault();
      }
    }, { passive: false });
  });
}

/**
 * Sheet #1: モバイル2段階エリア選択 Bottom Sheet Modal の開閉・STEP遷移・描画
 * (OPEN時およびModal内STEP遷移時のみ描画を実行)
 */
function openMobileAreaModal(event) {
  if (event && typeof event.stopPropagation === 'function') {
    event.stopPropagation();
  }
  const modalEl = document.getElementById('mobile-area-modal');
  const triggerEl = document.getElementById('mobile-city-selector-trigger');
  if (!modalEl) return;

  const pinList = Array.isArray(DashboardState.masterPins) ? DashboardState.masterPins : [];
  const cities = (Array.isArray(DashboardState.cities) && DashboardState.cities.length > 0)
    ? DashboardState.cities
    : Array.from(new Set(pinList.map(p => p.cityName).filter(Boolean)));

  if (cities.length <= 1) {
    DashboardState.mobileAreaSelectorView = 'TOWNS';
  } else if (DashboardState.selectedCity && DashboardState.selectedCity !== 'ALL') {
    DashboardState.mobileAreaSelectorView = 'TOWNS';
  } else {
    DashboardState.mobileAreaSelectorView = 'CITIES';
  }

  renderMobileAreaSelector(pinList);
  _openMobileSheetInternal('area', triggerEl);
}

function closeMobileAreaModal(event) {
  if (event && typeof event.stopPropagation === 'function') {
    event.stopPropagation();
  }
  const shouldRestore = Boolean(event);
  if (DashboardState.activeMobileSheet === 'area') {
    closeAllMobileSheets(shouldRestore);
  } else {
    _hideMobileSheetVisualOnly('area');
  }
}

/**
 * Sheet #2: スマホ状況詳細シート（既存 DashboardState のみ使用・新API/9番目ビュー追加なし）
 */
function openMobileStatusSheet(event) {
  if (event && typeof event.stopPropagation === 'function') {
    event.stopPropagation();
  }
  renderMobileStatusSheet();
  _openMobileSheetInternal('status', document.getElementById('mobile-situation-bar'));
}

function closeMobileStatusSheet(event) {
  if (event && typeof event.stopPropagation === 'function') {
    event.stopPropagation();
  }
  if (DashboardState.activeMobileSheet === 'status') {
    closeAllMobileSheets(Boolean(event));
  } else {
    _hideMobileSheetVisualOnly('status');
  }
}

function renderMobileStatusSheet() {
  const bodyEl = document.getElementById('mobile-status-sheet-body');
  if (!bodyEl) return;

  const selectedCity = DashboardState.selectedCity || 'ALL';
  const isAll = selectedCity === 'ALL';
  const completedSet = new Set((DashboardState.globalPinStatus && DashboardState.globalPinStatus.completed) || []);
  const inProgressSet = new Set((DashboardState.globalPinStatus && DashboardState.globalPinStatus.inProgress) || []);
  const targetPins = (!isAll && Array.isArray(DashboardState.masterPins) && DashboardState.masterPins.length > 0)
    ? DashboardState.masterPins.filter(p => p.cityName === selectedCity)
    : (DashboardState.masterPins || []);

  const totalAreas = targetPins.length;
  const doneAreas = targetPins.filter(p => completedSet.has(p.rowId)).length;
  const progAreas = targetPins.filter(p => inProgressSet.has(p.rowId)).length;
  const touchedCount = targetPins.filter(p => completedSet.has(p.rowId) || inProgressSet.has(p.rowId)).length;
  const untouchedAreas = Math.max(0, totalAreas - touchedCount);
  const progressPct = totalAreas > 0 ? Math.round((doneAreas / totalAreas) * 100) : 0;

  const turnoutTarget = DashboardState.selectedPin?.cityName
    ? DashboardState.selectedPin.cityName
    : selectedCity;
  const turnout = getMunicipalityTurnout(DashboardState.electionTurnout, turnoutTarget);
  const mainTurnoutPct = parseTurnoutPercent(turnout.turnout);
  const mainTurnoutDisplay = mainTurnoutPct !== null
    ? `${escapeHtml(turnout.turnout)}<span class="text-sm font-normal text-textSub ml-0.5">%</span>`
    : '--';
  const historyBarsHtml = buildTurnoutHistoryBarsHtml(turnout.history);

  const syncText = (document.getElementById('live-status-text')?.textContent) || '現場データ同期';
  const syncClock = (document.getElementById('sync-clock')?.textContent) || '--:--:--';
  const isSynced = DashboardState.syncStatus === 'SYNCED' || DashboardState.syncStatus === true;
  const syncDotClass = isSynced ? 'bg-statusGreen' : 'bg-statusYellow';

  const totalQtyText = (document.getElementById('fact-total-records')?.textContent) || '--';
  const distCountText = (document.getElementById('fact-distribution-count')?.textContent) || '--';
  const stockText = (document.getElementById('fact-total-stocks')?.textContent) || '--';
  const rosterText = (document.getElementById('fact-total-roster')?.textContent) || '--';

  const allRecords = (Array.isArray(DashboardState.distributionRecords) && DashboardState.distributionRecords.length > 0)
    ? DashboardState.distributionRecords
    : (Array.isArray(DashboardState.liveRecords) ? DashboardState.liveRecords : []);
  const totalExpected = Number(
    DashboardState.distributionRecordsTotalCount ||
    DashboardState.snapshotMeta?.expectedTotalCount ||
    DashboardState.snapshotMeta?.totalCount ||
    allRecords.length
  );
  const hasMoreRecords = Boolean(
    DashboardState.distributionRecordsHasMore ||
    totalExpected > allRecords.length
  );
  const isLoadingRecords = Boolean(DashboardState.distributionRecordsLoading);
  const recordsError = DashboardState.distributionRecordsError || null;

  const historyListHtml = allRecords.length === 0
    ? (recordsError
        ? `<div class="text-xs text-statusRed py-2 flex items-center justify-between gap-2"><span>履歴の取得に失敗しました</span><button type="button" data-mgr-action="retry-distribution-records" class="px-2.5 py-1 rounded-lg bg-white/[0.06] border border-white/15 text-white text-[11px] font-bold cursor-pointer">再試行</button></div>`
        : '<div class="text-xs text-textSub py-2">配布実績データはありません</div>')
    : allRecords.map(rec => {
        const areaText = rec.cityName && rec.townName
          ? `${rec.cityName} ${rec.townName}`
          : (rec.townName || rec.cityName || `エリア #${rec.rowId}`);
        const qty = Number(rec.distributedQty ?? rec.count ?? 0);
        const isZero = rec.isPositive === false || qty <= 0;
        const timeStr = rec.time || (rec.occurredAt ? formatManagerOccurredAtJst(rec.occurredAt) : '--:--');
        return `
          <div class="pm-status-history-row flex items-center justify-between gap-2 py-2 border-b border-white/[0.06] last:border-b-0 text-xs">
            <div class="pm-status-history-meta flex items-center gap-2 min-w-0">
              <span class="w-1.5 h-1.5 rounded-full ${isZero ? 'bg-textSub/50' : 'bg-brand'} flex-shrink-0"></span>
              <span class="font-mono text-[11px] text-textSub pm-num shrink-0 whitespace-nowrap">${escapeHtml(timeStr)}</span>
              <span class="pm-dash-id-tag">${escapeHtml(rec.staffId || '--')}</span>
            </div>
            <span class="pm-status-history-area text-white truncate flex-1 min-w-0">${escapeHtml(areaText)}</span>
            <span class="pm-status-history-qty font-mono font-bold ${isZero ? 'text-textSub' : 'text-white'} pm-num shrink-0 whitespace-nowrap">${isZero ? '0枚記録' : `${qty.toLocaleString()}枚`}</span>
          </div>
        `;
      }).join('');

  const recordsErrorInlineHtml = (recordsError && allRecords.length > 0)
    ? `<div class="mt-2 px-2.5 py-1.5 rounded-lg bg-statusRed/10 border border-statusRed/30 text-[11px] text-statusRed flex items-center justify-between gap-2"><span>追加取得に失敗しました</span><button type="button" data-mgr-action="retry-distribution-records" class="px-2 py-0.5 rounded bg-white/10 text-white font-bold cursor-pointer">再試行</button></div>`
    : '';
  const loadMoreBtnHtml = hasMoreRecords
    ? `<button type="button" data-mgr-action="load-more-distribution-records" class="pm-load-more-btn mt-2" ${isLoadingRecords ? 'disabled' : ''}>${isLoadingRecords ? '読み込み中...' : 'さらに読み込む'}</button>`
    : '';
  const historyCountLabel = totalExpected > 0
    ? `表示中 ${allRecords.length.toLocaleString()} / 全 ${totalExpected.toLocaleString()}件`
    : `${allRecords.length.toLocaleString()}件`;

  const firstKey = allRecords[0] ? (allRecords[0].activityId || allRecords[0].recordId || allRecords[0].rowId) : null;
  const lastKey = allRecords.length > 0 ? (allRecords[allRecords.length - 1].activityId || allRecords[allRecords.length - 1].recordId || allRecords[allRecords.length - 1].rowId) : null;
  const fp = JSON.stringify([totalAreas, doneAreas, progAreas, untouchedAreas, totalQtyText, distCountText, stockText, rosterText, syncText, isSynced, turnout, allRecords.length, totalExpected, firstKey, lastKey, hasMoreRecords, isLoadingRecords, recordsError]);
  if (shouldSkipRender('mobile-status-sheet', bodyEl, fp)) {
    const statusClockEl = document.getElementById('mobile-status-sheet-clock');
    if (statusClockEl) statusClockEl.textContent = `最終同期 ${syncClock}`;
    return;
  }

  preserveScrollAndRender(bodyEl, () => {
    bodyEl.innerHTML = `
      <div class="space-y-4">
        <!-- 同期状態 -->
        <div class="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 px-3 py-2 rounded-xl bg-white/[0.04] border border-white/10 text-xs">
          <span class="inline-flex items-center gap-2 font-semibold text-white whitespace-nowrap">
            <span class="w-2 h-2 rounded-full ${syncDotClass}"></span>
            <span>${escapeHtml(syncText)}</span>
          </span>
          <span id="mobile-status-sheet-clock" class="font-mono text-textSub pm-num whitespace-nowrap">最終同期 ${escapeHtml(syncClock)}</span>
        </div>

        <!-- 公式5指標サマリ -->
        <div class="space-y-2">
          <div class="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-1">
            <span class="text-xs font-bold text-textSub whitespace-nowrap">実績ありエリア</span>
            <div class="flex items-baseline gap-1.5 pm-num font-mono whitespace-nowrap">
              <span class="text-xl font-black text-white">${doneAreas.toLocaleString()}</span>
              <span class="text-xs text-textSub whitespace-nowrap">/ ${totalAreas.toLocaleString()}</span>
              <span class="px-2 py-0.5 rounded-full text-xs font-bold bg-brand/15 text-brandLight border border-brand/35 whitespace-nowrap">${progressPct}%</span>
            </div>
          </div>
          <div class="pm-dash-summary-strip">
            <div class="pm-dash-summary-cell">
              <span class="text-[10px] text-textSub whitespace-nowrap">当期累計</span>
              <span class="text-sm font-bold text-white font-mono pm-num whitespace-nowrap">${escapeHtml(totalQtyText)}<span class="text-[10px] font-normal text-textSub ml-0.5">枚</span></span>
            </div>
            <div class="pm-dash-summary-cell">
              <span class="text-[10px] text-textSub whitespace-nowrap">配布回数</span>
              <span class="text-sm font-bold text-brandLight font-mono pm-num whitespace-nowrap">${escapeHtml(distCountText)}<span class="text-[10px] font-normal text-textSub ml-0.5">回</span></span>
            </div>
            <div class="pm-dash-summary-cell">
              <span class="text-[10px] text-textSub whitespace-nowrap">作業中 / 未着手</span>
              <span class="text-sm font-bold text-white font-mono pm-num whitespace-nowrap">${progAreas.toLocaleString()} / ${untouchedAreas.toLocaleString()}</span>
            </div>
          </div>
          <div class="pm-status-kv-grid grid grid-cols-2 gap-2 text-xs">
            <div class="pm-status-kv-card px-3 py-2 rounded-xl bg-white/[0.03] border border-white/[0.08] flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5 min-w-0">
              <span class="text-textSub whitespace-nowrap">保有チラシ</span>
              <span class="font-mono font-bold text-white pm-num whitespace-nowrap">${escapeHtml(stockText)} 枚</span>
            </div>
            <div class="pm-status-kv-card px-3 py-2 rounded-xl bg-white/[0.03] border border-white/[0.08] flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5 min-w-0">
              <span class="text-textSub whitespace-nowrap">名簿</span>
              <span class="font-mono font-bold text-white pm-num whitespace-nowrap">${escapeHtml(rosterText)} 名</span>
            </div>
          </div>
        </div>

        <!-- 投票率推移（ミニ比例バー） -->
        <div class="pt-3 border-t border-white/10 space-y-2">
          <div class="flex items-center justify-between">
            <span class="text-xs font-bold text-white">投票率データ</span>
            <span class="text-[11px] font-bold text-brandLight bg-brand/10 border border-brand/25 px-2 py-0.5 rounded">${escapeHtml(turnout.name)}</span>
          </div>
          <div class="flex items-baseline justify-between gap-2">
            <div class="text-2xl font-mono font-bold text-white pm-num leading-none">${mainTurnoutDisplay}</div>
            ${turnout.showDiff ? `<span class="text-[11px] font-mono text-textSub bg-white/[0.04] border border-white/10 px-2 py-0.5 rounded pm-num">前回比 ${escapeHtml(turnout.diffPt)}pt ${escapeHtml(turnout.diffIcon)}</span>` : ''}
          </div>
          <div class="text-[11px] text-textSub truncate">${escapeHtml(turnout.electionName)} (${escapeHtml(turnout.electionDate)})</div>
          ${historyBarsHtml}
        </div>

        <!-- 当期配布活動履歴（全件段階取得） -->
        <div class="pt-3 border-t border-white/10">
          <div class="flex items-center justify-between mb-1.5 gap-2">
            <span class="text-xs font-bold text-white inline-flex items-center gap-1.5">
              <span class="w-1.5 h-1.5 rounded-full bg-statusGreen"></span>
              <span>当期配布履歴</span>
            </span>
            <span class="text-[10px] text-textSub font-mono pm-num">${escapeHtml(historyCountLabel)}</span>
          </div>
          <div>${historyListHtml}</div>
          ${recordsErrorInlineHtml}
          ${loadMoreBtnHtml}
        </div>
      </div>
    `;
  });
}

/**
 * Sheet #3: モバイル MAP ピン詳細シート（表示クローズとピン選択解除を厳格分離）
 */
function openMobilePinSheet() {
  if (!DashboardState.selectedPin) return;
  renderMobilePinSheet(DashboardState.selectedPin);
  _openMobileSheetInternal('pin', null);
}

function closeMobilePinSheet(event) {
  if (event && typeof event.stopPropagation === 'function') {
    event.stopPropagation();
  }
  // シートを閉じるのみ（DashboardState.selectedPin は保持）
  if (DashboardState.activeMobileSheet === 'pin') {
    closeAllMobileSheets(Boolean(event));
  } else {
    _hideMobileSheetVisualOnly('pin');
  }
}

function renderMobilePinSheet(pin) {
  const titleEl = document.getElementById('mobile-pin-sheet-title');
  const statusEl = document.getElementById('mobile-pin-sheet-status');
  const turnoutEl = document.getElementById('mobile-pin-sheet-turnout');
  const bodyEl = document.getElementById('mobile-pin-sheet-body');
  if (!bodyEl || !pin) return;

  const completedList = (DashboardState.globalPinStatus && DashboardState.globalPinStatus.completed) || [];
  const inProgressList = (DashboardState.globalPinStatus && DashboardState.globalPinStatus.inProgress) || [];
  const isCompleted = completedList.includes(pin.rowId);
  const isInProgress = inProgressList.includes(pin.rowId);
  const cfg = getAreaStatusConfig(isCompleted, isInProgress);

  if (titleEl) titleEl.textContent = pin.fullName || `${pin.cityName || ''} ${pin.townName || ''}`.trim() || '--';
  if (statusEl) {
    statusEl.textContent = cfg.statusText;
    statusEl.style.color = cfg.color;
  }

  const targetCity = pin.cityName || (DashboardState.selectedCity && DashboardState.selectedCity !== 'ALL' ? DashboardState.selectedCity : 'ALL');
  const turnoutInfo = getMunicipalityTurnout(DashboardState.electionTurnout, targetCity);
  const tPct = parseTurnoutPercent(turnoutInfo.turnout);
  if (turnoutEl) {
    turnoutEl.textContent = tPct !== null ? `${turnoutInfo.name} ${turnoutInfo.turnout}%` : `${turnoutInfo.name} --`;
  }

  const households = normalizeStatNumber(pin.households);
  const population = normalizeStatNumber(pin.population);
  const householdsStr = households !== null ? `${households.toLocaleString()} 世帯` : '--';
  const populationStr = population !== null ? `${population.toLocaleString()} 人` : '--';
  const housing = (typeof AddressMasterService !== 'undefined' && typeof AddressMasterService.computeHousingComposition === 'function')
    ? AddressMasterService.computeHousingComposition(pin)
    : {
        hasHousingStats: false,
        detachedText: '--',
        apartmentText: '--',
        ratioText: '--',
        ratioTier: 'none',
        sourceNote: '国勢調査・住宅の建て方別一般世帯数／集合住宅比率＝共同住宅世帯数÷主世帯数'
      };
  const detachedValueHtml = housing.hasHousingStats
    ? `${escapeHtml(housing.detachedText)} <span class="text-[11px] font-normal text-textSub">世帯</span>`
    : '<span class="text-textSub">--</span>';
  const apartmentValueHtml = housing.hasHousingStats
    ? `${escapeHtml(housing.apartmentText)} <span class="text-[11px] font-normal text-textSub">世帯</span>`
    : '<span class="text-textSub">--</span>';

  const areaHasHist = hasAreaHistory(pin.rowId);
  if (areaHasHist) {
    if (!DashboardState.areaHistoryCache) DashboardState.areaHistoryCache = {};
    const existingCache = DashboardState.areaHistoryCache[pin.rowId];
    if ((!existingCache || (existingCache.stale && !existingCache.loading)) && typeof callApiPost === 'function') {
      fetchManagerAreaHistory(pin.rowId, { forceRefresh: Boolean(existingCache && existingCache.stale) });
    }
  }

  let resultHtml = '';
  if (isInProgress) {
    resultHtml = `
      <div class="px-3 py-2.5 rounded-xl bg-brandBlue/10 border border-brandBlue/30 text-xs text-brandBlue font-semibold inline-flex items-center gap-1.5 w-full">
        <svg class="pm-icon pm-icon--sm" aria-hidden="true"><use href="../shared/ui/icons.svg#pm-clock"></use></svg>
        <span>担当スタッフ作業中...</span>
      </div>
    `;
  } else if (isCompleted || areaHasHist) {
    const latestState = resolveAreaLatestResultState(pin.rowId);
    if (latestState.status === 'LOADING') {
      resultHtml = `
        <div class="pt-3 border-t border-white/10 space-y-1.5 text-xs">
          <div class="text-[11px] font-bold text-textSub">最新実績</div>
          <div class="text-xs text-textSub py-1">最新実績を読み込み中...</div>
        </div>
      `;
    } else if (latestState.status === 'ERROR') {
      resultHtml = `
        <div class="pt-3 border-t border-white/10 space-y-1.5 text-xs">
          <div class="text-[11px] font-bold text-textSub">最新実績</div>
          <div class="flex items-center justify-between gap-2 text-statusRed">
            <span>最新実績の取得に失敗しました</span>
            <button type="button" data-mgr-action="retry-area-history" data-row-id="${Number(pin.rowId)}" class="px-2 py-0.5 rounded bg-white/10 text-white text-[11px] font-bold cursor-pointer">再読み込み</button>
          </div>
        </div>
      `;
    } else {
      const latestRec = latestState.record;
      const staffId = (latestRec && latestRec.staffId) ? String(latestRec.staffId).trim() : '--';
      const rawLatestName = (latestRec && latestRec.staffName) ? String(latestRec.staffName).trim() : '';
      const rosterStaff = staffId !== '--' ? (DashboardState.roster || []).find(rs => rs.id === staffId) : null;
      const rawRosterName = (rosterStaff && rosterStaff.name) ? String(rosterStaff.name).trim() : '';
      const staffName = (rawLatestName && rawLatestName !== staffId) ? rawLatestName : ((rawRosterName && rawRosterName !== staffId) ? rawRosterName : '');
      const doneTime = (latestRec && (latestRec.time || (latestRec.occurredAt ? formatManagerOccurredAtJst(latestRec.occurredAt) : ''))) || '--';
      const rawQty = latestRec ? (latestRec.distributedQty ?? latestRec.count) : null;
      const isCountValid = rawQty !== undefined && rawQty !== null && !isNaN(Number(rawQty));
      const qtyNum = isCountValid ? Number(rawQty) : null;
      const isZeroLatest = isCountValid && (latestRec.isPositive === false || qtyNum === 0);
      const doneCountStr = isCountValid
        ? (isZeroLatest ? '0枚記録' : `${qtyNum.toLocaleString()} 枚`)
        : '-- 枚';

      resultHtml = `
        <div class="pt-3 border-t border-white/10 space-y-1.5 text-xs">
          <div class="text-[11px] font-bold text-textSub">最新実績</div>
          <div class="flex items-center justify-between">
            <span class="text-textSub">投函枚数</span>
            <span class="font-mono font-bold ${isZeroLatest ? 'text-textSub' : 'text-white'} pm-num">${escapeHtml(doneCountStr)}</span>
          </div>
          <div class="flex items-center justify-between gap-2">
            <span class="text-textSub">担当</span>
            <span class="text-white truncate">${escapeHtml(staffId)}${staffName ? ' ' + escapeHtml(staffName) : ''}</span>
          </div>
          <div class="flex items-center justify-between">
            <span class="text-textSub">完了日時</span>
            <span class="font-mono text-textSub pm-num">${escapeHtml(doneTime)}</span>
          </div>
        </div>
      `;
    }
  }

  let historyHtml = '';
  if (areaHasHist) {
    historyHtml = renderManagerAreaHistoryHtml(pin.rowId, DashboardState.areaHistoryCache[pin.rowId], { unbounded: true });
  }

  const cachedHist = DashboardState.areaHistoryCache ? DashboardState.areaHistoryCache[pin.rowId] : null;
  const fp = JSON.stringify([
    pin.rowId,
    isCompleted,
    isInProgress,
    areaHasHist,
    households,
    population,
    pin.detachedHouseholds ?? null,
    pin.apartmentHouseholds ?? null,
    pin.mainHouseholds ?? null,
    resultHtml,
    cachedHist ? [cachedHist.fetched, cachedHist.loading, cachedHist.error, cachedHist.stale, (cachedHist.records || []).length, cachedHist.records && cachedHist.records[0] ? cachedHist.records[0].activityId : null] : null
  ]);
  if (shouldSkipRender('mobile-pin-sheet', bodyEl, fp)) return;

  preserveScrollAndRender(bodyEl, () => {
    bodyEl.innerHTML = `
      <div class="pm-mobile-stat-grid text-xs">
        <div class="px-3 py-2.5 rounded-xl bg-white/[0.04] border border-white/[0.08] min-w-0">
          <div class="text-[10px] text-textSub">推定世帯数</div>
          <div class="font-mono font-bold text-white text-sm mt-0.5 pm-num break-words">${escapeHtml(householdsStr)}</div>
        </div>
        <div class="px-3 py-2.5 rounded-xl bg-white/[0.04] border border-white/[0.08] min-w-0">
          <div class="text-[10px] text-textSub">推定人口</div>
          <div class="font-mono font-bold text-white text-sm mt-0.5 pm-num break-words">${escapeHtml(populationStr)}</div>
        </div>
      </div>
      <div class="pm-mobile-housing-grid text-xs" role="group" title="${escapeHtml(housing.sourceNote)}" aria-label="${escapeHtml(housing.sourceNote)}">
        <div class="px-3 py-2.5 rounded-xl bg-white/[0.04] border border-white/[0.08] min-w-0">
          <div class="text-[10px] text-textSub flex items-center gap-1 flex-wrap">
            <svg class="pm-icon pm-icon--sm flex-shrink-0" aria-hidden="true"><use href="../shared/ui/icons.svg#pm-home"></use></svg>
            <span>一戸建て</span>
          </div>
          <div class="font-mono font-bold text-white text-sm mt-1 pm-num">${detachedValueHtml}</div>
        </div>
        <div class="px-3 py-2.5 rounded-xl bg-white/[0.04] border border-white/[0.08] min-w-0">
          <div class="text-[10px] text-textSub flex items-center gap-1 flex-wrap">
            <svg class="pm-icon pm-icon--sm flex-shrink-0" aria-hidden="true"><use href="../shared/ui/icons.svg#pm-building"></use></svg>
            <span>マンション・アパート</span>
          </div>
          <div class="mt-1 flex flex-wrap items-center gap-1.5">
            <span class="font-mono font-bold text-white text-sm pm-num">${apartmentValueHtml}</span>
            <span class="pm-housing-ratio-pill pm-housing-ratio-pill--${escapeHtml(housing.ratioTier)}">${escapeHtml(housing.ratioText)}</span>
          </div>
        </div>
      </div>
      ${resultHtml}
      ${historyHtml}
    `;
  });
}

/**
 * Sheet #4: モバイルメニューシート（独立縦スクロール・全残余ビュー到達）
 */
function openMobileMenuSheet(event) {
  if (event && typeof event.stopPropagation === 'function') {
    event.stopPropagation();
  }
  updateNavHighlight(DashboardState.currentFocus || 'areas');
  _openMobileSheetInternal('menu', document.getElementById('mobile-nav-menu-trigger'));
}

function closeMobileMenuSheet(event) {
  if (event && typeof event.stopPropagation === 'function') {
    event.stopPropagation();
  }
  if (DashboardState.activeMobileSheet === 'menu') {
    closeAllMobileSheets(Boolean(event));
  } else {
    _hideMobileSheetVisualOnly('menu');
  }
}

function selectMobileMenuView(viewType) {
  closeAllMobileSheets(false);
  switchView(viewType);
}

function backToMobileMunicipalityList(event) {
  if (event && typeof event.stopPropagation === 'function') {
    event.stopPropagation();
  }
  DashboardState.mobileAreaSelectorView = 'CITIES';
  renderMobileAreaSelector(DashboardState.masterPins);
}

function renderMobileAreaSelector(pins) {
  const listEl = document.getElementById('mobile-area-selector-list');
  if (!listEl) return;

  const backBtnEl = document.getElementById('mobile-area-modal-back');
  const titleEl = document.getElementById('mobile-area-modal-title');
  const pinList = Array.isArray(pins) ? pins : (DashboardState.masterPins || []);
  const cities = (Array.isArray(DashboardState.cities) && DashboardState.cities.length > 0)
    ? DashboardState.cities
    : Array.from(new Set(pinList.map(p => p.cityName).filter(Boolean)));

  const isMultiMunicipality = cities.length > 1;
  const currentSelectedCity = DashboardState.selectedCity || 'ALL';
  const currentSelectedTown = DashboardState.selectedTownId || 'ALL';

  const activeItemClass = 'w-full min-h-[44px] text-left px-3 py-2 rounded-xl text-xs font-bold transition-all flex items-center justify-between gap-2 bg-brand/20 text-brand border border-brand/40 shadow-sm cursor-pointer';
  const normalItemClass = 'w-full min-h-[44px] text-left px-3 py-2 rounded-xl text-xs font-medium transition-all flex items-center justify-between gap-2 text-textSub hover:text-white hover:bg-white/5 border border-transparent cursor-pointer';

  if (!isMultiMunicipality) {
    if (backBtnEl) backBtnEl.classList.add('hidden');
    if (titleEl) titleEl.textContent = cities[0] || 'エリア選択';
    listEl.innerHTML = '';

    const isAllSelected = currentSelectedTown === 'ALL';
    const allBtn = document.createElement('button');
    allBtn.type = 'button';
    allBtn.setAttribute('data-town-id', 'ALL');
    allBtn.onclick = (e) => {
      e.stopPropagation();
      selectTownArea('ALL');
      closeMobileAreaModal();
    };
    allBtn.innerHTML = `<span class="town-check w-4 text-center text-xs font-bold flex-shrink-0">${isAllSelected ? '✓' : ''}</span><span class="mobile-area-item-label flex-1 min-w-0 font-semibold text-xs">全域</span>`;
    allBtn.className = isAllSelected ? activeItemClass : normalItemClass;
    listEl.appendChild(allBtn);

    pinList.forEach(pin => {
      const isSelected = String(currentSelectedTown) === String(pin.rowId);
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.setAttribute('data-town-id', String(pin.rowId));
      btn.onclick = (e) => {
        e.stopPropagation();
        selectTownArea(pin.rowId);
        closeMobileAreaModal();
      };
      btn.innerHTML = `<span class="town-check w-4 text-center text-xs font-bold flex-shrink-0">${isSelected ? '✓' : ''}</span><span class="mobile-area-item-label flex-1 min-w-0 text-xs">${escapeHtml(pin.townName)}</span>`;
      btn.className = isSelected ? activeItemClass : normalItemClass;
      listEl.appendChild(btn);
    });
    return;
  }

  const viewMode = (DashboardState.mobileAreaSelectorView === 'TOWNS' && currentSelectedCity !== 'ALL')
    ? 'TOWNS'
    : 'CITIES';
  DashboardState.mobileAreaSelectorView = viewMode;

  if (viewMode === 'CITIES') {
    if (backBtnEl) backBtnEl.classList.add('hidden');
    if (titleEl) titleEl.textContent = 'エリア選択（市町村）';
    listEl.innerHTML = '';

    const isAllCity = currentSelectedCity === 'ALL';
    const allBtn = document.createElement('button');
    allBtn.type = 'button';
    allBtn.setAttribute('data-city-val', 'ALL');
    allBtn.onclick = (e) => {
      e.stopPropagation();
      selectCity('ALL');
      closeMobileAreaModal();
    };
    allBtn.innerHTML = `<span class="city-check w-4 text-center text-xs font-bold flex-shrink-0">${isAllCity ? '✓' : ''}</span><span class="mobile-area-item-label flex-1 min-w-0 font-semibold text-xs">全域（すべて表示）</span>`;
    allBtn.className = isAllCity ? activeItemClass : normalItemClass;
    listEl.appendChild(allBtn);

    cities.forEach(cityName => {
      const isSelected = currentSelectedCity === cityName;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.setAttribute('data-city-val', cityName);
      btn.onclick = (e) => {
        e.stopPropagation();
        selectCity(cityName);
        DashboardState.mobileAreaSelectorView = 'TOWNS';
        renderMobileAreaSelector(DashboardState.masterPins);
      };
      btn.innerHTML = `<span class="city-check w-4 text-center text-xs font-bold flex-shrink-0">${isSelected ? '✓' : ''}</span><span class="mobile-area-item-label flex-1 min-w-0 text-xs">${escapeHtml(cityName)}</span><span class="text-textSub text-sm font-bold flex-shrink-0">›</span>`;
      btn.className = isSelected ? activeItemClass : normalItemClass;
      listEl.appendChild(btn);
    });
    return;
  }

  const cityPins = pinList.filter(p => p.cityName === currentSelectedCity);
  if (backBtnEl) backBtnEl.classList.remove('hidden');
  if (titleEl) titleEl.textContent = currentSelectedCity;
  listEl.innerHTML = '';

  const isCityAllSelected = currentSelectedTown === 'ALL';
  const cityAllBtn = document.createElement('button');
  cityAllBtn.type = 'button';
  cityAllBtn.setAttribute('data-town-id', 'ALL');
  cityAllBtn.onclick = (e) => {
    e.stopPropagation();
    selectCity(currentSelectedCity);
    closeMobileAreaModal();
  };
  cityAllBtn.innerHTML = `<span class="town-check w-4 text-center text-xs font-bold flex-shrink-0">${isCityAllSelected ? '✓' : ''}</span><span class="mobile-area-item-label flex-1 min-w-0 font-semibold text-xs">${escapeHtml(currentSelectedCity)} 全域</span>`;
  cityAllBtn.className = isCityAllSelected ? activeItemClass : normalItemClass;
  listEl.appendChild(cityAllBtn);

  cityPins.forEach(pin => {
    const isSelected = String(currentSelectedTown) === String(pin.rowId);
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.setAttribute('data-town-id', String(pin.rowId));
    btn.onclick = (e) => {
      e.stopPropagation();
      selectTownArea(pin.rowId);
      closeMobileAreaModal();
    };
    btn.innerHTML = `<span class="town-check w-4 text-center text-xs font-bold flex-shrink-0">${isSelected ? '✓' : ''}</span><span class="mobile-area-item-label flex-1 min-w-0 text-xs">${escapeHtml(pin.townName)}</span>`;
    btn.className = isSelected ? activeItemClass : normalItemClass;
    listEl.appendChild(btn);
  });
}

/**
 * エリア選択リストの動的生成 (Desktop: 単一自治体1層 / 複数自治体2層)
 */
function populateAreaSelector(pins) {
  renderDesktopAreaSelector(pins);
}

/**
 * town_nameクリック時の該当ピンへの直接移動・ズームおよびフォーカス (PC & モバイル共通)
 */
function selectTownArea(target) {
  // モバイルラベルの更新
  const mobileLabelEl = document.getElementById('mobile-city-selector-current');

  if (target === 'ALL') {
    DashboardState.selectedPin = null;
    DashboardState.selectedTownId = 'ALL';
    DashboardState.selectedCity = 'ALL';
    const detailEl = document.getElementById('map-area-detail');
    if (detailEl) detailEl.classList.add('hidden');

    if (mobileLabelEl) mobileLabelEl.textContent = '全域';
    updateAreaSelectorHighlight('ALL');
    renderCurrentView();

    if (!DashboardState.map) return;
    if (DashboardState.markersLayer) {
      renderPinsOnMap(DashboardState.map, DashboardState.markersLayer, DashboardState.masterPins);
    }
    if (DashboardState.masterPins && DashboardState.masterPins.length > 0) {
      const validCoords = DashboardState.masterPins
        .filter(p => isFinite(p.lat) && isFinite(p.lng) && p.lat !== 0 && p.lng !== 0)
        .map(p => [p.lat, p.lng]);
      if (validCoords.length > 0) {
        const bounds = L.latLngBounds(validCoords);
        DashboardState.map.fitBounds(bounds, { padding: [20, 20], maxZoom: 13 });
      }
    }
    return;
  }

  const pin = DashboardState.masterPins.find(p => String(p.rowId) === String(target));
  if (!pin) return;

  DashboardState.selectedTownId = target;
  DashboardState.selectedPin = pin;

  if (mobileLabelEl) {
    const cities = (Array.isArray(DashboardState.cities) && DashboardState.cities.length > 0)
      ? DashboardState.cities
      : Array.from(new Set((DashboardState.masterPins || []).map(p => p.cityName).filter(Boolean)));
    const isMultiMunicipality = cities.length > 1;
    mobileLabelEl.textContent = (isMultiMunicipality && pin.cityName)
      ? `${pin.cityName} / ${pin.townName}`
      : pin.townName;
  }
  updateAreaSelectorHighlight(target);

  const completedList = (DashboardState.globalPinStatus && DashboardState.globalPinStatus.completed) || [];
  const inProgressList = (DashboardState.globalPinStatus && DashboardState.globalPinStatus.inProgress) || [];
  const isCompleted = completedList.includes(pin.rowId);
  const isInProgress = inProgressList.includes(pin.rowId);
  const statusCfg = getAreaStatusConfig(isCompleted, isInProgress);

  const households = normalizeStatNumber(pin.households);
  const population = normalizeStatNumber(pin.population);

  if (typeof showAreaDetail === 'function') {
    showAreaDetail({
      name: pin.fullName || `${pin.cityName} ${pin.townName}`,
      statusCfg: statusCfg,
      households: households,
      population: population
    });
  }
  renderCurrentView();

  if (!DashboardState.map || !isFinite(pin.lat) || !isFinite(pin.lng) || pin.lat === 0) return;

  // 該当ピンへマップ移動・ズーム
  DashboardState.map.setView([pin.lat, pin.lng], 15, { animate: true });
}

function updateAreaSelectorHighlight(selectedTownId) {
  ['area-selector-list'].forEach(listId => {
    const listEl = document.getElementById(listId);
    if (!listEl) return;

    const buttons = listEl.querySelectorAll('button[data-town-id]');
    buttons.forEach(btn => {
      const val = btn.getAttribute('data-town-id');
      const isSelected = String(val) === String(selectedTownId);
      btn.className = isSelected ? 'pm-area-option is-selected' : 'pm-area-option';
      const checkSpan = btn.querySelector('.town-check');
      if (checkSpan) checkSpan.textContent = isSelected ? '✓' : '';
    });
  });
}

const MAP_THEME_STORAGE_KEY = 'pm_dash_map_theme';

function initMapTheme() {
  let savedTheme = 'dark';
  try {
    if (typeof localStorage !== 'undefined' && typeof localStorage.getItem === 'function') {
      const stored = localStorage.getItem(MAP_THEME_STORAGE_KEY);
      if (stored === 'dark' || stored === 'standard') {
        savedTheme = stored;
      }
    }
  } catch (e) {}
  setMapTheme(savedTheme, { persist: false });
}

function setMapTheme(theme, options = {}) {
  const normalized = theme === 'standard' ? 'standard' : 'dark';
  DashboardState.mapTheme = normalized;

  if (typeof document !== 'undefined') {
    const mapEl = document.getElementById('map');
    if (mapEl && mapEl.classList) {
      if (normalized === 'dark') {
        mapEl.classList.add('pm-map-dark');
        mapEl.classList.remove('pm-map-standard');
      } else {
        mapEl.classList.add('pm-map-standard');
        mapEl.classList.remove('pm-map-dark');
      }
    }
    const darkBtn = document.getElementById('map-theme-btn-dark');
    const stdBtn = document.getElementById('map-theme-btn-standard');
    if (darkBtn && darkBtn.classList) {
      if (normalized === 'dark') darkBtn.classList.add('is-active');
      else darkBtn.classList.remove('is-active');
      if (typeof darkBtn.setAttribute === 'function') darkBtn.setAttribute('aria-pressed', normalized === 'dark' ? 'true' : 'false');
    }
    if (stdBtn && stdBtn.classList) {
      if (normalized === 'standard') stdBtn.classList.add('is-active');
      else stdBtn.classList.remove('is-active');
      if (typeof stdBtn.setAttribute === 'function') stdBtn.setAttribute('aria-pressed', normalized === 'standard' ? 'true' : 'false');
    }
  }

  if (options.persist !== false) {
    try {
      if (typeof localStorage !== 'undefined' && typeof localStorage.setItem === 'function') {
        localStorage.setItem(MAP_THEME_STORAGE_KEY, normalized);
      }
    } catch (e) {}
  }
}


function initMap() {
  const mapEl = document.getElementById('map');
  if (!mapEl) return;

  if (DashboardState.map) {
    try {
      const reuseEpoch = (typeof _dashboardLifecycleEpoch === 'number') ? _dashboardLifecycleEpoch : 0;
      if (DashboardState.markersLayer && typeof DashboardState.map.hasLayer === 'function' && !DashboardState.map.hasLayer(DashboardState.markersLayer)) {
        DashboardState.markersLayer.addTo(DashboardState.map);
      }
      DashboardState.map.invalidateSize(false);
      setTimeout(() => {
        if (typeof _isDashboardInitialized === 'boolean' && !_isDashboardInitialized) return;
        if (typeof _dashboardLifecycleEpoch === 'number' && _dashboardLifecycleEpoch !== reuseEpoch) return;
        if (DashboardState.map && typeof DashboardState.map.invalidateSize === 'function') {
          DashboardState.map.invalidateSize(false);
        }
        if (
          !_hasInitialMapViewportFitted &&
          !_hasUserInteractedWithMap &&
          DashboardState.currentFocus === 'areas' &&
          DashboardState.selectedCity === 'ALL' &&
          !DashboardState.selectedPin &&
          Array.isArray(DashboardState.masterPins) &&
          DashboardState.masterPins.length > 0
        ) {
          fitMapToMasterPins(DashboardState.masterPins);
        }
      }, 60);
      updateBoundariesVisibility();
    } catch (e) {
      console.warn('[Map Reuse Sync Warning]', e);
    }
    return;
  }

  try {
    const cfg = getStaticMasterConfig();
    const defaultCenter = cfg.mapDefaultCenter || [35.0, 137.0];
    const defaultZoom = cfg.mapDefaultZoom || 10;
    const map = L.map('map', {
      zoomControl: true,
      attributionControl: true
    }).setView(defaultCenter, defaultZoom);

    if (!map.getPane('boundariesPane')) {
      const bPane = map.createPane('boundariesPane');
      bPane.style.zIndex = 450;
    }

    L.tileLayer('https://tile.openstreetmap.jp/{z}/{x}/{y}.png', {
      maxZoom: 18,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> contributors | <a href="https://openstreetmap.jp/" target="_blank" rel="noopener noreferrer">OSMFJ</a>'
    }).addTo(map);

    DashboardState.markersLayer = L.layerGroup().addTo(map);
    DashboardState.map = map;

    map.on('dragstart', () => {
      _hasUserInteractedWithMap = true;
    });
    map.on('zoomstart', () => {
      if (!_isProgrammaticMapMove) {
        _hasUserInteractedWithMap = true;
      }
    });
    map.on('zoom zoomend', () => {
      updatePinsRadiusOnZoom(DashboardState.map, DashboardState.markersLayer);
      updateBoundariesVisibility();
    });

    setTimeout(() => {
      map.invalidateSize();
    }, 200);
  } catch (e) {
    console.warn('[Map Init Error]', e);
  }
}


function mixDigestStr(state, str) {
  let h1 = state[0];
  let h2 = state[1];
  for (let i = 0; i < str.length; i++) {
    const c = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ (c + (i & 0xff)), 0x85ebca6b) >>> 0;
  }
  state[0] = h1;
  state[1] = h2;
}

function buildPinIdListSignature(list) {
  if (!Array.isArray(list)) return 'invalid';
  const state = [0x811c9dc5, 0x9e3779b9];
  mixDigestStr(state, String(list.length));
  for (let i = 0; i < list.length; i++) {
    const v = list[i];
    mixDigestStr(state, `|${typeof v}:${String(v)}`);
  }
  return `${state[0].toString(16)}:${state[1].toString(16)}`;
}

function computePinsRenderDigest(pins, selectedCity) {
  const isAll = selectedCity === 'ALL';
  const state = [0x811c9dc5, 0x9e3779b9];
  let count = 0;
  mixDigestStr(state, String(selectedCity));
  for (let i = 0; i < pins.length; i++) {
    const pin = pins[i];
    if (!pin || (!isAll && pin.cityName !== selectedCity)) continue;
    count += 1;
    const hh = normalizeStatNumber(pin.households);
    const pop = normalizeStatNumber(pin.population);
    mixDigestStr(
      state,
      `|${typeof pin.rowId}:${String(pin.rowId)}|${String(pin.cityName)}|${String(pin.townName)}|${String(pin.fullName)}|${String(pin.lat)}|${String(pin.lng)}|${hh === null ? 'n' : String(hh)}|${pop === null ? 'n' : String(pop)}`
    );
  }
  return { count, hash: `${state[0].toString(16)}:${state[1].toString(16)}` };
}

function isStartupPinRenderEquivalent(evidence, expectedLifecycleEpoch, mapInstance, layerGroup, pins) {
  if (!evidence || evidence.completed !== true) return false;
  if (evidence.lifecycleEpoch !== expectedLifecycleEpoch || _dashboardLifecycleEpoch !== expectedLifecycleEpoch || !_isDashboardInitialized) return false;
  if (!mapInstance || !layerGroup || evidence.map !== mapInstance || evidence.layerGroup !== layerGroup) return false;
  if (!Array.isArray(pins) || pins.length === 0 || evidence.pinsRef !== pins || evidence.pinsLength !== pins.length) return false;
  if (evidence.selectedCity !== DashboardState.selectedCity) return false;

  const completedList = (DashboardState.globalPinStatus && DashboardState.globalPinStatus.completed) || [];
  if (evidence.completedSig !== buildPinIdListSignature(completedList)) return false;
  const inProgressList = (DashboardState.globalPinStatus && DashboardState.globalPinStatus.inProgress) || [];
  if (evidence.inProgressSig !== buildPinIdListSignature(inProgressList)) return false;

  const isPcViewport = typeof window !== 'undefined' && window.innerWidth >= 1024;
  if (evidence.isPcViewport !== isPcViewport) return false;

  const currentZoom = typeof mapInstance.getZoom === 'function' ? mapInstance.getZoom() : 11;
  if (evidence.syncedZoom !== currentZoom) return false;
  if (evidence.clickBoundCount !== evidence.renderedCount) return false;
  if (isPcViewport && evidence.tooltipSupportedCount === evidence.renderedCount && evidence.tooltipBoundCount !== evidence.renderedCount) return false;
  if (!isPcViewport && evidence.tooltipBoundCount !== 0) return false;
  if (typeof layerGroup.getLayers === 'function' && layerGroup.getLayers().length !== evidence.renderedCount) return false;

  const currentDigest = computePinsRenderDigest(pins, DashboardState.selectedCity);
  if (currentDigest.count !== evidence.renderedCount || currentDigest.hash !== evidence.pinsDigest) return false;

  return true;
}

function renderPinsOnMap(mapInstance, layerGroup, pins) {
  _startupPinRenderEvidence = null;
  if (!mapInstance || !layerGroup || !pins || pins.length === 0) return;

  layerGroup.clearLayers();

  const selectedCity = DashboardState.selectedCity;
  const isAll = selectedCity === 'ALL';
  const completedList = (DashboardState.globalPinStatus && DashboardState.globalPinStatus.completed) || [];
  const inProgressList = (DashboardState.globalPinStatus && DashboardState.globalPinStatus.inProgress) || [];
  const completedSet = new Set(completedList);
  const inProgressSet = new Set(inProgressList);
  const currentZoom = typeof mapInstance.getZoom === 'function' ? mapInstance.getZoom() : 11;
  const isPcViewport = typeof window !== 'undefined' && window.innerWidth >= 1024;

  let renderedCount = 0;
  let clickBoundCount = 0;
  let tooltipSupportedCount = 0;
  let tooltipBoundCount = 0;

  pins.forEach(pin => {
    const matchCity = isAll || pin.cityName === selectedCity;
    if (!matchCity) return;

    const isCompleted = completedSet.has(pin.rowId);
    const isInProgress = inProgressSet.has(pin.rowId);

    const statusCfg = getAreaStatusConfig(isCompleted, isInProgress);
    const scaledRadius = getZoomScaledRadius(statusCfg.radius, currentZoom);

    const marker = L.circleMarker([pin.lat, pin.lng], {
      radius: scaledRadius,
      _baseRadius: statusCfg.radius,
      fillColor: statusCfg.color,
      color: statusCfg.strokeColor,
      weight: statusCfg.weight,
      opacity: statusCfg.opacity,
      fillOpacity: statusCfg.fillOpacity
    });

    if (typeof marker.bindTooltip === 'function') {
      tooltipSupportedCount += 1;
      if (isPcViewport) {
        const hh = normalizeStatNumber(pin.households);
        const pop = normalizeStatNumber(pin.population);
        const statsLine = (hh !== null || pop !== null)
          ? `<div class="text-[10px] text-textSub font-mono mt-0.5">${hh !== null ? `世帯 ${hh.toLocaleString()}` : ''}${hh !== null && pop !== null ? ' / ' : ''}${pop !== null ? `人口 ${pop.toLocaleString()}` : ''}</div>`
          : '';
        marker.bindTooltip(
          `<div class="font-bold text-white">${escapeHtml(pin.fullName || pin.townName || '')}</div>` +
          `<div class="text-[10px] font-mono mt-0.5" style="color:${statusCfg.color};">${escapeHtml(statusCfg.statusText)}</div>` +
          statsLine,
          {
            direction: 'top',
            offset: [0, -6],
            opacity: 0.98,
            sticky: false,
            className: 'pm-map-hover-tooltip'
          }
        );
        tooltipBoundCount += 1;
      }
    }

    if (typeof marker.on === 'function') {
      marker.on('click', () => {
        DashboardState.selectedPin = pin;
        const households = normalizeStatNumber(pin.households);
        const population = normalizeStatNumber(pin.population);
        showAreaDetail({
          name: pin.fullName,
          statusCfg: statusCfg,
          households: households,
          population: population
        });
        renderRightTopTurnout(DashboardState.selectedPin?.cityName ? DashboardState.selectedPin.cityName : (DashboardState.selectedCity || 'ALL'));
        renderRightBottomAreaStats(pin);
      });
      clickBoundCount += 1;
    }

    layerGroup.addLayer(marker);
    renderedCount += 1;
  });

  if (_startupPinCaptureEpoch !== null && _startupPinCaptureEpoch === _dashboardLifecycleEpoch && _isDashboardInitialized) {
    const digest = computePinsRenderDigest(pins, selectedCity);
    _startupPinRenderEvidence = {
      completed: true,
      lifecycleEpoch: _dashboardLifecycleEpoch,
      map: mapInstance,
      layerGroup: layerGroup,
      pinsRef: pins,
      pinsLength: pins.length,
      renderedCount: renderedCount,
      selectedCity: selectedCity,
      completedSig: buildPinIdListSignature(completedList),
      inProgressSig: buildPinIdListSignature(inProgressList),
      pinsDigest: digest.hash,
      isPcViewport: isPcViewport,
      renderedZoom: currentZoom,
      syncedZoom: currentZoom,
      clickBoundCount: clickBoundCount,
      tooltipSupportedCount: tooltipSupportedCount,
      tooltipBoundCount: tooltipBoundCount
    };
  }
}

function onCitySelected(cityName) {
  DashboardState.selectedCity = cityName;
  renderCurrentView();

  if (DashboardState.map && DashboardState.markersLayer) {
    renderPinsOnMap(DashboardState.map, DashboardState.markersLayer, DashboardState.masterPins);
  }

  if (DashboardState.map) {
    if (cityName === 'ALL') {
      if (DashboardState.masterPins.length > 0) {
        const validCoords = DashboardState.masterPins
          .filter(p => isFinite(p.lat) && isFinite(p.lng) && p.lat !== 0 && p.lng !== 0)
          .map(p => [p.lat, p.lng]);
        if (validCoords.length > 0) {
          const bounds = L.latLngBounds(validCoords);
          DashboardState.map.fitBounds(bounds, { padding: [20, 20], maxZoom: 11 });
        }
      } else {
        const cfg = getStaticMasterConfig();
        const defaultCenter = cfg.mapDefaultCenter || [35.0, 137.0];
        const defaultZoom = cfg.mapDefaultZoom || 10;
        DashboardState.map.setView(defaultCenter, defaultZoom);
      }
    } else {
      const cityPins = DashboardState.masterPins.filter(p => p.cityName === cityName);
      if (cityPins.length > 0) {
        const bounds = L.latLngBounds(cityPins.map(p => [p.lat, p.lng]));
        DashboardState.map.fitBounds(bounds, { padding: [30, 30], maxZoom: 13 });
      }
    }
  }
}


function renderCompactAreaResultCol(pin) {
  const basicColEl = document.getElementById('selected-area-basic-col');
  const resultColEl = document.getElementById('selected-area-result-col');
  if (!basicColEl || !resultColEl || !pin) return;

  const completedList = (DashboardState.globalPinStatus && DashboardState.globalPinStatus.completed) || [];
  const inProgressList = (DashboardState.globalPinStatus && DashboardState.globalPinStatus.inProgress) || [];
  const isCompleted = completedList.includes(pin.rowId);
  const isInProgress = inProgressList.includes(pin.rowId);
  const areaHasHist = hasAreaHistory(pin.rowId);

  if (isInProgress) {
    basicColEl.classList.remove('col-span-2');
    resultColEl.classList.remove('hidden');
    resultColEl.innerHTML = `
      <div class="text-[11px] text-brandBlue font-medium py-1 inline-flex items-center gap-1"><svg class="pm-icon pm-icon--sm" aria-hidden="true"><use href="../shared/ui/icons.svg#pm-clock"></use></svg><span>配布中...</span></div>
    `;
  } else if (isCompleted || areaHasHist) {
    const latestState = resolveAreaLatestResultState(pin.rowId);
    basicColEl.classList.remove('col-span-2');
    resultColEl.classList.remove('hidden');
    if (latestState.status === 'LOADING') {
      resultColEl.innerHTML = `<div class="text-[10px] text-textSub py-1">読込中...</div>`;
    } else if (latestState.status === 'ERROR') {
      resultColEl.innerHTML = `<div class="text-[10px] text-statusRed py-1">取得失敗</div>`;
    } else {
      const latestRec = latestState.record;
      const staffId = (latestRec && latestRec.staffId) ? String(latestRec.staffId).trim() : '--';
      const rawLatestName = (latestRec && latestRec.staffName) ? String(latestRec.staffName).trim() : '';
      const rosterStaff = staffId !== '--' ? (DashboardState.roster || []).find(rs => rs.id === staffId) : null;
      const rawRosterName = (rosterStaff && rosterStaff.name) ? String(rosterStaff.name).trim() : '';
      const staffName = (rawLatestName && rawLatestName !== staffId) ? rawLatestName : ((rawRosterName && rawRosterName !== staffId) ? rawRosterName : '');
      const doneTime = (latestRec && (latestRec.time || (latestRec.occurredAt ? formatManagerOccurredAtJst(latestRec.occurredAt) : ''))) || '--';
      const rawQty = latestRec ? (latestRec.distributedQty ?? latestRec.count) : null;
      const isCountValid = rawQty !== undefined && rawQty !== null && !isNaN(Number(rawQty));
      const qtyNum = isCountValid ? Number(rawQty) : null;
      const isZeroLatest = isCountValid && (latestRec.isPositive === false || qtyNum === 0);
      const doneCountStr = isCountValid ? (isZeroLatest ? '0枚記録' : `${qtyNum.toLocaleString()}枚`) : '--';
      resultColEl.innerHTML = `
        <div class="truncate"><span class="text-textSub">投函:</span> <span class="font-bold ${isZeroLatest ? 'text-textSub' : 'text-white'} font-mono pm-num">${escapeHtml(doneCountStr)}</span></div>
        <div class="truncate" title="${escapeHtml(staffId)}${staffName ? ' ' + escapeHtml(staffName) : ''}"><span class="text-textSub">担当:</span> <span class="text-white">${escapeHtml(staffId)}${staffName ? ' ' + escapeHtml(staffName) : ''}</span></div>
        <div class="truncate text-[9px] text-textSub/70"><span class="text-textSub">完了:</span> <span class="font-mono pm-num">${escapeHtml(doneTime)}</span></div>
      `;
    }
  } else {
    basicColEl.classList.add('col-span-2');
    resultColEl.classList.add('hidden');
    resultColEl.innerHTML = '';
  }
}

function showAreaDetail(data) {
  const detailEl = document.getElementById('map-area-detail');
  const nameEl = document.getElementById('selected-area-name');
  const statusEl = document.getElementById('selected-area-status');
  const turnoutCityEl = document.getElementById('selected-area-turnout-city');
  const turnoutValEl = document.getElementById('selected-area-turnout-val');
  const householdsEl = document.getElementById('selected-area-households');
  const metaEl = document.getElementById('selected-area-meta');

  const cfg = data.statusCfg || AREA_STATUS_CONFIG.UNKNOWN;

  if (nameEl) nameEl.textContent = data.name;
  if (statusEl) {
    statusEl.textContent = cfg.statusText;
    statusEl.style.color = cfg.color;
  }
  if (turnoutCityEl || turnoutValEl) {
    const targetCity = DashboardState.selectedPin?.cityName || (
      DashboardState.selectedCity && DashboardState.selectedCity !== 'ALL'
        ? DashboardState.selectedCity
        : 'ALL'
    );
    const turnoutInfo = getMunicipalityTurnout(DashboardState.electionTurnout, targetCity);
    const turnoutPct = parseTurnoutPercent(turnoutInfo.turnout);
    const turnoutVal = turnoutPct === null ? '--' : `${turnoutInfo.turnout}%`;
    if (turnoutCityEl) turnoutCityEl.textContent = turnoutInfo.name;
    if (turnoutValEl) turnoutValEl.textContent = turnoutVal;
  }
  const normHouseholds = normalizeStatNumber(data.households);
  const normPopulation = normalizeStatNumber(data.population);
  if (householdsEl) {
    if (normHouseholds !== null) {
      householdsEl.textContent = `世帯数: ${normHouseholds.toLocaleString()}世帯`;
    } else {
      householdsEl.textContent = '';
    }
  }
  if (metaEl) {
    if (normPopulation !== null) {
      metaEl.textContent = `推定人口: ${normPopulation.toLocaleString()}人`;
    } else if (data.meta) {
      metaEl.textContent = data.meta;
    } else {
      metaEl.textContent = '';
    }
  }

  // --- スマホ詳細グリッド (PC右下と同じSSOT・フォールバック契約) ---
  const basicColEl = document.getElementById('selected-area-basic-col');
  const resultColEl = document.getElementById('selected-area-result-col');
  const pin = DashboardState.selectedPin;

  if (basicColEl && resultColEl && pin) {
    const mobileHistorySlot = document.getElementById('selected-area-history-slot');
    if (hasAreaHistory(pin.rowId)) {
      if (!DashboardState.areaHistoryCache) DashboardState.areaHistoryCache = {};
      const existingCache = DashboardState.areaHistoryCache[pin.rowId];
      if ((!existingCache || (existingCache.stale && !existingCache.loading)) && typeof callApiPost === 'function') {
        fetchManagerAreaHistory(pin.rowId, { forceRefresh: Boolean(existingCache && existingCache.stale) });
      }
      if (mobileHistorySlot) {
        mobileHistorySlot.innerHTML = renderManagerAreaHistoryHtml(pin.rowId, DashboardState.areaHistoryCache[pin.rowId]);
      }
    } else if (mobileHistorySlot) {
      mobileHistorySlot.innerHTML = '';
    }
    renderCompactAreaResultCol(pin);
  }

  // PC ではスリム浮動ピル（max-w-340px 拡大廃止）、スマホ (<1024px) では専用ピン詳細ボトムシートを展開
  if (detailEl) detailEl.classList.remove('hidden');
  if (pin && typeof window !== 'undefined' && typeof window.innerWidth === 'number' && window.innerWidth < 1024) {
    openMobilePinSheet();
  }
}

function closeAreaDetail() {
  DashboardState.selectedPin = null;
  const detailEl = document.getElementById('map-area-detail');
  if (detailEl) detailEl.classList.add('hidden');
  if (DashboardState.activeMobileSheet === 'pin') {
    closeAllMobileSheets(false);
  } else {
    _hideMobileSheetVisualOnly('pin');
  }
  const turnoutTarget = DashboardState.selectedPin?.cityName
    ? DashboardState.selectedPin.cityName
    : (DashboardState.selectedCity || 'ALL');
  renderRightTopTurnout(turnoutTarget);
  renderRightBottomAreaStats(null);
}

