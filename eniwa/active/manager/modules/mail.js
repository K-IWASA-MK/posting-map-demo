function getMobilizationTemplates(districtName, liffUrl) {
  if (typeof districtName !== 'string' || !districtName.trim()) {
    throw new Error('[District SSOT Error] districtName is required and cannot be empty.');
  }
  if (typeof liffUrl !== 'string' || !liffUrl.trim()) {
    throw new Error('[LIFF SSOT Error] liffUrl is required and cannot be empty.');
  }

  const branchLabel = districtName.trim();
  const url = liffUrl.trim();

  return [
    {
      id: 0,
      iconId: "pm-smartphone",
      tabTitle: "① 導入紹介",
      role: "POSTING MAPの導入紹介",
      goalSummary: "このメールでお願いすること: 「まずは地図を開いて眺めてもらう」",
      targetState: "POSTING MAPをまだ利用していない党員向け",
      subject: `【${branchLabel}】ポスティングマップ導入のお知らせ`,
      body: `${branchLabel}の皆さん お疲れさまです

このたび ${branchLabel}では
ポスティング活動をより分かりやすく進めるため
『POSTING MAP』を導入しました

POSTING MAPでは
スマートフォンから配布エリアを確認したり
配布した場所を記録したりすることができます

まずは一度 地図を開いて
お住まいの地域を眺めてみてください

【POSTING MAP】
${url}

※ 新しいアプリのダウンロードや登録は不要です
  LINEからそのまま開いてご利用いただけます`
    },
    {
      id: 1,
      iconId: "pm-package",
      tabTitle: "② チラシ展開",
      role: "最初の100枚を取りに来てもらう",
      goalSummary: "このメールでお願いすること: 「100枚だけ取りに来てもらう」",
      targetState: "アプリ導入前後の党員向け",
      subject: `【${branchLabel}】チラシを用意しています`,
      body: `■ チラシを取りに来ませんか

${branchLabel}の皆さん
いつも活動にご協力いただきありがとうございます

ポスティング用のチラシを用意しています

お時間のあるときに
私のところへチラシを取りに来ませんか？

必要な枚数をお渡しします

チラシを受け取ったら
POSTING MAPに保有しているチラシの枚数を
登録してくださいね

どんどん活動を広げていきましょう

ご都合の良い日をメールでご連絡ください`
    }
  ];
}

function buildMailtoUrl(template) {
  if (!template || typeof template.subject !== 'string' || typeof template.body !== 'string') {
    return '';
  }
  const normalizedBody = template.body.replace(/\r?\n/g, '\r\n');
  return `mailto:?subject=${encodeURIComponent(template.subject)}&body=${encodeURIComponent(normalizedBody)}`;
}

let _lastMailRenderFp = null;

function bindMailDelegationOnce(container) {
  if (!container || typeof container.addEventListener !== 'function' || container.__pmMailDelegated) return;
  container.__pmMailDelegated = true;
  container.addEventListener('click', (e) => {
    const btn = e && e.target && typeof e.target.closest === 'function'
      ? e.target.closest('button[data-mail-action]')
      : null;
    if (!btn || (typeof container.contains === 'function' && !container.contains(btn))) return;
    const action = btn.dataset ? btn.dataset.mailAction : btn.getAttribute('data-mail-action');
    const rawIdx = btn.dataset ? btn.dataset.mailIndex : btn.getAttribute('data-mail-index');
    const idx = Number(rawIdx);
    if (!Number.isInteger(idx) || idx < 0) return;

    if (action === 'select-tab') {
      renderMainStageMail(idx);
    }
  });
}

