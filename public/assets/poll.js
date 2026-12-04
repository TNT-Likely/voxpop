(() => {
  'use strict';
  const { T, text, esc, href, info } = window.VoxUI;
  let data = VoxUI.data('vp-data'),
    form,
    refreshTimer,
    version = 0,
    refreshId = 0,
    switchingLanguage = false;
  const values = Object.create(null),
    formState = {};
  const draftKey = 'voxpop:ballot:v1:' + data.id;
  let draftAvailable = !data.preview, draftRestored = false;
  let auto = false;
  try {
    auto = localStorage.getItem('vp_ar') === '1';
  } catch {}

  function saveDraft() {
    draftRestored = false;
    if (!draftAvailable) return false;
    try {
      if (Object.values(values).some((value) => value?.length > 0)) {
        sessionStorage.setItem(draftKey, JSON.stringify(values));
      } else {
        sessionStorage.removeItem(draftKey);
      }
    } catch {
      draftAvailable = false;
    }
    return draftAvailable;
  }
  function restoreDraft() {
    if (!draftAvailable || data.receipt || data.closed) return;
    let saved;
    try {
      saved = sessionStorage.getItem(draftKey);
    } catch {
      draftAvailable = false;
      return;
    }
    try {
      const previous = JSON.parse(saved);
      if (!previous || typeof previous !== 'object') return;
      for (const question of data.questions) {
        const value = previous[question.id];
        if (question.type === 'text' && typeof value === 'string' && value) {
          values[question.id] = value.slice(0, question.maxLen);
        } else if (question.type === 'multi' && Array.isArray(value)) {
          const ids = new Set(question.options.map((option) => option.id));
          const selected = [...new Set(value.filter((id) => ids.has(id)))].slice(0, question.maxChoices);
          if (selected.length) values[question.id] = selected;
        } else if (question.options.some((option) => option.id === value)) {
          values[question.id] = value;
        }
      }
      draftRestored = Object.keys(values).length > 0;
    } catch {
      clearDraft();
    }
  }
  function clearDraft() {
    if (data.preview) return;
    for (const id of Object.keys(values)) delete values[id];
    formState.invalid?.clear();
    delete formState.feedback;
    draftRestored = false;
    try {
      sessionStorage.removeItem(draftKey);
    } catch {
      draftAvailable = false;
    }
  }

  function notifyHost(type) {
    if (data.preview) return;
    try {
      const msg = JSON.stringify({
        type,
        pollId: data.id,
        receipt: typeof data.receipt === 'string' ? data.receipt : '',
      });
      if (window.BeePollBridge && typeof window.BeePollBridge.postMessage === 'function') {
        window.BeePollBridge.postMessage(msg);
      } else if (window.webkit?.messageHandlers?.BeePollBridge?.postMessage) {
        window.webkit.messageHandlers.BeePollBridge.postMessage(msg);
      }
    } catch {}
  }

  function rememberReceipt(receipt) {
    data.receipt = receipt;
    clearDraft();
    notifyHost('submitted');
    if (data.preview || data.dedup === 'open') return;
    try {
      localStorage.setItem('vp_voted_' + data.id, typeof receipt === 'string' ? receipt : '1');
    } catch {}
  }
  function restoreReceipt() {
    if (data.preview || data.dedup === 'open') return;
    if (data.receipt) {
      rememberReceipt(data.receipt);
      return;
    }
    try {
      const previous = localStorage.getItem('vp_voted_' + data.id);
      if (previous) data.receipt = previous === '1' ? true : previous;
    } catch {}
  }
  function rows(options, depth = 0) {
    return options
      .map(
        (option) =>
          `<div class="result-row" style="--indent:${depth}"><div><span>${esc(option.label)}</span><small>${option.count} · <b>${option.percent}%</b></small></div><div class="track"><i style="width:${option.percent}%"></i></div></div>${rows(option.children, depth + 1)}`
      )
      .join('');
  }
  function dimension(key, value) {
    if (value === 'unknown') return T('unknown');
    if (key === 'device')
      return (
        { desktop: text('电脑', 'Desktop'), tablet: text('平板', 'Tablet'), mobile: text('手机', 'Mobile') }[
          value
        ] || value
      );
    if (key === 'lang') return { zh: text('中文', 'Chinese'), en: text('英文', 'English') }[value] || value;
    if (key === 'country') {
      try {
        return new Intl.DisplayNames([document.documentElement.lang], { type: 'region' }).of(value) || value;
      } catch {}
    }
    return value === 'Other' ? text('其他', 'Other') : value;
  }
  function resultsHTML(results) {
    const responseCount = (n, written = false) =>
      n === 1 && document.documentElement.lang === 'en'
        ? written
          ? '1 written response'
          : '1 response'
        : T(written ? 'supplementCount' : 'totalResponses', { n });
    const groups = Object.entries(results.breakdown).map(
      ([key, group]) =>
        `<div><h3>${T(key)}</h3><dl class="breakdown-list">${Object.entries(group)
          .map(([name, n]) => `<div><dt>${esc(dimension(key, name))}</dt><dd>${n}</dd></div>`)
          .join('')}</dl></div>`
    );
    return `<div class="section-head"><h2>${text('投票结果', 'Poll results')}</h2><span class="hint">${responseCount(results.total)}</span></div>
      <div class="actions result-tools"><button type="button" class="btn small" data-refresh>${text('刷新', 'Refresh')}</button><label class="checkline"><input type="checkbox" data-auto${auto ? ' checked' : ''}>${T('autoRefresh')}</label><output class="feedback" aria-live="polite"></output></div>
      ${results.questions.map((q, i) => `<section class="panel"><div class="q-meta">${String(i + 1).padStart(2, '0')} / ${VoxForm.kind(q.type)}</div><h3>${esc(q.title)}</h3><p class="hint">${responseCount(q.answerCount, q.type === 'text')}${q.type === 'multi' ? ' · ' + text('各项按本题答卷数计算', 'Share of respondents choosing each option') : ''}</p>${rows(q.options || [])}</section>`).join('')}
      ${results.total ? `<details class="panel"><summary>${T('composition')}</summary><div class="reg-grid">${groups.join('')}</div></details>` : `<p class="empty">${T('noResponses')}</p>`}`;
  }
  async function refresh(manual) {
    const current = version,
      request = ++refreshId;
    try {
      const response = await fetch(href('/api/polls/' + data.id + '/results'), { cache: 'no-store' });
      if (!response.ok) throw Error();
      const result = await response.json();
      if (current !== version || request !== refreshId) return;
      // An edge cache may still contain the count from before this response was submitted.
      if (
        result.total >= (data.results?.total || 0) &&
        JSON.stringify(result) !== JSON.stringify(data.results)
      ) {
        data.results = result;
        const section = document.getElementById('poll-results');
        if (section) {
          const detailsOpen = section.querySelector('details')?.open;
          const focused = section.contains(document.activeElement) && document.activeElement;
          section.innerHTML = resultsHTML(result);
          if (detailsOpen && section.querySelector('details')) section.querySelector('details').open = true;
          if (focused?.matches?.('[data-refresh], [data-auto], summary'))
            section
              .querySelector(
                focused.matches('[data-refresh]')
                  ? '[data-refresh]'
                  : focused.matches('[data-auto]')
                    ? '[data-auto]'
                    : 'summary'
              )
              ?.focus({ preventScroll: true });
        } else render();
      }
      if (manual) info(text('结果已刷新', 'Results refreshed'));
    } catch {
      if (manual && current === version) info(T('networkError'));
    }
  }
  function failure(code = 'networkError') {
    return Object.assign(new Error(T(code)), { code });
  }
  async function submit(answers, token) {
    if (data.preview)
      return () =>
        text('试填通过，这次预览不会计入答卷。', 'Test passed. This preview does not count as a response.');
    const current = ++version;
    let response, reply;
    try {
      response = await fetch(href('/api/polls/' + data.id + '/respond'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          answers,
          lang: data.locale,
          dims: VoxUI.detectDims(),
          source: VoxUI.appSource(data.extraKeys),
          turnstileToken: token,
          sessionId: VoxUI.sessionId(),
        }),
      });
      reply = await response.json();
    } catch {
      throw failure();
    }
    if (reply.error === 'poll_closed') {
      clearDraft();
      location.reload();
      return;
    }
    if (response.status === 409 && reply.error === 'already_responded') {
      rememberReceipt(reply.receipt || true);
      // If the first response was lost in transit, recover its receipt and private results from the server.
      if (!reply.receipt || (data.policy === 'after_vote' && !data.results)) {
        try {
          const page = await fetch(location.href, { cache: 'no-store' });
          if (page.ok && current === version) {
            const recovered = VoxUI.data(
              'vp-data',
              new DOMParser().parseFromString(await page.text(), 'text/html')
            );
            if (recovered?.id === data.id) {
              if (recovered.receipt) rememberReceipt(recovered.receipt);
              data.results = recovered.results;
              data.closed = recovered.closed;
            }
          }
        } catch {
          /* The server already confirmed the response. */
        }
      }
    } else {
      if (!response.ok || !reply.ok) throw failure(reply.error);
      rememberReceipt(reply.receipt || true);
      data.results = reply.results;
    }
    render(true);
  }
  function receiptHTML(hasResults) {
    const checkSvg =
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
    const clockSvg =
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7.5v4.8l3.2 1.8"/></svg>';
    const copySvg =
      '<svg class="copy-ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>';
    const voted = !!data.receipt;
    const icon = voted ? checkSvg : clockSvg;
    const receiptId = typeof data.receipt === 'string' ? data.receipt : '';
    const chip = receiptId
      ? `<button type="button" class="receipt-chip" data-copy-receipt="${esc(receiptId)}" title="${esc(receiptId)}" aria-label="${esc(text('复制完整回执编号', 'Copy full receipt ID'))}"><span class="receipt-chip-label">${text('回执', 'ID')}</span><code>#${esc(receiptId.slice(0, 8))}</code>${copySvg}</button>`
      : '';
    if (hasResults) {
      const heading = voted ? text('你的答卷已收录', 'Your response is in') : T('statusClosed');
      const sub = voted ? text('以下为当前实时汇总结果', 'Live aggregate results below') : T('closedBanner');
      return `<section class="panel receipt-strip ${voted ? 'is-voted' : 'is-closed'}"><span class="receipt-badge sm" aria-hidden="true">${icon}</span><div class="receipt-copy"><h2 tabindex="-1">${heading}</h2><p>${sub}</p></div>${chip}</section>`;
    }
    const heading = voted ? text('感谢参与，答卷已收录', 'Thanks for participating') : T('statusClosed');
    const sub = voted
      ? data.policy === 'after_close'
        ? text('投票结果将在截止后统一公开，感谢你的宝贵反馈。', 'Results will be published after the poll closes. Thank you for your feedback.')
        : text('你的反馈已匿名保存，将用于后续产品改进。', 'Your response has been saved anonymously to help improve the product.')
      : T('closedBanner');
    return `<section class="panel receipt-hero ${voted ? 'is-voted' : 'is-closed'}"><div class="receipt-badge" aria-hidden="true">${icon}</div><h2 tabindex="-1">${heading}</h2><p class="receipt-desc">${sub}</p>${chip ? `<div class="receipt-foot">${chip}</div>` : ''}</section>`;
  }
  function render(focusReceipt = false) {
    form?.dispose();
    form = null;
    clearInterval(refreshTimer);
    const root = document.getElementById('vp-root'),
      locked = !!data.receipt || data.closed;
    let html = '';
    if (locked) clearDraft();
    if (locked) html += receiptHTML(!!data.results);
    if (!locked && data.view !== 'results') html += '<div id="poll-form"></div>';
    if (data.results) html += '<section id="poll-results">' + resultsHTML(data.results) + '</section>';
    else if (!locked && data.view === 'results')
      html += `<p class="notice">${data.policy === 'after_close' ? T('resultsHiddenNotice') : text('提交答卷后即可查看结果。', 'Submit your response to see the results.')}</p>`;
    if (!locked && data.view === 'results')
      html += `<a class="btn" href="${esc(href('/p/' + data.id))}">${text('打开问卷', 'Open poll')}</a>`;
    root.innerHTML = html + '<output class="feedback" aria-live="polite"></output>';
    const host = root.querySelector('#poll-form');
    if (host)
      form = VoxForm.mount(host, data.questions, values, {
        label: data.preview ? text('检查试填', 'Check test answers') : text('提交答卷', 'Submit response'),
        siteKey: data.siteKey,
        onSubmit: submit,
        preview: data.preview,
        state: formState,
        draft: data.preview ? undefined : {
          available: draftAvailable,
          restored: draftRestored,
          save: saveDraft,
          clear() {
            clearDraft();
            render();
            root.querySelector('.poll-form :is(input, select, textarea)')?.focus({ preventScroll: true });
            info(text('暂存答案已清除。', 'Draft answers cleared.'), root);
          },
        },
      });
    const resultLink = document.querySelector('[data-results-link]');
    if (resultLink) resultLink.hidden = !data.results;
    if (data.results)
      refreshTimer = setInterval(() => {
        if (auto && !document.hidden) refresh(false);
      }, 30000);
    if (focusReceipt) root.querySelector('.receipt-hero h2, .receipt-strip h2, .receipt h2')?.focus();
  }
  document.addEventListener('change', (event) => {
    if (!event.target.matches('[data-auto]')) return;
    auto = event.target.checked;
    try {
      localStorage.setItem('vp_ar', auto ? '1' : '0');
    } catch {}
  });
  document.addEventListener('click', async (event) => {
    const copyBtn = event.target.closest('[data-copy-receipt]');
    if (copyBtn) {
      const value = copyBtn.getAttribute('data-copy-receipt') || '';
      if (value) {
        try {
          if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(value);
          else {
            const ta = Object.assign(document.createElement('textarea'), { value, style: 'position:fixed;opacity:0' });
            document.body.appendChild(ta);
            ta.select();
            document.execCommand('copy');
            ta.remove();
          }
          const label = copyBtn.querySelector('.receipt-chip-label');
          if (label) {
            const prev = label.textContent;
            label.textContent = text('已复制', 'Copied');
            clearTimeout(copyBtn._t);
            copyBtn._t = setTimeout(() => {
              label.textContent = prev;
            }, 1800);
          }
          info(text('已复制完整回执编号', 'Full receipt ID copied'));
        } catch {}
      }
      return;
    }
    if (event.target.closest('[data-refresh]')) {
      refresh(true);
      return;
    }
    const link = event.target.closest('.vp-lang');
    if (!link || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    if (switchingLanguage || form?.busy()) return;
    const current = ++version;
    switchingLanguage = true;
    try {
      const response = await fetch(link.href, { cache: 'no-store' });
      if (!response.ok) throw Error();
      const doc = new DOMParser().parseFromString(await response.text(), 'text/html');
      const next = VoxUI.data('vp-data', doc);
      if (!next || current !== version || next.id !== data.id) return;
      form?.dispose();
      form = null;
      for (const id of ['header', 'view', 'footer', 'vp-locale']) {
        const node = doc.getElementById(id);
        if (node) document.getElementById(id)?.replaceWith(document.importNode(node, true));
      }
      data = next;
      document.documentElement.lang = doc.documentElement.lang;
      document.title = doc.title;
      history.replaceState(null, '', response.url);
      VoxUI.refreshLocale();
      restoreReceipt();
      render();
      document.querySelector('.vp-lang')?.focus({ preventScroll: true });
    } catch {
      if (current === version) info(T('networkError'));
    } finally {
      switchingLanguage = false;
    }
  });
  restoreReceipt();
  restoreDraft();
  render();
})();
