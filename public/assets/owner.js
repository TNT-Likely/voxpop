(() => {
  'use strict';
  const { href, info, text, T } = VoxUI;
  let opening = false;

  async function unlockFromHash() {
    const fragment = location.hash;
    const token = fragment.slice(1);
    if (opening || !/^[a-f0-9]{64}$/.test(token)) return;
    opening = true;
    info(text('正在打开管理链接…', 'Opening the management link…'));
    try {
      const response = await fetch(href(location.pathname + '/unlock'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token }),
      });
      if (location.hash !== fragment) return;
      if (response.ok || response.status === 403) {
        history.replaceState(null, '', location.pathname + location.search);
        if (response.ok) location.reload();
        else info(text('管理链接无效或已更换。', 'The management link is invalid or has been replaced.'));
      } else {
        info(T('networkError'));
      }
    } catch {
      info(T('networkError'));
    } finally {
      opening = false;
      if (location.hash !== fragment) unlockFromHash();
    }
  }

  window.addEventListener('hashchange', unlockFromHash);
  unlockFromHash();
})();