function renderMainStageMail(tabIndex = 0) {
  DashboardState.selectedMailTabIndex = tabIndex;
  const container = document.getElementById('main-stage-mail-content');
  if (!container) return;
  bindMailDelegationOnce(container);

  const districtName = (DashboardState.summary && DashboardState.summary.districtName)
    || DashboardState.districtCode
    || getResolvedDistrictCode();
  const liffId = (typeof window !== 'undefined' && window.PMS_CLIENT_CONFIG && window.PMS_CLIENT_CONFIG.line && window.PMS_CLIENT_CONFIG.line.liffId);
  const isDemoMode = Boolean(typeof window !== 'undefined' && window.PMS_CLIENT_CONFIG && window.PMS_CLIENT_CONFIG.environment === 'demo');

  if (!districtName || typeof districtName !== 'string' || !districtName.trim()) {
    _lastMailRenderFp = null;
    container.innerHTML = `
      <div class="pm-empty-state flex-1">
        <div class="pm-empty-icon text-statusRed">
          <svg class="pm-icon pm-icon--lg" aria-hidden="true"><use href="../shared/ui/icons.svg#pm-alert"></use></svg>
        </div>
        <div class="font-bold text-statusRed text-sm">【地区設定エラー】地区名が取得できませんでした</div>
        <p class="text-xs text-textSub">アプリからの初期データ取得に失敗しています</p>
      </div>
    `;
    DashboardState.currentMailTemplates = [];
    return;
  }

  if ((!liffId || typeof liffId !== 'string' || !liffId.trim()) && !isDemoMode) {
    _lastMailRenderFp = null;
    container.innerHTML = `
      <div class="pm-empty-state flex-1">
        <div class="pm-empty-icon text-statusRed">
          <svg class="pm-icon pm-icon--lg" aria-hidden="true"><use href="../shared/ui/icons.svg#pm-alert"></use></svg>
        </div>
        <div class="font-bold text-statusRed text-sm">【LINE LIFF設定エラー】PMS_CLIENT_CONFIG.line.liffId が未設定です</div>
        <p class="text-xs text-textSub">config.js の line.liffId を確認してください</p>
      </div>
    `;
    DashboardState.currentMailTemplates = [];
    return;
  }

  const hasLiffId = Boolean(liffId && typeof liffId === 'string' && liffId.trim());
  const liffUrl = hasLiffId
    ? `https://liff.line.me/${liffId.trim()}`
    : `${window.location.origin}/demo-staff-app/`;

  let templates;
  try {
    templates = getMobilizationTemplates(districtName.trim(), liffUrl);
    DashboardState.currentMailTemplates = templates;
  } catch (err) {
    _lastMailRenderFp = null;
    container.innerHTML = `<div class="p-6 text-center text-statusRed font-bold">${escapeHtml(err.message)}</div>`;
    DashboardState.currentMailTemplates = [];
    return;
  }

  const validIndex = (tabIndex >= 0 && tabIndex < templates.length) ? tabIndex : 0;
  const mailFp = JSON.stringify([validIndex, districtName.trim(), liffUrl]);
  const hasExistingDom = typeof container.innerHTML === 'string' && container.innerHTML.trim().length > 0;
  if (hasExistingDom && _lastMailRenderFp === mailFp) {
    return;
  }
  _lastMailRenderFp = mailFp;

  const activeTpl = templates[validIndex];
  const mailtoHref = buildMailtoUrl(activeTpl);

  const tabsHtml = templates.map((t, idx) => {
    const isActive = idx === validIndex;
    return `
      <button type="button" role="tab" data-mail-action="select-tab" data-mail-index="${idx}" aria-selected="${isActive ? 'true' : 'false'}" class="pm-segmented-btn ${isActive ? 'is-active' : ''}">
        <svg class="pm-icon pm-icon--sm flex-shrink-0" aria-hidden="true"><use href="../shared/ui/icons.svg#${t.iconId}"></use></svg>
        <span>${t.tabTitle}</span>
      </button>
    `;
  }).join('');

  container.innerHTML = `
    <div class="flex flex-col h-auto lg:h-full gap-3 max-w-3xl mx-auto w-full overflow-visible lg:overflow-hidden">
      <!-- タブセレクター & メール作成アクション + 対象ガイド -->
      <div class="flex flex-col gap-2.5 flex-shrink-0">
        <div class="flex flex-col lg:flex-row lg:flex-wrap lg:items-center justify-between gap-2.5">
          <div class="pm-segmented w-full lg:w-auto lg:min-w-[260px]" role="tablist" aria-label="活動メールテンプレート切替">
            ${tabsHtml}
          </div>
          <a
            id="mail-compose-link"
            href="${escapeHtml(mailtoHref)}"
            data-mail-index="${validIndex}"
            class="pm-dash-action-btn w-full lg:w-auto min-h-[44px] lg:min-h-[40px] px-4 rounded-xl text-xs font-bold inline-flex items-center justify-center gap-1.5 flex-shrink-0 whitespace-nowrap cursor-pointer"
          >
            <svg class="pm-icon pm-icon--sm" aria-hidden="true"><use href="../shared/ui/icons.svg#pm-mail"></use></svg>
            <span>メールを作成</span>
          </a>
        </div>
        <div class="text-[11px] text-textSub flex items-start gap-1.5 min-w-0 leading-snug">
          <svg class="pm-icon pm-icon--sm text-brandLight flex-shrink-0 mt-0.5" aria-hidden="true"><use href="../shared/ui/icons.svg#pm-info"></use></svg>
          <span class="break-words min-w-0">${escapeHtml(activeTpl.targetState)}</span>
        </div>
      </div>

      <!-- 単層エディトリアルメールビュー（閲覧・文章選択契約不変） -->
      <div class="pm-mail-card pm-dash-entity-card flex-none h-auto lg:flex-1 flex flex-col lg:min-h-0 overflow-visible lg:overflow-hidden p-4 sm:p-5 gap-3">
        <!-- 件名行 -->
        <div class="pb-3 border-b border-white/10 flex-shrink-0 space-y-1 min-w-0">
          <div class="text-[10px] font-bold uppercase tracking-wider text-textSub">件名</div>
          <div class="text-sm sm:text-base font-bold text-white select-all break-words leading-snug">${escapeHtml(activeTpl.subject)}</div>
        </div>

        <!-- 本文ヘッダー -->
        <div class="pm-mail-body-header flex-shrink-0 min-w-0">
          <div class="text-[10px] font-bold uppercase tracking-wider text-textSub">本文</div>
          <div class="text-[11px] text-textSub/80 break-words leading-snug mt-0.5">${escapeHtml(activeTpl.goalSummary)}</div>
        </div>

        <pre id="mail-body-content" class="flex-none h-auto lg:flex-1 lg:min-h-0 p-3.5 sm:p-4 rounded-xl bg-appBg/75 border border-white/[0.06] text-[13px] sm:text-sm text-textMain font-sans leading-[1.85] whitespace-pre-wrap break-words select-all overflow-visible lg:overflow-y-auto">${escapeHtml(activeTpl.body)}</pre>
      </div>
    </div>
  `;
}
