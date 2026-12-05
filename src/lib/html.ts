import { esc, jsonForScript } from './util';
import { dictFor, t, type Locale } from './i18n';
import { localPath } from './locale';

export interface LayoutOpts {
  title: string;
  description?: string;
  body: string;
  head?: string;
  embed?: boolean;
  appChrome?: boolean;
  transparentBackground?: boolean;
  preview?: boolean;
  privatePage?: boolean;
  locale?: Locale;
  accent?: string;
  path?: string;
  width?: 'wide' | 'reader' | 'narrow';
  createEndpoint?: string;
  og?: { title: string; description?: string; url?: string };
}

const THEME_BOOT = `<script>(()=>{let mode=new URLSearchParams(location.search).get('theme');if(!['light','dark','auto'].includes(mode)){try{mode=localStorage.getItem('vp_theme')}catch{}}document.documentElement.dataset.theme=mode==='dark'||mode!=='light'&&matchMedia('(prefers-color-scheme:dark)').matches?'dark':'light'})()</script>`;
export const github = 'https://github.com/TNT-Likely/voxpop';
export const signal = '<i class="signal" aria-hidden="true"><i></i><i></i><i></i></i>';
export const words = (loc: Locale) => (zh: string, en: string) => (loc === 'en' ? en : zh);

export function accentStyle(accent: string): string {
  const hex = accent.replace('#', '');
  if (!/^[0-9a-fA-F]{6}$/.test(hex)) return '';
  const r = parseInt(hex.slice(0, 2), 16);
  const g = parseInt(hex.slice(2, 4), 16);
  const b = parseInt(hex.slice(4, 6), 16);
  // Perceived luminance determines readable button text on arbitrary custom accents.
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  const ink = luminance > 0.62 ? '#1f2328' : '#ffffff';
  return `<style>#app{--accent:#${hex};--brand:#${hex};--accent-ink:${ink}}</style>`;
}

export function layout(o: LayoutOpts): string {
  const loc = o.locale ?? 'zh',
    l = words(loc),
    path = o.path || '/';
  const other = loc === 'zh' ? 'en' : 'zh';
  const url = (path: string) => esc(localPath(path, loc));
  const pathname = path.split('?')[0];
  const active = (selected: boolean) => (selected ? ' aria-current="location"' : '');
  const language = `<a class="utility vp-lang" lang="${other}" hreflang="${other}" href="${esc(localPath(path, other))}" aria-label="${l('Switch to English', '切换到中文')}">${l('EN', '中')}</a>`;
  const tools = `<div class="tools" role="group" aria-label="${l('显示设置', 'Display settings')}">${language}<i aria-hidden="true"></i><button type="button" id="vp-theme-toggle" class="utility" aria-label="${l('切换外观', 'Change theme')}">◐</button></div>`;
  const header = `<header id="header"><div class="rail head-inner"><a class="brand-link" href="${url('/')}" aria-label="${l('众声首页', 'VoxPop home')}"><span class="brand">${l('<strong>众声</strong>', '')}<b>VoxPop</b></span></a>
    <nav class="primary-nav" aria-label="${l('主导航', 'Main navigation')}"><a href="${url('/')}"${active(pathname === '/' || pathname.startsWith('/p/'))}>${l('问卷广场', 'Explore')}</a><a href="${url('/my-polls')}"${active(pathname === '/my-polls' || pathname.startsWith('/manage/'))}>${l('我发起的', 'My polls')}</a><a href="${url('/admin')}"${active(pathname.startsWith('/admin'))}>${l('工作台', 'Workspace')}</a></nav>
    <div class="head-actions"><a href="${url('/new')}" class="create-link"${active(pathname === '/new')}><span aria-hidden="true">＋</span> ${t(loc, 'newPoll')}</a>${tools}</div></div></header>`;
  const footer = `<footer id="footer"><div class="rail foot-inner"><div class="foot-about"><a class="foot-brand" href="${url('/')}">${signal}<b>${l('众声 VoxPop', 'VoxPop')}</b></a><p>${l('仅做匿名汇总统计。', 'Anonymous aggregate statistics.')}</p></div><nav class="foot-links" aria-label="${l('帮助与项目', 'Help and project links')}"><a href="${url('/guide')}"${active(pathname === '/guide')}>${l('使用指南', 'Guide')}</a><a href="${url('/privacy')}"${active(pathname === '/privacy')}>${l('隐私说明', 'Privacy')}</a><a href="${github}/blob/main/${l('README.md#部署', 'README.en.md#deploy')}" target="_blank" rel="noopener">${l('部署指南', 'Setup guide')} ↗</a><a href="${github}" target="_blank" rel="noopener">GitHub ↗</a></nav></div></footer>`;
  return `<!doctype html><html lang="${l('zh-CN', 'en')}"${o.appChrome ? ` class="is-app${o.transparentBackground ? ' is-transparent' : ''}"` : ''}><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><meta name="color-scheme" content="light dark">
<title>${esc(o.title)}</title>${o.description ? `<meta name="description" content="${esc(o.description)}">` : ''}
${o.og ? `<meta property="og:title" content="${esc(o.og.title)}"><meta property="og:description" content="${esc(o.og.description)}"><meta property="og:url" content="${esc(o.og.url)}"><meta property="og:type" content="website"><meta property="og:site_name" content="众声 VoxPop"><meta name="twitter:card" content="summary">` : ''}
<link rel="icon" href="/favicon.svg" type="image/svg+xml"><link rel="stylesheet" href="/assets/app.css">
${THEME_BOOT}${accentStyle(o.accent || '')}
<script id="vp-locale" type="application/json">${jsonForScript(dictFor(loc))}</script><script src="/assets/app.js" defer></script>${o.head || ''}</head>
<body id="app"${o.embed ? ` class="is-embed${o.appChrome ? ' is-app' : ''}"` : ''}${o.preview ? ' data-preview' : ''}${o.privatePage ? ' data-no-analytics' : ''}${o.createEndpoint ? ` data-create-endpoint="${esc(o.createEndpoint)}"` : ''}>
${o.embed ? '' : `<a class="skip" href="#view">${l('跳至正文', 'Skip to content')}</a>${header}`}
<main id="view" tabindex="-1" class="rail view ${o.embed ? 'embedded' : o.width || 'wide'}">${o.embed && !o.appChrome ? `<div class="embed-display">${tools}</div>` : ''}${o.body}</main>${o.embed ? '' : footer}</body></html>`;
}

export function notFoundBody(loc: Locale = 'zh', embed = false): string {
  const l = words(loc);
  return `<section class="panel missing"><h1>${l('找不到这份内容', 'This page is unavailable')}</h1><p>${t(loc, 'notFoundDesc')}</p><a class="btn" href="${esc(localPath('/', loc))}"${embed ? ' target="_blank" rel="noopener"' : ''}>${t(loc, 'backHome')}</a></section>`;
}
