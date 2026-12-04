(() => {
  'use strict';
  const config = VoxUI.data('editor-data'),
    root = document.getElementById('editor');
  if (!config || !root) return;
  const { text: t, T, esc, href, verification } = VoxUI;
  const admin = !!config.registry,
    endpoint = document.body.dataset.createEndpoint;
  const key = 'voxpop:creator:v1:' + (admin ? 'workspace' : 'public');
  const uid = () => crypto.randomUUID();
  const pair = (zh = '', en = '') => ({ zh, en });
  const option = (zh = '', en = '', parentId = '') => ({
    id: uid(),
    label: pair(zh, en),
    parentId
  });
  const makeQuestion = (type = 'single', zh = '', en = '', labels = []) => ({
    id: uid(),
    type,
    title: pair(zh, en),
    required: true,
    maxChoices: 2,
    maxLen: 200,
    options: type === 'text' ? [] : (labels.length ? labels : [[], []]).map((o) => option(...o))
  });
  const templates = () => [
    ['blank', t('空白问卷', 'Blank poll')],
    ['feature', t('功能票选', 'Feature vote')],
    ['release', t('版本反馈', 'Release feedback')],
    ['event', t('活动偏好', 'Event preferences')]
  ];
  function fresh(template = 'blank') {
    const draft = {
      template,
      title: pair(),
      description: pair(),
      questions: [makeQuestion()],
      policy: 'after_vote',
      close: '',
      accent: '#f8c91c',
      listed: admin,
      apps: [],
      channels: [],
      keys: '',
      editLang: 'zh',
      dirty: false,
      requestId: uid()
    };
    if (template === 'feature') {
      draft.title = pair('下一版，先做什么？', 'What should we build next?');
      draft.questions = [
        makeQuestion('single', '你最希望优先改进什么？', 'What should we improve first?', [
          ['录入体验', 'Data entry'],
          ['结果报表', 'Reports'],
          ['跨设备同步', 'Device sync']
        ])
      ];
    }
    if (template === 'release') {
      draft.title = pair('新版本体验反馈', 'Release feedback');
      const note = makeQuestion('text', '还有哪些建议？', 'Any other suggestions?');
      note.required = false;
      draft.questions = [
        makeQuestion('single', '这次更新体验如何？', 'How was the update?', [
          ['很顺手', 'Smooth'],
          ['一般', 'Okay'],
          ['不太方便', 'Difficult']
        ]),
        note
      ];
    }
    if (template === 'event') {
      draft.title = pair('下次线下活动做什么？', 'What should we do at the next meetup?');
      draft.questions = [
        makeQuestion('multi', '选出你想参加的活动', 'Which activities interest you?', [
          ['城市漫步', 'City walk'],
          ['读书会', 'Book club'],
          ['桌游', 'Board games']
        ])
      ];
    }
    return draft;
  }
  let d,
    storageAvailable = true;
  try {
    d = JSON.parse(localStorage.getItem(key));
  } catch {
    storageAvailable = false;
  }
  if (!d || !Array.isArray(d.questions) || !d.questions.length) d = fresh();
  function store() {
    try {
      localStorage.setItem(key, JSON.stringify(d));
      return true;
    } catch {
      storageAvailable = false;
      const status = root.querySelector('[data-draft-status]');
      if (status) status.textContent = draftNote();
      return false;
    }
  }
  function draftNote() {
    return storageAvailable
      ? t('草稿保存在本机', 'Draft saved on this device')
      : t(
          '浏览器无法保存草稿，请在离开前发布。',
          'This browser cannot save your draft. Publish before leaving.'
        );
  }
  function changed() {
    d.dirty = true;
    d.requestId = uid();
    tested = {};
    store();
  }
  if (config.initial) {
    if (
      !d.dirty ||
      confirm(
        t(
          '用这份问卷的副本替换当前后台草稿？',
          'Replace the current workspace draft with a copy of this poll?'
        )
      )
    ) {
      d = { ...fresh(), ...config.initial, dirty: true };
      store();
    }
    const url = new URL(location.href);
    url.searchParams.delete('copy');
    history.replaceState(null, '', url);
    const langLink = document.querySelector('.vp-lang');
    if (langLink) {
      const dest = new URL(langLink.href);
      dest.searchParams.delete('copy');
      langLink.href = dest.href;
    }
  }
  const display = (x) => (document.documentElement.lang === 'en' && x.en.trim() ? x.en : x.zh);
  const field = (label, control) => `<label class="field"><span>${label}</span>${control}</label>`;
  const input = (value, attrs) => `<input value="${esc(value)}" ${attrs}>`;
  const opt = (v, label, cur) =>
    `<option value="${esc(v)}"${v === cur ? ' selected' : ''}>${esc(label)}</option>`;
  const button = (act, label, attrs = '', cls = 'btn') =>
    `<button type="button" class="${cls}" data-act="${act}" ${attrs}>${label}</button>`;
  const select = (attrs, rows, cur) =>
    `<select ${attrs}>${rows.map(([v, label]) => opt(v, label, cur)).join('')}</select>`;
  const types = () => ['single', 'multi', 'cascade', 'text'].map((k) => [k, VoxForm.kind(k)]);
  const policies = () => [
    ['after_vote', T('policyAfterVote')],
    ['always', T('policyAlways')],
    ['after_close', T('policyAfterClose')]
  ];
  const children = (q, id = '') => q.options.filter((o) => (o.parentId || '') === id);
  const tree = (q, parent = '', depth = 0) =>
    children(q, parent).flatMap((o) => [{ o, depth }, ...tree(q, o.id, depth + 1)]);
  const deadline = () =>
    d.close ? Math.floor(new Date(d.close + 'T23:59:59Z').getTime() / 1000) : null;
  let view = new URLSearchParams(location.search).get('step') === 'preview' ? 'preview' : 'edit',
    testForm,
    widget,
    publishing = false,
    tested = {};
  function setStep(step) {
    view = step;
    const url = new URL(location.href);
    if (step === 'preview') url.searchParams.set('step', step);
    else url.searchParams.delete('step');
    history.replaceState(null, '', url);
    const link = document.querySelector('.vp-lang');
    if (link) {
      const dest = new URL(link.href);
      dest.searchParams.set('step', step);
      link.href = dest.href;
    }
  }
  function editQuestion(q, i) {
    const lang = d.editLang,
      attrs = 'data-q="' + esc(q.id) + '"';
    const tools = [
      ['up', '↑', t('上移题目', 'Move question up'), i === 0],
      ['down', '↓', t('下移题目', 'Move question down'), i === d.questions.length - 1],
      ['duplicate', t('复制', 'Copy'), t('复制题目', 'Duplicate question'), false],
      ['remove', '×', t('删除题目', 'Remove question'), d.questions.length === 1]
    ];
    const rows = tree(q)
      .map(
        (
          { o, depth },
          i
        ) => `<div class="edit-option" style="--depth:${depth}"><span class="opt-index">${q.type === 'cascade' ? '↳' : i + 1}</span>
      ${input(o.label[lang], `data-option="${esc(o.id)}" maxlength="240" aria-label="${t('选项 ', 'Option ') + (i + 1)}" placeholder="${esc(lang === 'en' ? o.label.zh : '')}"`)}
      ${q.type === 'cascade' && depth < 2 ? button('child', '＋', `data-id="${esc(o.id)}" aria-label="${t('添加下一级', 'Add child option')}"`, 'icon-btn') : ''}
      ${button('remove-opt', '×', `data-id="${esc(o.id)}" aria-label="${t('移除选项', 'Remove option')}"`, 'icon-btn')}</div>`
      )
      .join('');
    return `<section class="panel edit-q" ${attrs}><div class="section-head"><h2>${t('题目 ', 'Question ') + (i + 1)}</h2><div class="actions compact">${tools.map(([a, s, l, off]) => button(a, s, `title="${l}" aria-label="${l}" ${off ? 'disabled' : ''}`, 'icon-btn')).join('')}</div></div><div class="two-fields">${field(T('qTypeLabel'), select('data-prop="type"', types(), q.type))}<label class="checkline"><input type="checkbox" data-prop="required"${q.required ? ' checked' : ''}>${T('requiredLabel')}</label></div>
    ${field(t('题干', 'Question'), input(q.title[lang], `data-prop="title" maxlength="120" placeholder="${esc(lang === 'en' ? q.title.zh : '')}"`))}
    ${q.type === 'text' ? '' : rows + '<div class="actions">' + button('add-opt', t('＋ 添加选项', '＋ Add option'), '', 'text-btn') + (q.type === 'cascade' ? '' : button('bulk', t('批量添加', 'Add in bulk'), '', 'text-btn')) + '</div>'}
    ${q.type === 'multi' ? field(T('maxChoicesLabel'), input(q.maxChoices, 'type="number" min="2" max="50" data-prop="maxChoices"')) : ''}
    ${q.type === 'text' ? field(T('maxLenLabel'), input(q.maxLen, 'type="number" min="1" max="500" data-prop="maxLen"')) : ''}</section>`;
  }
  function tags(kind) {
    return `<fieldset class="tagset"><legend>${kind === 'apps' ? t('应用定向', 'App targeting') : t('渠道定向', 'Channel targeting')}</legend>${config.registry[kind].map((x) => `<label class="tag"><input type="checkbox" data-tag="${kind}" value="${esc(x.slug)}"${d[kind].includes(x.slug) ? ' checked' : ''}>${esc(x.name)}</label>`).join('') || `<a href="${href('/admin/registry')}">${T('goRegistry')}</a>`}</fieldset>`;
  }
  function editHTML() {
    const lang = d.editLang;
    return `<section class="panel"><div class="section-head"><h2>${t('问卷内容', 'Poll content')}</h2><div class="segments">${['zh', 'en'].map((k) => button('edit-lang', k === 'zh' ? t('中文原文', 'Chinese') : t('英文翻译', 'English'), `data-k="${k}" aria-pressed="${lang === k}"`, '')).join('')}</div></div>
    ${field(t('起始模板', 'Starting template'), select('id="template"', templates(), d.template))}
    ${field(T('pollTitleLabel'), input(d.title[lang], `data-field="title" maxlength="80" placeholder="${esc(lang === 'en' ? d.title.zh : '')}"`))}
    ${field(T('descLabel'), `<textarea data-field="description" maxlength="300" rows="2" placeholder="${esc(lang === 'en' ? d.description.zh : '')}">${esc(d.description[lang])}</textarea>`)}
    ${lang === 'en' ? '<p class="hint">' + t('英文留空时显示中文原文。', 'Empty English fields use their Chinese text.') + '</p>' : ''}</section>
    ${d.questions.map(editQuestion).join('')}<div class="add-row">${field(T('qTypeLabel'), select('id="add-type"', types(), 'single'))}${button('add-question', T('addQuestion'))}</div>
    <section class="panel"><h2>${t('发布设置', 'Publishing settings')}</h2><div class="two-fields">${field(t('公布结果', 'Show results'), select('data-field="policy"', policies(), d.policy))}${field(t('截止日期（UTC，选填）', 'Closing date (UTC, optional)'), input(d.close, 'type="date" data-field="close"'))}</div>
    ${field(t('问卷强调色', 'Poll accent'), input(d.accent, 'type="color" data-field="accent"'))}${admin ? `<label class="checkline"><input type="checkbox" data-field="listed"${d.listed ? ' checked' : ''}>${t('收录到问卷广场', 'List on Explore')}</label>${tags('apps')}${tags('channels')}${field(T('extraKeysLabel'), input(d.keys, 'data-field="keys" maxlength="263" placeholder="app,channel"'))}<p class="field-note">${T('appSourceKeys')}</p>` : `<p class="hint">${T('unlistedNotice')} ${T('dailyLimitNotice', { n: config.dailyLimit })} ${T('contentNotice')}</p>`}</section>
    <p class="editor-error" role="alert"></p><div class="form-tail">${button('preview', t('预览问卷 →', 'Preview poll →'), '', 'btn primary')}${button('clear', t('清除草稿', 'Clear draft'), '', 'text-btn')}<span class="hint" data-draft-status>${draftNote()}</span></div>`;
  }
  function validate() {
    if (!d.title.zh.trim()) return ['[data-field=title]', T('needPollTitle')];
    if (d.close && !(deadline() > Date.now() / 1000))
      return ['[data-field=close]', t('请选择今天或以后的日期', 'Choose today or a future date')];
    for (const q of d.questions) {
      const at = '[data-q="' + q.id + '"] ';
      if (!q.title.zh.trim()) return [at + '[data-prop=title]', T('needQTitle')];
      if (q.type !== 'text') {
        const missing = q.options.find((o) => !o.label.zh.trim());
        if (missing)
          return [
            at + '[data-option="' + missing.id + '"]',
            t('请填写中文选项', 'Enter the Chinese option text')
          ];
        if (q.options.filter((o) => !children(q, o.id).length).length < 2)
          return [at + '[data-act=add-opt]', T('needTwoOptions', { title: q.title.zh })];
      }
      if (
        q.type === 'multi' &&
        !(
          Number.isInteger(q.maxChoices) &&
          q.maxChoices >= 2 &&
          q.maxChoices <= Math.min(50, q.options.length)
        )
      )
        return [at + '[data-prop=maxChoices]', T('tooManyChoices')];
      if (q.type === 'text' && !(Number.isInteger(q.maxLen) && q.maxLen >= 1 && q.maxLen <= 500))
        return [
          at + '[data-prop=maxLen]',
          t('字数上限为 1 至 500', 'Use a character limit of 1 to 500')
        ];
    }
  }
  function proof() {
    const issue = validate();
    if (issue) {
      d.editLang = 'zh';
      store();
      setStep('edit');
      render();
      const input = root.querySelector(issue[0]);
      input.setAttribute('aria-invalid', 'true');
      const msg = document.createElement('p');
      msg.className = 'error';
      msg.setAttribute('role', 'alert');
      msg.textContent = issue[1];
      input.closest('label,section').after(msg);
      input.focus();
      return;
    }
    setStep('preview');
    render();
    root.querySelector('h2')?.scrollIntoView({ block: 'nearest' });
  }
  function render() {
    testForm?.dispose();
    widget?.dispose();
    testForm = null;
    widget = null;
    const steps = `<nav class="steps" aria-label="${t('建卷进度', 'Creation progress')}">${button('edit', t('1　编辑', '1　Edit'), view === 'edit' ? 'aria-current="step"' : '', '')} › ${button('preview', t('2　预览', '2　Preview'), view === 'preview' ? 'aria-current="step"' : '', '')} › <span>${t('3　发布', '3　Publish')}</span></nav>`;
    if (view === 'edit') {
      root.innerHTML = steps + editHTML();
      return;
    }
    const notice = !admin && d.questions.some(q => q.type === 'text') ? `<p class="notice">${T('creatorTextNotice')}</p>` : '';
    root.innerHTML =
      steps +
      `<section class="panel"><div class="section-head"><div><h2>${t('发布前预览', 'Preview before publishing')}</h2><p class="hint">${d.listed ? t('收录到广场', 'Listed on Explore') : t('通过链接参与', 'Available by link')} · ${policies().find((x) => x[0] === d.policy)[1]} · ${esc(d.close || t('长期开放', 'No deadline'))}</p></div></div><div class="challenge"></div><div class="actions">${button('edit', t('返回编辑', 'Back to editing'))}${button('publish', t('发布问卷', 'Publish poll'), '', 'btn primary')}</div><p class="feedback" role="status"></p></section><div class="preview-inner"><div class="heading"><h2>${esc(display(d.title))}</h2><p>${esc(display(d.description))}</p></div>${notice}<div id="test-form"></div></div>`;
    root.querySelector('.preview-inner').style.setProperty('--accent', d.accent);
    testForm = VoxForm.mount(
      root.querySelector('#test-form'),
      d.questions.map((q) => ({
        ...q,
        title: display(q.title),
        options: q.options.map((o) => ({ ...o, label: display(o.label) }))
      })),
      tested,
      {
        label: t('检查试填', 'Check test answers'),
        preview: true,
        onSubmit: () => t('试填通过，可以发布。', 'Test answers passed. Ready to publish.')
      }
    );
    widget = verification(root.querySelector('.challenge'), config.siteKey);
  }
  async function publish() {
    if (publishing) return;
    if (validate()) {
      proof();
      return;
    }
    const token = widget.token(),
      msg = root.querySelector('.feedback');
    if (config.siteKey && !token) {
      msg.textContent = t('请完成人机验证。', 'Complete the verification.');
      return;
    }
    publishing = true;
    root.querySelectorAll('[data-act]').forEach((b) => (b.disabled = true));
    const body = {
      requestId: d.requestId,
      ownerManagement: !admin,
      title: d.title.zh,
      titleEn: d.title.en,
      description: d.description.zh,
      descriptionEn: d.description.en,
      closeAt: deadline(),
      accent: d.accent,
      resultPolicy: d.policy,
      visibility: d.listed ? 'listed' : 'unlisted',
      apps: d.apps.join(','),
      channels: d.channels.join(','),
      extraKeys: d.keys,
      turnstileToken: token,
      questions: d.questions.map((q) => ({
        type: q.type,
        required: q.required,
        title: q.title.zh,
        titleEn: q.title.en,
        maxLen: q.maxLen,
        maxChoices: q.maxChoices,
        options: tree(q).map(({ o, depth }) => ({ label: o.label.zh, labelEn: o.label.en, depth }))
      }))
    };
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      });
      const result = await res.json();
      if (!res.ok || !result.id) {
        msg.textContent = T(result.error || 'createFailed', { n: config.dailyLimit });
        widget.reset();
        return;
      }
      try {
        localStorage.removeItem(key);
      } catch {}
      location.assign(href('/p/' + result.id + '/published' + (admin ? '?workspace=1' : '')));
    } catch {
      msg.textContent = T('networkError');
      widget.reset();
    } finally {
      publishing = false;
      root.querySelectorAll('[data-act]').forEach((b) => (b.disabled = false));
    }
  }
  root.addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-act]');
    if (!b || publishing) return;
    const a = b.dataset.act,
      q = d.questions.find((x) => x.id === b.closest('[data-q]')?.dataset.q);
    if (a === 'preview') {
      proof();
      return;
    }
    if (a === 'publish') {
      publish();
      return;
    }
    if (a === 'edit') {
      setStep('edit');
      render();
      return;
    }
    if (a === 'edit-lang') {
      d.editLang = b.dataset.k;
      store();
      render();
      return;
    }
    if (a === 'clear') {
      if (confirm(t('清除当前草稿？', 'Clear this draft?'))) {
        d = fresh();
        try {
          localStorage.removeItem(key);
        } catch {}
        tested = {};
        render();
      }
      return;
    }
    if (a === 'add-question' || a === 'duplicate') {
      if (d.questions.length >= 20) {
        VoxUI.info(T('tooManyQuestions'));
        return;
      }
      const item =
        a === 'duplicate'
          ? structuredClone(q)
          : makeQuestion(root.querySelector('#add-type').value);
      item.id = uid();
      d.questions.splice(
        a === 'duplicate' ? d.questions.indexOf(q) + 1 : d.questions.length,
        0,
        item
      );
      changed();
      render();
      root.querySelector('[data-q="' + item.id + '"] [data-prop=title]').focus();
      return;
    }
    if (!q) return;
    const i = d.questions.indexOf(q);
    if (a === 'remove') d.questions.splice(i, 1);
    if (a === 'up' || a === 'down') {
      const j = i + (a === 'up' ? -1 : 1);
      [d.questions[i], d.questions[j]] = [d.questions[j], q];
    }
    if (a === 'child' || a === 'add-opt') {
      if (q.options.length >= 200) {
        VoxUI.info(T('optionsTooMany'));
        return;
      }
      const o = option('', '', a === 'child' ? b.dataset.id : '');
      q.options.push(o);
      changed();
      render();
      root.querySelector('[data-q="' + q.id + '"] [data-option="' + o.id + '"]').focus();
      return;
    }
    if (a === 'remove-opt') {
      const ids = new Set([b.dataset.id, ...tree(q, b.dataset.id).map((x) => x.o.id)]);
      q.options = q.options.filter((o) => !ids.has(o.id));
    }
    if (a === 'bulk') {
      const dialog = document.createElement('dialog');
      dialog.innerHTML = `<form method="dialog">${field(t('每行一个选项', 'One option per line'), '<textarea rows="6"></textarea>')}<div class="actions"><button class="btn" value="cancel">${t('取消', 'Cancel')}</button><button class="btn primary" value="add">${t('添加', 'Add')}</button></div></form>`;
      root.append(dialog);
      dialog.showModal();
      dialog.addEventListener(
        'close',
        () => {
          if (dialog.returnValue === 'add') {
            const lines = dialog
              .querySelector('textarea')
              .value.split(/\r?\n/)
              .map((s) => s.trim())
              .filter(Boolean);
            if (lines.length + q.options.length <= 200) {
              for (const s of lines) {
                const o = option();
                o.label[d.editLang] = s.slice(0, 240);
                q.options.push(o);
              }
              changed();
              render();
            } else VoxUI.info(t('最多 200 项', 'Maximum 200 options'));
          }
          dialog.remove();
        },
        { once: true }
      );
      return;
    }
    changed();
    render();
  });
  function update(input) {
    if (input.closest('#test-form')) return;
    const f = input.dataset.field,
      k = input.dataset.prop,
      q = d.questions.find((x) => x.id === input.closest('[data-q]')?.dataset.q);
    if (f) {
      if (f === 'title' || f === 'description') d[f][d.editLang] = input.value;
      else d[f] = input.type === 'checkbox' ? input.checked : input.value;
    } else if (input.dataset.option && q) {
      q.options.find((o) => o.id === input.dataset.option).label[d.editLang] = input.value;
    } else if (k && q) {
      if (k === 'title') q.title[d.editLang] = input.value;
      else if (k === 'type') {
        if (q.type === 'cascade' && input.value !== 'cascade')
          q.options = q.options
            .filter((o) => !children(q, o.id).length)
            .map((o) => ({ ...o, parentId: '' }));
        q.type = input.value;
        if (q.type !== 'text' && !q.options.length) q.options = [option(), option()];
        changed();
        render();
        return;
      } else q[k] = k === 'required' ? input.checked : Number(input.value);
    } else if (input.dataset.tag) {
      const k = input.dataset.tag;
      if (input.checked && d[k].length >= 8) {
        input.checked = false;
        VoxUI.info(t('每类最多选择 8 项', 'Select up to eight per category'));
        return;
      }
      d[k] = [...root.querySelectorAll('[data-tag="' + k + '"]:checked')].map((n) => n.value);
    } else return;
    changed();
  }
  root.addEventListener('input', (ev) => {
    if (ev.target.matches('textarea,input:not([type=checkbox]):not([type=color]):not([type=date])'))
      update(ev.target);
  });
  root.addEventListener('change', (ev) => {
    if (ev.target.id === 'template') {
      if (
        !d.dirty ||
        confirm(t('使用模板替换当前草稿？', 'Replace this draft with the template?'))
      ) {
        d = fresh(ev.target.value);
        changed();
        tested = {};
        render();
      } else ev.target.value = d.template;
      return;
    }
    if (ev.target.matches('select,input[type=checkbox],input[type=date],input[type=color]'))
      update(ev.target);
  });
  if (view === 'preview' && validate()) setStep('edit');
  render();
})();
