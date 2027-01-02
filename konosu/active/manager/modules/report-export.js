/**
 * active/manager/modules/report-export.js
 * POSTING MAP Manager Dashboard — Full-Period & Monthly PDF / CSV Export Module
 *
 * 契約:
 * - 集合 H（全記録・0枚含む）: PDF配布実績明細（引き継ぎメモ・0枚識別含む）
 * - 集合 P（distributed_qty > 0 のみ）: 確定5指標・個人ランキング・エリアランキング集計・CSV出力（9列フラット分析構造）
 * - ページ分割取得（getDistributionRecords, limit=200）時は固定ページ上限なしで全件完走し、
 *   Snapshot整合性・循環カーソル・重複・条件一致を Fail-Closed で検証する
 * - 一過性通信失敗はページ単位で最大3回再試行、カーソル失効・ドリフトは先頭から最大2回再取得（認証・契約・権限エラーは即時中断）
 * - 年月指定出力時は独立 ExportState を構築し、当期 DashboardState からの過去月代用を完全遮断する
 * - 印刷は iframe.onload + onafterprint を基本とし、固定タイマーによる途中破棄を行わない
 */

const EXPORT_PAGE_LIMIT = 200;
const EXPORT_MAX_PAGE_RETRIES = 3;
const EXPORT_MAX_HEAD_RESTARTS = 2;
const EXPORT_DEFAULT_RETRY_DELAY_MS = 120;
const MONTHLY_UNARCHIVED_LABEL = '—（月次保存対象外）';
const EXPORT_YEAR_MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

const NON_RETRYABLE_EXPORT_CODES = new Set([
  'UNAUTHORIZED',
  'CONTRACT_EXPIRED',
  'CONTRACT_PREPARING',
  'CONTRACT_CHECK_FAILED',
  'DISTRICT_MISMATCH',
  'DISTRICT_CONTEXT_MISMATCH',
  'INVALID_QUERY_INPUT',
  'INVALID_LIMIT',
  'FORBIDDEN',
  'PERMISSION_DENIED',
  'EXPORT_META_MISSING',
  'EXPORT_CURSOR_LOOP',
  'EXPORT_DUPLICATE_RECORD',
  'EXPORT_COUNT_MISMATCH',
  'EXPORT_POSITIVE_COUNT_MISMATCH',
  'EXPORT_QTY_MISMATCH',
  'EXPORT_FILTER_MISMATCH'
]);

const RESTARTABLE_EXPORT_CODES = new Set([
  'CURSOR_EXPIRED',
  'CURSOR_SNAPSHOT_DRIFT',
  'CURSOR_PERIOD_MISMATCH',
  'INVALID_CURSOR'
]);

let _isExportingReport = false;
let _activePrintIframe = null;

function isPositiveRecord(rec) {
  if (!rec || typeof rec !== 'object') return false;
  if (typeof rec.isPositive === 'boolean') return rec.isPositive;
  const qty = Number(rec.distributedQty ?? rec.count ?? 0);
  return Number.isFinite(qty) && qty > 0;
}

function getRecordQty(rec) {
  const qty = Number(rec?.distributedQty ?? rec?.count ?? 0);
  return Number.isFinite(qty) ? qty : 0;
}

function normalizeExportTargetMonth(rawMonth) {
  if (rawMonth === undefined || rawMonth === null) return null;
  const trimmed = String(rawMonth).trim();
  if (!trimmed) return null;
  if (!EXPORT_YEAR_MONTH_RE.test(trimmed)) {
    const err = new Error(`対象年月の形式が不正です (${trimmed})`);
    err.code = 'INVALID_QUERY_INPUT';
    throw err;
  }
  return trimmed;
}

function resolveSelectedExportMonth(state, options) {
  if (options && Object.prototype.hasOwnProperty.call(options, 'targetMonth')) {
    return normalizeExportTargetMonth(options.targetMonth);
  }
  if (state && Object.prototype.hasOwnProperty.call(state, 'exportTargetMonth') && state.exportTargetMonth) {
    return normalizeExportTargetMonth(state.exportTargetMonth);
  }
  if (typeof document !== 'undefined' && typeof document.getElementById === 'function') {
    const selectEl = document.getElementById('records-export-month-select');
    if (selectEl && typeof selectEl.value === 'string') {
      return normalizeExportTargetMonth(selectEl.value);
    }
  }
  if (state && typeof state.selectedExportMonth === 'string' && state.selectedExportMonth.trim()) {
    return normalizeExportTargetMonth(state.selectedExportMonth);
  }
  return null;
}

function classifyExportError(err) {
  const code = err && typeof err.code === 'string' ? err.code : '';
  const msg = err && typeof err.message === 'string' ? err.message : '';
  if (code && NON_RETRYABLE_EXPORT_CODES.has(code)) {
    return 'FATAL';
  }
  if (code && RESTARTABLE_EXPORT_CODES.has(code)) {
    return 'RESTART';
  }
  if (
    msg.includes('UNAUTHORIZED') ||
    msg.includes('認証エラー') ||
    msg.includes('契約期間') ||
    msg.includes('セッション') ||
    msg.includes('DISTRICT_MISMATCH') ||
    msg.includes('権限')
  ) {
    return 'FATAL';
  }
  const httpMatch = msg.match(/HTTP Error:\s*(\d{3})/);
  if (httpMatch) {
    const status = Number(httpMatch[1]);
    if (status >= 400 && status < 500 && status !== 408 && status !== 429) {
      return 'FATAL';
    }
  }
  return 'TRANSIENT';
}

function sleepExportDelay(ms) {
  if (!ms || ms <= 0) return Promise.resolve();
  return new Promise(resolve => setTimeout(resolve, ms));
}

function computeStandardPersonalRanking(positiveRecords, rosterList = null) {
  const rosterById = new Map();
  if (Array.isArray(rosterList)) {
    rosterList.forEach(r => {
      if (r && r.id) rosterById.set(String(r.id), r);
    });
  }

  const byStaff = new Map();
  (positiveRecords || []).forEach(rec => {
    const qty = getRecordQty(rec);
    if (qty <= 0) return;
    const staffId = String(rec.staffId || '').trim();
    if (!staffId) return;
    const rawRecName = String(rec.staffName || '').trim();
    const distinctRecName = (rawRecName && rawRecName !== staffId) ? rawRecName : '';
    let cur = byStaff.get(staffId);
    if (!cur) {
      const rosterHit = rosterById.get(staffId);
      const rawRosterName = String(rosterHit?.name || '').trim();
      const distinctRosterName = (rawRosterName && rawRosterName !== staffId) ? rawRosterName : '';
      cur = {
        staffId,
        name: distinctRecName || distinctRosterName,
        count: 0,
        distributionCount: 0,
        areaIds: new Set(),
        hasGps: false,
        hasPhoto: false
      };
      byStaff.set(staffId, cur);
    }
    cur.count += qty;
    cur.distributionCount += 1;
    if (!cur.name && distinctRecName) {
      cur.name = distinctRecName;
    }
    const rid = String(rec.rowId ?? '').trim();
    if (rid) cur.areaIds.add(rid);
    if (rec.gpsStatus === 'OK' || rec.hasGps) cur.hasGps = true;
    if (rec.photoStatus === 'OK' || rec.hasPhoto) cur.hasPhoto = true;
  });

  const sorted = Array.from(byStaff.values()).sort((a, b) => {
    if (b.count !== a.count) return b.count - a.count;
    return a.staffId.localeCompare(b.staffId);
  });

  let currentRank = 0;
  let prevQty = null;
  return sorted.map((item, idx) => {
    if (prevQty === null || item.count !== prevQty) {
      currentRank = idx + 1;
      prevQty = item.count;
    }
    return {
      rank: currentRank,
      staffId: item.staffId,
      name: item.name,
      count: item.count,
      distributionCount: item.distributionCount,
      activeAreaCount: item.areaIds.size,
      hasGps: item.hasGps,
      hasPhoto: item.hasPhoto
    };
  });
}

function computeStandardAreaRanking(positiveRecords) {
  const byArea = new Map();
  (positiveRecords || []).forEach(rec => {
    const rid = Number(rec.rowId);
    if (!Number.isFinite(rid) || rid < 1) return;
    const qty = getRecordQty(rec);
    if (qty <= 0) return;
    const cur = byArea.get(rid) || {
      rowId: rid,
      cityName: rec.cityName || '',
      townName: rec.townName || '',
      totalDistributedQty: 0,
      distributionCount: 0
    };
    cur.totalDistributedQty += qty;
    cur.distributionCount += 1;
    if (!cur.cityName && rec.cityName) cur.cityName = rec.cityName;
    if (!cur.townName && rec.townName) cur.townName = rec.townName;
    byArea.set(rid, cur);
  });

  const sorted = Array.from(byArea.values()).sort((a, b) => {
    if (b.totalDistributedQty !== a.totalDistributedQty) {
      return b.totalDistributedQty - a.totalDistributedQty;
    }
    return a.rowId - b.rowId;
  });

  let currentRank = 0;
  let prevQty = null;
  return sorted.map((item, idx) => {
    if (prevQty === null || item.totalDistributedQty !== prevQty) {
      currentRank = idx + 1;
      prevQty = item.totalDistributedQty;
    }
    return {
      rank: currentRank,
      rowId: item.rowId,
      cityName: item.cityName,
      townName: item.townName,
      totalDistributedQty: item.totalDistributedQty,
      distributionCount: item.distributionCount
    };
  });
}

