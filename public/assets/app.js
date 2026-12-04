(() => {
  'use strict';
  const data = (id, doc = document) => {
    const element = doc.getElementById(id);
    return element ? JSON.parse(element.textContent) : null;
  };
  let dictionary = data('vp-locale');
  const text = (zh, en) => (document.documentElement.lang === 'en' ? en : zh);
  function T(key, values = {}) {
    const camel = key.replace(/_([a-z])/g, (_, c) => c.toUpperCase());
    let value =
      dictionary[key] ||
      dictionary[camel] ||
      text('操作未完成，请重试', 'Could not complete this action. Try again.');
    for (const [name, v] of Object.entries(values)) value = value.replaceAll('{' + name + '}', String(v));
    return value;
  }
  const esc = (value) =>
    String(value ?? '').replace(
      /[&<>"']/g,
      (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]
    );
  const href = (path, locale = document.documentElement.lang.split('-')[0]) => {
    const url = new URL(path, location.origin);
    url.searchParams.set('lang', locale);
    return url.pathname + url.search + url.hash;
  };
  function info(message, host = document) {
    let out = host.querySelector('output.feedback');
    if (!out) {
      out = document.createElement('output');
      out.className = 'feedback';
      document.querySelector('main').append(out);
    }
    out.textContent = message;
  }
  const media = matchMedia('(prefers-color-scheme: dark)');
  let theme = new URLSearchParams(location.search).get('theme');
  if (!['dark', 'light', 'auto'].includes(theme)) {
    try {
      theme = localStorage.getItem('vp_theme');
    } catch {}
  }
  if (!['dark', 'light'].includes(theme)) theme = 'auto';
  function paintTheme() {
    document.documentElement.dataset.theme = theme === 'auto' ? (media.matches ? 'dark' : 'light') : theme;
    const b = document.getElementById('vp-theme-toggle');
    if (!b) return;
    b.textContent = { auto: '◐', light: '☼', dark: '☾' }[theme];
    b.title =
      text('切换外观，当前为', 'Change theme, currently ') +
      T({ auto: 'themeAuto', light: 'themeLight', dark: 'themeDark' }[theme]);
    b.setAttribute('aria-label', b.title);
  }
  document.addEventListener('click', async (ev) => {
    if (ev.target.closest('#vp-theme-toggle')) {
      theme = { auto: 'light', light: 'dark', dark: 'auto' }[theme];
      try {
        localStorage.setItem('vp_theme', theme);
      } catch {}
      const u = new URL(location.href);
      if (u.searchParams.has('theme')) {
        u.searchParams.set('theme', theme);
        history.replaceState(null, '', u);
        const link = document.querySelector('.vp-lang');
        if (link) {
          const target = new URL(link.href);
          target.searchParams.set('theme', theme);
          link.href = target.href;
        }
      }
      paintTheme();
    }
    const b = ev.target.closest('[data-copy]');
    if (!b) return;
    const input = document.getElementById(b.dataset.copy);
    if (!input) return;
    try {
      await navigator.clipboard.writeText(input.value);
      info(text('已复制', 'Copied'));
    } catch {
      input.focus();
      input.select();
      let copied = false;
      try {
        copied = document.execCommand('copy');
      } catch {}
      info(
        copied
          ? text('已复制', 'Copied')
          : text('内容已选中，可以复制', 'Text selected. Use your copy shortcut.')
      );
    }
  });
  media.addEventListener('change', paintTheme);
  document.addEventListener('submit', (event) => {
    const message = event.target.dataset.confirm;
    if (message && !window.confirm(message)) event.preventDefault();
  });
  function verification(host, siteKey) {
    if (!siteKey) return { token: () => '', reset() {}, dispose() {} };
    const slot = document.createElement('div');
    const feedback = document.createElement('p');
    feedback.className = 'feedback';
    feedback.setAttribute('role', 'status');
    const retry = document.createElement('button');
    retry.type = 'button';
    retry.className = 'btn small';
    retry.textContent = text('重新加载验证', 'Reload verification');
    retry.hidden = true;
    host.append(slot, feedback, retry);
    let id,
      token = '',
      timeout,
      disposed = false;
    function fail(message) {
      token = '';
      feedback.textContent = message;
      retry.hidden = false;
    }
    function onReady() {
      if (disposed || id != null || typeof window.turnstile?.render !== 'function') return;
      clearTimeout(timeout);
      try {
        id = window.turnstile.render(slot, {
          sitekey: siteKey,
          language: document.documentElement.lang === 'zh' ? 'zh-cn' : 'en',
          callback: (value) => {
            token = value;
            feedback.textContent = '';
            retry.hidden = true;
          },
          'expired-callback': () =>
            fail(text('验证已过期，请重新验证。', 'Verification expired. Please verify again.')),
          'error-callback': () => {
            fail(T('captchaFailed'));
            return true;
          }
        });
      } catch {
        fail(T('captchaFailed'));
      }
    }
    const source = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
    let script = document.querySelector('script[src="' + source + '"]');
    function load(reload = false) {
      clearTimeout(timeout);
      feedback.textContent = '';
      retry.hidden = true;
      if (window.turnstile) {
        onReady();
        return;
      }
      if (reload || !script) {
        script?.removeEventListener('load', onReady);
        script?.removeEventListener('error', onUnavailable);
        script?.remove();
        script = document.createElement('script');
        script.src = source;
        script.async = true;
      }
      script.addEventListener('load', onReady);
      script.addEventListener('error', onUnavailable);
      if (!script.isConnected) document.head.append(script);
      timeout = setTimeout(onUnavailable, 12000);
    }
    function onUnavailable() {
      if (!disposed && id == null)
        fail(text('人机验证未能加载，请重试。', 'Verification could not load. Please try again.'));
    }
    function reset() {
      token = '';
      feedback.textContent = '';
      retry.hidden = true;
      if (id != null) window.turnstile?.reset(id);
      else load(true);
    }
    retry.addEventListener('click', reset);
    load();
    return {
      token: () => token,
      reset,
      dispose() {
        disposed = true;
        clearTimeout(timeout);
        script?.removeEventListener('load', onReady);
        script?.removeEventListener('error', onUnavailable);
        if (id != null) window.turnstile?.remove(id);
      }
    };
  }

  function readCookie(name) {
    try {
      const match = document.cookie.match(new RegExp('(?:^|; )' + name + '=([^;]*)'));
      return match ? decodeURIComponent(match[1]) : '';
    } catch {
      return '';
    }
  }
  function uuid() {
    return (
      (crypto.randomUUID && crypto.randomUUID()) ||
      'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function (ch) {
        var r = (Math.random() * 16) | 0;
        return (ch === 'x' ? r : (r & 0x3) | 0x8).toString(16);
      })
    );
  }
  function detectDims() {
    var ua = navigator.userAgent || '';
    var device = /iPad|Tablet|PlayBook|Silk/i.test(ua)
      ? 'tablet'
      : /Mobi|iPhone|iPod|Android/i.test(ua)
        ? 'mobile'
        : 'desktop';
    var browser = 'Other';
    if (/Edg\//.test(ua)) browser = 'Edge';
    else if (/OPR\/|Opera/.test(ua)) browser = 'Opera';
    else if (/Firefox\//.test(ua)) browser = 'Firefox';
    else if (/Chrome\//.test(ua)) browser = 'Chrome';
    else if (/Safari\//.test(ua)) browser = 'Safari';
    else if (/MSIE|Trident/.test(ua)) browser = 'IE';
    var os = 'Other';
    if (/Windows NT/.test(ua)) os = 'Windows';
    else if (/Android/.test(ua)) os = 'Android';
    else if (/iPhone|iPad|iPod/.test(ua)) os = 'iOS';
    else if (/Mac OS X/.test(ua)) os = 'macOS';
    else if (/Linux/.test(ua)) os = 'Linux';
    return { device: device, browser: browser, os: os };
  }

  /* ---------- 埋点 ---------- */
  function sessionId() {
    try {
      var raw = sessionStorage.getItem('vp_sid');
      var obj = raw ? JSON.parse(raw) : null;
      if (obj && obj.t && Date.now() - obj.t < 30 * 60 * 1000) {
        obj.t = Date.now();
        sessionStorage.setItem('vp_sid', JSON.stringify(obj));
        return obj.id;
      }
      var id = uuid();
      sessionStorage.setItem('vp_sid', JSON.stringify({ id: id, t: Date.now() }));
      return id;
    } catch (e) {
      return uuid();
    }
  }
  function appSource(allowed, params = new URLSearchParams(location.search)) {
    if (params.get('src') !== 'app') return;
    const source = { src: 'app' };
    for (const key of ['app', 'channel']) {
      const slug = params.get(key);
      if (allowed.includes(key) && /^[a-z0-9_-]{1,32}$/.test(slug || '')) source[key] = slug;
    }
    if (source.app || source.channel) return source;
  }
  function pageview() {
    try {
      var extra = {};
      var allowed = data('vp-data')?.extraKeys || [];
      var params = new URLSearchParams(location.search);
      params.forEach(function (v, k) {
        if (allowed.includes(k)) extra[k] = v;
      });
      var m = location.pathname.match(/^\/(?:p|embed)\/([a-z0-9]+)/);
      var payload = {
        type: 'pageview',
        path: location.pathname,
        poll_id: m ? m[1] : '',
        visitor_id: readCookie('vp_vid'),
        session_id: sessionId(),
        screen: window.screen ? screen.width + 'x' + screen.height : '',
        lang: document.documentElement.lang.split('-')[0],
        referrer: document.referrer ? new URL(document.referrer).origin : '',
        dims: detectDims(),
        extra: extra,
        source: appSource(allowed, params)
      };
      var body = JSON.stringify(payload);
      if (navigator.sendBeacon?.('/api/t', new Blob([body], { type: 'application/json' }))) return;
      fetch('/api/t', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: body,
        keepalive: true
      }).catch(() => {});
    } catch (e) {
      /* 统计失败不影响使用 */
    }
  }

  window.VoxUI = {
    T,
    text,
    esc,
    href,
    data,
    info,
    verification,
    detectDims,
    appSource,
    sessionId,
    refreshLocale() {
      dictionary = data('vp-locale');
      paintTheme();
    }
  };
  paintTheme();
  if (!document.body.matches('[data-preview], [data-no-analytics]')) pageview();
  if (document.body.classList.contains('is-embed') && parent !== window) {
    let previous = 0;
    function resize() {
      const height = Math.ceil(document.body.getBoundingClientRect().height);
      if (height !== previous) {
        previous = height;
        parent.postMessage({ type: 'voxpop:height', height }, '*');
      }
    }
    new ResizeObserver(resize).observe(document.body);
    resize();
  }
})();
