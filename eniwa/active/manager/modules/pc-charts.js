/**
 * active/manager/modules/pc-charts.js
 * POSTING MAP — PC Dashboard (>=1024px) Flowbite x Apache ECharts 5.6.0 Engine (Unit 2B)
 *
 * Guarantees:
 * - Strictly active ONLY at viewport width >= 1024px (mobile <= 1023px never initializes ECharts).
 * - All figures are derived strictly from real DashboardState / SSOT / authenticated API data.
 * - Never fabricates mock numbers, future dates, or ungrounded comparison deltas.
 * - Explicitly distinguishes complete period data vs partial snapshot records (never mislabels partial data as full-period).
 * - Prevents duplicate ECharts instances, cleans up ResizeObservers, and degrades gracefully if ECharts fails to load.
 * - Hover tooltips auto-show on pointer hover and auto-hide on mouse leave with zero API calls on hover.
 */
(function initPcDashboardCharts(global) {
  'use strict';

  const PC_MIN_WIDTH = 1024;
  const JST_OFFSET_MS = 9 * 60 * 60 * 1000;

  const CHART_THEME = Object.freeze({
    orange: '#EA5F08',
    cyan: '#00B7FF',
    green: '#22C55E',
    blue: '#2563EB',
    sparkBlue: '#3B82F6',
    amber: '#F59E0B',
    slateBar: 'rgba(148, 163, 184, 0.36)',
    gridLine: 'rgba(148, 163, 184, 0.12)',
    axisText: '#9CA3AF',
    textPrimary: '#F5F7FA',
    surfaceCard: '#111827',
    tooltipBg: 'rgba(15, 23, 42, 0.95)',
    tooltipBorder: 'rgba(148, 163, 184, 0.30)'
  });

  const CITY_PALETTE = Object.freeze([
    '#EA5F08',
    '#00B7FF',
    '#2563EB',
    '#22C55E',
    '#F59E0B',
    '#14B8A6',
    '#8B5CF6',
    '#EC4899'
  ]);

  const _registry = new Map();
  let _lastRenderedView = null;

  function escapeChartHtml(raw) {
    if (typeof global.escapeHtml === 'function') {
      return global.escapeHtml(raw);
    }
    return String(raw == null ? '' : raw).replace(/[&<>"']/g, (m) => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#039;'
    })[m]);
  }

  function isPcViewport() {
    if (typeof global === 'undefined') return false;
    if (typeof global.innerWidth !== 'number') return false;
    return global.innerWidth >= PC_MIN_WIDTH;
  }

  function hasEChartsRuntime() {
    return Boolean(
      typeof global !== 'undefined' &&
      global.echarts &&
      typeof global.echarts.init === 'function'
    );
  }

  function formatEpochToJstYyyyMmDd(epochMs) {
    if (!Number.isFinite(epochMs)) return null;
    const jst = new Date(epochMs + JST_OFFSET_MS);
    const yyyy = String(jst.getUTCFullYear()).padStart(4, '0');
    const mm = String(jst.getUTCMonth() + 1).padStart(2, '0');
    const dd = String(jst.getUTCDate()).padStart(2, '0');
    return `${yyyy}-${mm}-${dd}`;
  }

  function extractRecordJstDateKey(rec) {
    if (!rec || typeof rec !== 'object') return null;
    if (typeof rec.occurredAt === 'string' && rec.occurredAt.trim()) {
      const trimmed = rec.occurredAt.trim();
      if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
      const ms = Date.parse(trimmed);
      if (Number.isFinite(ms)) return formatEpochToJstYyyyMmDd(ms);
    }
    if (typeof rec.timestamp === 'number' && Number.isFinite(rec.timestamp) && rec.timestamp > 0) {
      return formatEpochToJstYyyyMmDd(rec.timestamp);
    }
    if (typeof rec.timestamp === 'string' && rec.timestamp.trim()) {
      const ms = Date.parse(rec.timestamp.trim());
      if (Number.isFinite(ms)) return formatEpochToJstYyyyMmDd(ms);
    }
    return null;
  }

  function getRecordQty(rec) {
    const raw = rec && (rec.distributedQty !== undefined ? rec.distributedQty : rec.count);
    const num = Number(raw);
    return Number.isFinite(num) ? num : 0;
  }

  function isSetPRecord(rec) {
    if (!rec || typeof rec !== 'object') return false;
    if (rec.isPositive === false) return false;
    return getRecordQty(rec) > 0;
  }

  function buildAreaMetrics(state) {
    const selected = (state && state.selectedCity) || 'ALL';
    const isAll = selected === 'ALL';
    const masterPins = Array.isArray(state && state.masterPins) ? state.masterPins : [];
    const completedSet = new Set((state && state.globalPinStatus && state.globalPinStatus.completed) || []);
    const inProgressSet = new Set((state && state.globalPinStatus && state.globalPinStatus.inProgress) || []);
    const targetPins = (!isAll && masterPins.length > 0)
      ? masterPins.filter((p) => p && p.cityName === selected)
      : masterPins;

    const totalAreas = targetPins.length;
    const activeAreas = targetPins.filter((p) => completedSet.has(p.rowId)).length;
    const inProgressAreas = targetPins.filter((p) => inProgressSet.has(p.rowId)).length;
    const touchedUnion = targetPins.filter((p) => completedSet.has(p.rowId) || inProgressSet.has(p.rowId)).length;
    const inProgressOnlyAreas = Math.max(0, touchedUnion - activeAreas);
    const untouchedAreas = Math.max(0, totalAreas - touchedUnion);
    const activeRate = totalAreas > 0 ? Number(((activeAreas / totalAreas) * 100).toFixed(1)) : 0;

    return {
      selectedCity: selected,
      totalAreas,
      activeAreas,
      inProgressAreas,
      inProgressOnlyAreas,
      untouchedAreas,
      activeRate,
      masterLoadStatus: (state && state.masterLoadStatus) || 'PENDING'
    };
  }

  /**
   * Compute honest, real-data-only daily Set P time series.
   * Strictly rejects future dates (> today JST) and explicitly flags partial snapshot coverage.
   */
  function buildDailySeries(state, options = {}) {
    const nowMs = (typeof options.now === 'number' && Number.isFinite(options.now))
      ? options.now
      : Date.now();
    const todayJst = formatEpochToJstYyyyMmDd(nowMs);
    const selectedCity = (state && state.selectedCity) || 'ALL';
    const isAll = selectedCity === 'ALL';
    const summaryStatus = (state && state.domainState && state.domainState.summary) || 'IDLE';
    const rankingStatus = (state && state.domainState && state.domainState.ranking) || 'IDLE';

    let sourceRecords = [];
    let isPartial = false;
    let loadedCount = 0;
    let totalCount = 0;
    let hasError = false;
    let isLoading = false;

    if (!isAll) {
      const cityEntry = state && state.cityHistoryCache && state.cityHistoryCache[selectedCity];
      if (cityEntry && (cityEntry.fetched || (Array.isArray(cityEntry.records) && cityEntry.records.length > 0))) {
        sourceRecords = Array.isArray(cityEntry.records) ? cityEntry.records : [];
        loadedCount = sourceRecords.length;
        totalCount = typeof cityEntry.totalCount === 'number' ? Math.max(cityEntry.totalCount, loadedCount) : loadedCount;
        isPartial = Boolean(cityEntry.hasMore || totalCount > loadedCount);
        isLoading = Boolean(cityEntry.loading && loadedCount === 0);
        hasError = Boolean(cityEntry.error && loadedCount === 0);
      } else {
        const allLoaded = Array.isArray(state && state.distributionRecords) && state.distributionRecords.length > 0
          ? state.distributionRecords
          : (Array.isArray(state && state.liveRecords) ? state.liveRecords : []);
        sourceRecords = allLoaded.filter((r) => r && r.cityName === selectedCity);
        loadedCount = sourceRecords.length;
        const globalTotal = Number(
          (state && state.distributionRecordsTotalCount) ||
          (state && state.snapshotMeta && (state.snapshotMeta.expectedTotalCount || state.snapshotMeta.totalCount)) ||
          allLoaded.length
        );
        const globalPartial = Boolean(
          (state && state.distributionRecordsTruncated) ||
          (state && state.distributionRecordsHasMore) ||
          globalTotal > allLoaded.length
        );
        const citySummary = Array.isArray(state && state.summary && state.summary.citySummaries)
          ? state.summary.citySummaries.find((c) => c && c.cityName === selectedCity)
          : null;
        const expectedCityPositive = citySummary && typeof citySummary.distributionCount === 'number'
          ? citySummary.distributionCount
          : null;
        const loadedCityPositive = sourceRecords.filter(isSetPRecord).length;
        isPartial = Boolean(globalPartial || (expectedCityPositive !== null && expectedCityPositive > loadedCityPositive));
        totalCount = expectedCityPositive !== null ? Math.max(expectedCityPositive, loadedCount) : loadedCount;
        isLoading = Boolean((cityEntry && cityEntry.loading) || (summaryStatus === 'IDLE' || summaryStatus === 'LOADING'));
        hasError = Boolean((cityEntry && cityEntry.error && loadedCount === 0) || (summaryStatus === 'ERROR' && rankingStatus === 'ERROR' && loadedCount === 0));
      }
    } else {
      const distList = Array.isArray(state && state.distributionRecords) && state.distributionRecords.length > 0
        ? state.distributionRecords
        : (Array.isArray(state && state.liveRecords) ? state.liveRecords : []);
      sourceRecords = distList;
      loadedCount = distList.length;
      const expectedTotal = Number(
        (state && state.distributionRecordsTotalCount) ||
        (state && state.snapshotMeta && (state.snapshotMeta.expectedTotalCount || state.snapshotMeta.totalCount)) ||
        loadedCount
      );
      totalCount = Math.max(expectedTotal, loadedCount);
      isPartial = Boolean(
        (state && state.distributionRecordsTruncated) ||
        (state && state.distributionRecordsHasMore) ||
        totalCount > loadedCount
      );
      isLoading = Boolean(
        (state && state.distributionRecordsLoading && loadedCount === 0) ||
        ((summaryStatus === 'IDLE' || summaryStatus === 'LOADING') && loadedCount === 0)
      );
      hasError = Boolean(
        (state && state.distributionRecordsError && loadedCount === 0) ||
        (summaryStatus === 'ERROR' && rankingStatus === 'ERROR' && loadedCount === 0)
      );
    }

    const byDate = new Map();
    let skippedFutureCount = 0;

    for (let i = 0; i < sourceRecords.length; i++) {
      const rec = sourceRecords[i];
      if (!isSetPRecord(rec)) continue;
      const dateKey = extractRecordJstDateKey(rec);
      if (!dateKey) continue;
      if (todayJst && dateKey > todayJst) {
        skippedFutureCount += 1;
        continue;
      }
      if (!byDate.has(dateKey)) {
        byDate.set(dateKey, {
          dateKey,
          label: `${dateKey.slice(5, 7)}/${dateKey.slice(8, 10)}`,
          dailyQty: 0,
          dailyCount: 0,
          areaSet: new Set()
        });
      }
      const bucket = byDate.get(dateKey);
      bucket.dailyQty += getRecordQty(rec);
      bucket.dailyCount += 1;
      const rid = Number(rec.rowId);
      if (Number.isFinite(rid) && rid > 0) {
        bucket.areaSet.add(rid);
      }
    }

    const areaMetrics = buildAreaMetrics(state);
    const totalAreasDenominator = areaMetrics.totalAreas;
    const sortedDates = Array.from(byDate.keys()).sort();
    const seenAreasCum = new Set();
    let cumQty = 0;
    let cumCount = 0;

    const points = sortedDates.map((dateKey) => {
      const b = byDate.get(dateKey);
      cumQty += b.dailyQty;
      cumCount += b.dailyCount;
      b.areaSet.forEach((id) => seenAreasCum.add(id));
      const cumAreas = seenAreasCum.size;
      const cumRate = (!isPartial && totalAreasDenominator > 0)
        ? Number(((cumAreas / totalAreasDenominator) * 100).toFixed(1))
        : null;
      return {
        dateKey,
        label: b.label,
        dailyQty: b.dailyQty,
        dailyCount: b.dailyCount,
        dailyAreas: b.areaSet.size,
        cumulativeQty: cumQty,
        cumulativeCount: cumCount,
        cumulativeAreas: cumAreas,
        cumulativeRate: cumRate
      };
    });

    // Factual day-over-day comparison ONLY when >= 2 real active days exist in non-partial or scope-labeled series
    let latestDeltaLabel = null;
    if (points.length >= 2) {
      const latest = points[points.length - 1];
      const prev = points[points.length - 2];
      const diff = latest.dailyQty - prev.dailyQty;
      const sign = diff > 0 ? '+' : '';
      latestDeltaLabel = `前稼働日比 ${sign}${diff.toLocaleString()}枚`;
    } else if (points.length === 1) {
      latestDeltaLabel = `稼働 1日 (${points[0].label})`;
    }

    const scopeLabel = isPartial
      ? `取得済み ${loadedCount.toLocaleString()} / 全 ${totalCount.toLocaleString()}件`
      : (points.length > 0 ? `当期集計（稼働 ${points.length}日）` : '当期データ 0件');

    return {
      selectedCity,
      points,
      isPartial,
      loadedCount,
      totalCount,
      isLoading,
      hasError,
      skippedFutureCount,
      latestDeltaLabel,
      scopeLabel
    };
  }

  /**
   * Build city/area share data from authoritative summary.citySummaries or full areaRanking.
   */
  function buildAreaShareSeries(state) {
    const selectedCity = (state && state.selectedCity) || 'ALL';
    const summaryStatus = (state && state.domainState && state.domainState.summary) || 'IDLE';
    const rankingStatus = (state && state.domainState && state.domainState.ranking) || 'IDLE';
    const isError = summaryStatus === 'ERROR' && rankingStatus === 'ERROR';
    const isLoading = (summaryStatus === 'IDLE' || summaryStatus === 'LOADING') &&
      (!state || !state.summary) &&
      (!Array.isArray(state && state.areaRanking) || state.areaRanking.length === 0);

    const items = [];
    if (selectedCity === 'ALL') {
      const citySummaries = Array.isArray(state && state.summary && state.summary.citySummaries)
        ? state.summary.citySummaries
        : [];
      if (citySummaries.length > 0) {
        citySummaries.forEach((c) => {
          const qty = Number(c && c.totalDistributedQty) || 0;
          if (qty > 0) {
            items.push({
              name: String(c.cityName || '不明'),
              value: qty,
              distributionCount: Number(c.distributionCount) || 0,
              activeAreas: Number(c.activeAreas) || 0,
              totalAreas: Number(c.totalAreas) || 0
            });
          }
        });
      } else if (Array.isArray(state && state.areaRanking) && state.areaRanking.length > 0) {
        const map = new Map();
        state.areaRanking.forEach((a) => {
          const city = String((a && a.cityName) || '不明');
          const qty = Number((a && (a.totalDistributedQty ?? a.count)) || 0);
          if (qty <= 0) return;
          if (!map.has(city)) map.set(city, { name: city, value: 0, distributionCount: 0, activeAreas: 0, totalAreas: 0 });
          const acc = map.get(city);
          acc.value += qty;
          acc.distributionCount += Number((a && a.distributionCount) || 0);
          acc.activeAreas += 1;
        });
        map.forEach((v) => items.push(v));
      }
    } else {
      const areaRanking = Array.isArray(state && state.areaRanking) ? state.areaRanking : [];
      const matched = areaRanking
        .filter((a) => a && a.cityName === selectedCity && Number(a.totalDistributedQty ?? a.count ?? 0) > 0)
        .sort((a, b) => Number(b.totalDistributedQty ?? b.count ?? 0) - Number(a.totalDistributedQty ?? a.count ?? 0));
      const top = matched.slice(0, 6);
      const rest = matched.slice(6);
      top.forEach((a) => {
        items.push({
          name: String(a.townName || `エリア#${a.rowId}`),
          value: Number(a.totalDistributedQty ?? a.count ?? 0),
          distributionCount: Number(a.distributionCount) || 0,
          activeAreas: 1,
          totalAreas: 1
        });
      });
      if (rest.length > 0) {
        const restQty = rest.reduce((s, a) => s + Number(a.totalDistributedQty ?? a.count ?? 0), 0);
        const restDist = rest.reduce((s, a) => s + Number(a.distributionCount || 0), 0);
        if (restQty > 0) {
          items.push({
            name: `その他 (${rest.length}エリア)`,
            value: restQty,
            distributionCount: restDist,
            activeAreas: rest.length,
            totalAreas: rest.length
          });
        }
      }
    }

    items.sort((a, b) => b.value - a.value);
    const totalQty = items.reduce((s, item) => s + item.value, 0);
    return { selectedCity, items, totalQty, isLoading, isError };
  }

  function buildStockLocationSeries(state) {
    const selectedCity = (state && state.selectedCity) || 'ALL';
    const stocks = Array.isArray(state && state.stocks) ? state.stocks : [];
    const byLoc = new Map();
    stocks.forEach((s) => {
      const loc = (s && s.location) || 'その他拠点';
      const cnt = Number(s && s.count) || 0;
      if (cnt <= 0) return;
      if (selectedCity !== 'ALL' && loc !== selectedCity) return;
      byLoc.set(loc, (byLoc.get(loc) || 0) + cnt);
    });
    return Array.from(byLoc.entries())
      .map(([name, value]) => ({ name, value }))
      .sort((a, b) => b.value - a.value)
      .slice(0, 8);
  }

  function createLinearGradient(colorTop, colorBottom) {
    if (global.echarts && global.echarts.graphic && typeof global.echarts.graphic.LinearGradient === 'function') {
      return new global.echarts.graphic.LinearGradient(0, 0, 0, 1, [
        { offset: 0, color: colorTop },
        { offset: 1, color: colorBottom }
      ]);
    }
    return colorTop;
  }

  function disposeChart(containerId) {
    const entry = _registry.get(containerId);
    if (!entry) return;
    if (entry.ro && typeof entry.ro.disconnect === 'function') {
      try { entry.ro.disconnect(); } catch (_) {}
    }
    if (entry.el && entry.leaveHandler && typeof entry.el.removeEventListener === 'function') {
      try { entry.el.removeEventListener('mouseleave', entry.leaveHandler); } catch (_) {}
    }
    if (entry.instance && typeof entry.instance.dispose === 'function') {
      try {
        if (typeof entry.instance.isDisposed !== 'function' || !entry.instance.isDisposed()) {
          entry.instance.dispose();
        }
      } catch (_) {}
    }
    _registry.delete(containerId);
  }

  function disposeAll() {
    Array.from(_registry.keys()).forEach((id) => disposeChart(id));
  }

  function getOrInitChart(containerId) {
    if (!isPcViewport() || !hasEChartsRuntime()) return null;
    if (typeof document === 'undefined' || typeof document.getElementById !== 'function') return null;
    const el = document.getElementById(containerId);
    if (!el) return null;

    const existing = _registry.get(containerId);
    if (existing && existing.el === el && existing.instance) {
      const disposed = typeof existing.instance.isDisposed === 'function' && existing.instance.isDisposed();
      if (!disposed) {
        return existing;
      }
      disposeChart(containerId);
    } else if (existing) {
      disposeChart(containerId);
    }

    let instance = null;
    if (typeof global.echarts.getInstanceByDom === 'function') {
      instance = global.echarts.getInstanceByDom(el);
    }
    if (!instance) {
      instance = global.echarts.init(el, null, { renderer: 'canvas' });
    }

    const leaveHandler = () => {
      try {
        if (instance && typeof instance.dispatchAction === 'function') {
          instance.dispatchAction({ type: 'hideTip' });
        }
      } catch (_) {}
    };
    if (typeof el.addEventListener === 'function') {
      el.addEventListener('mouseleave', leaveHandler);
    }

    let ro = null;
    if (typeof global.ResizeObserver === 'function') {
      ro = new global.ResizeObserver(() => {
        try {
          if (instance && (typeof instance.isDisposed !== 'function' || !instance.isDisposed())) {
            instance.resize();
          }
        } catch (_) {}
      });
      ro.observe(el);
    }

    const entry = { el, instance, ro, leaveHandler, lastFp: null };
    _registry.set(containerId, entry);
    return entry;
  }

  function setOverlayMessage(overlayId, text, tone = 'muted') {
    if (typeof document === 'undefined') return;
    const el = document.getElementById(overlayId);
    if (!el) return;
    if (!text) {
      el.classList.add('hidden');
      el.textContent = '';
      return;
    }
    el.classList.remove('hidden');
    el.textContent = text;
    el.dataset.tone = tone;
  }

  function setTextById(id, text) {
    if (typeof document === 'undefined') return;
    const el = document.getElementById(id);
    if (el && el.textContent !== text) {
      el.textContent = text;
    }
  }

  function setScopeBadge(id, text, isPartial, isError) {
    if (typeof document === 'undefined') return;
    const el = document.getElementById(id);
    if (!el) return;
    el.textContent = text;
    el.classList.remove('is-partial', 'is-error', 'is-complete');
    if (isError) el.classList.add('is-error');
    else if (isPartial) el.classList.add('is-partial');
    else el.classList.add('is-complete');
  }

  function computeSparklineYAxis(values, dynamicPositiveMin = false) {
    if (
      dynamicPositiveMin &&
      Array.isArray(values) &&
      values.length > 0 &&
      values.every((v) => typeof v === 'number' && Number.isFinite(v) && v > 0)
    ) {
      const minVal = Math.min(...values);
      const maxVal = Math.max(...values);
      const yMin = Number((minVal * 0.72).toFixed(2));
      const yMax = maxVal === minVal
        ? Number((maxVal * 1.12).toFixed(2))
        : Number((maxVal + (maxVal - yMin) * 0.1).toFixed(2));
      return { type: 'value', show: false, min: yMin, max: yMax };
    }
    return { type: 'value', show: false, min: 0 };
  }

  function computeStockBarGridRight(barCount) {
    switch (Number(barCount)) {
      case 1: return '84%';
      case 2: return '70%';
      case 3: return '56%';
      case 4: return '42%';
      case 5: return '28%';
      default: return 2;
    }
  }

  function setSparkEmptyState(containerId, isEmpty) {
    if (typeof document === 'undefined' || typeof document.getElementById !== 'function') return;
    const el = document.getElementById(containerId);
    if (!el || !el.classList) return;
    el.classList.toggle('is-spark-empty', Boolean(isEmpty));
  }

  function renderSparkline(containerId, labels, values, unit, colorHex, seriesName, isBar = false, sparkOptions = {}) {
    if (!hasEChartsRuntime()) {
      disposeChart(containerId);
      setSparkEmptyState(containerId, true);
      return;
    }
    if (!Array.isArray(values) || values.length === 0) {
      disposeChart(containerId);
      setSparkEmptyState(containerId, true);
      return;
    }
    setSparkEmptyState(containerId, false);
    const entry = getOrInitChart(containerId);
    if (!entry) return;

    const dynamicPositiveMin = Boolean(!isBar && sparkOptions.dynamicPositiveMin);
    const gridRight = isBar && sparkOptions.gridRight !== undefined ? sparkOptions.gridRight : 2;
    const barMaxWidth = isBar ? (sparkOptions.barMaxWidth || 13) : null;
    const lineWidth = !isBar ? (sparkOptions.lineWidth || 2) : null;

    const fp = JSON.stringify([
      labels,
      values,
      unit,
      colorHex,
      seriesName,
      isBar,
      dynamicPositiveMin,
      gridRight,
      barMaxWidth,
      lineWidth
    ]);
    if (entry.lastFp === fp) return;
    entry.lastFp = fp;

    const series = isBar
      ? [{
          name: seriesName,
          type: 'bar',
          barMaxWidth,
          itemStyle: { color: colorHex, borderRadius: [4, 4, 0, 0] },
          data: values
        }]
      : [{
          name: seriesName,
          type: 'line',
          smooth: 0.42,
          showSymbol: values.length <= 2,
          symbolSize: 4,
          data: values,
          itemStyle: { color: colorHex },
          lineStyle: { width: lineWidth, color: colorHex },
          areaStyle: {
            color: createLinearGradient(`${colorHex}42`, `${colorHex}05`)
          }
        }];

    entry.instance.setOption({
      animationDuration: 260,
      grid: { left: 2, right: gridRight, top: isBar ? 4 : 5, bottom: 2 },
      tooltip: {
        trigger: 'axis',
        confine: true,
        alwaysShowContent: false,
        hideDelay: 80,
        backgroundColor: CHART_THEME.tooltipBg,
        borderColor: CHART_THEME.tooltipBorder,
        borderWidth: 1,
        padding: [4, 8],
        textStyle: { color: CHART_THEME.textPrimary, fontSize: 11 },
        formatter: (params) => {
          const item = Array.isArray(params) ? params[0] : params;
          if (!item) return '';
          const val = Number(item.value || 0).toLocaleString();
          return `<div class="font-mono"><div>${escapeChartHtml(item.axisValueLabel || item.name || '')}</div><div style="font-weight:700;color:${colorHex};">${escapeChartHtml(val)}${escapeChartHtml(unit)}</div></div>`;
        }
      },
      xAxis: { type: 'category', show: false, data: labels },
      yAxis: computeSparklineYAxis(values, dynamicPositiveMin),
      series
    }, true);
  }

  function renderKpiSparklines(state, dailySeries) {
    const pts = dailySeries.points;
    const labels = pts.map((p) => p.label);

    // Card 1: cumulative active areas (or single-day areas)
    renderSparkline(
      'pc-kpi-spark-areas',
      labels,
      pts.map((p) => p.cumulativeAreas),
      'エリア',
      CHART_THEME.orange,
      '実績エリア推移',
      false,
      { dynamicPositiveMin: false, lineWidth: 2 }
    );

    // Card 2: daily distributed qty
    renderSparkline(
      'pc-kpi-spark-qty',
      labels,
      pts.map((p) => p.dailyQty),
      '枚',
      CHART_THEME.cyan,
      '日別配布枚数',
      false,
      { dynamicPositiveMin: true, lineWidth: 2.2 }
    );
    const qtyMeta = dailySeries.hasError
      ? '取得失敗'
      : (dailySeries.isPartial
        ? `直近${dailySeries.loadedCount}件推移`
        : (dailySeries.latestDeltaLabel || (dailySeries.isLoading ? '取得中...' : '実績なし')));
    setTextById('pc-kpi-qty-meta', qtyMeta);

    // Card 3: daily distribution count
    renderSparkline(
      'pc-kpi-spark-count',
      labels,
      pts.map((p) => p.dailyCount),
      '回',
      CHART_THEME.sparkBlue,
      '日別配布回数',
      false,
      { dynamicPositiveMin: true, lineWidth: 2.2 }
    );
    const areaMetrics = buildAreaMetrics(state);
    setTextById('pc-kpi-count-meta', `作業中 ${areaMetrics.inProgressAreas.toLocaleString()}エリア`);

    // Card 4: stock breakdown by real storage location (no fake time-series)
    const locSeries = buildStockLocationSeries(state);
    renderSparkline(
      'pc-kpi-spark-stock',
      locSeries.map((l) => l.name),
      locSeries.map((l) => l.value),
      '枚',
      CHART_THEME.green,
      '拠点別在庫',
      true,
      { barMaxWidth: 13, gridRight: computeStockBarGridRight(locSeries.length) }
    );
  }

  function renderAreaProgressDonut(state) {
    const containerId = 'pc-area-progress-donut';
    const overlayId = 'pc-area-progress-donut-overlay';
    const metrics = buildAreaMetrics(state);

    setTextById('pc-donut-legend-active', metrics.activeAreas.toLocaleString());
    setTextById('pc-donut-legend-inprogress', metrics.inProgressAreas.toLocaleString());
    setTextById('pc-donut-legend-untouched', metrics.untouchedAreas.toLocaleString());
    setTextById('pc-donut-city-badge', metrics.selectedCity === 'ALL' ? '全域' : metrics.selectedCity);

    if (!hasEChartsRuntime()) {
      disposeChart(containerId);
      setOverlayMessage(overlayId, 'グラフを読み込めませんでした', 'muted');
      return;
    }

    if (metrics.masterLoadStatus === 'ERROR') {
      disposeChart(containerId);
      setOverlayMessage(overlayId, 'エリアデータの読み込みに失敗しました', 'error');
      return;
    }

    if (metrics.totalAreas === 0) {
      disposeChart(containerId);
      setOverlayMessage(overlayId, metrics.masterLoadStatus === 'PENDING' ? 'データ読込中...' : '対象エリアなし', 'muted');
      return;
    }

    setOverlayMessage(overlayId, '');
    const entry = getOrInitChart(containerId);
    if (!entry) return;

    const fp = JSON.stringify([metrics.totalAreas, metrics.activeAreas, metrics.inProgressOnlyAreas, metrics.untouchedAreas, metrics.activeRate]);
    if (entry.lastFp === fp) return;
    entry.lastFp = fp;

    entry.instance.setOption({
      animationDuration: 320,
      tooltip: {
        trigger: 'item',
        confine: true,
        alwaysShowContent: false,
        hideDelay: 80,
        backgroundColor: CHART_THEME.tooltipBg,
        borderColor: CHART_THEME.tooltipBorder,
        borderWidth: 1,
        textStyle: { color: CHART_THEME.textPrimary, fontSize: 11 },
        formatter: (p) => {
          const pct = metrics.totalAreas > 0 ? ((Number(p.value || 0) / metrics.totalAreas) * 100).toFixed(1) : '0.0';
          return `<div class="font-mono"><span style="color:${p.color};">●</span> ${escapeChartHtml(p.name)}: <b>${Number(p.value || 0).toLocaleString()}</b>エリア (${pct}%)</div>`;
        }
      },
      title: {
        text: `${metrics.activeRate.toFixed(1)}%`,
        subtext: `${metrics.activeAreas.toLocaleString()} / ${metrics.totalAreas.toLocaleString()}`,
        left: 'center',
        top: '32%',
        itemGap: 3,
        textStyle: {
          color: CHART_THEME.textPrimary,
          fontSize: 17,
          fontWeight: 800,
          fontFamily: 'Outfit, ui-monospace, monospace'
        },
        subtextStyle: {
          color: CHART_THEME.axisText,
          fontSize: 10,
          fontFamily: 'ui-monospace, monospace'
        }
      },
      series: [{
        name: 'エリア進捗構成比',
        type: 'pie',
        radius: ['64%', '84%'],
        center: ['50%', '50%'],
        avoidLabelOverlap: true,
        itemStyle: {
          borderRadius: 5,
          borderColor: CHART_THEME.surfaceCard,
          borderWidth: 2
        },
        label: { show: false },
        emphasis: { scale: true, scaleSize: 4 },
        data: [
          { name: '実績あり', value: metrics.activeAreas, itemStyle: { color: CHART_THEME.orange } },
          { name: '作業中(未完了)', value: metrics.inProgressOnlyAreas, itemStyle: { color: CHART_THEME.cyan } },
          { name: '未着手', value: metrics.untouchedAreas, itemStyle: { color: CHART_THEME.green } }
        ]
      }]
    }, true);
  }

  function renderAreasDailySpline(dailySeries) {
    const containerId = 'pc-areas-daily-trend-chart';
    const overlayId = 'pc-areas-daily-trend-overlay';

    setScopeBadge(
      'pc-areas-daily-scope-badge',
      dailySeries.hasError ? '取得エラー' : dailySeries.scopeLabel,
      dailySeries.isPartial,
      dailySeries.hasError
    );

    if (!hasEChartsRuntime()) {
      disposeChart(containerId);
      setOverlayMessage(overlayId, 'グラフを読み込めませんでした', 'muted');
      return;
    }

    if (dailySeries.hasError) {
      disposeChart(containerId);
      setOverlayMessage(overlayId, '配布推移データの取得に失敗しました（再同期待機中）', 'error');
      return;
    }

    if (dailySeries.isLoading && dailySeries.points.length === 0) {
      disposeChart(containerId);
      setOverlayMessage(overlayId, '日別配布推移を読み込み中...', 'muted');
      return;
    }

    if (dailySeries.points.length === 0) {
      disposeChart(containerId);
      setOverlayMessage(overlayId, '当期の配布実績データはまだありません', 'muted');
      return;
    }

    setOverlayMessage(overlayId, '');
    const entry = getOrInitChart(containerId);
    if (!entry) return;

    const fp = JSON.stringify([
      dailySeries.selectedCity,
      dailySeries.isPartial,
      dailySeries.points.map((p) => [p.dateKey, p.dailyQty, p.dailyCount, p.dailyAreas])
    ]);
    if (entry.lastFp === fp) return;
    entry.lastFp = fp;

    const labels = dailySeries.points.map((p) => p.label);
    const qtyData = dailySeries.points.map((p) => p.dailyQty);
    const areaData = dailySeries.points.map((p) => p.dailyAreas);
    const isSparse = dailySeries.points.length <= 3;

    entry.instance.setOption({
      animationDuration: 300,
      grid: { left: 44, right: 36, top: 16, bottom: 24 },
      tooltip: {
        trigger: 'axis',
        confine: true,
        alwaysShowContent: false,
        hideDelay: 80,
        axisPointer: {
          type: 'line',
          lineStyle: { color: 'rgba(245, 247, 250, 0.35)', type: 'dashed', width: 1 }
        },
        backgroundColor: CHART_THEME.tooltipBg,
        borderColor: CHART_THEME.tooltipBorder,
        borderWidth: 1,
        textStyle: { color: CHART_THEME.textPrimary, fontSize: 11 },
        formatter: (params) => {
          const list = Array.isArray(params) ? params : [params];
          if (!list.length) return '';
          const idx = list[0].dataIndex;
          const pt = dailySeries.points[idx];
          if (!pt) return '';
          const rangeNote = dailySeries.isPartial ? '<div style="color:#F59E0B;font-size:10px;margin-top:2px;">※取得済みデータのみ集計</div>' : '';
          return `
            <div class="font-mono">
              <div style="font-weight:700;margin-bottom:3px;">${escapeChartHtml(pt.dateKey)}</div>
              <div><span style="color:${CHART_THEME.cyan};">●</span> 配布枚数: <b>${pt.dailyQty.toLocaleString()}</b>枚 (${pt.dailyCount}回)</div>
              <div><span style="color:${CHART_THEME.orange};">●</span> 実施エリア: <b>${pt.dailyAreas.toLocaleString()}</b>エリア</div>
              ${rangeNote}
            </div>
          `;
        }
      },
      xAxis: {
        type: 'category',
        boundaryGap: isSparse,
        data: labels,
        axisLine: { lineStyle: { color: CHART_THEME.gridLine } },
        axisTick: { show: false },
        axisLabel: { color: CHART_THEME.axisText, fontSize: 10, fontFamily: 'ui-monospace, monospace' }
      },
      yAxis: [
        {
          type: 'value',
          min: 0,
          splitNumber: 3,
          splitLine: { lineStyle: { color: CHART_THEME.gridLine, type: 'dashed' } },
          axisLabel: { color: CHART_THEME.axisText, fontSize: 10, fontFamily: 'ui-monospace, monospace' }
        },
        {
          type: 'value',
          min: 0,
          minInterval: 1,
          splitLine: { show: false },
          axisLabel: { color: CHART_THEME.axisText, fontSize: 10, fontFamily: 'ui-monospace, monospace' }
        }
      ],
      series: [
        {
          name: '当日配布枚数',
          type: 'line',
          yAxisIndex: 0,
          smooth: 0.38,
          showSymbol: isSparse,
          symbolSize: isSparse ? 7 : 5,
          itemStyle: { color: CHART_THEME.cyan },
          lineStyle: { width: 2, color: CHART_THEME.cyan },
          areaStyle: {
            color: createLinearGradient('rgba(0, 183, 255, 0.30)', 'rgba(0, 183, 255, 0.02)')
          },
          data: qtyData
        },
        {
          name: '実施エリア数',
          type: 'line',
          yAxisIndex: 1,
          smooth: 0.38,
          showSymbol: isSparse,
          symbolSize: isSparse ? 7 : 5,
          itemStyle: { color: CHART_THEME.orange },
          lineStyle: { width: 2, color: CHART_THEME.orange },
          areaStyle: {
            color: createLinearGradient('rgba(234, 95, 8, 0.24)', 'rgba(234, 95, 8, 0.02)')
          },
          data: areaData
        }
      ]
    }, true);
  }

  /**
   * Compute an honest dynamic right-axis ceiling for percentage progress series.
   * Guarantees min=0, max>=dataMax, max<=100, and headroom so low progress (e.g. 0.5%)
   * is clearly readable while explicitly marking zoomed scales (never misleading as 100%).
   */
  function computeDynamicRateAxisScale(rateValues) {
    const valid = Array.isArray(rateValues)
      ? rateValues
          .map((v) => Number(v))
          .filter((v) => Number.isFinite(v))
          .map((v) => Math.max(0, Math.min(100, v)))
      : [];
    const dataMax = valid.length > 0 ? Math.max(...valid) : 0;

    let max = 100;
    if (dataMax <= 0.8) max = 1;
    else if (dataMax <= 1.6) max = 2;
    else if (dataMax <= 4) max = 5;
    else if (dataMax <= 8) max = 10;
    else if (dataMax <= 16) max = 20;
    else if (dataMax <= 40) max = 50;
    else max = 100;

    if (max < dataMax) {
      max = Math.min(100, Math.ceil(dataMax));
    }

    const isZoomed = max < 100;
    const decimals = max <= 2 ? 1 : 0;
    const axisName = isZoomed ? `進捗%(0-${max}%)` : '進捗%';
    return { min: 0, max, isZoomed, decimals, axisName };
  }

  function renderRecordsComboChart(dailySeries) {
    const containerId = 'pc-records-combo-chart';
    const overlayId = 'pc-records-combo-overlay';

    setScopeBadge(
      'pc-records-combo-scope-badge',
      dailySeries.hasError ? '取得エラー' : dailySeries.scopeLabel,
      dailySeries.isPartial,
      dailySeries.hasError
    );

    if (!hasEChartsRuntime()) {
      disposeChart(containerId);
      setOverlayMessage(overlayId, 'グラフを読み込めませんでした（一覧・帳票出力は利用できます）', 'muted');
      return;
    }

    if (dailySeries.hasError) {
      disposeChart(containerId);
      setOverlayMessage(overlayId, '配布推移データの取得に失敗しました', 'error');
      return;
    }

    if (dailySeries.isLoading && dailySeries.points.length === 0) {
      disposeChart(containerId);
      setOverlayMessage(overlayId, '配布実績の推移データを読み込み中...', 'muted');
      return;
    }

    if (dailySeries.points.length === 0) {
      disposeChart(containerId);
      setOverlayMessage(overlayId, '当期の配布実績データはまだありません', 'muted');
      return;
    }

    setOverlayMessage(overlayId, '');
    const entry = getOrInitChart(containerId);
    if (!entry) return;

    const useRateAxis = !dailySeries.isPartial && dailySeries.points.every((p) => typeof p.cumulativeRate === 'number');
    const fp = JSON.stringify([
      dailySeries.selectedCity,
      dailySeries.isPartial,
      useRateAxis,
      dailySeries.points.map((p) => [p.dateKey, p.dailyQty, p.cumulativeQty, p.cumulativeRate])
    ]);
    if (entry.lastFp === fp) return;
    entry.lastFp = fp;

    const labels = dailySeries.points.map((p) => p.label);
    const barQty = dailySeries.points.map((p) => p.dailyQty);
    const lineSeriesData = useRateAxis
      ? dailySeries.points.map((p) => Math.max(0, Math.min(100, Number(p.cumulativeRate) || 0)))
      : dailySeries.points.map((p) => p.cumulativeQty);
    const lineSeriesName = useRateAxis
      ? '累計進捗率'
      : (dailySeries.isPartial ? '範囲内累計枚数' : '累計配布枚数');
    const rateScale = useRateAxis ? computeDynamicRateAxisScale(lineSeriesData) : null;
    const isSparse = dailySeries.points.length <= 3;

    entry.instance.setOption({
      animationDuration: 320,
      grid: { left: 50, right: 64, top: 32, bottom: 24 },
      tooltip: {
        trigger: 'axis',
        confine: true,
        alwaysShowContent: false,
        hideDelay: 80,
        axisPointer: {
          type: 'cross',
          lineStyle: { color: 'rgba(245, 247, 250, 0.35)', type: 'dashed' },
          crossStyle: { color: 'rgba(245, 247, 250, 0.28)' },
          label: { backgroundColor: '#1E293B', color: '#F5F7FA', fontSize: 10 }
        },
        backgroundColor: CHART_THEME.tooltipBg,
        borderColor: CHART_THEME.tooltipBorder,
        borderWidth: 1,
        textStyle: { color: CHART_THEME.textPrimary, fontSize: 11 },
        formatter: (params) => {
          const list = Array.isArray(params) ? params : [params];
          if (!list.length) return '';
          const idx = list[0].dataIndex;
          const pt = dailySeries.points[idx];
          if (!pt) return '';
          const prevPt = idx > 0 ? dailySeries.points[idx - 1] : null;
          const diffLine = prevPt
            ? (() => {
                const d = pt.dailyQty - prevPt.dailyQty;
                const s = d > 0 ? '+' : '';
                return `<div style="color:${d >= 0 ? CHART_THEME.green : CHART_THEME.amber};">前稼働日比: ${s}${d.toLocaleString()}枚</div>`;
              })()
            : '';
          const cumLine = useRateAxis
            ? `<div><span style="color:${CHART_THEME.orange};">●</span> 累計進捗率: <b>${pt.cumulativeRate.toFixed(1)}%</b> (${pt.cumulativeAreas}エリア / ${pt.cumulativeQty.toLocaleString()}枚)</div>`
            : `<div><span style="color:${CHART_THEME.orange};">●</span> ${escapeChartHtml(lineSeriesName)}: <b>${pt.cumulativeQty.toLocaleString()}</b>枚 (${pt.cumulativeAreas}エリア)</div>`;
          const partialLine = dailySeries.isPartial
            ? `<div style="color:${CHART_THEME.amber};font-size:10px;margin-top:2px;">※取得済み ${dailySeries.loadedCount.toLocaleString()}/${dailySeries.totalCount.toLocaleString()}件のみ集計</div>`
            : '';
          return `
            <div class="font-mono">
              <div style="font-weight:700;margin-bottom:3px;">${escapeChartHtml(pt.dateKey)}</div>
              <div><span style="color:${CHART_THEME.cyan};">■</span> 当日配布: <b>${pt.dailyQty.toLocaleString()}</b>枚 (${pt.dailyCount}回)</div>
              ${cumLine}
              ${diffLine}
              ${partialLine}
            </div>
          `;
        }
      },
      legend: {
        top: 0,
        left: 'center',
        itemWidth: 10,
        itemHeight: 8,
        itemGap: 14,
        textStyle: { color: CHART_THEME.axisText, fontSize: 10 },
        data: ['当日配布枚数', lineSeriesName]
      },
      xAxis: {
        type: 'category',
        data: labels,
        axisLine: { lineStyle: { color: CHART_THEME.gridLine } },
        axisTick: { show: false },
        axisLabel: { color: CHART_THEME.axisText, fontSize: 10, fontFamily: 'ui-monospace, monospace' }
      },
      yAxis: [
        {
          type: 'value',
          name: '枚数',
          min: 0,
          nameTextStyle: { color: CHART_THEME.axisText, fontSize: 10 },
          splitLine: { lineStyle: { color: CHART_THEME.gridLine, type: 'dashed' } },
          axisLabel: { color: CHART_THEME.axisText, fontSize: 10, fontFamily: 'ui-monospace, monospace' }
        },
        {
          type: 'value',
          name: useRateAxis ? rateScale.axisName : '累計枚数',
          min: 0,
          max: useRateAxis ? rateScale.max : null,
          nameTextStyle: { color: CHART_THEME.axisText, fontSize: 10, align: 'right' },
          splitLine: { show: false },
          axisPointer: {
            label: {
              formatter: useRateAxis
                ? (p) => `${Number(p.value).toFixed(rateScale.decimals)}%`
                : (p) => `${Math.round(Number(p.value) || 0).toLocaleString()}`
            }
          },
          axisLabel: {
            color: CHART_THEME.axisText,
            fontSize: 10,
            fontFamily: 'ui-monospace, monospace',
            formatter: useRateAxis
              ? (val) => `${Number(val).toFixed(rateScale.decimals)}%`
              : '{value}'
          }
        }
      ],
      series: [
        {
          name: '当日配布枚数',
          type: 'bar',
          yAxisIndex: 0,
          barMaxWidth: 22,
          itemStyle: { color: CHART_THEME.slateBar, borderRadius: [4, 4, 0, 0] },
          emphasis: { itemStyle: { color: 'rgba(0, 183, 255, 0.70)' } },
          data: barQty
        },
        {
          name: lineSeriesName,
          type: 'line',
          yAxisIndex: 1,
          smooth: 0.35,
          symbolSize: isSparse ? 7 : 6,
          itemStyle: { color: CHART_THEME.orange },
          lineStyle: { width: 2.5, color: CHART_THEME.orange },
          areaStyle: {
            color: createLinearGradient('rgba(234, 95, 8, 0.30)', 'rgba(234, 95, 8, 0.02)')
          },
          data: lineSeriesData
        }
      ]
    }, true);
  }

  function renderRecordsAreaShareDonut(state) {
    const containerId = 'pc-records-area-donut';
    const overlayId = 'pc-records-area-donut-overlay';
    const legendEl = typeof document !== 'undefined' ? document.getElementById('pc-records-donut-legend') : null;
    const share = buildAreaShareSeries(state);

    setTextById(
      'pc-records-donut-scope-badge',
      share.selectedCity === 'ALL' ? '全域・自治体別' : `${share.selectedCity}・町丁目別`
    );

    if (!hasEChartsRuntime()) {
      disposeChart(containerId);
      setOverlayMessage(overlayId, 'グラフを読み込めませんでした', 'muted');
      if (legendEl) legendEl.innerHTML = '';
      return;
    }

    if (share.isError) {
      disposeChart(containerId);
      setOverlayMessage(overlayId, '構成比データの取得に失敗しました', 'error');
      if (legendEl) legendEl.innerHTML = '';
      return;
    }

    if (share.isLoading && share.items.length === 0) {
      disposeChart(containerId);
      setOverlayMessage(overlayId, '構成比を読み込み中...', 'muted');
      if (legendEl) legendEl.innerHTML = '';
      return;
    }

    if (share.items.length === 0 || share.totalQty <= 0) {
      disposeChart(containerId);
      setOverlayMessage(overlayId, '配布実績のあるエリアはまだありません', 'muted');
      if (legendEl) legendEl.innerHTML = '';
      return;
    }

    setOverlayMessage(overlayId, '');
    const entry = getOrInitChart(containerId);
    if (!entry) return;

    const fp = JSON.stringify([share.selectedCity, share.totalQty, share.items.map((i) => [i.name, i.value, i.distributionCount])]);
    if (entry.lastFp === fp) return;
    entry.lastFp = fp;

    const dataWithColors = share.items.map((item, idx) => ({
      ...item,
      itemStyle: { color: CITY_PALETTE[idx % CITY_PALETTE.length] }
    }));

    entry.instance.setOption({
      animationDuration: 320,
      tooltip: {
        trigger: 'item',
        confine: true,
        alwaysShowContent: false,
        hideDelay: 80,
        backgroundColor: CHART_THEME.tooltipBg,
        borderColor: CHART_THEME.tooltipBorder,
        borderWidth: 1,
        textStyle: { color: CHART_THEME.textPrimary, fontSize: 11 },
        formatter: (p) => {
          const d = p.data || {};
          const pct = share.totalQty > 0 ? ((Number(d.value || 0) / share.totalQty) * 100).toFixed(1) : '0.0';
          return `
            <div class="font-mono">
              <div style="font-weight:700;"><span style="color:${p.color};">●</span> ${escapeChartHtml(d.name || '')}</div>
              <div>配布枚数: <b>${Number(d.value || 0).toLocaleString()}</b>枚 (${pct}%)</div>
              <div>配布回数: ${Number(d.distributionCount || 0).toLocaleString()}回</div>
            </div>
          `;
        }
      },
      title: {
        text: `${share.totalQty.toLocaleString()}`,
        subtext: '総配布枚数',
        left: 'center',
        top: '39%',
        itemGap: 2,
        textStyle: {
          color: CHART_THEME.textPrimary,
          fontSize: 16,
          fontWeight: 800,
          fontFamily: 'Outfit, ui-monospace, monospace'
        },
        subtextStyle: {
          color: CHART_THEME.axisText,
          fontSize: 10
        }
      },
      series: [{
        name: 'エリア構成比',
        type: 'pie',
        radius: ['58%', '82%'],
        center: ['50%', '50%'],
        avoidLabelOverlap: true,
        itemStyle: {
          borderRadius: 5,
          borderColor: CHART_THEME.surfaceCard,
          borderWidth: 2
        },
        label: { show: false },
        emphasis: { scale: true, scaleSize: 4 },
        data: dataWithColors
      }]
    }, true);

    if (legendEl) {
      legendEl.innerHTML = dataWithColors.slice(0, 6).map((item) => {
        const pct = share.totalQty > 0 ? ((item.value / share.totalQty) * 100).toFixed(1) : '0.0';
        return `
          <div class="flex items-center justify-between gap-2 text-[11px] py-0.5 min-w-0">
            <span class="inline-flex items-center gap-1.5 min-w-0">
              <span class="w-2 h-2 rounded-full flex-shrink-0" style="background-color:${item.itemStyle.color};"></span>
              <span class="text-white/90 truncate" title="${escapeChartHtml(item.name)}">${escapeChartHtml(item.name)}</span>
            </span>
            <span class="font-mono text-textSub flex-shrink-0 pm-num">
              <strong class="text-white">${pct}%</strong> (${item.value.toLocaleString()}枚)
            </span>
          </div>
        `;
      }).join('');
    }
  }

  function renderAll(state, options = {}) {
    if (!isPcViewport()) {
      disposeAll();
      _lastRenderedView = null;
      return;
    }

    const activeView = (state && state.currentFocus) || 'areas';
    const dailySeries = buildDailySeries(state, options);

    // Top 4 KPI sparklines stay visible on PC across views
    renderKpiSparklines(state, dailySeries);

    if (activeView === 'records') {
      disposeChart('pc-area-progress-donut');
      disposeChart('pc-areas-daily-trend-chart');
      renderRecordsComboChart(dailySeries);
      renderRecordsAreaShareDonut(state);
    } else {
      if (_lastRenderedView === 'records') {
        disposeChart('pc-records-combo-chart');
        disposeChart('pc-records-area-donut');
      }
      renderAreaProgressDonut(state);
      if (activeView === 'areas') {
        renderAreasDailySpline(dailySeries);
      } else {
        disposeChart('pc-areas-daily-trend-chart');
      }
    }

    _lastRenderedView = activeView;
  }

  function handleResize(state) {
    if (!isPcViewport()) {
      disposeAll();
      _lastRenderedView = null;
      return;
    }
    if (_registry.size === 0 && state) {
      renderAll(state);
      return;
    }
    _registry.forEach((entry) => {
      try {
        if (entry.instance && (typeof entry.instance.isDisposed !== 'function' || !entry.instance.isDisposed())) {
          entry.instance.resize();
        }
      } catch (_) {}
    });
  }

  function getActiveInstanceCount() {
    let count = 0;
    _registry.forEach((entry) => {
      if (entry.instance && (typeof entry.instance.isDisposed !== 'function' || !entry.instance.isDisposed())) {
        count += 1;
      }
    });
    return count;
  }

  const PcDashboardCharts = Object.freeze({
    PC_MIN_WIDTH,
    isPcViewport,
    hasEChartsRuntime,
    extractRecordJstDateKey,
    buildAreaMetrics,
    buildDailySeries,
    buildAreaShareSeries,
    buildStockLocationSeries,
    computeSparklineYAxis,
    computeStockBarGridRight,
    computeDynamicRateAxisScale,
    renderAll,
    handleResize,
    disposeChart,
    disposeAll,
    getActiveInstanceCount
  });

  global.PcDashboardCharts = PcDashboardCharts;
})(typeof window !== 'undefined' ? window : globalThis);