function computeOfficialFiveMetrics(s, positiveRecords) {
  const isMonthly = s.exportMode === 'monthly';
  const masterPins = Array.isArray(s.masterPins) ? s.masterPins : [];
  const totalAreas = Number(s.summary?.totalPins ?? s.summary?.totalAreas ?? s.summary?.total ?? masterPins.length);

  if (isMonthly) {
    const activeSet = new Set(
      (positiveRecords || [])
        .map(r => Number(r.rowId))
        .filter(n => Number.isFinite(n) && n >= 1)
    );
    const activeAreas = Number(
      typeof s.summary?.activeAreas === 'number' ? s.summary.activeAreas : activeSet.size
    );
    const activeAreaRate = totalAreas > 0 ? Math.round((activeAreas / totalAreas) * 100) : 0;
    const totalDistributedQty = (positiveRecords || []).reduce((acc, cur) => acc + getRecordQty(cur), 0);
    const distributionCount = (positiveRecords || []).length;
    return {
      totalAreas,
      activeAreas,
      activeAreaRate,
      totalDistributedQty,
      distributionCount,
      inProgressAreas: null,
      untouchedAreas: null
    };
  }

  const completedIds = Array.isArray(s.globalPinStatus?.completed) ? s.globalPinStatus.completed : [];
  const inProgressIds = Array.isArray(s.globalPinStatus?.inProgress) ? s.globalPinStatus.inProgress : [];

  const completedSet = new Set(completedIds.map(Number).filter(Number.isFinite));
  const inProgressSet = new Set(inProgressIds.map(Number).filter(Number.isFinite));

  const activeAreas = Number(s.summary?.activeAreas ?? s.summary?.completedPins ?? s.summary?.done ?? completedSet.size);
  const inProgressAreas = Number(s.summary?.inProgressAreas ?? s.summary?.inProgressPins ?? inProgressSet.size);

  // 重複安全: |Set(P) ∪ inProgress| を控除し、2周目作業中エリアを二重控除しない
  const touchedUnion = new Set([...completedSet, ...inProgressSet]);
  const fallbackUntouched = Math.max(0, totalAreas - (touchedUnion.size > 0 ? touchedUnion.size : Math.min(totalAreas, activeAreas + inProgressAreas)));
  const untouchedAreas = Number(
    s.summary?.untouchedAreas !== undefined
      ? s.summary.untouchedAreas
      : (s.summary?.unassignedPins !== undefined && touchedUnion.size === 0 ? s.summary.unassignedPins : fallbackUntouched)
  );

  const activeAreaRate = totalAreas > 0
    ? Number(s.summary?.activeAreaRate ?? Math.round((activeAreas / totalAreas) * 100))
    : 0;

  const rankingList = Array.isArray(s.ranking) ? s.ranking : [];
  const totalDistributedQty = Number(
    s.summary?.totalDistributedQty ??
    s.summary?.totalPostings ??
    (positiveRecords.length > 0
      ? positiveRecords.reduce((acc, cur) => acc + getRecordQty(cur), 0)
      : rankingList.reduce((acc, cur) => acc + (Number(cur.count) || 0), 0))
  );
  const distributionCount = Number(
    s.summary?.distributionCount ??
    (positiveRecords.length > 0
      ? positiveRecords.length
      : rankingList.reduce((acc, cur) => acc + (Number(cur.distributionCount) || 0), 0))
  );

  return {
    totalAreas,
    activeAreas,
    activeAreaRate,
    totalDistributedQty,
    distributionCount,
    inProgressAreas,
    untouchedAreas
  };
}

/**
 * 全ページカーソル完走 + Snapshot整合性検証 + 通信リトライ／先頭再取得 (Fail-Closed)
 * - 固定ページ上限なし（循環カーソル・欠落ページ・重複・不整合は機械検知して遮断）
 * - 一過性通信エラーはページ単位最大3回再試行
 * - カーソル失効・スナップショット不整合は最大2回先頭から完全再取得（旧部分データ混入ゼロ）
 * - 認証・契約・権限・不正入力エラーは無条件リトライせず即時中断
 * - 年月指定時は独立 ExportState を構築し、当期 DashboardState を一切代用・変更しない
 */
