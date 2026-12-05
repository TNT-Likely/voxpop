(() => {
  'use strict';
  // Keep server-rendered forms and all embed recipes usable when scripts are unavailable.
  document.documentElement.classList.add('ws-enhanced');
  document.addEventListener('change', event => {
    const form = event.target.closest('form[data-auto-select]');
    if (form && event.target.tagName === 'SELECT') form.requestSubmit();
  });

  const filterDialog = document.getElementById('result-filter-dialog');
  const filterFallback = document.querySelector('[data-result-filter-fallback]');
  const openFilters = document.querySelector('[data-open-result-filters]');
  const filterForm = filterFallback?.querySelector('[data-result-filter-form]');
  const closeFilters = filterForm?.querySelector('[data-close-result-filters]');
  if (typeof filterDialog?.showModal === 'function' && filterForm && openFilters && closeFilters) {
    filterDialog.append(filterForm);
    filterFallback.hidden = true;
    openFilters.hidden = false;
    closeFilters.hidden = false;
    openFilters.addEventListener('click', () => {
      filterForm.reset();
      filterDialog.showModal();
    });
    closeFilters.addEventListener('click', () => filterDialog.close());
  }

  const buttons = [...document.querySelectorAll('[data-snippet]')];
  const panels = [...document.querySelectorAll('[data-snippet-panel]')];
  function selectSnippet(kind) {
    for (const button of buttons) button.setAttribute('aria-pressed', String(button.dataset.snippet === kind));
    for (const panel of panels) panel.hidden = panel.dataset.snippetPanel !== kind;
  }
  for (const button of buttons) button.addEventListener('click', () => selectSnippet(button.dataset.snippet));
  if (buttons.length) selectSnippet(buttons[0].dataset.snippet);

  const frame = document.getElementById('embed-preview');
  if (!frame) return;
  const widths = [...document.querySelectorAll('[data-frame-width]')];
  for (const button of widths) button.addEventListener('click', () => {
    frame.classList.toggle('phone', button.dataset.frameWidth === 'phone');
    for (const item of widths) item.setAttribute('aria-pressed', String(item === button));
  });
  const origin = new URL(frame.src).origin;
  window.addEventListener('message', event => {
    if (event.origin !== origin || event.source !== frame.contentWindow || event.data?.type !== 'voxpop:height') return;
    const height = Number(event.data.height);
    if (Number.isFinite(height) && height > 0) frame.style.height = Math.min(32000, Math.max(180, Math.ceil(height))) + 'px';
  });
})();
