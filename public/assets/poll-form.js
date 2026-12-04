(() => {
  'use strict';
  const { T, text, esc, verification } = window.VoxUI;
  const kind = (type) =>
    T({ single: 'typeSingle', multi: 'typeMulti', cascade: 'typeCascade', text: 'typeText' }[type]);

  function cascadeLevels(question, selection) {
    const path = [];
    let node = question.options.find((option) => option.id === selection);
    while (node) {
      path.unshift(node.id);
      node = question.options.find((option) => option.id === node.parentId);
    }
    return ['', ...path]
      .map((parent, level) => {
        const items = question.options.filter((option) => (option.parentId || '') === parent);
        if (!items.length) return '';
        const options = items.map(
          (option) =>
            `<option value="${esc(option.id)}"${path[level] === option.id ? ' selected' : ''}>${esc(option.label)}</option>`
        );
        return `<label class="field"><span>${text('第 ' + (level + 1) + ' 级', 'Level ' + (level + 1))}</span><select data-parent="${esc(parent)}"><option value="">${T('selectLevel')}</option>${options.join('')}</select></label>`;
      })
      .join('');
  }

  function complete(question, value) {
    if (question.type === 'text')
      return typeof value === 'string' && !!value.trim() && value.length <= question.maxLen;
    if (question.type === 'multi')
      return Array.isArray(value) && value.length > 0 && value.length <= question.maxChoices;
    return (
      !!value &&
      question.options.some((option) => option.id === value) &&
      !question.options.some((option) => option.parentId === value)
    );
  }

  function questionCard(question, index, value) {
    const id = esc(question.id);
    let control;
    if (question.type === 'cascade') {
      control = `<div class="cascade">${cascadeLevels(question, value)}</div>`;
    } else if (question.type === 'text') {
      control = `<textarea rows="3" maxlength="${question.maxLen}" aria-labelledby="title-${id}">\n${esc(value || '')}</textarea><div class="field-note end"><span data-chars>${(value || '').length}</span> / ${question.maxLen}</div>`;
    } else {
      const multi = question.type === 'multi';
      const choices = question.options.map((option) => {
        const checked = multi ? (value || []).includes(option.id) : value === option.id;
        const disabled = multi && !checked && value?.length >= question.maxChoices;
        return `<label class="choice"><input type="${multi ? 'checkbox' : 'radio'}" name="q-${id}" value="${esc(option.id)}"${checked ? ' checked' : ''}${disabled ? ' disabled' : ''}><span>${esc(option.label)}</span></label>`;
      });
      control = `<div class="choices">${choices.join('')}</div>`;
    }
    return `<fieldset class="panel question" data-q="${id}" aria-labelledby="title-${id}"><div class="q-meta"><span>${String(index + 1).padStart(2, '0')} / ${kind(question.type)}</span><span>${question.required ? T('requiredLabel') : text('选填', 'Optional')}</span></div><h2 id="title-${id}">${esc(question.title)}</h2>${question.type === 'multi' ? `<p class="hint">${T('maxChoicesTip', { n: question.maxChoices })}</p>` : ''}${control}<p class="error" id="error-${id}" data-error role="alert"></p></fieldset>`;
  }

  // The public page keeps this state when it swaps its translated view in place.
  function mount(host, questions, values, { siteKey = '', label, onSubmit, preview = false, state = {}, draft }) {
    const required = questions.filter((question) => question.required);
    const invalid = (state.invalid ||= new Set());
    const progressLabel = text('必答进度', 'Required questions');
    host.innerHTML = `<form class="poll-form" novalidate><div class="progress-row"><span>${progressLabel}</span><b></b><progress aria-label="${progressLabel}" max="${required.length || 1}"></progress></div>
      ${draft ? `<div class="actions ballot-draft"><span class="hint" data-draft-note></span><button type="button" class="text-btn" data-clear-draft hidden>${text('清除暂存答案', 'Clear draft answers')}</button></div>` : ''}
      ${questions.map((question, i) => questionCard(question, i, values[question.id])).join('')}<div class="challenge"></div><div class="form-tail"><button class="btn primary" type="submit">${esc(label)}</button><span class="hint">${preview ? text('试填仅用于预览', 'Test answers stay in this preview') : text('每台设备可提交一份答卷', 'One response per device')}</span></div><p class="feedback" role="status"></p></form>`;
    const form = host.querySelector('form'),
      submit = form.querySelector('[type=submit]'),
      message = form.querySelector('.feedback');
    const fields = new Map([...form.querySelectorAll('[data-q]')].map((field) => [field.dataset.q, field]));
    const widget = verification(form.querySelector('.challenge'), siteKey);
    const clear = form.querySelector('[data-clear-draft]');
    function reflectDraft(available, restored = false) {
      if (!clear) return;
      clear.hidden = !Object.values(values).some((value) => value?.length > 0);
      form.querySelector('[data-draft-note]').textContent = restored
        ? text('已恢复此标签页的暂存答案。', 'Restored the answers saved in this tab.')
        : available
          ? text('答案暂存在此标签页，刷新后可继续。', 'Answers are saved in this tab so you can continue after refreshing.')
          : text('此标签页无法暂存答案。', 'This tab cannot save a draft.');
    }
    if (draft) {
      reflectDraft(draft.available, draft.restored);
      clear.addEventListener('click', () => {
        if (!submit.disabled && confirm(text('清除这份尚未提交的答卷？', 'Clear these unsubmitted answers?'))) draft.clear();
      });
    }
    function progress() {
      const n = required.filter((question) => complete(question, values[question.id])).length;
      form.querySelector('progress').value = required.length ? n : 1;
      form.querySelector('.progress-row b').textContent = n + ' / ' + required.length;
    }
    function paintError(question) {
      const field = fields.get(question.id),
        show = invalid.has(question.id);
      field.classList.toggle('invalid', show);
      field.querySelector('[data-error]').textContent = show
        ? question.type === 'cascade' && values[question.id]
          ? T('cascadeNeedsLeaf')
          : T('pleaseComplete', { title: question.title })
        : '';
      for (const input of field.querySelectorAll('input,select,textarea')) {
        if (show) {
          input.setAttribute('aria-invalid', 'true');
          input.setAttribute('aria-describedby', 'error-' + question.id);
        } else {
          input.removeAttribute('aria-invalid');
          input.removeAttribute('aria-describedby');
        }
      }
    }
    function feedback(renderMessage) {
      state.feedback = renderMessage;
      message.textContent = renderMessage?.() || '';
    }
    for (const question of questions) if (invalid.has(question.id)) paintError(question);
    feedback(state.feedback);
    progress();
    form.addEventListener('input', (event) => {
      const field = event.target.closest('[data-q]');
      if (!field) return;
      const question = questions.find((q) => q.id === field.dataset.q),
        input = event.target;
      if (question.type === 'text') {
        values[question.id] = input.value;
        field.querySelector('[data-chars]').textContent = input.value.length;
      } else if (question.type === 'multi') {
        const boxes = [...field.querySelectorAll('input')];
        values[question.id] = boxes.filter((item) => item.checked).map((item) => item.value);
        for (const item of boxes)
          item.disabled = !item.checked && values[question.id].length >= question.maxChoices;
      } else if (question.type === 'cascade') {
        values[question.id] = input.value || input.dataset.parent;
        const level = [...field.querySelectorAll('select')].indexOf(input);
        field.querySelector('.cascade').innerHTML = cascadeLevels(question, values[question.id]);
        field.querySelectorAll('select')[level]?.focus({ preventScroll: true });
      } else {
        values[question.id] = input.value;
      }
      if (invalid.has(question.id)) {
        if (complete(question, values[question.id]) || (!question.required && !values[question.id]))
          invalid.delete(question.id);
        paintError(question);
      }
      feedback();
      progress();
      if (draft) reflectDraft(draft.save());
    });
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      if (submit.disabled) return;
      let first;
      const answers = [];
      for (const question of questions) {
        const value = values[question.id];
        const present = Array.isArray(value)
          ? value.length > 0
          : !!(typeof value === 'string' && value.trim());
        if ((question.required || present) && !complete(question, value)) {
          invalid.add(question.id);
          first ||= fields.get(question.id);
        } else {
          invalid.delete(question.id);
          if (present)
            answers.push(
              question.type === 'text'
                ? { questionId: question.id, text: value.trim() }
                : { questionId: question.id, optionIds: Array.isArray(value) ? value : [value] }
            );
        }
        paintError(question);
      }
      if (first) {
        first.querySelector('input,textarea,select')?.focus();
        return;
      }
      if (siteKey && !widget.token()) {
        feedback(() => text('请完成人机验证后提交。', 'Complete the verification before submitting.'));
        return;
      }
      submit.disabled = true;
      form.setAttribute('aria-busy', 'true');
      feedback();
      try {
        const result = await onSubmit(answers, widget.token());
        if (result) feedback(typeof result === 'function' ? result : () => result);
      } catch (error) {
        feedback(() => (error?.code ? T(error.code) : error?.message || T('networkError')));
        widget.reset();
      } finally {
        submit.disabled = false;
        form.removeAttribute('aria-busy');
      }
    });
    return { dispose: () => widget.dispose(), busy: () => submit.disabled };
  }
  window.VoxForm = { mount, kind };
})();
