/**
 * POSTING MAP - Address Master Service (SSOT CSV Data Provider)
 * 責任: 住所マスター CSV (address_master.csv) の読込、パース、各種クエリ API 提供
 * ガバナンス: UI変更なし、既存GAS変更なし、スプレッドシート変更なし
 */
(function(global) {
  const DEFAULT_CSV_PATH = '../../data/address_master.csv';
  const HOUSING_SOURCE_NOTE = '国勢調査・住宅の建て方別一般世帯数／集合住宅比率＝共同住宅世帯数÷主世帯数';
  const HOUSING_HEADER_NAMES = ['detached_households', 'apartment_households', 'main_households'];
  const CANONICAL_INT_RE = /^(?:0|[1-9]\d*)$/;

  function parseNonNegativeInt(raw) {
    if (raw === null || raw === undefined) return null;
    if (typeof raw === 'number') {
      return Number.isSafeInteger(raw) && raw >= 0 ? raw : null;
    }
    const trimmed = String(raw).trim();
    if (!trimmed || !CANONICAL_INT_RE.test(trimmed)) return null;
    const num = Number(trimmed);
    return Number.isSafeInteger(num) && num >= 0 ? num : null;
  }

  function parseRfc4180Rows(csvText) {
    if (typeof csvText !== 'string') return [];
    const clean = csvText.replace(/^\uFEFF/, '');
    const rows = [];
    let currentRow = [];
    let currentField = '';
    let fieldStarted = false;
    let isQuoted = false;
    let quoteClosed = false;

    const pushField = () => {
      currentRow.push(currentField);
      currentField = '';
      fieldStarted = false;
      isQuoted = false;
      quoteClosed = false;
    };

    const pushRow = () => {
      pushField();
      if (!(currentRow.length === 1 && currentRow[0].trim() === '')) {
        rows.push(currentRow);
      }
      currentRow = [];
    };

    for (let i = 0; i < clean.length; i++) {
      const ch = clean[i];
      if (!fieldStarted) {
        if (ch === '"') {
          fieldStarted = true;
          isQuoted = true;
          quoteClosed = false;
        } else if (ch === ',') {
          pushField();
        } else if (ch === '\r') {
          if (clean[i + 1] === '\n') i++;
          pushRow();
        } else if (ch === '\n') {
          pushRow();
        } else {
          fieldStarted = true;
          isQuoted = false;
          currentField += ch;
        }
      } else if (isQuoted) {
        if (quoteClosed) {
          if (ch === ',') {
            pushField();
          } else if (ch === '\r') {
            if (clean[i + 1] === '\n') i++;
            pushRow();
          } else if (ch === '\n') {
            pushRow();
          } else {
            currentField += ch;
          }
        } else if (ch === '"') {
          if (clean[i + 1] === '"') {
            currentField += '"';
            i++;
          } else {
            quoteClosed = true;
          }
        } else {
          currentField += ch;
        }
      } else if (ch === ',') {
        pushField();
      } else if (ch === '\r') {
        if (clean[i + 1] === '\n') i++;
        pushRow();
      } else if (ch === '\n') {
        pushRow();
      } else {
        currentField += ch;
      }
    }

    if (fieldStarted || currentField.length > 0 || currentRow.length > 0) {
      pushRow();
    }
    return rows;
  }

  class AddressMasterService {
    constructor() {
      this.cache = null;
    }

    static getInstance() {
      if (!AddressMasterService.instance) {
        AddressMasterService.instance = new AddressMasterService();
      }
      return AddressMasterService.instance;
    }

    static normalizeHousingStats(detachedRaw, apartmentRaw, mainRaw) {
      const detached = parseNonNegativeInt(detachedRaw);
      const apartment = parseNonNegativeInt(apartmentRaw);
      const main = parseNonNegativeInt(mainRaw);
      if (detached === null || apartment === null || main === null) {
        return { detachedHouseholds: null, apartmentHouseholds: null, mainHouseholds: null };
      }
      if (detached + apartment > main) {
        return { detachedHouseholds: null, apartmentHouseholds: null, mainHouseholds: null };
      }
      return {
        detachedHouseholds: detached,
        apartmentHouseholds: apartment,
        mainHouseholds: main
      };
    }

    static computeHousingComposition(record) {
      const src = record && typeof record === 'object' ? record : {};
      const norm = AddressMasterService.normalizeHousingStats(
        src.detached_households !== undefined ? src.detached_households : src.detachedHouseholds,
        src.apartment_households !== undefined ? src.apartment_households : src.apartmentHouseholds,
        src.main_households !== undefined ? src.main_households : src.mainHouseholds
      );
      const hasHousingStats =
        norm.detachedHouseholds !== null &&
        norm.apartmentHouseholds !== null &&
        norm.mainHouseholds !== null;

      let ratioPercent = null;
      if (hasHousingStats && norm.mainHouseholds > 0) {
        ratioPercent = Math.round((norm.apartmentHouseholds / norm.mainHouseholds) * 1000) / 10;
      }

      let ratioTier = 'none';
      if (ratioPercent !== null) {
        if (ratioPercent < 30) ratioTier = 'low';
        else if (ratioPercent < 60) ratioTier = 'mid';
        else ratioTier = 'high';
      }

      return {
        hasHousingStats,
        detachedHouseholds: norm.detachedHouseholds,
        apartmentHouseholds: norm.apartmentHouseholds,
        mainHouseholds: norm.mainHouseholds,
        detachedText: hasHousingStats ? norm.detachedHouseholds.toLocaleString() : '--',
        apartmentText: hasHousingStats ? norm.apartmentHouseholds.toLocaleString() : '--',
        ratioPercent,
        ratioText: ratioPercent !== null ? `${ratioPercent.toFixed(1)}%` : '--',
        ratioTier,
        sourceNote: HOUSING_SOURCE_NOTE
      };
    }

    /**
     * RFC 4180 準拠で CSV テキストを構造化オブジェクト配列にパースする (旧8列・新11列互換)
     */
    parseCsv(csvText) {
      const rows = parseRfc4180Rows(csvText);
      if (rows.length < 2) return [];

      const header = rows[0].map(h => h.trim());
      const headerIdx = new Map();
      header.forEach((col, idx) => {
        if (!headerIdx.has(col)) headerIdx.set(col, idx);
      });

      const hasAllHousingHeaders = HOUSING_HEADER_NAMES.every(col => headerIdx.has(col));
      const getColIndex = (name, fallbackIdx) => (headerIdx.has(name) ? headerIdx.get(name) : fallbackIdx);

      const iRowId = getColIndex('rowId', 0);
      const iCity = getColIndex('city_name', 1);
      const iTown = getColIndex('town_name', 2);
      const iLat = getColIndex('latitude', 3);
      const iLng = getColIndex('longitude', 4);
      const iHouseholds = getColIndex('households', 5);
      const iPopulation = getColIndex('population', 6);
      const iEStat = getColIndex('e_stat_code', 7);
      const iDet = hasAllHousingHeaders ? headerIdx.get('detached_households') : -1;
      const iApt = hasAllHousingHeaders ? headerIdx.get('apartment_households') : -1;
      const iMain = hasAllHousingHeaders ? headerIdx.get('main_households') : -1;

      const data = [];
      for (let i = 1; i < rows.length; i++) {
        const cols = rows[i].map(c => c.trim());
        if (cols.length < 5) continue;

        const householdsRaw = iHouseholds >= 0 ? cols[iHouseholds] : undefined;
        const populationRaw = iPopulation >= 0 ? cols[iPopulation] : undefined;
        const householdsNum = householdsRaw !== undefined && householdsRaw !== '' ? Number(householdsRaw) : null;
        const populationNum = populationRaw !== undefined && populationRaw !== '' ? Number(populationRaw) : null;

        const housing = hasAllHousingHeaders
          ? AddressMasterService.normalizeHousingStats(cols[iDet], cols[iApt], cols[iMain])
          : { detachedHouseholds: null, apartmentHouseholds: null, mainHouseholds: null };

        data.push({
          rowId: Number(cols[iRowId]),
          city_name: cols[iCity] || '',
          town_name: cols[iTown] || '',
          latitude: Number(cols[iLat]),
          longitude: Number(cols[iLng]),
          households: Number.isFinite(householdsNum) ? householdsNum : null,
          population: Number.isFinite(populationNum) ? populationNum : null,
          e_stat_code: (iEStat >= 0 ? cols[iEStat] : '') || null,
          detached_households: housing.detachedHouseholds,
          apartment_households: housing.apartmentHouseholds,
          main_households: housing.mainHouseholds
        });
      }
      return data;
    }

    /**
     * CSVデータを非同期取得してメモリに展開する
     */
    async loadMaster(csvUrl = DEFAULT_CSV_PATH) {
      if (this.cache) return this.cache;

      const res = await fetch(csvUrl);
      if (!res.ok) {
        throw new Error(`Failed to load CSV: ${res.status}`);
      }

      const text = await res.text();
      this.cache = this.parseCsv(text);

      return this.cache;
    }

    /**
     * 1. 全件のメモリキャッシュ配列をそのまま返す
     */
    async getAll(csvUrl = DEFAULT_CSV_PATH) {
      return await this.loadMaster(csvUrl);
    }

    /**
     * 2. CSVの出現順を保持して自治体一覧 (city_name) と total 件数を集計・抽出する
     */
    async getCities(csvUrl = DEFAULT_CSV_PATH) {
      const master = await this.loadMaster(csvUrl);
      const map = new Map();

      for (const item of master) {
        if (!item.city_name) continue;
        if (!map.has(item.city_name)) {
          map.set(item.city_name, {
            name: item.city_name,
            done: 0,
            total: 0
          });
        }
        map.get(item.city_name).total++;
      }

      return [...map.values()];
    }
  }

  AddressMasterService.instance = null;
  AddressMasterService.HOUSING_SOURCE_NOTE = HOUSING_SOURCE_NOTE;
  global.AddressMasterService = AddressMasterService;
  global.DEFAULT_CSV_PATH = DEFAULT_CSV_PATH;
})(typeof window !== 'undefined' ? window : globalThis);
