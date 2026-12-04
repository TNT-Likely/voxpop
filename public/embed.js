/*!
 * 众声 VoxPop 嵌入脚本 | VoxPop embed script
 * https://github.com/TNT-Likely/voxpop · MIT License
 *
 * 用法（script 标签自动挂载）：
 *   <script src="https://<你的域名>/embed.js"></script>
 *   <div class="voxpop-poll" data-poll="<问卷ID>"></div>
 *
 * 用法（UMD / 打包器）：
 *   const VoxPop = require('voxpop-embed');        // CJS
 *   import VoxPop from 'voxpop-embed';             // ESM
 *   VoxPop.mount(document.querySelector('#box'), { host: 'https://voxpop.example.com', poll: '<问卷ID>' });
 */
(function (root, factory) {
  if (typeof define === 'function' && define.amd) {
    define([], factory);
  } else if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.VoxPop = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  var ORIGIN = '';
  var frames = new WeakMap();
  var listening = false;

  function resize(event) {
    if (!event.data || event.data.type !== 'voxpop:height') return;
    var entry = frames.get(event.source);
    if (!entry || event.origin !== entry.origin) return;
    var height = Number(event.data.height);
    if (Number.isFinite(height) && height > 0) {
      entry.frame.style.height = Math.max(160, Math.ceil(height)) + 'px';
    }
  }

  function mount(el, opts) {
    opts = opts || {};
    var id = opts.poll || el.getAttribute('data-poll') || el.getAttribute('data-voxpop');
    if (!id || el.querySelector('iframe')) return null;
    var host = opts.host || ORIGIN || (typeof location !== 'undefined' ? location.origin : '');
    if (!host) return null;
    var f = document.createElement('iframe');
    var url = new URL(host.replace(/\/$/, '') + '/embed/' + encodeURIComponent(id), location.href);
    var lang = (opts.lang || el.getAttribute('data-lang') || document.documentElement.lang || '')
      .toLowerCase()
      .split('-')[0];
    var theme = opts.theme || el.getAttribute('data-theme');
    var accent = (opts.accent || el.getAttribute('data-accent') || '').replace(/^#/, '');
    if (lang === 'zh' || lang === 'en') url.searchParams.set('lang', lang);
    if (theme === 'light' || theme === 'dark' || theme === 'auto') url.searchParams.set('theme', theme);
    if (/^[a-f0-9]{6}$/i.test(accent)) url.searchParams.set('accent', accent);
    f.src = url.href;
    f.setAttribute('title', lang === 'en' ? 'VoxPop poll' : '众声问卷');
    f.setAttribute('loading', 'lazy');
    f.style.width = '100%';
    f.style.border = '0';
    f.style.minHeight = '160px';
    f.style.display = 'block';
    el.appendChild(f);
    frames.set(f.contentWindow, { frame: f, origin: url.origin });
    if (!listening) {
      window.addEventListener('message', resize);
      listening = true;
    }
    return f;
  }

  function init() {
    if (typeof document === 'undefined') return;
    var nodes = document.querySelectorAll('.voxpop-poll[data-poll], [data-voxpop]');
    Array.prototype.forEach.call(nodes, function (el) {
      mount(el);
    });
  }

  // 经 <script src=".../embed.js"> 引入时：记录来源域名并自动挂载
  if (typeof document !== 'undefined' && document.currentScript && document.currentScript.src) {
    try {
      ORIGIN = new URL(document.currentScript.src).origin;
      if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
      else init();
    } catch (e) {
      /* ignore */
    }
  }

  return { mount: mount, init: init };
});