async function fetchCompleteExportSnapshot(state, apiPostFn, options = {}) {
  const s = state || {};
  const post = typeof apiPostFn === 'function'
    ? apiPostFn
    : (typeof callApiPost === 'function' ? callApiPost : null);
  const targetMonth = resolveSelectedExportMonth(s, options);
  const maxPageRetries = Number.isInteger(options?.maxPageRetries) ? options.maxPageRetries : EXPORT_MAX_PAGE_RETRIES;
  const maxHeadRestarts = Number.isInteger(options?.maxHeadRestarts) ? options.maxHeadRestarts : EXPORT_MAX_HEAD_RESTARTS;
  const retryDelayMs = typeof options?.retryDelayMs === 'number' && options.retryDelayMs >= 0
    ? options.retryDelayMs
    : EXPORT_DEFAULT_RETRY_DELAY_MS;
  const pageLimit = Number.isInteger(options?.pageLimit) && options.pageLimit >= 1 && options.pageLimit <= EXPORT_PAGE_LIMIT
    ? options.pageLimit
    : EXPORT_PAGE_LIMIT;

  const isMonthly = targetMonth !== null;

  const cachedRecords = Array.isArray(s.distributionRecords) && s.distributionRecords.length > 0
    ? s.distributionRecords
    : (Array.isArray(s.liveRecords) ? s.liveRecords : []);

  const knownExpectedTotal = Number(
    s.snapshotMeta?.expectedTotalCount ??
    s.snapshotMeta?.totalCount ??
    s.distributionRecordsTotalCount ??
    0
  );

  const summaryPositiveCount = typeof s.summary?.distributionCount === 'number'
    ? s.summary.distributionCount
    : 0;

  const needsPaginationFetch = isMonthly || Boolean(
    post && (
      s.distributionRecordsTruncated ||
      s.distributionRecordsHasMore ||
      s.distributionRecordsCursor ||
      knownExpectedTotal > cachedRecords.length ||
      (cachedRecords.length === 0 && summaryPositiveCount > 0)
    )
  );

  if (!needsPaginationFetch) {
    return {
      ...s,
      exportMode: 'cumulative',
      targetMonth: null,
      liveRecords: cachedRecords.slice(),
      distributionRecords: cachedRecords.slice()
    };
  }

  if (!post) {
    const err = new Error('配布履歴を取得するためのAPI接続が利用できません');
    err.code = 'EXPORT_FETCH_FAILED';
    throw err;
  }

  const resolveMetaExpectations = (meta, pageRes) => {
    const expectedTotal = typeof meta?.expectedTotalCount === 'number'
      ? meta.expectedTotalCount
      : (typeof meta?.totalCount === 'number'
        ? meta.totalCount
        : (typeof pageRes?.totalCount === 'number' ? pageRes.totalCount : null));
    const expectedPositive = typeof meta?.expectedPositiveCount === 'number'
      ? meta.expectedPositiveCount
      : (typeof meta?.positiveCount === 'number'
        ? meta.positiveCount
        : (typeof pageRes?.positiveCount === 'number' ? pageRes.positiveCount : null));
    const expectedQty = typeof meta?.expectedPositiveQtySum === 'number'
      ? meta.expectedPositiveQtySum
      : (typeof meta?.totalDistributedQty === 'number'
        ? meta.totalDistributedQty
        : (typeof pageRes?.positiveQtySum === 'number' ? pageRes.positiveQtySum : null));
    return { expectedTotal, expectedPositive, expectedQty };
  };

  const fetchSinglePageWithRetry = async (payload) => {
    let lastErr = null;
    for (let attempt = 0; attempt <= maxPageRetries; attempt++) {
      try {
        const res = await post('getDistributionRecords', payload);
        if (!res || res.success !== true || !Array.isArray(res.records)) {
          const err = new Error((res && res.message) || '配布履歴ページの取得に失敗しました');
          err.code = (res && res.code) || 'EXPORT_FETCH_FAILED';
          throw err;
        }
        return res;
      } catch (err) {
        lastErr = err;
        const kind = classifyExportError(err);
        if (kind === 'FATAL' || kind === 'RESTART') {
          throw err;
        }
        if (attempt < maxPageRetries) {
          await sleepExportDelay(retryDelayMs * (attempt + 1));
          continue;
        }
        throw lastErr;
      }
    }
    throw lastErr;
  };

  let finalRecords = null;
  let finalMeta = null;

  for (let restartAttempt = 0; restartAttempt <= maxHeadRestarts; restartAttempt++) {
    const allRecords = [];
    const seenActivityIds = new Set();
    const seenCursors = new Set();
    let cursor = null;
    let baselineMeta = null;
    let baselineExpect = null;
    let prevLastKey = null;
    let shouldRestart = false;

    try {
      while (true) {
        const payload = { limit: pageLimit };
        if (targetMonth !== null) payload.targetMonth = targetMonth;
        if (cursor) payload.cursor = cursor;

        const res = await fetchSinglePageWithRetry(payload);

        // 対象年月・検索条件の一致検証
        if (res.targetMonth !== undefined && (res.targetMonth ?? null) !== targetMonth) {
          const filterErr = new Error('返却された対象年月が指定条件と一致しません');
          filterErr.code = 'EXPORT_FILTER_MISMATCH';
          throw filterErr;
        }
        if (res.filters && typeof res.filters === 'object') {
          const returnedMonth = res.filters.targetMonth ?? null;
          if (
            returnedMonth !== targetMonth ||
            (res.filters.areaRowId ?? null) !== null ||
            (res.filters.staffId ?? null) !== null ||
            (res.filters.cityName ?? null) !== null ||
            Boolean(res.filters.positiveOnly) !== false
          ) {
            const filterErr = new Error('返却された検索条件が帳票出力条件と一致しません');
            filterErr.code = 'EXPORT_FILTER_MISMATCH';
            throw filterErr;
          }
        }

        const pageMeta = res.snapshotMeta || null;
        const pageExpect = resolveMetaExpectations(pageMeta, res);
        if (!baselineMeta) {
          if (!pageMeta || pageExpect.expectedTotal === null || pageExpect.expectedPositive === null || pageExpect.expectedQty === null) {
            const metaErr = new Error('スナップショット整合メタデータが不足しているため出力を中断しました');
            metaErr.code = 'EXPORT_META_MISSING';
            throw metaErr;
          }
          if (pageMeta.targetMonth !== undefined && (pageMeta.targetMonth ?? null) !== targetMonth) {
            const filterErr = new Error('スナップショットの対象年月が指定条件と一致しません');
            filterErr.code = 'EXPORT_FILTER_MISMATCH';
            throw filterErr;
          }
          baselineMeta = pageMeta;
          baselineExpect = pageExpect;
        } else {
          if (
            !pageMeta ||
            (baselineMeta.snapshotVersion && pageMeta.snapshotVersion && baselineMeta.snapshotVersion !== pageMeta.snapshotVersion) ||
            baselineMeta.periodId !== pageMeta.periodId ||
            (baselineMeta.targetMonth ?? null) !== (pageMeta.targetMonth ?? null) ||
            baselineMeta.upperRowId !== pageMeta.upperRowId ||
            baselineMeta.upperRecordedAt !== pageMeta.upperRecordedAt ||
            (pageExpect.expectedTotal !== null && pageExpect.expectedTotal !== baselineExpect.expectedTotal) ||
            (pageExpect.expectedPositive !== null && pageExpect.expectedPositive !== baselineExpect.expectedPositive) ||
            (pageExpect.expectedQty !== null && pageExpect.expectedQty !== baselineExpect.expectedQty)
          ) {
            const driftErr = new Error('出力中に配布データの整合性に変化が検出されました');
            driftErr.code = 'CURSOR_SNAPSHOT_DRIFT';
            throw driftErr;
          }
        }

        // カーソル進行性検証（空ページ継続 / 前ページ末尾との逆行・停止検知）
        if (res.hasMore && (!res.nextCursor || res.records.length === 0)) {
          const loopErr = new Error('ページ取得が進行しない異常（空ページ継続）を検知したため中断しました');
          loopErr.code = 'EXPORT_CURSOR_LOOP';
          throw loopErr;
        }

        if (prevLastKey && res.records.length > 0) {
          const firstRec = res.records[0];
          const firstOcc = typeof firstRec?.occurredAt === 'string' ? firstRec.occurredAt : '';
          const firstAid = String(firstRec?.activityId || firstRec?.recordId || '').trim();
          if (prevLastKey.occurredAt && firstOcc) {
            const isProgressed =
              firstOcc < prevLastKey.occurredAt ||
              (firstOcc === prevLastKey.occurredAt && (!prevLastKey.activityId || !firstAid || firstAid < prevLastKey.activityId));
            if (!isProgressed) {
              const loopErr = new Error('カーソル順序の進行性違反を検知したため中断しました');
              loopErr.code = 'EXPORT_CURSOR_LOOP';
              throw loopErr;
            }
          }
        }

        for (const rec of res.records) {
          const aid = String(rec.activityId || rec.recordId || '').trim();
          if (aid) {
            if (seenActivityIds.has(aid)) {
              const dupErr = new Error(`重複レコードを検知しました (${aid})`);
              dupErr.code = 'EXPORT_DUPLICATE_RECORD';
              throw dupErr;
            }
            seenActivityIds.add(aid);
          }
          allRecords.push(rec);
        }

        if (res.records.length > 0) {
          const lastRec = res.records[res.records.length - 1];
          prevLastKey = {
            occurredAt: typeof lastRec?.occurredAt === 'string' ? lastRec.occurredAt : '',
            activityId: String(lastRec?.activityId || lastRec?.recordId || '').trim()
          };
        }

        if (!res.hasMore || !res.nextCursor) {
          cursor = null;
          break;
        }

        if (seenCursors.has(res.nextCursor)) {
          const loopErr = new Error('循環カーソルを検知したため出力を中断しました');
          loopErr.code = 'EXPORT_CURSOR_LOOP';
          throw loopErr;
        }
        seenCursors.add(res.nextCursor);
        cursor = res.nextCursor;
      }

      // Snapshot 全体の件数・集合P件数・集合P累計枚数の厳格な機械照合 (Fail-Closed)
      if (baselineExpect) {
        if (allRecords.length !== baselineExpect.expectedTotal) {
          const err = new Error(`取得件数不一致 (expected=${baselineExpect.expectedTotal}, actual=${allRecords.length})`);
          err.code = 'EXPORT_COUNT_MISMATCH';
          throw err;
        }
        const positiveFetched = allRecords.filter(isPositiveRecord);
        if (positiveFetched.length !== baselineExpect.expectedPositive) {
          const err = new Error(`正の配布回数不一致 (expected=${baselineExpect.expectedPositive}, actual=${positiveFetched.length})`);
          err.code = 'EXPORT_POSITIVE_COUNT_MISMATCH';
          throw err;
        }
        const positiveQtySum = positiveFetched.reduce((acc, r) => acc + getRecordQty(r), 0);
        if (positiveQtySum !== baselineExpect.expectedQty) {
          const err = new Error(`累計配布枚数不一致 (expected=${baselineExpect.expectedQty}, actual=${positiveQtySum})`);
          err.code = 'EXPORT_QTY_MISMATCH';
          throw err;
        }
      }

      finalRecords = allRecords;
      finalMeta = baselineMeta;
      break;
    } catch (err) {
      if (classifyExportError(err) === 'RESTART' && restartAttempt < maxHeadRestarts) {
        shouldRestart = true;
      } else {
        throw err;
      }
    }

    if (shouldRestart) {
      await sleepExportDelay(retryDelayMs);
      continue;
    }
  }

  const fetchedRecords = finalRecords || [];
  const positiveRecords = fetchedRecords.filter(isPositiveRecord);
  const totalAreas = Number(
    s.summary?.totalPins ?? s.summary?.totalAreas ?? s.summary?.total ?? (Array.isArray(s.masterPins) ? s.masterPins.length : 0)
  );
  const districtName = (s.summary?.districtName || '支部').trim();

  if (isMonthly) {
    // 年月指定時: 独立 ExportState を構築（当期 liveRecords / summary / ranking / roster / stocks / globalPinStatus は一切流用しない）
    const activeAreaSet = new Set(
      positiveRecords
        .map(r => Number(r.rowId))
        .filter(n => Number.isFinite(n) && n >= 1)
    );
    const activeAreas = activeAreaSet.size;
    const activeAreaRate = totalAreas > 0 ? Math.round((activeAreas / totalAreas) * 100) : 0;
    const totalDistributedQty = positiveRecords.reduce((acc, r) => acc + getRecordQty(r), 0);
    const distributionCount = positiveRecords.length;
    const monthlyRanking = computeStandardPersonalRanking(positiveRecords, null);
    const monthlyAreaRanking = computeStandardAreaRanking(positiveRecords);

    return {
      exportMode: 'monthly',
      targetMonth,
      districtId: s.districtId || null,
      masterPins: Array.isArray(s.masterPins) ? s.masterPins : [],
      summary: {
        districtName,
        total: totalAreas,
        totalAreas,
        done: activeAreas,
        activeAreas,
        percent: activeAreaRate,
        activeAreaRate,
        totalDistributedQty,
        distributionCount
      },
      liveRecords: fetchedRecords,
      distributionRecords: fetchedRecords,
      ranking: monthlyRanking,
      areaRanking: monthlyAreaRanking,
      roster: null,
      stocks: null,
      globalPinStatus: null,
      snapshotMeta: finalMeta
    };
  }

  // 通常累計出力: 全ページ取得した同一スナップショット基準へ集計・ランキングを整合（DashboardState は非破壊）
  const activeAreaSet = new Set(
    positiveRecords
      .map(r => Number(r.rowId))
      .filter(n => Number.isFinite(n) && n >= 1)
  );
  const inProgressIds = Array.isArray(s.globalPinStatus?.inProgress)
    ? s.globalPinStatus.inProgress.map(Number).filter(Number.isFinite)
    : [];
  const inProgressSet = new Set(inProgressIds);
  const touchedUnion = new Set([...activeAreaSet, ...inProgressSet]);
  const activeAreas = activeAreaSet.size;
  const activeAreaRate = totalAreas > 0 ? Math.round((activeAreas / totalAreas) * 100) : 0;
  const untouchedAreas = Math.max(0, totalAreas - touchedUnion.size);
  const totalDistributedQty = positiveRecords.reduce((acc, r) => acc + getRecordQty(r), 0);
  const distributionCount = positiveRecords.length;
  const alignedRanking = computeStandardPersonalRanking(positiveRecords, s.roster);
  const alignedAreaRanking = computeStandardAreaRanking(positiveRecords);
  const deliveredByStaffId = new Map(alignedRanking.map(r => [r.staffId, r.count]));
  const alignedRoster = Array.isArray(s.roster)
    ? s.roster.map(r => ({
        ...r,
        deliveredTotal: deliveredByStaffId.has(String(r.id))
          ? deliveredByStaffId.get(String(r.id))
          : 0
      }))
    : [];

  return {
    ...s,
    exportMode: 'cumulative',
    targetMonth: null,
    summary: {
      ...(s.summary || {}),
      districtName,
      total: totalAreas,
      totalAreas,
      done: activeAreas,
      activeAreas,
      percent: activeAreaRate,
      activeAreaRate,
      totalDistributedQty,
      distributionCount,
      inProgressAreas: inProgressSet.size,
      untouchedAreas
    },
    globalPinStatus: {
      ...(s.globalPinStatus || {}),
      completed: Array.from(activeAreaSet),
      inProgress: inProgressIds
    },
    ranking: alignedRanking,
    areaRanking: alignedAreaRanking,
    roster: alignedRoster,
    liveRecords: fetchedRecords,
    distributionRecords: fetchedRecords,
    snapshotMeta: finalMeta || s.snapshotMeta
  };
}

function formatExportRecordTime(rec) {
  if (rec && rec.time) return String(rec.time);
  const raw = rec && (rec.timestamp || rec.occurredAt);
  if (!raw) return '--:--';
  const rawTs = String(raw).trim();
  if (/[zZ]|[+-]\d{2}:?\d{2}$/.test(rawTs)) {
    const ms = Date.parse(rawTs);
    if (!Number.isNaN(ms)) {
      const jst = new Date(ms + 9 * 60 * 60 * 1000);
      const mm = String(jst.getUTCMonth() + 1).padStart(2, '0');
      const dd = String(jst.getUTCDate()).padStart(2, '0');
      const hh = String(jst.getUTCHours()).padStart(2, '0');
      const mi = String(jst.getUTCMinutes()).padStart(2, '0');
      return `${mm}/${dd} ${hh}:${mi}`;
    }
  }
  const match = rawTs.match(/(?:^\d{4}[\/-])?(\d{1,2}[\/-]\d{1,2}[ T]\d{1,2}:\d{2})/);
  return match ? match[1].replace('-', '/').replace('T', ' ') : rawTs;
}

function generateRecordsReportPdfHtml(state) {
  const s = state || {};
  const isMonthly = s.exportMode === 'monthly' && Boolean(s.targetMonth);
  const targetMonth = isMonthly ? String(s.targetMonth) : null;
  const branchLabel = (s.summary?.districtName || '支部').trim();

  const now = new Date();
  const yyyy = now.getFullYear();
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const dd = String(now.getDate()).padStart(2, '0');
  const hh = String(now.getHours()).padStart(2, '0');
  const min = String(now.getMinutes()).padStart(2, '0');
  const formattedTimestamp = `${yyyy}/${mm}/${dd} ${hh}:${min}`;

  const rosterList = isMonthly ? [] : (s.roster || []);
  const rankingList = s.ranking || [];
  const stocksList = isMonthly ? [] : (s.stocks || []);
  const allRecordsList = Array.isArray(s.distributionRecords) && (s.distributionRecords.length > 0 || isMonthly)
    ? s.distributionRecords
    : (s.liveRecords || []);
  const positiveRecordsList = allRecordsList.filter(isPositiveRecord);
  const areaRankingList = Array.isArray(s.areaRanking) && (s.areaRanking.length > 0 || isMonthly)
    ? s.areaRanking
    : computeStandardAreaRanking(positiveRecordsList);

  const metrics = computeOfficialFiveMetrics(s, positiveRecordsList);
  const totalStock = isMonthly
    ? null
    : Number(s.summary?.totalStockCount ?? (stocksList.reduce((acc, cur) => acc + (Number(cur.count) || 0), 0)));
  const rosterCount = isMonthly
    ? null
    : Number(s.summary?.rosterCount ?? (rosterList.length || 0));

  const calcBarPct = (value, maxValue) => {
    const v = Number(value || 0);
    const m = Number(maxValue || 0);
    if (!Number.isFinite(v) || v <= 0 || !Number.isFinite(m) || m <= 0) return 0;
    return Math.max(0, Math.min(100, Math.round((v / m) * 100)));
  };

  const renderBarMetric = (value, maxValue, unit, variant) => {
    const num = Number(value || 0);
    const pct = calcBarPct(num, maxValue);
    const strongClass = variant === 'primary' ? ' cell-num-strong' : '';
    return `<div class="bar-metric"><div class="bar-track"><div class="bar-fill bar-fill--${variant}" style="width: ${pct}%;"></div></div><span class="bar-num font-mono${strongClass}">${num.toLocaleString()}<span class="cell-unit">${unit}</span></span></div>`;
  };

  const renderRankBadge = (rankNum, withSuffix) => {
    const cls = rankNum === 1 ? 'rank-badge rank-badge--1'
      : rankNum === 2 ? 'rank-badge rank-badge--2'
      : rankNum === 3 ? 'rank-badge rank-badge--3'
      : 'rank-badge rank-badge--plain';
    return withSuffix
      ? `<span class="${cls}">${rankNum}</span><span class="rank-suffix">位</span>`
      : `<span class="${cls}">${rankNum}</span>`;
  };

  const renderStatusPill = (label) => {
    if (label === 'OK') return '<span class="status-pill status-pill--ok">OK</span>';
    if (label === 'NO') return '<span class="status-pill status-pill--no">NO</span>';
    return '<span class="text-muted">—</span>';
  };

  const maxPersonalQty = Math.max(1, ...rankingList.map(item => Number(item.count || 0)));
  const maxAreaQty = Math.max(1, ...areaRankingList.map(item => Number(item.totalDistributedQty ?? item.count ?? 0)));
  const maxStockQty = Math.max(1, ...stocksList.map(st => Number(st.count || 0)));

  const rosterEntries = rosterList.map(r => {
    const stockTotal = Number(r.stockTotal !== undefined ? r.stockTotal : (stocksList.filter(st => st.staffId === r.id).reduce((acc, st) => acc + (Number(st.count) || 0), 0)));
    const deliveredTotal = Number(r.deliveredTotal !== undefined ? r.deliveredTotal : (rankingList.find(rk => rk.staffId === r.id)?.count || 0));
    return {
      id: r.id,
      name: r.name,
      stockTotal,
      deliveredTotal,
      isUnregistered: !r.name || r.name === '未登録'
    };
  });
  const maxRosterStock = Math.max(1, ...rosterEntries.map(r => r.stockTotal));
  const maxRosterDelivered = Math.max(1, ...rosterEntries.map(r => r.deliveredTotal));

  let rankingRowsHtml = '';
  if (rankingList.length === 0) {
    rankingRowsHtml = `<tr><td colspan="8" class="empty-cell">個人ランキングデータはありません</td></tr>`;
  } else {
    rankingRowsHtml = rankingList.map((item, idx) => {
      const rankNum = item.rank || (idx + 1);
      const rawItemId = String(item.staffId || '').trim();
      const rawItemName = String(item.name || '').trim();
      let displayItemName = (rawItemName && rawItemName !== rawItemId) ? rawItemName : '';
      if (!displayItemName && rawItemId) {
        const rosterHit = rosterList.find(r => String(r && r.id || '').trim() === rawItemId);
        const rawRosterName = String(rosterHit && rosterHit.name || '').trim();
        if (rawRosterName && rawRosterName !== rawItemId) {
          displayItemName = rawRosterName;
        }
      }
      const isUnregistered = !displayItemName || displayItemName === '未登録';
      // 集合 P（正の配布実績のみ）から担当スタッフの活動エリア・回数を算出（0枚記録は厳格除外）
      const staffPositiveRecs = positiveRecordsList.filter(r => r.staffId === item.staffId);
      const hasGpsRec = item.hasGps || staffPositiveRecs.some(r => r.gpsStatus === 'OK' || r.hasGps);
      const hasPhotoRec = item.hasPhoto || staffPositiveRecs.some(r => r.photoStatus === 'OK' || r.hasPhoto);

      const gpsDisplay = isUnregistered ? '—' : (hasGpsRec ? 'OK' : 'NO');
      const photoDisplay = isUnregistered ? '—' : (hasPhotoRec ? 'OK' : 'NO');
      const activeAreaCount = typeof item.activeAreaCount === 'number'
        ? item.activeAreaCount
        : new Set(
            staffPositiveRecs
              .map(r => String(r.rowId ?? '').trim())
              .filter(Boolean)
          ).size;
      const distCount = Number(item.distributionCount ?? staffPositiveRecs.length);
      const qtyVal = Number(item.count || 0);

      return `
        <tr class="${isUnregistered ? 'is-muted-row' : ''}">
          <td class="col-left">${renderRankBadge(rankNum, false)}</td>
          <td class="col-left font-mono text-subtle cell-wrap">${escapeHtml(rawItemId || '--')}</td>
          <td class="col-left cell-strong cell-wrap">${escapeHtml(displayItemName || '未登録')}</td>
          <td class="col-right">${renderBarMetric(qtyVal, maxPersonalQty, '枚', 'primary')}</td>
          <td class="col-right font-mono nowrap">${distCount.toLocaleString()}<span class="cell-unit">回</span></td>
          <td class="col-right font-mono nowrap">${activeAreaCount}</td>
          <td class="col-center nowrap">${renderStatusPill(gpsDisplay)}</td>
          <td class="col-center nowrap">${renderStatusPill(photoDisplay)}</td>
        </tr>
      `;
    }).join('');
  }

  let areaRankingRowsHtml = '';
  if (areaRankingList.length === 0) {
    areaRankingRowsHtml = `<tr><td colspan="4" class="empty-cell">エリアランキングデータはありません</td></tr>`;
  } else {
    areaRankingRowsHtml = areaRankingList.map((item, idx) => {
      const rankNum = item.rank || (idx + 1);
      const areaLabel = [item.cityName, item.townName].filter(Boolean).join(' ') || `エリア #${item.rowId || ''}`;
      const qty = Number(item.totalDistributedQty ?? item.count ?? 0);
      const distCount = Number(item.distributionCount ?? 0);
      return `
        <tr>
          <td class="col-left">${renderRankBadge(rankNum, true)}</td>
          <td class="col-left cell-strong cell-wrap">${escapeHtml(areaLabel)}</td>
          <td class="col-right">${renderBarMetric(qty, maxAreaQty, '枚', 'primary')}</td>
          <td class="col-right font-mono nowrap">${distCount.toLocaleString()}<span class="cell-unit">回</span></td>
        </tr>
      `;
    }).join('');
  }

  let rosterRowsHtml = '';
  if (isMonthly) {
    rosterRowsHtml = `<tr><td colspan="4" class="empty-cell">${MONTHLY_UNARCHIVED_LABEL}</td></tr>`;
  } else if (rosterEntries.length === 0) {
    rosterRowsHtml = `<tr><td colspan="4" class="empty-cell">登録データはありません</td></tr>`;
  } else {
    rosterRowsHtml = rosterEntries.map(r => `
        <tr class="${r.isUnregistered ? 'is-muted-row' : ''}">
          <td class="col-left font-mono text-subtle cell-wrap">${escapeHtml(r.id || '--')}</td>
          <td class="col-left cell-strong cell-wrap">${escapeHtml(r.name || '未登録')}</td>
          <td class="col-right">${renderBarMetric(r.stockTotal, maxRosterStock, '枚', 'secondary')}</td>
          <td class="col-right">${renderBarMetric(r.deliveredTotal, maxRosterDelivered, '枚', 'primary')}</td>
        </tr>
      `).join('');
  }

  let stocksRowsHtml = '';
  if (isMonthly) {
    stocksRowsHtml = `<tr><td colspan="5" class="empty-cell">${MONTHLY_UNARCHIVED_LABEL}</td></tr>`;
  } else if (stocksList.length === 0) {
    stocksRowsHtml = `<tr><td colspan="5" class="empty-cell">保有チラシデータはありません</td></tr>`;
  } else {
    stocksRowsHtml = stocksList.map(st => {
      const rawStockId = String(st.staffId || '').trim();
      const rawStockName = String(st.staffName || '').trim();
      const distinctStockName = (rawStockName && rawStockName !== rawStockId) ? rawStockName : '';
      const isUnregistered = !distinctStockName || distinctStockName === '未登録';
      const reqCount = Number(st.pendingRequestsCount || st.requests || 0);
      let formattedUpdate = st.updatedAt || '--';
      if (st.updatedAt) {
        const match = String(st.updatedAt).trim().match(/(?:^\d{4}[\/-])?(\d{1,2}[\/-]\d{1,2}\s+\d{1,2}:\d{2})/);
        if (match) formattedUpdate = match[1].replace('-', '/');
      }
      const reqHtml = reqCount > 0
        ? `<span class="status-pill status-pill--warn font-mono">${reqCount} 件</span>`
        : `<span class="font-mono text-muted">0 件</span>`;

      return `
        <tr class="${isUnregistered ? 'is-muted-row' : ''}">
          <td class="col-left font-mono text-subtle cell-wrap">${escapeHtml(rawStockId || '--')}</td>
          <td class="col-left cell-strong cell-wrap">${escapeHtml(distinctStockName || '未設定')}</td>
          <td class="col-right">${renderBarMetric(st.count, maxStockQty, '枚', 'secondary')}</td>
          <td class="col-center nowrap">${reqHtml}</td>
          <td class="col-right font-mono text-subtle nowrap">${escapeHtml(formattedUpdate)}</td>
        </tr>
      `;
    }).join('');
  }

  const zeroRecordCount = allRecordsList.length - positiveRecordsList.length;
  let liveRecordsRowsHtml = '';
  if (allRecordsList.length === 0) {
    liveRecordsRowsHtml = `<tr><td colspan="6" class="empty-cell">${isMonthly ? `${escapeHtml(targetMonth)} の配布実績データはありません` : '配布実績データはありません'}</td></tr>`;
  } else {
    liveRecordsRowsHtml = allRecordsList.map(rec => {
      const formattedTime = formatExportRecordTime(rec);
      const areaName = [rec.cityName, rec.townName].filter(Boolean).join(' ') || `エリア #${rec.rowId || ''}`;
      const countVal = getRecordQty(rec);
      const isZero = !isPositiveRecord(rec);
      const hasGps = rec.gpsStatus === 'OK' || Boolean(rec.hasGps);
      const hasPhoto = rec.photoStatus === 'OK' || Boolean(rec.hasPhoto);
      const evidenceHtml = (hasGps || hasPhoto)
        ? `${hasGps ? '<span class="ev-tag">GPS</span>' : ''}${hasGps && hasPhoto ? ' ' : ''}${hasPhoto ? '<span class="ev-tag">写真</span>' : ''}`
        : '<span class="text-muted">—</span>';
      const noteText = rec.note ? String(rec.note).trim() : '';
      const qtyHtml = isZero
        ? `<span class="status-pill status-pill--zero">0 枚 (0枚記録)</span>`
        : `${countVal.toLocaleString()}<span class="cell-unit">枚</span>`;

      const rawRecStaffId = String(rec.staffId || '').trim();
      const rawRecStaffName = String(rec.staffName || '').trim();
      const distinctRecStaffName = (rawRecStaffName && rawRecStaffName !== rawRecStaffId) ? rawRecStaffName : '';

      return `
        <tr class="${isZero ? 'is-zero-row' : ''}">
          <td class="col-left font-mono text-subtle nowrap">${escapeHtml(formattedTime)}</td>
          <td class="col-left ${isZero ? '' : 'cell-strong'} cell-wrap">${escapeHtml(areaName)}</td>
          <td class="col-right font-mono ${isZero ? '' : 'cell-num-strong'} nowrap">${qtyHtml}</td>
          <td class="col-left cell-wrap"><span class="font-mono text-subtle staff-id-inline">${escapeHtml(rawRecStaffId || '--')}</span>${distinctRecStaffName ? escapeHtml(distinctRecStaffName) : ''}</td>
          <td class="col-center nowrap">${evidenceHtml}</td>
          <td class="col-left note-cell">${noteText ? escapeHtml(noteText) : '<span class="text-muted">—</span>'}</td>
        </tr>
      `;
    }).join('');
  }

  const logoUrl = (typeof window !== 'undefined' && window.location)
    ? `${window.location.origin}/active/h-app/assets/icon180-v2.png`
    : '/active/h-app/assets/icon180-v2.png';

  const docTitle = isMonthly
    ? `【${escapeHtml(branchLabel)}】${escapeHtml(targetMonth)} 月別配布実績報告書 - POSTING MAP`
    : `【${escapeHtml(branchLabel)}】配布実績報告書 - POSTING MAP`;
  const qtyCardTitle = isMonthly ? '対象月配布枚数' : '当期累計枚数';
  const progressBarWidth = Math.max(0, Math.min(100, Number(metrics.activeAreaRate) || 0));

  const primaryFourthCardHtml = isMonthly
    ? `<div class="kpi-card">
          <div class="kpi-label"><span>総履歴件数（0枚含む）</span></div>
          <div class="kpi-value font-mono">${allRecordsList.length.toLocaleString()}<span class="kpi-unit">件</span></div>
          <div class="kpi-subnote">対象月の全配布記録</div>
        </div>`
    : `<div class="kpi-card">
          <div class="kpi-label"><span>保有チラシ</span></div>
          <div class="kpi-value font-mono">${totalStock.toLocaleString()}<span class="kpi-unit">枚</span></div>
          <div class="kpi-subnote">スタッフ保有在庫（現在値）</div>
        </div>`;

  const subMetricsStripHtml = isMonthly
    ? `<div class="sub-metrics-strip sub-metrics-strip--monthly">
        <div class="sub-metric-item"><span class="sub-metric-label">作業中エリア</span><span class="sub-metric-unarchived">${MONTHLY_UNARCHIVED_LABEL}</span></div>
        <div class="sub-metric-item"><span class="sub-metric-label">未着手エリア</span><span class="sub-metric-unarchived">${MONTHLY_UNARCHIVED_LABEL}</span></div>
        <div class="sub-metric-item"><span class="sub-metric-label">保有チラシ</span><span class="sub-metric-unarchived">${MONTHLY_UNARCHIVED_LABEL}</span></div>
        <div class="sub-metric-item"><span class="sub-metric-label">名簿</span><span class="sub-metric-unarchived">${MONTHLY_UNARCHIVED_LABEL}</span></div>
      </div>`
    : `<div class="sub-metrics-strip">
        <div class="sub-metric-item"><span class="sub-metric-label">作業中エリア</span><span class="sub-metric-val font-mono">${metrics.inProgressAreas.toLocaleString()}</span></div>
        <div class="sub-metric-item"><span class="sub-metric-label">未着手エリア</span><span class="sub-metric-val font-mono">${metrics.untouchedAreas.toLocaleString()}</span></div>
        <div class="sub-metric-item"><span class="sub-metric-label">名簿</span><span class="sub-metric-val font-mono">${rosterCount.toLocaleString()}<span class="unit">名</span></span></div>
        <div class="sub-metric-item"><span class="sub-metric-label">総履歴件数（0枚含む）</span><span class="sub-metric-val font-mono">${allRecordsList.length.toLocaleString()}<span class="unit">件</span></span></div>
      </div>`;

  const headerModeLabel = isMonthly ? '月別集計' : '当期累計';
  const headerThirdMetaRow = isMonthly
    ? `<div class="meta-row"><span class="meta-label">対象年月</span><span class="meta-val font-mono">${escapeHtml(targetMonth)}</span></div>`
    : `<div class="meta-row"><span class="meta-label">対象基準</span><span class="meta-val">正の実績（&gt;0枚）</span></div>`;
  const monthChipHtml = isMonthly
    ? `<span class="period-chip font-mono">${escapeHtml(targetMonth)}</span>`
    : '';
  const rosterCountBadge = isMonthly ? '月次対象外' : `${rosterEntries.length} 名`;
  const stocksCountBadge = isMonthly ? '月次対象外' : `${stocksList.length} 件`;
  const recordsSubNote = zeroRecordCount > 0
    ? `全件・0枚記録含む（うち0枚記録 ${zeroRecordCount.toLocaleString()} 件）`
    : '全件・0枚記録含む';
  const footerSummary = isMonthly
    ? `対象年月: ${escapeHtml(targetMonth)}（月別集計） / 配布実績ありエリア・枚数・回数・ランキングは正の配布実績（&gt;0枚）のみ集計`
    : '集計対象: 配布実績ありエリア・累計枚数・回数・ランキングは正の配布実績（&gt;0枚）のみ集計';

  return `<!DOCTYPE html>
<html lang="ja">
<head>
  <meta charset="UTF-8">
  <title>${docTitle}</title>
  <style>
    :root {
      --ink: #0F172A;
      --ink-body: #1E293B;
      --ink-subtle: #475569;
      --ink-muted: #64748B;
      --accent: #1B2A4A;
      --accent-dark: #13203A;
      --accent-highlight: #D95D16;
      --accent-tint: #F1F5F9;
      --accent-border: #CBD5E1;
      --bar-primary: #2B4C7E;
      --bar-secondary: #94A3B8;
      --bar-track: #E9EEF4;
      --surface-soft: #F8FAFC;
      --surface-zebra: #F9FBFD;
      --border: #CBD5E1;
      --border-soft: #E2E8F0;
      --ok-bg: #ECFDF5;
      --ok-border: #A7F3D0;
      --ok-text: #065F46;
      --warn-bg: #FFFBEB;
      --warn-border: #FDE68A;
      --warn-text: #92400E;
      --no-bg: #F1F5F9;
      --no-border: #CBD5E1;
      --no-text: #64748B;
    }

    *, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }
    @page { size: A4 portrait; margin: 10mm 12mm 12mm; }
    body {
      font-family: 'Hiragino Kaku Gothic ProN', 'Hiragino Sans', 'Yu Gothic', 'Noto Sans JP', -apple-system, BlinkMacSystemFont, sans-serif;
      color: var(--ink-body);
      background-color: #FFFFFF;
      font-size: 9.2px;
      line-height: 1.42;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    .font-mono { font-family: ui-monospace, 'SF Mono', Menlo, Consolas, monospace; font-variant-numeric: tabular-nums; }
    .sheet { width: 100%; }

    .report-header {
      border-top: 3.5px solid var(--accent);
      border-bottom: 1.5px solid var(--accent);
      padding: 9px 0 10px;
      margin-bottom: 10px;
      display: flex;
      justify-content: space-between;
      align-items: flex-end;
      gap: 14px;
      break-inside: avoid;
      page-break-inside: avoid;
    }
    .header-brand-block { display: flex; align-items: center; gap: 10px; min-width: 0; flex: 1; }
    .logo-img { width: 38px; height: 38px; border-radius: 8px; border: 1px solid var(--border); object-fit: contain; background: #FFFFFF; flex-shrink: 0; }
    .header-titles { min-width: 0; flex: 1; }
    .header-eyebrow {
      font-size: 7.4px;
      font-weight: 700;
      letter-spacing: 0.14em;
      color: var(--accent);
      text-transform: uppercase;
      margin-bottom: 2px;
      display: flex;
      align-items: center;
      gap: 6px;
    }
    .header-eyebrow-bar { display: inline-block; width: 14px; height: 2px; background: var(--accent-highlight); vertical-align: middle; flex-shrink: 0; }
    .header-main-row { display: flex; align-items: baseline; flex-wrap: wrap; gap: 6px 8px; }
    .header-titles h1 { font-size: 17px; font-weight: 800; color: var(--ink); letter-spacing: 0.02em; line-height: 1.2; flex-shrink: 0; }
    .district-chip {
      font-size: 10px;
      font-weight: 700;
      color: var(--accent-dark);
      background: var(--accent-tint);
      border: 1px solid var(--accent-border);
      padding: 1.5px 8px;
      border-radius: 3px;
      line-height: 1.3;
      max-width: 100%;
      overflow-wrap: anywhere;
      word-break: break-word;
    }
    .period-chip {
      font-size: 9.5px;
      font-weight: 800;
      color: #FFFFFF;
      background: var(--accent);
      padding: 1.5px 7px;
      border-radius: 3px;
      line-height: 1.3;
      white-space: nowrap;
    }
    .header-meta { flex-shrink: 0; border-left: 1px solid var(--border); padding-left: 12px; font-size: 8.3px; line-height: 1.5; color: var(--ink-subtle); }
    .meta-row { display: flex; justify-content: space-between; gap: 10px; white-space: nowrap; }
    .meta-label { color: var(--ink-muted); font-weight: 600; }
    .meta-val { color: var(--ink); font-weight: 700; text-align: right; }

    .summary-block { margin-bottom: 11px; break-inside: avoid; page-break-inside: avoid; }
    .kpi-grid { display: grid; grid-template-columns: 1.32fr 1fr 0.88fr 0.92fr; gap: 7px; margin-bottom: 6px; }
    .kpi-card {
      background: #FFFFFF;
      border: 1px solid var(--border);
      border-top: 2.5px solid var(--accent);
      border-radius: 4px;
      padding: 7px 9.5px 6.5px;
      display: flex;
      flex-direction: column;
      justify-content: space-between;
    }
    .kpi-card--primary { background: var(--surface-soft); border-top-color: var(--accent-highlight); }
    .kpi-label { font-size: 7.8px; font-weight: 700; color: var(--ink-muted); letter-spacing: 0.03em; margin-bottom: 3px; display: flex; justify-content: space-between; align-items: center; gap: 4px; }
    .kpi-rate-pill { font-size: 8.8px; font-weight: 800; color: #FFFFFF; background: var(--accent); padding: 0.5px 5.5px; border-radius: 3px; line-height: 1.32; }
    .kpi-value { font-size: 17.5px; font-weight: 800; color: var(--ink); line-height: 1.1; letter-spacing: -0.02em; }
    .kpi-value .kpi-unit { font-size: 9px; font-weight: 600; color: var(--ink-muted); margin-left: 2px; }
    .kpi-value .kpi-denom { font-size: 10px; font-weight: 600; color: var(--ink-muted); margin-left: 2px; }
    .kpi-subnote { margin-top: 4px; font-size: 7.4px; color: var(--ink-muted); line-height: 1.2; }
    .progress-track { margin-top: 5px; width: 100%; height: 5px; background: #E2E8F0; border-radius: 99px; overflow: hidden; }
    .progress-fill { height: 100%; background: linear-gradient(90deg, var(--accent) 0%, var(--accent-highlight) 100%); border-radius: 99px; }

    .sub-metrics-strip {
      display: grid;
      grid-template-columns: repeat(4, 1fr);
      background: var(--surface-soft);
      border: 1px solid var(--border-soft);
      border-radius: 4px;
      padding: 5px 0;
    }
    .sub-metric-item { padding: 0 9.5px; display: flex; align-items: baseline; gap: 6px; border-right: 1px solid var(--border-soft); min-width: 0; }
    .sub-metric-item:last-child { border-right: 0; }
    .sub-metric-label { font-size: 7.8px; font-weight: 600; color: var(--ink-muted); white-space: nowrap; }
    .sub-metric-val { font-size: 10px; font-weight: 800; color: var(--ink); margin-left: auto; white-space: nowrap; }
    .sub-metric-val .unit { font-size: 7.8px; font-weight: 500; color: var(--ink-muted); margin-left: 1.5px; }
    .sub-metrics-strip--monthly .sub-metric-item { flex-direction: column; gap: 1px; align-items: flex-start; }
    .sub-metric-unarchived { font-size: 7.6px; font-weight: 600; color: var(--ink-muted); line-height: 1.25; }

    .sections-container { padding: 0; }
    .section-wrap { margin-bottom: 11px; }
    .section-head {
      display: flex;
      justify-content: space-between;
      align-items: center;
      margin-bottom: 4px;
      padding-bottom: 3px;
      border-bottom: 1.5px solid var(--accent);
      break-after: avoid;
      page-break-after: avoid;
    }
    .section-head-left { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; min-width: 0; }
    .section-num {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 18px;
      height: 14px;
      font-size: 8px;
      font-weight: 800;
      color: #FFFFFF;
      background: var(--accent);
      border-radius: 2.5px;
      letter-spacing: 0.02em;
      flex-shrink: 0;
    }
    .section-title-text { font-size: 10.5px; font-weight: 800; color: var(--ink); letter-spacing: 0.02em; }
    .section-note { font-size: 7.8px; font-weight: 500; color: var(--ink-muted); margin-left: 2px; }
    .section-count { font-size: 8.2px; font-weight: 700; color: var(--accent-dark); background: var(--accent-tint); padding: 1px 6px; border-radius: 3px; white-space: nowrap; flex-shrink: 0; }

    .report-table { width: 100%; table-layout: fixed; border-collapse: collapse; font-size: 8.8px; background: #FFFFFF; }
    .report-table thead { display: table-header-group; }
    .report-table tr {
      break-inside: avoid;
      page-break-inside: avoid;
    }
    .report-table thead tr { background: var(--accent-tint); border-bottom: 1.2px solid var(--accent-border); }
    .report-table th { padding: 4.5px 6px; font-size: 7.8px; font-weight: 700; color: var(--accent-dark); letter-spacing: 0.03em; white-space: nowrap; }
    .report-table td { padding: 4.3px 6px; color: var(--ink-body); border-bottom: 0.75px solid var(--border-soft); vertical-align: middle; }
    .report-table th:first-child, .report-table td:first-child { padding-left: 7px; }
    .report-table th:last-child, .report-table td:last-child { padding-right: 7px; }
    .report-table tbody tr:nth-child(even) td { background: var(--surface-zebra); }
    .report-table tbody tr:last-child td { border-bottom: 1.2px solid var(--border); }

    .col-left { text-align: left; }
    .col-right { text-align: right; }
    .col-center { text-align: center; }
    .nowrap { white-space: nowrap; }
    .cell-wrap { overflow-wrap: anywhere; word-break: break-word; }
    .cell-strong { font-weight: 700; color: var(--ink); }
    .cell-num-strong { font-weight: 700; color: var(--ink); }
    .cell-unit { font-size: 7.3px; font-weight: 500; color: var(--ink-muted); margin-left: 2px; }
    .text-subtle { color: var(--ink-subtle); }
    .text-muted { color: var(--ink-muted) !important; }
    .staff-id-inline { font-size: 7.8px; margin-right: 4px; }
    .note-cell { font-size: 8px; line-height: 1.38; color: var(--ink-subtle); white-space: pre-wrap; overflow-wrap: anywhere; word-break: break-word; }
    .empty-cell { text-align: center; color: var(--ink-muted); padding: 9px 8px !important; font-size: 8.5px; }

    tr.is-zero-row td { color: var(--ink-muted); background: #FAFAFB !important; }
    tr.is-muted-row td { color: var(--ink-muted); }

    .bar-metric { display: flex; align-items: center; gap: 8px; width: 100%; }
    .bar-track { flex: 1; height: 5.5px; background: var(--bar-track); border-radius: 2px; overflow: hidden; min-width: 20px; }
    .bar-fill { height: 100%; border-radius: 2px; }
    .bar-fill--primary { background: var(--bar-primary); }
    .bar-fill--secondary { background: var(--bar-secondary); }
    .bar-num { flex-shrink: 0; min-width: 50px; text-align: right; white-space: nowrap; }

    .rank-badge {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 17px;
      height: 16px;
      border-radius: 3px;
      font-size: 8px;
      font-weight: 800;
      font-family: ui-monospace, 'SF Mono', Menlo, monospace;
      vertical-align: middle;
    }
    .rank-badge--1 { background: var(--accent); color: #FFFFFF; }
    .rank-badge--2 { background: var(--accent-tint); color: var(--accent-dark); border: 1px solid var(--accent-border); }
    .rank-badge--3 { background: #F1F5F9; color: var(--ink-subtle); border: 1px solid var(--border); }
    .rank-badge--plain { background: transparent; color: var(--ink-muted); font-weight: 600; }
    .rank-suffix { font-size: 7.5px; color: var(--ink-muted); margin-left: 3px; vertical-align: middle; }

    .status-pill {
      display: inline-block;
      padding: 0.8px 5.5px;
      border-radius: 3px;
      font-size: 7.5px;
      font-weight: 700;
      line-height: 1.32;
      letter-spacing: 0.02em;
    }
    .status-pill--ok { background: var(--ok-bg); color: var(--ok-text); border: 0.75px solid var(--ok-border); }
    .status-pill--no { background: var(--no-bg); color: var(--no-text); border: 0.75px solid var(--no-border); }
    .status-pill--warn { background: var(--warn-bg); color: var(--warn-text); border: 0.75px solid var(--warn-border); }
    .status-pill--zero { background: #F1F5F9; color: #475569; border: 0.75px solid #CBD5E1; font-weight: 600; font-size: 7.2px; padding: 0.8px 4.5px; }

    .ev-tag {
      display: inline-block;
      padding: 0.5px 4.5px;
      border-radius: 2.5px;
      font-size: 7.2px;
      font-weight: 700;
      background: var(--accent-tint);
      color: var(--accent-dark);
      border: 0.75px solid var(--accent-border);
    }

    .report-footer {
      margin-top: 10px;
      padding-top: 6px;
      border-top: 1px solid var(--border);
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 12px;
      font-size: 7.8px;
      color: var(--ink-muted);
      break-inside: avoid;
      page-break-inside: avoid;
    }
    .report-footer .brand { font-weight: 800; color: var(--accent-dark); letter-spacing: 0.06em; flex-shrink: 0; }
  </style>
</head>
<body>
  <div class="sheet">
    <header class="report-header">
      <div class="header-brand-block">
        <img src="${logoUrl}" alt="POSTING MAP" class="logo-img">
        <div class="header-titles">
          <div class="header-eyebrow"><span class="header-eyebrow-bar"></span>POSTING MAP &nbsp;/&nbsp; OFFICIAL DISTRIBUTION REPORT</div>
          <div class="header-main-row">
            <h1>配布実績報告書</h1>
            <span class="district-chip">${escapeHtml(branchLabel)}</span>
            ${monthChipHtml}
          </div>
        </div>
      </div>
      <div class="header-meta">
        <div class="meta-row"><span class="meta-label">出力日時</span><span class="meta-val font-mono">${formattedTimestamp}</span></div>
        <div class="meta-row"><span class="meta-label">集計区分</span><span class="meta-val">${headerModeLabel}</span></div>
        ${headerThirdMetaRow}
      </div>
    </header>

    <!-- 確定5指標（集合Pベース・重複安全）+ 保有・名簿 -->
    <section class="summary-block">
      <div class="kpi-grid">
        <div class="kpi-card kpi-card--primary">
          <div class="kpi-label">
            <span>配布実績ありエリア</span>
            <span class="kpi-rate-pill font-mono">${metrics.activeAreaRate}%</span>
          </div>
          <div class="kpi-value font-mono">${metrics.activeAreas.toLocaleString()}<span class="kpi-denom">/ ${metrics.totalAreas.toLocaleString()}</span></div>
          <div class="progress-track"><div class="progress-fill" style="width: ${progressBarWidth}%;"></div></div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label"><span>${qtyCardTitle}</span></div>
          <div class="kpi-value font-mono">${metrics.totalDistributedQty.toLocaleString()}<span class="kpi-unit">枚</span></div>
          <div class="kpi-subnote">正の配布実績（&gt;0枚）合計</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label"><span>配布回数</span></div>
          <div class="kpi-value font-mono">${metrics.distributionCount.toLocaleString()}<span class="kpi-unit">回</span></div>
          <div class="kpi-subnote">0枚記録を除く実行回数</div>
        </div>
        ${primaryFourthCardHtml}
      </div>
      ${subMetricsStripHtml}
    </section>

    <div class="sections-container">
      <div class="section-wrap" data-report-section="personal-ranking">
        <div class="section-head">
          <div class="section-head-left">
            <span class="section-num font-mono">01</span>
            <span class="section-title-text">個人ランキング</span>
            <span class="section-note">正の配布実績のみ集計</span>
          </div>
          <span class="section-count font-mono">${rankingList.length} 名</span>
        </div>
        <table class="report-table">
          <colgroup>
            <col style="width: 6%;">
            <col style="width: 9%;">
            <col style="width: 20%;">
            <col style="width: 28%;">
            <col style="width: 10%;">
            <col style="width: 11%;">
            <col style="width: 8%;">
            <col style="width: 8%;">
          </colgroup>
          <thead>
            <tr>
              <th class="col-left">順位</th>
              <th class="col-left">スタッフID</th>
              <th class="col-left">氏名</th>
              <th class="col-right">累計配布枚数</th>
              <th class="col-right">配布回数</th>
              <th class="col-right">実績エリア</th>
              <th class="col-center">GPS</th>
              <th class="col-center">写真</th>
            </tr>
          </thead>
          <tbody>${rankingRowsHtml}</tbody>
        </table>
      </div>

      <div class="section-wrap" data-report-section="area-ranking">
        <div class="section-head">
          <div class="section-head-left">
            <span class="section-num font-mono">02</span>
            <span class="section-title-text">エリアランキング</span>
            <span class="section-note">正の配布実績のみ集計</span>
          </div>
          <span class="section-count font-mono">${areaRankingList.length} エリア</span>
        </div>
        <table class="report-table">
          <colgroup>
            <col style="width: 15%;">
            <col style="width: 20%;">
            <col style="width: 49%;">
            <col style="width: 16%;">
          </colgroup>
          <thead>
            <tr>
              <th class="col-left">順位</th>
              <th class="col-left">エリア名</th>
              <th class="col-right">累計配布枚数</th>
              <th class="col-right">配布回数</th>
            </tr>
          </thead>
          <tbody>${areaRankingRowsHtml}</tbody>
        </table>
      </div>

      <div class="section-wrap" data-report-section="roster">
        <div class="section-head">
          <div class="section-head-left">
            <span class="section-num font-mono">03</span>
            <span class="section-title-text">登録者一覧</span>
          </div>
          <span class="section-count font-mono">${rosterCountBadge}</span>
        </div>
        <table class="report-table">
          <colgroup>
            <col style="width: 15%;">
            <col style="width: 20%;">
            <col style="width: 32.5%;">
            <col style="width: 32.5%;">
          </colgroup>
          <thead>
            <tr>
              <th class="col-left">スタッフID</th>
              <th class="col-left">氏名</th>
              <th class="col-right">保有枚数</th>
              <th class="col-right">累計配布枚数</th>
            </tr>
          </thead>
          <tbody>${rosterRowsHtml}</tbody>
        </table>
      </div>

      <div class="section-wrap" data-report-section="stocks">
        <div class="section-head">
          <div class="section-head-left">
            <span class="section-num font-mono">04</span>
            <span class="section-title-text">保有チラシ</span>
          </div>
          <span class="section-count font-mono">${stocksCountBadge}</span>
        </div>
        <table class="report-table">
          <colgroup>
            <col style="width: 15%;">
            <col style="width: 20%;">
            <col style="width: 35%;">
            <col style="width: 14%;">
            <col style="width: 16%;">
          </colgroup>
          <thead>
            <tr>
              <th class="col-left">スタッフID</th>
              <th class="col-left">氏名</th>
              <th class="col-right">保有枚数</th>
              <th class="col-center">受渡要請</th>
              <th class="col-right">最終更新</th>
            </tr>
          </thead>
          <tbody>${stocksRowsHtml}</tbody>
        </table>
      </div>

      <div class="section-wrap" data-report-section="records">
        <div class="section-head">
          <div class="section-head-left">
            <span class="section-num font-mono">05</span>
            <span class="section-title-text">配布実績明細</span>
            <span class="section-note">${recordsSubNote}</span>
          </div>
          <span class="section-count font-mono">全 ${allRecordsList.length.toLocaleString()} 件</span>
        </div>
        <table class="report-table">
          <colgroup>
            <col style="width: 15%;">
            <col style="width: 20%;">
            <col style="width: 14%;">
            <col style="width: 15%;">
            <col style="width: 11%;">
            <col style="width: 25%;">
          </colgroup>
          <thead>
            <tr>
              <th class="col-left">配布日時</th>
              <th class="col-left">配布地域</th>
              <th class="col-right">配布枚数</th>
              <th class="col-left">担当スタッフ</th>
              <th class="col-center">現場記録</th>
              <th class="col-left">引き継ぎメモ</th>
            </tr>
          </thead>
          <tbody>${liveRecordsRowsHtml}</tbody>
        </table>
      </div>
    </div>

    <footer class="report-footer">
      <div class="brand font-mono">POSTING MAP</div>
      <div>${footerSummary}</div>
    </footer>
  </div>
</body>
</html>`;
}

function setExportControlsDisabled(disabled) {
  if (typeof document === 'undefined' || typeof document.getElementById !== 'function') return;
  ['btn-export-records-pdf', 'btn-export-records-csv', 'records-export-month-select'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.disabled = Boolean(disabled);
  });
}

function cleanupActivePrintIframe() {
  if (_activePrintIframe) {
    if (_activePrintIframe.parentNode) {
      _activePrintIframe.parentNode.removeChild(_activePrintIframe);
    }
    _activePrintIframe = null;
  }
}

async function downloadRecordsReportPdf(targetMonthOverride) {
  if (typeof DashboardState === 'undefined') {
    alert('ダッシュボードの状態を読み込めませんでした。');
    return;
  }
  if (_isExportingReport) return;

  _isExportingReport = true;
  setExportControlsDisabled(true);

  let exportState;
  try {
    const fetchOpts = targetMonthOverride !== undefined ? { targetMonth: targetMonthOverride } : {};
    exportState = await fetchCompleteExportSnapshot(DashboardState, undefined, fetchOpts);
  } catch (err) {
    _isExportingReport = false;
    setExportControlsDisabled(false);
    alert(`帳票出力を中断しました: ${err && err.message ? err.message : 'データ整合性エラー'}\n画面を再同期してから再度お試しください。`);
    return;
  }

  let releasedLock = false;
  const releaseExportLock = () => {
    if (releasedLock) return;
    releasedLock = true;
    _isExportingReport = false;
    setExportControlsDisabled(false);
  };

  try {
    cleanupActivePrintIframe();

    const html = generateRecordsReportPdfHtml(exportState);
    const iframe = document.createElement('iframe');
    iframe.style.position = 'fixed';
    iframe.style.right = '0';
    iframe.style.bottom = '0';
    iframe.style.width = '0';
    iframe.style.height = '0';
    iframe.style.border = '0';
    _activePrintIframe = iframe;

    let cleaned = false;
    const cleanupIframe = () => {
      if (cleaned) return;
      cleaned = true;
      if (iframe.parentNode) {
        iframe.parentNode.removeChild(iframe);
      }
      if (_activePrintIframe === iframe) {
        _activePrintIframe = null;
      }
      releaseExportLock();
    };

    let printed = false;
    const invokePrint = (win) => {
      try {
        win.print();
      } catch (e) {
        cleanupIframe();
        return;
      }
      // 印刷ダイアログ完了後にボタン再操作を可能化（iframe破棄はonafterprintで実施）
      releaseExportLock();
    };

    const triggerPrint = () => {
      if (printed) return;
      printed = true;
      try {
        const win = iframe.contentWindow;
        if (!win) {
          cleanupIframe();
          return;
        }
        win.onafterprint = cleanupIframe;
        if (typeof win.addEventListener === 'function') {
          win.addEventListener('afterprint', cleanupIframe, { once: true });
        }
        if (typeof win.matchMedia === 'function') {
          try {
            const mql = win.matchMedia('print');
            let enteredPrint = false;
            const onPrintMediaChange = (e) => {
              if (e && e.matches) {
                enteredPrint = true;
              } else if (enteredPrint) {
                cleanupIframe();
              }
            };
            if (typeof mql.addEventListener === 'function') {
              mql.addEventListener('change', onPrintMediaChange);
            } else if (typeof mql.addListener === 'function') {
              mql.addListener(onPrintMediaChange);
            }
          } catch (_) {}
        }
        if (typeof win.focus === 'function') win.focus();
        const fontsReady = win.document && win.document.fonts && win.document.fonts.ready;
        if (fontsReady && typeof fontsReady.then === 'function') {
          fontsReady.then(() => {
            invokePrint(win);
          }).catch(() => {
            invokePrint(win);
          });
        } else {
          invokePrint(win);
        }
      } catch (e) {
        cleanupIframe();
      }
    };

    iframe.onload = triggerPrint;
    document.body.appendChild(iframe);

    const doc = iframe.contentWindow.document;
    doc.open();
    doc.write(html);
    doc.close();
  } catch (err) {
    cleanupActivePrintIframe();
    releaseExportLock();
    alert(`帳票出力を中断しました: ${err && err.message ? err.message : '印刷準備エラー'}`);
  }
}

const CSV_EXPORT_HEADERS = [
  '配布日時',
  'エリアID',
  '市区町村',
  '町域',
  '配布枚数',
  'スタッフID',
  'スタッフ名',
  'GPS',
  '写真'
];

function formatCsvField(val) {
  if (val === null || val === undefined) return '""';
  let str = String(val);
  if (/^[\s\u0000-\u001F\u007F-\u009F\uFEFF]*(?:[=+\-@]|[\u0000-\u001F\u007F-\u009F])/.test(str)) {
    str = `'${str}`;
  }
  return `"${str.replace(/"/g, '""')}"`;
}

function formatCsvNumber(val) {
  if (typeof val === 'number' && Number.isFinite(val)) {
    return String(val);
  }
  if (val === null || val === undefined || val === '') {
    return '';
  }
  return formatCsvField(val);
}

function formatJstEpochToIsoDateTime(epochMs) {
  const jst = new Date(epochMs + 9 * 60 * 60 * 1000);
  const yyyy = String(jst.getUTCFullYear()).padStart(4, '0');
  const mm = String(jst.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(jst.getUTCDate()).padStart(2, '0');
  const hh = String(jst.getUTCHours()).padStart(2, '0');
  const mi = String(jst.getUTCMinutes()).padStart(2, '0');
  const ss = String(jst.getUTCSeconds()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd} ${hh}:${mi}:${ss}`;
}

function formatCsvRecordDateTime(rec) {
  if (!rec || typeof rec !== 'object') return '';
  const candidates = [rec.occurredAt, rec.timestamp];
  for (const raw of candidates) {
    if (raw === undefined || raw === null || raw === '') continue;
    if (typeof raw === 'number') {
      if (Number.isFinite(raw) && raw > 0) {
        return formatJstEpochToIsoDateTime(raw);
      }
      continue;
    }
    const rawStr = String(raw).trim();
    if (!rawStr) continue;
    if (/(?:[zZ]|[+-]\d{2}:?\d{2})$/.test(rawStr)) {
      const ms = Date.parse(rawStr);
      if (Number.isFinite(ms)) {
        return formatJstEpochToIsoDateTime(ms);
      }
    }
    const fullMatch = rawStr.match(/^(\d{4})[\/-](\d{1,2})[\/-](\d{1,2})[ T](\d{1,2}):(\d{2})(?::(\d{2}))?/);
    if (fullMatch) {
      const yyyy = fullMatch[1];
      const mm = fullMatch[2].padStart(2, '0');
      const dd = fullMatch[3].padStart(2, '0');
      const hh = fullMatch[4].padStart(2, '0');
      const mi = fullMatch[5].padStart(2, '0');
      const ss = (fullMatch[6] || '00').padStart(2, '0');
      return `${yyyy}-${mm}-${dd} ${hh}:${mi}:${ss}`;
    }
    return rawStr;
  }
  if (rec.time) return String(rec.time).trim();
  return '';
}

function generateRecordsCsv(state) {
  const s = state || {};
  const isMonthly = s.exportMode === 'monthly' && Boolean(s.targetMonth);
  const allRecordsList = Array.isArray(s.distributionRecords) && (s.distributionRecords.length > 0 || isMonthly)
    ? s.distributionRecords
    : (s.liveRecords || []);
  const positiveRecordsList = allRecordsList.filter(rec => isPositiveRecord(rec) && getRecordQty(rec) > 0);

  const lines = [CSV_EXPORT_HEADERS.map(formatCsvField).join(',')];

  positiveRecordsList.forEach(rec => {
    const formattedDateTime = formatCsvRecordDateTime(rec);
    const rawRowId = rec && rec.rowId !== undefined && rec.rowId !== null && String(rec.rowId).trim() !== ''
      ? Number(rec.rowId)
      : null;
    const areaIdCell = (typeof rawRowId === 'number' && Number.isFinite(rawRowId) && rawRowId >= 1)
      ? formatCsvNumber(rawRowId)
      : '';
    const cityName = rec && rec.cityName !== undefined && rec.cityName !== null ? String(rec.cityName) : '';
    const townName = rec && rec.townName !== undefined && rec.townName !== null ? String(rec.townName) : '';
    const qtyCell = formatCsvNumber(getRecordQty(rec));
    const staffId = rec && rec.staffId !== undefined && rec.staffId !== null ? String(rec.staffId) : '';
    const staffName = rec && rec.staffName !== undefined && rec.staffName !== null ? String(rec.staffName) : '';
    const gpsLabel = rec && (rec.gpsStatus === 'OK' || rec.hasGps) ? 'OK' : 'NO';
    const photoLabel = rec && (rec.photoStatus === 'OK' || rec.hasPhoto) ? 'OK' : 'NO';

    lines.push([
      formatCsvField(formattedDateTime),
      areaIdCell,
      formatCsvField(cityName),
      formatCsvField(townName),
      qtyCell,
      formatCsvField(staffId),
      formatCsvField(staffName),
      formatCsvField(gpsLabel),
      formatCsvField(photoLabel)
    ].join(','));
  });

  return '\uFEFF' + lines.join('\r\n');
}

function buildExportCsvFileName(exportState, nowDate = new Date()) {
  const yyyy = nowDate.getFullYear();
  const mm = String(nowDate.getMonth() + 1).padStart(2, '0');
  const dd = String(nowDate.getDate()).padStart(2, '0');
  const hh = String(nowDate.getHours()).padStart(2, '0');
  const min = String(nowDate.getMinutes()).padStart(2, '0');
  const branchLabel = (exportState.summary?.districtName || '支部').trim();
  const targetMonth = exportState.exportMode === 'monthly' && exportState.targetMonth
    ? String(exportState.targetMonth)
    : null;
  return targetMonth
    ? `${branchLabel}_配布実績_${targetMonth}_${yyyy}${mm}${dd}_${hh}${min}.csv`
    : `${branchLabel}_配布実績_${yyyy}${mm}${dd}_${hh}${min}.csv`;
}

async function downloadRecordsCsv(targetMonthOverride) {
  if (typeof DashboardState === 'undefined') {
    alert('ダッシュボードの状態を読み込めませんでした。');
    return;
  }
  if (_isExportingReport) return;

  _isExportingReport = true;
  setExportControlsDisabled(true);

  try {
    let exportState;
    try {
      const fetchOpts = targetMonthOverride !== undefined ? { targetMonth: targetMonthOverride } : {};
      exportState = await fetchCompleteExportSnapshot(DashboardState, undefined, fetchOpts);
    } catch (err) {
      alert(`CSV出力を中断しました: ${err && err.message ? err.message : 'データ整合性エラー'}\n画面を再同期してから再度お試しください。`);
      return;
    }

    const csvContent = generateRecordsCsv(exportState);
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const fileName = buildExportCsvFileName(exportState, new Date());

    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.setAttribute('href', url);
    link.setAttribute('download', fileName);
    link.style.visibility = 'hidden';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  } finally {
    _isExportingReport = false;
    setExportControlsDisabled(false);
  }
}

window.fetchCompleteExportSnapshot = fetchCompleteExportSnapshot;
window.generateRecordsReportPdfHtml = generateRecordsReportPdfHtml;
window.downloadRecordsReportPdf = downloadRecordsReportPdf;
window.formatCsvField = formatCsvField;
window.generateRecordsCsv = generateRecordsCsv;
window.buildExportCsvFileName = buildExportCsvFileName;
window.downloadRecordsCsv = downloadRecordsCsv;
