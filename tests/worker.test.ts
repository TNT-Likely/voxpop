import { randomUUID } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { Miniflare } from 'miniflare';
import { unstable_splitSqlQuery } from 'wrangler';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { getAppSourceCounts, getCrossAnalysis, getDailySeries, getPoll, getPollPageviews, type ResultsPayload } from '../src/lib/db';
import { readResultFilters, untagged } from '../src/lib/result-filters';
import { api } from '../src/routes/api';
import { isoWeekKey, utcDayStartSec } from '../src/lib/util';

const origin = 'https://voxpop.test';
const password = 'local-regression-admin';
const questions = [
  { type: 'single', title: '入口', titleEn: 'Entry', optionsText: '首页\n应用', optionsTextEn: 'Home\nApp' },
  { type: 'multi', title: '偏好', titleEn: 'Preferences', required: false, maxChoices: 2, options: [
    { label: '甲', labelEn: 'Alpha' }, { label: '乙' }, { label: '丙', labelEn: 'Gamma' },
  ] },
  { type: 'cascade', title: '地区', titleEn: 'Region', required: false, options: [
    { label: '亚洲', labelEn: 'Asia' }, { label: '东亚', labelEn: 'East Asia', depth: 1 },
    { label: '上海', labelEn: 'Shanghai', depth: 2 }, { label: '欧洲', labelEn: 'Europe' },
  ] },
  { type: 'text', title: '备注', titleEn: 'Note', required: false },
];

let worker: Miniflare;
let workerCode: string;
let db: Awaited<ReturnType<Miniflare['getD1Database']>>;
let adminCookie: string;
const visitor = () => 'vp_vid=' + randomUUID();
const fetchPage = (path: string, init: RequestInit = {}) => worker.dispatchFetch(origin + path, { redirect: 'manual', ...init });
const post = (path: string, body: unknown, cookie = '', extraHeaders: Record<string, string> = {}) =>
  fetchPage(path, {
    method: 'POST', headers: { 'content-type': 'application/json', origin, cookie, ...extraHeaders },
    body: JSON.stringify(body),
  });
const asAdmin = () => ({ headers: { cookie: adminCookie } });
const pollBody = (overrides: Record<string, unknown> = {}) => ({
  title: '产品调研', titleEn: 'Product survey', questions, ...overrides,
});

interface PollPage {
  locale: string;
  view: string;
  receipt: string | null;
  results: ResultsPayload | null;
  questions: { id: string; options: { id: string; label: string }[] }[];
}
async function pollPage(path: string, headers: Record<string, string> = {}): Promise<PollPage> {
  const res = await fetchPage(path, { headers });
  expect(res.status).toBe(200);
  const html = await res.text();
  const data = html.match(/<script\b[^>]*\bid="vp-data"[^>]*>([^<]*)<\/script>/);
  expect(data, 'poll page embeds its client state').not.toBeNull();
  return JSON.parse(data![1]);
}

async function createAdminPoll(overrides: Record<string, unknown> = {}) {
  const response = await post('/api/admin/polls', pollBody(overrides), adminCookie);
  expect(response.status).toBe(200);
  return (await response.json() as { id: string }).id;
}

async function migrate(database: typeof db) {
  const dir = new URL('../migrations/', import.meta.url);
  const migrations = (await readdir(dir)).filter(name => name.endsWith('.sql')).sort();
  for (const file of migrations) {
    const sql = await readFile(new URL(file, dir), 'utf8');
    await database.batch(unstable_splitSqlQuery(sql).map(statement => database.prepare(statement)));
  }
}

beforeAll(async () => {
  const entry = fileURLToPath(new URL('../src/index.ts', import.meta.url));
  const bundle = await build({ entryPoints: [entry], bundle: true, write: false, format: 'esm', target: 'es2022',
    external: ['cloudflare:workers'] });
  workerCode = bundle.outputFiles[0].text;
  worker = new Miniflare({
    modules: true, script: workerCode, compatibilityDate: '2025-10-01',
    cf: false, cache: true, d1Databases: ['DB'], bindings: { ADMIN_KEY: password, SERVER_SALT: 'local-regression-salt', APP_METRICS_ENABLED: 'true' },
    outboundService: () => new Response('External fetch disabled in local tests', { status: 502 }),
  });
  db = await worker.getD1Database('DB');
  await migrate(db);
  const login = await fetchPage('/admin/login', {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', origin },
    body: new URLSearchParams({ password }).toString(),
  });
  expect([302, 303]).toContain(login.status);
  adminCookie = login.headers.getSetCookie().find(value => value.startsWith('vp_admin='))!.split(';')[0];
}, 30_000);

afterAll(async () => { await worker?.dispose(); });

it('records one response and one event under contention, and counts respondents for each question', async () => {
  const id = await createAdminPoll({ resultPolicy: 'after_vote', extraKeys: 'source,campaign' });
  const cookie = visitor();
  const endpoint = '/api/polls/' + id;
  const form = await pollPage('/p/' + id + '?lang=en', { cookie });
  expect(form.results).toBeNull();
  expect((await fetchPage(endpoint + '/results')).status).toBe(403);
  const [single, multi, cascade, note] = form.questions;
  const oneChoice = { questionId: single.id, optionIds: [single.options[0].id] };
  const privateNote = 'Admin only, "quoted"';
  const answers = [
    oneChoice, { questionId: multi.id, optionIds: multi.options.slice(0, 2).map(o => o.id) },
    { questionId: cascade.id, optionIds: [cascade.options[2].id] }, { questionId: note.id, text: privateNote },
  ];
  const data = { answers, lang: 'en', dims: { device: 'mobile', os: 'iOS', browser: 'Safari' }, sessionId: randomUUID() };
  const submissions = await Promise.all(Array.from({ length: 5 }, () => post(endpoint + '/respond', data, cookie)));
  expect(submissions.map(res => res.status).sort()).toEqual([200, 409, 409, 409, 409]);
  const success = await submissions.find(res => res.status === 200)!.json() as { receipt: string; results: ResultsPayload };
  expect(success.receipt).toMatch(/^[a-f0-9-]{36}$/);
  expect(success.results.questions[3]).toMatchObject({ answerCount: 1 });
  expect(success.results.questions[3]).not.toHaveProperty('texts');
  for (const duplicate of submissions.filter(res => res.status === 409)) {
    expect(await duplicate.json()).toMatchObject({ error: 'already_responded', receipt: success.receipt });
  }
  await post('/api/t', { type: 'respond', poll_id: id }, cookie);
  expect(await db.prepare("SELECT COUNT(*) AS n FROM events WHERE poll_id=? AND type='respond'").bind(id).first('n')).toBe(1);
  expect(await db.prepare('SELECT COUNT(*) AS n FROM answers WHERE response_id=?').bind(success.receipt).first('n')).toBe(5);
  const returned = await pollPage('/p/' + id + '/results?lang=zh', { cookie });
  expect(returned).toMatchObject({ receipt: success.receipt, results: { total: 1 }, locale: 'zh' });
  expect((await fetchPage(endpoint + '/results?lang=en')).status).toBe(403);

  expect((await post(endpoint + '/respond', {
    answers: [oneChoice, { questionId: multi.id, optionIds: [multi.options[0].id] },
      { questionId: cascade.id, optionIds: [cascade.options[3].id] }],
    lang: 'zh', dims: { device: 'desktop' },
  }, visitor())).status).toBe(200);
  expect((await post(endpoint + '/respond', { answers: [oneChoice], lang: 'en', dims: { device: 'mobile' } }, visitor())).status).toBe(200);
  const resultResponse = await fetchPage(endpoint + '/results?lang=en', { headers: { cookie } });
  expect(resultResponse.headers.get('cache-control')).toContain('no-store');
  const results = await resultResponse.json() as ResultsPayload;
  expect(results).toMatchObject({ total: 3, breakdown: { device: { mobile: 2, desktop: 1 }, lang: { zh: 1, en: 2 } } });
  expect(results.questions[1]).toMatchObject({ title: 'Preferences', answerCount: 2, options: [
    { label: 'Alpha', count: 2, percent: 100 }, { label: '乙', count: 1, percent: 50 }, { label: 'Gamma', count: 0, percent: 0 },
  ] });
  expect(results.questions[2]).toMatchObject({ answerCount: 2, options: [
    { label: 'Asia', count: 1, percent: 50, children: [{ label: 'East Asia', count: 1, children: [{ label: 'Shanghai', count: 1 }] }] },
    { label: 'Europe', count: 1, percent: 50 },
  ] });
  expect(results.questions[3]).toMatchObject({ answerCount: 1 });
  expect(results.questions[3]).not.toHaveProperty('texts');
  const posterPath = '/p/' + id + '/share?poster=results&lang=en';
  const poster = await (await fetchPage(posterPath, { headers: { cookie } })).text();
  const config = JSON.parse(poster.match(/id="share-data"[^>]*>([^<]*)<\/script>/)![1]);
  expect(config.report.questions[1]).toMatchObject({ answerCount: 2, options: [
    { percent: 100 }, { percent: 50 }, { percent: 0 },
  ] });
  expect(poster).not.toContain(privateNote);
  const invitation = await (await fetchPage(posterPath)).text();
  expect(invitation).toContain('"report":null');
  expect(invitation).not.toContain('id="poster-question"');

  const telemetry = await post('/api/t', {
    type: 'pageview', poll_id: id, path: '/p/' + id, referrer: origin + '/ref?tracking=private',
    extra: { source: 'release', campaign: 'invalid value', other: 'discarded' }, session_id: randomUUID(),
  }, cookie);
  expect(telemetry.status).toBe(204);
  expect(await db.prepare("SELECT referrer,extra FROM events WHERE poll_id=? AND type='pageview'").bind(id).first())
    .toEqual({ referrer: 'voxpop.test', extra: '{"source":"release"}' });
  const analysis = await getCrossAnalysis(db, (await getPoll(db, id))!, 'en');
  expect(analysis.extraDist).toEqual({ source: { release: 1 } });
  expect(analysis.cross.find(q => q.id === multi.id)?.rows[0]).toMatchObject({ label: 'Alpha', counts: { mobile: 1, desktop: 1 } });
  expect(analysis.crossLang.find(q => q.id === multi.id)?.rows[0]).toMatchObject({ counts: { en: 1, zh: 1 } });
  const exportPath = '/admin/polls/' + id + '/export';
  expect((await fetchPage(exportPath)).status).toBe(401);
  expect((await fetchPage(exportPath + '?format=csv')).status).toBe(401);
  const exported = await (await fetchPage(exportPath, asAdmin())).json() as { answers: unknown[]; responses: unknown[] };
  expect(exported.responses).toHaveLength(3);
  expect(exported.answers).toContainEqual(expect.objectContaining({ text_value: privateNote }));
  const csv = await fetchPage(exportPath + '?format=csv', asAdmin());
  expect(csv.headers.get('content-type')).toContain('text/csv');
  expect(await csv.text()).toContain('"Admin only, ""quoted"""');
  const adminReport = await fetchPage('/admin/p/' + id + '?tab=results&lang=en', asAdmin());
  expect(adminReport.status).toBe(200);
  expect(await adminReport.text()).toContain('Admin only, &quot;quoted&quot;');
  const audience = await fetchPage('/admin/p/' + id + '?tab=audience&lang=en', asAdmin());
  expect(audience.status).toBe(200);
  expect(await audience.text()).toContain('release');
});

it('keeps language variants distinct in shared results and honors participant language switches', async () => {
  const id = await createAdminPoll({ resultPolicy: 'always' });
  const resultPath = '/api/polls/' + id + '/results';
  const resultTitle = async (path: string, headers: Record<string, string> = {}) => {
    const res = await fetchPage(path, { headers });
    expect(res.status).toBe(200);
    const payload = await res.json() as ResultsPayload;
    return { headers: res.headers, title: payload.questions[0].title };
  };
  const en = await resultTitle(resultPath + '?lang=en', { cookie: 'vp_lang=zh' });
  expect(en.title).toBe('Entry');
  expect(en.headers.get('cache-control')).toContain('public');
  await expect.poll(async () => (await resultTitle(resultPath + '?lang=en')).headers.get('x-cache')).toBe('HIT');
  expect((await resultTitle(resultPath + '?lang=zh')).title).toBe('入口');
  const cookie = await resultTitle(resultPath, { cookie: 'vp_lang=en', 'accept-language': 'zh-CN' });
  expect(cookie.title).toBe('Entry');
  expect(cookie.headers.get('cache-control')).toContain('no-store');
  expect(cookie.headers.get('vary')).toMatch(/cookie/i);
  const preferred = await resultTitle(resultPath, { 'accept-language': 'zh-CN, zh;q=0.9, en;q=0.5' });
  expect(preferred.title).toBe('入口');
  expect((await resultTitle(resultPath, { 'accept-language': 'en-US,zh-CN;q=0.5' })).title).toBe('Entry');
  const switched = await fetchPage('/p/' + id + '?lang=en', { headers: { cookie: 'vp_lang=zh' } });
  expect(switched.headers.getSetCookie().some(c => c.startsWith('vp_lang=en;'))).toBe(true);
  expect((await pollPage('/embed/' + id, { cookie: 'vp_lang=en' })).locale).toBe('en');
  expect((await pollPage('/p/' + id + '/results?lang=zh', { cookie: 'vp_lang=en' })).locale).toBe('zh');
});

it('enforces after-close visibility before closing and again after reopening a cached poll', async () => {
  const id = await createAdminPoll({ resultPolicy: 'after_close' });
  const resultPath = '/api/polls/' + id + '/results?lang=en';
  const cookie = visitor();
  const form = await pollPage('/p/' + id, { cookie });
  const payload = { answers: [{ questionId: form.questions[0].id, optionIds: [form.questions[0].options[0].id] }] };
  const submit = await post('/api/polls/' + id + '/respond', payload, cookie);
  expect(await submit.json()).toMatchObject({ ok: true, results: null });
  expect((await fetchPage(resultPath, { headers: { cookie } })).status).toBe(403);
  const close = await fetchPage('/admin/polls/' + id + '/close', { method: 'POST', ...asAdmin() });
  expect([302, 303]).toContain(close.status);
  const closed = await fetchPage(resultPath);
  expect(await closed.json()).toMatchObject({ total: 1 });
  expect((await post('/api/polls/' + id + '/respond', payload, visitor())).status).toBe(403);
  const reopen = await fetchPage('/admin/polls/' + id + '/open', {
    method: 'POST', headers: { cookie: adminCookie, 'content-type': 'application/x-www-form-urlencoded' }, body: '',
  });
  expect([302, 303]).toContain(reopen.status);
  expect((await fetchPage(resultPath)).status).toBe(403);
  await db.prepare("UPDATE polls SET close_at=unixepoch()-1 WHERE id=?").bind(id).run();
  expect((await fetchPage(resultPath)).status).toBe(200);
});

it('keeps public polls link-only, retries a draft once, and caps simultaneous public creations', async () => {
  const path = '/api/public/polls';
  const shared = pollBody({ apps: 'beecount', channels: 'ipa', visibility: 'listed', extraKeys: 'source', requestId: randomUUID() });
  const [one, retry] = await Promise.all([post(path, shared), post(path, shared)]);
  expect(one.status).toBe(200);
  expect(retry.status).toBe(200);
  const published = await one.json() as { id: string };
  expect(await retry.json()).toMatchObject({ id: published.id });
  expect(await db.prepare('SELECT apps,channels,visibility,extra_keys,dedup_mode FROM polls WHERE id=?').bind(published.id).first())
    .toEqual({ apps: '', channels: '', visibility: 'unlisted', extra_keys: '', dedup_mode: 'device' });
  const burst = await Promise.all(Array.from({ length: 6 }, () => post(path, { ...shared, requestId: randomUUID() })));
  expect(burst.filter(r => r.status === 200)).toHaveLength(4);
  const blocked = burst.filter(r => r.status === 429);
  expect(blocked).toHaveLength(2);
  for (const res of blocked) expect(await res.json()).toEqual({ error: 'daily_limit' });
  expect(await (await post(path, shared)).json()).toMatchObject({ id: published.id });

  const targeted = await createAdminPoll({ apps: 'beecount', channels: 'ipa', visibility: 'unlisted' });
  const feed = async (app: string, channel: string) => {
    const res = await fetchPage('/api/app/polls?lang=en&app=' + app + '&channel=' + channel);
    expect(res.headers.get('access-control-allow-origin')).toBe('*');
    return (await res.json() as { polls: { id: string; url: string; title: string }[] }).polls;
  };
  const included = await feed('beecount', 'ipa');
  expect(included.map(p => p.id)).not.toContain(published.id);
  const entry = included.find(p => p.id === targeted);
  expect(entry?.title).toBe('Product survey');
  expect(new URL(entry!.url).searchParams.get('lang')).toBe('en');
  expect((await feed('beecount', 'apk')).map(p => p.id)).not.toContain(targeted);
  expect((await feed('panwatch', 'ipa')).map(p => p.id)).not.toContain(targeted);
  const dashboard = await fetchPage('/admin?lang=en&app=beecount&channel=ipa', asAdmin());
  expect(dashboard.status).toBe(200);
  expect(await dashboard.text()).toContain('/admin/p/' + targeted);
  const preview = await fetchPage('/admin/p/' + targeted + '?tab=distribution&lang=en&app=beecount&channel=ipa', asAdmin());
  expect(await preview.text()).toContain('data-match="true"');
  for (const legacy of ['/p/' + published.id, '/embed/' + published.id]) {
    const page = await pollPage(legacy);
    expect(page.questions).toHaveLength(questions.length);
  }
});

it('grants a new public creator access to one poll and replaces previously shared management access', async () => {
  const creator = await fetchPage('/new?lang=en');
  const browser = creator.headers.getSetCookie().find(c => c.startsWith('__Host-vp_creator='))!;
  expect(browser).toContain('HttpOnly');
  expect(browser).toContain('SameSite=Lax');
  const browserCookie = browser.split(';')[0];
  const draft = pollBody({ ownerManagement: true, title: '新自助问卷', titleEn: 'New self-service poll', requestId: randomUUID() });
  const address = { 'CF-Connecting-IP': '192.0.2.14' };
  const published = await post('/api/public/polls', draft, browserCookie, address);
  expect(published.status).toBe(200);
  const { id } = await published.json() as { id: string };
  expect(await (await post('/api/public/polls', draft, browserCookie, address)).json()).toEqual({ ok: true, id });
  const pollPath = '/p/' + id, manage = '/manage/' + id;
  const original = { headers: { cookie: browserCookie } };
  expect(await (await fetchPage(pollPath + '/published', original)).text()).toContain(manage);
  expect(await (await fetchPage('/my-polls?lang=en', original)).text()).toContain('New self-service poll');
  expect(await (await fetchPage('/my-polls?lang=en')).text()).not.toContain('New self-service poll');

  const ballot = await fetchPage(pollPath + '?lang=en');
  expect(await ballot.text()).toContain('Written answers are visible to the poll creator');
  const [choice, , , note] = (await pollPage(pollPath)).questions;
  const answers = [
    { questionId: choice.id, optionIds: [choice.options[0].id] },
    { questionId: note.id, text: 'A private suggestion for the creator' },
  ];
  expect((await post('/api/polls/' + id + '/respond', { answers }, visitor())).status).toBe(200);
  expect((await fetchPage('/api/polls/' + id + '/results', original)).status).toBe(403);
  const report = await fetchPage(manage + '?lang=en', original);
  expect(report.headers.get('cache-control')).toBe('private, no-store');
  expect(report.headers.get('referrer-policy')).toBe('same-origin');
  const html = await report.text();
  expect(html).toContain('data-no-analytics');
  expect(html).toContain(answers[1].text);
  const firstToken = html.match(/id="management-link"[^>]*#[a-f0-9]{64}(?=")/)![0].split('#')[1];
  expect(await (await fetchPage(manage)).text()).not.toContain(answers[1].text);
  expect((await fetchPage(manage + '/export')).status).toBe(403);
  const unlocked = await post(manage + '/unlock', { token: firstToken });
  expect(unlocked.status).toBe(200);
  const delegate = unlocked.headers.getSetCookie().find(c => c.startsWith('__Secure-vp_manager='))!;
  expect(delegate).toContain('Path=' + manage);
  const delegation = { headers: { cookie: delegate.split(';')[0] } };
  const csv = await (await fetchPage(manage + '/export', delegation)).text();
  expect(csv).toContain(answers[1].text);
  expect(csv.split('\r\n')[0]).toBe('response_id,submitted_at,lang,question,answer,question_id,option_id,option_path');
  const json = await (await fetchPage('/admin/polls/' + id + '/export', asAdmin())).text();
  expect(json).not.toContain('owner_browser_hash');
  expect(json).not.toContain('owner_link_nonce');

  const legacy = await post('/api/public/polls', pollBody({ title: 'Legacy client' }), browserCookie, address);
  const legacyPath = '/manage/' + (await legacy.json() as { id: string }).id;
  expect((await fetchPage(legacyPath + '/export', original)).status).toBe(403);
  expect((await fetchPage(legacyPath + '/export', delegation)).status).toBe(403);
  expect((await post(manage + '/close', {})).status).toBe(403);
  expect((await post(manage + '/rotate', {}, browserCookie)).status).toBe(303);
  expect((await post(manage + '/unlock', { token: firstToken })).status).toBe(403);
  expect((await fetchPage(manage + '/export', delegation)).status).toBe(403);
  expect((await fetchPage(manage + '/export', original)).status).toBe(200);
  const next = await (await fetchPage(manage, original)).text();
  const newToken = next.match(/id="management-link"[^>]*#[a-f0-9]{64}(?=")/)![0].split('#')[1];
  expect(newToken).not.toBe(firstToken);
  const second = await post(manage + '/unlock', { token: newToken });
  expect(second.status).toBe(200);
  expect((await post(manage + '/close', {}, second.headers.getSetCookie()[0].split(';')[0])).status).toBe(303);
  expect((await post('/api/polls/' + id + '/respond', { answers }, visitor())).status).toBe(403);
  const publicResults = await (await fetchPage('/api/polls/' + id + '/results')).text();
  expect(publicResults).not.toContain(answers[1].text);
  expect(publicResults).toContain('"total":1');
});

it('counts successful responses by registered app entry and exports distinct bilingual cascade paths', async () => {
  const id = await createAdminPoll({ apps: 'beecount', channels: 'appstore,googleplay', visibility: 'unlisted', extraKeys: 'app,channel', questions: [
    { type: 'cascade', required: true, title: '改进哪一块？', titleEn: 'Area', options: [
      { label: '账本', labelEn: 'Ledgers' }, { label: '其他', labelEn: 'Other', depth: 1 },
      { label: '报表', labelEn: 'Reports' }, { label: '其他', labelEn: 'Other', depth: 1 },
    ] },
  ] });
  const [cascade] = (await pollPage('/p/' + id)).questions;
  const source = { src: 'app', app: 'beecount', channel: 'appstore' };
  const other = { ...source, channel: 'googleplay' };
  for (const entry of [source, other]) {
    expect((await post('/api/t', { type: 'pageview', poll_id: id, path: '/p/' + id, source: entry })).status).toBe(204);
  }
  const submit = '/api/polls/' + id + '/respond';
  const first = { answers: [{ questionId: cascade.id, optionIds: [cascade.options[1].id] }], source };
  const participant = visitor();
  expect((await post(submit, first, participant)).status).toBe(200);
  expect((await post(submit, { ...first, source: other }, participant)).status).toBe(409);
  expect((await post(submit, {
    answers: [{ questionId: cascade.id, optionIds: [cascade.options[3].id] }],
    source: { src: 'app', app: 'unregistered', channel: 'unregistered' },
  }, visitor())).status).toBe(200);
  expect(await getAppSourceCounts(db, id)).toEqual([
    { app: 'beecount', channel: 'appstore', responses: 1, pageviews: 1 },
    { app: 'beecount', channel: 'googleplay', responses: 0, pageviews: 1 },
    { app: '', channel: '', responses: 1, pageviews: 0 },
  ]);
  expect((await db.prepare("SELECT source_app, source_channel FROM events WHERE poll_id=? AND type='respond' ORDER BY id")
    .bind(id).all()).results).toEqual([
      { source_app: 'beecount', source_channel: 'appstore' },
      { source_app: '', source_channel: '' },
    ]);
  const exportPath = '/admin/polls/' + id + '/export?format=csv&lang=';
  const [zh, en] = await Promise.all(['zh', 'en'].map(async (lang) => (await fetchPage(exportPath + lang, asAdmin())).text()));
  expect(zh).toContain(`其他,${cascade.id},${cascade.options[1].id},账本 → 其他,beecount,appstore`);
  expect(zh).toContain(`其他,${cascade.id},${cascade.options[3].id},报表 → 其他,,`);
  expect(en).toContain(`Other,${cascade.id},${cascade.options[1].id},Ledgers → Other,beecount,appstore`);
  expect(en).toContain(`Other,${cascade.id},${cascade.options[3].id},Reports → Other,,`);
  const audience = await (await fetchPage('/admin/p/' + id + '?tab=audience&lang=en', asAdmin())).text();
  expect(audience).toContain('Google Play</td><td>1</td><td>0</td>');
  expect(audience).toContain('Unknown source</th><td>—</td><td>1</td>');
  expect(audience).toContain('app=beecount&amp;channel=appstore');
  expect(audience).toContain('app=%7Euntagged&amp;channel=%7Euntagged');
  // Attribution lives on the responses even after the sampled events expire.
  await db.prepare('DELETE FROM events WHERE poll_id=?').bind(id).run();
  expect(await getAppSourceCounts(db, id)).toEqual([
    { app: 'beecount', channel: 'appstore', responses: 1, pageviews: 0 },
    { app: '', channel: '', responses: 1, pageviews: 0 },
  ]);
});

it('applies combined workspace filters to question results, trends, browsing and both exports', async () => {
  const id = await createAdminPoll({ extraKeys: 'app,channel', resultPolicy: 'always' });
  const page = '/admin/p/' + id;
  const exportPath = '/admin/polls/' + id + '/export';
  const [single, multi, , note] = (await pollPage('/p/' + id)).questions;
  const dayStart = utcDayStartSec(-3);
  const day = new Date(dayStart * 1000).toISOString().slice(0, 10);
  const appStore = { src: 'app', app: 'beecount', channel: 'appstore' };
  const base = { lang: 'zh', dims: { os: 'iOS', device: 'mobile', browser: 'Safari' }, source: appStore };
  async function respond(text: string, ts: number, metadata: Record<string, unknown> = {}, country = 'CN') {
    const response = await post('/api/polls/' + id + '/respond', {
      ...base, ...metadata,
      answers: [
        { questionId: single.id, optionIds: [single.options[0].id] },
        { questionId: multi.id, optionIds: multi.options.slice(0, 2).map(option => option.id) },
        { questionId: note.id, text },
      ],
    }, visitor(), { 'CF-IPCountry': country });
    expect(response.status).toBe(200);
    const { receipt } = await response.json() as { receipt: string };
    await db.prepare('UPDATE responses SET created_at=? WHERE id=?').bind(ts, receipt).run();
    return receipt;
  }
  const matched = await respond('Match-summary', dayStart);
  await respond('Other-language', dayStart, { lang: 'en', dims: { os: 'iOS', device: 'tablet', browser: 'Safari' } }, 'US');
  await respond('Next-day', dayStart + 86400);
  await respond('Other-channel', dayStart, {
    source: { ...appStore, channel: 'googleplay' }, dims: { os: 'Android', device: 'mobile', browser: 'Chrome' },
  });
  const legacy = await respond('No-channel', dayStart, { source: undefined });

  for (const channel of ['appstore', 'googleplay']) {
    await db.prepare(`INSERT INTO events (poll_id,type,ts,device,os,browser,lang,country,source_app,source_channel)
      VALUES (?,'pageview',?,'mobile','iOS','Safari','zh','CN','beecount',?)`).bind(id, dayStart, channel).run();
  }
  await db.prepare(`INSERT INTO event_daily (poll_id,type,day,device,os,browser,country,pv,uv)
    VALUES (?,'pageview',?,'mobile','iOS','Safari','CN',8,8)`).bind(id, day).run();

  const query = new URLSearchParams({
    app: 'beecount', channel: 'appstore', device: 'mobile', os: 'iOS',
    browser: 'Safari', language: 'zh', country: 'CN', from: day, to: day,
  });
  const selection = readResultFilters(query)!;
  expect(await getDailySeries(db, id, 7, selection)).toEqual([{ day, responses: 1, pageviews: 1 }]);
  expect(await getPollPageviews(db, id, selection)).toBe(1);
  const archivedSelection = readResultFilters(new URLSearchParams({ device: 'mobile', from: day, to: day }))!;
  expect(await getPollPageviews(db, id, archivedSelection)).toBe(8);

  const filtered = await fetchPage(page + '?tab=results&lang=en&' + query, asAdmin());
  expect(filtered.status).toBe(200);
  const html = await filtered.text();
  expect(html).toContain('<span>Filtered responses</span><b>1</b>');
  expect(html).toContain('<span>Filtered views</span><b>1</b>');
  expect(html).toContain('Match-summary');
  expect(html).not.toMatch(/Other-language|Next-day|Other-channel|No-channel/);
  expect(html).toContain('Alpha</span><small>1 · 100%</small>');
  expect(html).toContain('乙</span><small>1 · 100%</small>');
  expect(html).toContain('channel=appstore');
  expect(html).toContain('last 180 days of sampled events');
  const quickFilters = html.match(/<form[^>]*result-channel-filter[^>]*>([\s\S]*?)<\/form>/)?.[1];
  const moreFilters = html.match(/<form[^>]*data-result-filter-form[^>]*>([\s\S]*?)<\/form>/)?.[1];
  expect(quickFilters).toContain('<select name="channel">');
  expect(quickFilters).toContain('<input type="hidden" name="device" value="mobile">');
  expect(moreFilters).toContain('<input type="hidden" name="channel" value="appstore">');
  expect(moreFilters).toContain('<select name="device">');
  expect(html).toContain('aria-haspopup="dialog" aria-controls="result-filter-dialog"');
  expect(html).toContain('<li><span>Device</span> Phone</li>');

  const json = await (await fetchPage(exportPath + '?' + query, asAdmin())).json() as {
    responses: { id: string }[]; answers: { response_id: string }[];
  };
  expect(json.responses.map(row => row.id)).toEqual([matched]);
  expect(json.answers).toHaveLength(4);
  expect(json.answers.every(row => row.response_id === matched)).toBe(true);
  const csv = await (await fetchPage(exportPath + '?format=csv&' + query, asAdmin())).text();
  expect(csv).toContain('Match-summary');
  expect(csv).toContain('source_app,source_channel');
  expect(csv).not.toMatch(/Other-language|Next-day|Other-channel|No-channel/);
  const noChannel = await (await fetchPage(exportPath + '?channel=' + encodeURIComponent(untagged), asAdmin()))
    .json() as { responses: { id: string }[] };
  expect(noChannel.responses.map(row => row.id)).toEqual([legacy]);
  const noMatches = await (await fetchPage(page + '?lang=en&channel=ipa', asAdmin())).text();
  expect(noMatches).toContain('No responses match these filters');

  expect((await fetchPage(page + '?from=2026-02-31', asAdmin())).status).toBe(400);
  expect((await fetchPage(exportPath + '?from=2026-03-02&to=2026-03-01', asAdmin())).status).toBe(400);
  expect((await fetchPage(exportPath + '?' + query)).status).toBe(401);
  const publicResult = await (await fetchPage('/api/polls/' + id + '/results?' + query)).json() as ResultsPayload;
  expect(publicResult.total).toBe(5);
});

it('shows all registered deployment channels and distinguishes targeting, expiry and closure', async () => {
  const id = await createAdminPoll({ apps: 'beecount', channels: 'appstore', visibility: 'unlisted' });
  const distribution = (app: string) => fetchPage('/admin/p/' + id + '?tab=distribution&lang=en&app=' + app, asAdmin());
  const html = await (await distribution('beecount')).text();
  for (const channel of ['appstore', 'googleplay', 'apk', 'ipa'])
    expect(html).toContain(`data-channel="${channel}" data-match="${channel === 'appstore'}"`);
  expect(html).toContain('This channel is outside the targeting');
  expect(await (await distribution('panwatch')).text()).toContain('This app is outside the targeting');
  await db.prepare('UPDATE polls SET close_at=1 WHERE id=?').bind(id).run();
  const expired = await (await distribution('beecount')).text();
  expect(expired).toContain('data-channel="appstore" data-match="false"');
  expect(expired).toContain('The deadline has passed');
  expect((await post('/admin/polls/' + id + '/close', {}, adminCookie)).status).toBe(303);
  expect(await (await distribution('beecount')).text()).toContain('The poll was closed manually');
  const feed = await (await fetchPage('/api/app/polls?app=beecount&channel=appstore&lang=en')).json() as { polls: { id: string }[] };
  expect(feed.polls.some(p => p.id === id)).toBe(false);
});

it('combines archived history, unprocessed days and live pageviews without counting overlapping rows twice', async () => {
  const id = await createAdminPoll();
  const day = 86400;
  const today = Math.floor(Date.now() / 1000 / day) * day;
  const date = (offset: number) => new Date((today + offset * day) * 1000).toISOString().slice(0, 10);
  const archive = (offset: number, pv: number, country = '') => db.prepare(
    "INSERT INTO event_daily(day,poll_id,type,country,pv) VALUES (?,?,'pageview',?,?)"
  ).bind(date(offset), id, country, pv);
  const raw = (offset: number) => db.prepare("INSERT INTO events(type,poll_id,ts) VALUES ('pageview',?,?)").bind(id, today + offset * day + 1);
  await db.batch([
    archive(-200, 12), archive(-2, 4, 'CN'), archive(-2, 3, 'US'), archive(0, 99),
    raw(-200), raw(-2), raw(-1), raw(-1), raw(0), raw(0), raw(0),
  ]);
  const checkCounts = async () => {
    expect(await getPollPageviews(db, id)).toBe(24);
    expect((await getDailySeries(db, id, 4)).map(point => point.pageviews)).toEqual([0, 7, 2, 3]);
  };
  await checkCounts();
  await db.prepare('DELETE FROM event_daily WHERE poll_id=? AND day=?').bind(id, date(0)).run();
  for (let n = 0; n < 2; n++) {
    const rollup = await fetchPage('/admin/cron/run', { method: 'POST', ...asAdmin() });
    expect(await rollup.json()).toMatchObject({ ok: true });
    await checkCounts();
  }
  expect(await db.prepare("SELECT COUNT(*) AS n FROM events WHERE poll_id=? AND ts<?").bind(id, today - 180 * day).first('n')).toBe(0);
});
it('requires configured verification for publishing and responding, and keeps failed attempts out of D1', async () => {
  const verified = new Miniflare({
    modules: true, script: workerCode, compatibilityDate: '2025-10-01', cf: false, d1Databases: ['DB'],
    bindings: { SERVER_SALT: 'test-only', TURNSTILE_SITE_KEY: 'local-site', TURNSTILE_SECRET_KEY: 'local-secret' },
    outboundService: async req => {
      expect(req.url).toEqual('https://challenges.cloudflare.com/turnstile/v0/siteverify');
      const body = await req.formData();
      return Response.json({ success: body.get('secret') === 'local-secret' && body.get('response') === 'pass' });
    },
  });
  const cookie = visitor();
  const submit = (path: string, body: unknown) => verified.dispatchFetch(origin + path, {
    method: 'POST', headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify(body),
  });
  try {
    const database = await verified.getD1Database('DB');
    await migrate(database);
    const html = await (await verified.dispatchFetch(origin + '/new?lang=en')).text();
    expect(html).toContain('api.js?render=explicit');
    const draft = { title: '验证', questions: [{ type: 'text', title: '留言' }] };
    for (const token of ['', 'expired']) {
      const res = await submit('/api/public/polls', { ...draft, turnstileToken: token });
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error: 'captcha_failed' });
    }
    const created = await submit('/api/public/polls', { ...draft, turnstileToken: 'pass' });
    expect(created.status).toBe(200);
    const { id } = await created.json() as { id: string };
    const questionId = await database.prepare('SELECT id FROM questions WHERE poll_id=?').bind(id).first('id');
    const answers = [{ questionId, text: 'test' }];
    const path = '/api/polls/' + id + '/respond';
    expect((await submit(path, { answers, turnstileToken: 'expired' })).status).toBe(400);
    expect(await database.prepare('SELECT COUNT(*) FROM responses').first('COUNT(*)')).toBe(0);
    expect((await submit(path, { answers, turnstileToken: 'pass' })).status).toBe(200);
    expect(await database.prepare("SELECT COUNT(*) FROM events WHERE type='respond'").first('COUNT(*)')).toBe(1);
  } finally {
    await verified.dispose();
  }
});
it('runs both independent rollups from one scheduled event through the demo maintenance binding', async () => {
  const shared = { modules: true as const, compatibilityDate: '2025-10-01' };
  const pair = new Miniflare({
    cf: false,
    workers: [
      {
        ...shared, name: 'primary', d1Databases: { DB: 'primary-db' },
        serviceBindings: { DEMO_MAINTENANCE: { name: 'demo', entrypoint: 'DailyMaintenance' } },
        modules: [
          {
            type: 'ESModule', path: 'trigger.mjs', contents: [
              "import app from './app.mjs';",
              'export default { async fetch(req, env) {',
              '  const pending = [];',
              '  app.scheduled({}, env, { waitUntil: (task) => pending.push(task) });',
              '  await Promise.all(pending); return new Response("completed");',
              '}};',
            ].join('\n'),
          },
          { type: 'ESModule', path: 'app.mjs', contents: workerCode },
        ],
      },
      { ...shared, name: 'demo', script: workerCode, d1Databases: { DB: 'demo-db' } },
    ],
  });
  try {
    const primary = await pair.getD1Database('DB', 'primary'), demo = await pair.getD1Database('DB', 'demo');
    for (const [database, name] of [[primary, 'primary'], [demo, 'demo']] as const) {
      await migrate(database);
      await database.prepare("INSERT INTO events(type,poll_id,ts) VALUES('pageview',?,unixepoch()-86400)").bind(name).run();
    }
    for (let i = 0; i < 2; i++) {
      expect(await (await pair.dispatchFetch(origin)).text()).toBe('completed');
    }
    for (const [database, name] of [[primary, 'primary'], [demo, 'demo']] as const) {
      expect((await database.prepare('SELECT poll_id,pv FROM event_daily').all()).results).toEqual([{ poll_id: name, pv: 1 }]);
    }
    expect((await (await pair.getWorker('demo')).fetch(origin + '/rollup')).status).toBe(404);
  } finally {
    await pair.dispose();
  }
});

const activityQuery = (days: string, id = randomUUID()) =>
  new URLSearchParams({ activity_id: id, activity_days: days }).toString();

const utcDay = (offset = 0) => new Date(utcDayStartSec(offset) * 1000).toISOString().slice(0, 10);
const feedPath = (channel: string, query = '', app = 'beecount') =>
  `/api/app/polls?app=${app}&channel=${channel}&${query}`;

async function readAppActivity() {
  const tables = ['app_feed_requests_daily', 'app_activity_anchors', 'app_metrics_daily', 'app_metrics_period', 'app_activity_receipts'];
  const results = await db.batch(tables.map(table => db.prepare(`SELECT * FROM ${table}`)));
  return results.map(result => result.results);
}

it('orders targeted polls first, counts clean ratio hits, and keeps client-batch activity mode working in parallel', async () => {
  await db.batch([
    db.prepare('DELETE FROM app_feed_requests_daily'),
    db.prepare('DELETE FROM app_activity_anchors'),
    db.prepare('DELETE FROM app_metrics_daily'),
    db.prepare('DELETE FROM app_metrics_period'),
    db.prepare('DELETE FROM app_activity_receipts'),
  ]);
  const targetedId = await createAdminPoll({
    title: 'iOS 收费调研', titleEn: 'iOS Pricing', apps: 'beecount', channels: 'appstore', visibility: 'unlisted',
  });
  const universalId = await createAdminPoll({
    title: '通用体验打分', titleEn: 'Universal Rating', apps: 'beecount', channels: '', visibility: 'listed',
  });

  // Clean 4.3.0+ app request (zero-counter ratio mode)
  const cleanRes = await fetchPage(feedPath('appstore', 'lang=zh'), {
    headers: { 'CF-Connecting-IP': '198.51.100.11', 'User-Agent': 'Dart/3.6 (dart:io)' },
  });
  expect(cleanRes.status).toBe(200);
  expect(cleanRes.headers.get('cache-control')).toBe('private, no-store');
  const body = await cleanRes.json() as { polls: { id: string; embedUrl: string; targeted: boolean }[]; activityAck?: string };
  expect(body.activityAck).toBeUndefined();
  const idxTargeted = body.polls.findIndex(p => p.id === targetedId);
  const idxUniversal = body.polls.findIndex(p => p.id === universalId);
  expect(idxTargeted).toBeGreaterThanOrEqual(0);
  expect(idxUniversal).toBeGreaterThan(idxTargeted);
  expect(body.polls[idxTargeted].targeted).toBe(true);
  expect(body.polls[idxUniversal].targeted).toBe(false);
  const embedUrl = new URL(body.polls[idxTargeted].embedUrl);
  expect(embedUrl.pathname).toBe('/embed/' + targetedId);
  expect(embedUrl.searchParams.get('chrome')).toBe('app');
  expect(embedUrl.searchParams.get('channel')).toBe('appstore');

  // Client-batch mode (4.1.x–4.2.x or opted-in apps): records app_metrics_* + receipt + activityAck AND legacy feed hit
  const batchId = randomUUID();
  const batchRes = await fetchPage(feedPath('appstore', activityQuery(`${utcDay()}:3:111`, batchId)), {
    headers: { 'User-Agent': 'Dart/3.5 (dart:io)' },
  });
  expect(batchRes.status).toBe(200);
  expect(await batchRes.json()).toMatchObject({ activityAck: batchId });

  // Older nd/opens query goes to legacy feed bucket without client-batch write
  const olderRes = await fetchPage(feedPath('apk', 'lang=zh&nd=1&nw=1&nm=1&opens=1'), {
    headers: { 'User-Agent': 'Dart/3.5 (dart:io)' },
  });
  expect(olderRes.status).toBe(200);
  expect((await olderRes.json() as { activityAck?: string }).activityAck).toBeUndefined();

  // Browser navigation, bots, unregistered tags and offset>0 must NOT be counted
  for (const [path, headers] of [
    [feedPath('appstore', 'lang=zh'), { 'Sec-Fetch-Mode': 'navigate', 'User-Agent': 'Mozilla/5.0 Safari/605.1.15' }],
    [feedPath('appstore', 'lang=zh'), { 'User-Agent': 'curl/8.7.1' }],
    [feedPath('appstore', 'lang=zh&offset=10'), { 'User-Agent': 'Dart/3.6 (dart:io)' }],
    [feedPath('unknown_channel', 'lang=zh'), { 'User-Agent': 'Dart/3.6 (dart:io)' }],
    [feedPath('apk', 'lang=zh', 'unregistered_app'), { 'User-Agent': 'Dart/3.6 (dart:io)' }],
  ] as const) {
    const res = await fetchPage(path, { headers });
    expect(res.status).toBe(200);
  }

  // Clean APK discovery returns only universal poll and records clean APK hit
  const apkRes = await fetchPage(feedPath('apk', 'lang=zh'), {
    headers: { 'User-Agent': 'Dart/3.6 (dart:io)' },
  });
  expect(apkRes.status).toBe(200);
  const apkBody = await apkRes.json() as { polls: { id: string }[] };
  expect(apkBody.polls.map(p => p.id)).not.toContain(targetedId);
  expect(apkBody.polls.map(p => p.id)).toContain(universalId);

  const embedHtml = await (await fetchPage(`/embed/${targetedId}?src=app&chrome=app&lang=zh`)).text();
  expect(embedHtml).not.toContain('embed-display');
  expect(embedHtml).not.toContain('page-tail');
  expect(embedHtml).not.toContain('/share');

  const [hits, , clientDaily, clientPeriod, receipts] = await readAppActivity();
  expect(hits).toEqual([
    { day: utcDay(), app: 'beecount', channel: 'apk', os: 'Android', bucket: 'clean', hits: 1 },
    { day: utcDay(), app: 'beecount', channel: 'apk', os: 'Android', bucket: 'legacy', hits: 1 },
    { day: utcDay(), app: 'beecount', channel: 'appstore', os: 'iOS', bucket: 'clean', hits: 1 },
    { day: utcDay(), app: 'beecount', channel: 'appstore', os: 'iOS', bucket: 'legacy', hits: 1 },
  ]);
  expect(clientDaily).toEqual([
    { day: utcDay(), app: 'beecount', channel: 'appstore', os: 'iOS', requests: 1, est_dau: 1, opens: 3 },
  ]);
  expect(clientPeriod).toHaveLength(2);
  expect(receipts).toMatchObject([{ batch_id: batchId }]);
  expect(await db.prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name='app_seen_daily'").first()).toBeNull();
});

it('allows transparent app embeds while preserving the form and standard pages', async () => {
  const id = await createAdminPoll({ apps: 'beecount', channels: 'appstore' });
  const embed = `/embed/${id}?preview=1&theme=dark`;
  const paths = [
    embed + '&chrome=app&background=transparent',
    embed + '&chrome=app',
    embed + '&background=transparent',
    `/p/${id}?chrome=app&background=transparent`,
  ];
  const html = await Promise.all(paths.map(async path => {
    const response = await fetchPage(path);
    expect(response.status).toBe(200);
    return response.text();
  }));
  expect(html[0]).toMatch(/<html[^>]*class="is-app is-transparent"/);
  for (const page of html.slice(1)) {
    expect(page).not.toMatch(/<html[^>]*is-transparent/);
  }
  const [transparent, opaque] = await Promise.all([
    pollPage(paths[0]),
    pollPage(paths[1]),
  ]);
  expect(transparent.questions).toEqual(opaque.questions);
});

it('returns the app poll feed without writing metrics when disabled, rate-limited, or D1 write fails', async () => {
  const pollId = await createAdminPoll({ apps: 'beecount', channels: 'appstore' });
  const before = await readAppActivity();
  const env = { DB: db, ADMIN_KEY: password, SERVER_SALT: 'local-regression-salt', APP_METRICS_ENABLED: 'false' };
  const feed = origin + feedPath('appstore', 'lang=zh');
  const response = await api.fetch(new Request(feed, { headers: { 'User-Agent': 'Dart/3.6 (dart:io)' } }), env);
  expect(response.status).toBe(200);
  const body = await response.json() as { polls: { id: string }[] };
  expect(body.polls.map(poll => poll.id)).toContain(pollId);

  const limited = await api.fetch(new Request(feed, { headers: { 'User-Agent': 'Dart/3.6 (dart:io)' } }), {
    ...env, APP_METRICS_ENABLED: 'true', RL: { limit: async () => ({ success: false }) },
  });
  expect(limited.status).toBe(200);
  expect(await readAppActivity()).toEqual(before);

  // Synthetic write failure on feed hits still returns the poll feed cleanly
  await db.prepare(
    `CREATE TRIGGER reject_feed_hit_test BEFORE INSERT ON app_feed_requests_daily
     BEGIN SELECT RAISE(ABORT, 'synthetic write failure'); END`
  ).run();
  try {
    const failed = await fetchPage(feedPath('ipa', 'lang=zh'), { headers: { 'User-Agent': 'Dart/3.6 (dart:io)' } });
    expect(failed.status).toBe(200);
    expect((await failed.json() as { polls: unknown[] }).polls).toEqual(expect.any(Array));
  } finally {
    await db.prepare('DROP TRIGGER reject_feed_hit_test').run();
  }
  expect(await readAppActivity()).toEqual(before);
});

it('retries a failed client-batch activity transaction without losing the poll feed or double counting', async () => {
  await db.batch([
    db.prepare('DELETE FROM app_feed_requests_daily'),
    db.prepare('DELETE FROM app_metrics_daily'),
    db.prepare('DELETE FROM app_metrics_period'),
    db.prepare('DELETE FROM app_activity_receipts'),
  ]);
  const before = await readAppActivity();
  const id = randomUUID();
  const path = feedPath('appstore', activityQuery(`${utcDay()}:2:111`, id));
  await db.prepare(
    `CREATE TRIGGER reject_activity_test BEFORE INSERT ON app_metrics_period
     BEGIN SELECT RAISE(ABORT, 'synthetic write failure'); END`
  ).run();
  try {
    const response = await fetchPage(path);
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body).toMatchObject({ polls: expect.any(Array) });
    expect(body).not.toHaveProperty('activityAck');
    expect(await readAppActivity()).toEqual(before);
  } finally {
    await db.prepare('DROP TRIGGER reject_activity_test').run();
  }

  for (const response of await Promise.all([fetchPage(path, { headers: { 'User-Agent': 'Dart/3.5 (dart:io)' } }), fetchPage(path, { headers: { 'User-Agent': 'Dart/3.5 (dart:io)' } })])) {
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ activityAck: id });
  }
  const [feedHits, , daily, periods, receipts] = await readAppActivity();
  expect(feedHits).toMatchObject([{ bucket: 'legacy', hits: 1 }]);
  expect(daily).toMatchObject([{ requests: 1, est_dau: 1, opens: 2 }]);
  expect(periods).toMatchObject([
    { requests: 1, active: 1, opens: 2 },
    { requests: 1, active: 1, opens: 2 },
  ]);
  expect(receipts).toMatchObject([{ batch_id: id }]);

  for (const badPath of [
    feedPath('appstore', activityQuery(`${utcDay()}:3:111`, id)),
    feedPath('appstore', activityQuery(`${utcDay()}:101:111`)),
    feedPath('appstore', activityQuery(`${utcDay()}:2:111,${utcDay()}:2:000`)),
    feedPath('appstore', activityQuery(`${utcDay(1)}:3:111`)),
    feedPath('appstore', activityQuery(`${utcDay(-8)}:3:111`)),
    feedPath('unknown', activityQuery(`${utcDay()}:3:111`)),
    feedPath('apk', activityQuery(`${utcDay()}:3:111`), 'unregistered'),
  ]) {
    const response = await fetchPage(badPath);
    expect(response.status).toBe(200);
    expect(await response.json()).not.toHaveProperty('activityAck');
  }
  const [, , dailyAfter, periodsAfter, receiptsAfter] = await readAppActivity();
  expect([dailyAfter, periodsAfter, receiptsAfter]).toEqual([daily, periods, receipts]);
});

it('serves both client-counted activity mode and channel-ratio anchor mode on /admin/apps with CSV exports', async () => {
  await db.batch([
    db.prepare('DELETE FROM app_feed_requests_daily'),
    db.prepare('DELETE FROM app_activity_anchors'),
    db.prepare('DELETE FROM app_metrics_daily'),
    db.prepare('DELETE FROM app_metrics_period'),
    db.prepare('DELETE FROM app_activity_receipts'),
  ]);

  const today = utcDay();
  const yesterday = utcDay(-1);
  const tooOld = utcDay(-14);
  const sameWeek = isoWeekKey(yesterday) === isoWeekKey(today);
  const sameMonth = yesterday.slice(0, 7) === today.slice(0, 7);

  // 1. Client-counted mode: offline backfill + current day + period preservation
  const id = randomUUID();
  const res1 = await fetchPage(feedPath('appstore', activityQuery(
    `${tooOld}:9:111,${yesterday}:4:111,${today}:3:1${Number(!sameWeek)}${Number(!sameMonth)}`, id,
  )));
  expect(res1.status).toBe(200);
  expect(await res1.json()).toMatchObject({ activityAck: id });
  expect((await fetchPage(feedPath('appstore', activityQuery(`${today}:2:000`)))).status).toBe(200);
  expect((await fetchPage(feedPath('apk', activityQuery(`${today}:5:111`)))).status).toBe(200);

  const clientDaily = (await db.prepare(
    'SELECT day, channel, os, requests, est_dau, opens FROM app_metrics_daily ORDER BY day, channel'
  ).all()).results;
  expect(clientDaily).toEqual([
    { day: yesterday, channel: 'appstore', os: 'iOS', requests: 0, est_dau: 1, opens: 4 },
    { day: today, channel: 'apk', os: 'Android', requests: 1, est_dau: 1, opens: 5 },
    { day: today, channel: 'appstore', os: 'iOS', requests: 2, est_dau: 1, opens: 5 },
  ]);

  // Client-counted mode dashboard & CSV
  const activityHtml = await (await fetchPage('/admin/apps?mode=activity&app=beecount&os=iOS&days=30&lang=zh', asAdmin())).text();
  expect(activityHtml).toContain('应用活度与使用报表');
  expect(activityHtml).toContain('渠道占比与反推');
  expect(activityHtml).toContain('月活走势（MAU · 近 6 个月）');
  expect(activityHtml).toContain('周活走势（WAU · 近 8 周）');

  const activityCsvRes = await fetchPage('/admin/apps/export?mode=activity&app=beecount&os=iOS&days=7&lang=en', asAdmin());
  expect(activityCsvRes.status).toBe(200);
  const activityCsv = await activityCsvRes.text();
  expect(activityCsv).toContain('Date (UTC),App,Platform,Channel,DAU,Opens,Opens/DAU,Requests');
  expect(activityCsv).toContain(`${today},beecount,iOS,appstore,1,5,5.0,2`);
  expect(activityCsv).toContain(`${yesterday},beecount,iOS,appstore,1,4,4.0,0`);
  expect(activityCsv).not.toContain(',apk,');

  // 2. Ratio + anchor mode: seed completed yesterday clean hits (appstore 200, ipa 20, apk 300, googleplay 80) + legacy 500
  await db.prepare('DELETE FROM app_feed_requests_daily').run();
  await db.batch([
    db.prepare("INSERT INTO app_feed_requests_daily VALUES (?, 'beecount', 'appstore', 'iOS', 'clean', 200)").bind(yesterday),
    db.prepare("INSERT INTO app_feed_requests_daily VALUES (?, 'beecount', 'ipa', 'iOS', 'clean', 20)").bind(yesterday),
    db.prepare("INSERT INTO app_feed_requests_daily VALUES (?, 'beecount', 'apk', 'Android', 'clean', 300)").bind(yesterday),
    db.prepare("INSERT INTO app_feed_requests_daily VALUES (?, 'beecount', 'googleplay', 'Android', 'clean', 80)").bind(yesterday),
    db.prepare("INSERT INTO app_feed_requests_daily VALUES (?, 'beecount', 'apk', 'Android', 'legacy', 500)").bind(yesterday),
    db.prepare("INSERT INTO app_feed_requests_daily VALUES (?, 'beecount', 'appstore', 'iOS', 'clean', 50)").bind(today),
    db.prepare("INSERT INTO app_feed_requests_daily VALUES (?, 'beecount', 'apk', 'Android', 'clean', 75)").bind(today),
  ]);

  expect((await fetchPage('/admin/apps')).status).toBe(302);
  expect((await fetchPage('/admin/apps/anchor', {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', origin },
    body: new URLSearchParams({ app: 'beecount', iosDau: '31' }).toString(),
  })).status).toBe(401);

  // Even without anchor, default ratio mode shows platform split %, Android/iOS ratio, and Total/AppStore multiplier
  const uncalibratedHtml = await (await fetchPage('/admin/apps?app=beecount&days=7&lang=zh', asAdmin())).text();
  expect(uncalibratedHtml).toContain('应用统计与渠道占比');
  expect(uncalibratedHtml).toContain('客户端匿名计数');
  expect(uncalibratedHtml).toContain('iOS 37.2% : Android 62.8%'); // 270 / 725 = 37.2%, 455 / 725 = 62.8%
  expect(uncalibratedHtml).toContain('全渠道 ≈ 2.90× App Store'); // 725 / 250 = 2.90x
  expect(uncalibratedHtml).toContain('每日 iOS : Android 比例走势');

  const postAnchor = (fields: Record<string, string>) => fetchPage('/admin/apps/anchor', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', origin, cookie: adminCookie },
    body: new URLSearchParams(fields).toString(),
  });

  // Invalid anchor rejected cleanly
  const bad = await postAnchor({ app: 'beecount', iosOptInPct: '120', iosDau: '31' });
  expect(bad.status).toBe(303);
  expect(bad.headers.get('location')).toContain('notice=invalid_anchor');

  // Save single iOS anchor (Opt-in 31%, DAU 31 -> full 100; WAU 93 -> full 300; MAU 155 -> full 500)
  const savedSingle = await postAnchor({
    app: 'beecount',
    iosChannel: 'appstore',
    androidChannel: 'googleplay',
    iosOptInPct: '31',
    iosDau: '31',
    iosWau: '93',
    iosMau: '155',
    note: 'ASC Dec 2026',
  });
  expect(savedSingle.status).toBe(303);
  expect(savedSingle.headers.get('location')).toContain('notice=anchor_saved');

  const zhHtml = await (await fetchPage('/admin/apps?app=beecount&days=7&lang=zh', asAdmin())).text();
  expect(zhHtml).toContain('黏性 DAU/MAU 20%');
  expect(zhHtml).toContain('隔离计数端 500');

  // Filtered Android view retains app-level calibration (Android DAU = 190)
  const andHtml = await (await fetchPage('/admin/apps?app=beecount&os=Android&days=7&lang=en', asAdmin())).text();
  expect(andHtml).toContain('Est. avg DAU');
  expect(andHtml).toContain('>190 ');

  // Dual anchor calibration adds Google Play DAU=50 -> Android lambda 1.60x, dual total 348, confidence band 300–348
  const savedDual = await postAnchor({
    app: 'beecount',
    iosChannel: 'appstore',
    androidChannel: 'googleplay',
    iosOptInPct: '31',
    iosDau: '31',
    androidDau: '50',
  });
  expect(savedDual.status).toBe(303);
  const dualHtml = await (await fetchPage('/admin/apps?app=beecount&days=7&lang=zh', asAdmin())).text();
  expect(dualHtml).toContain('双锚点交叉校验');
  expect(dualHtml).toContain('300～348');

  // Bucket=all displays mixed-throttle notice
  const allBucketHtml = await (await fetchPage('/admin/apps?app=beecount&days=7&bucket=all&lang=zh', asAdmin())).text();
  expect(allBucketHtml).toContain('不同版本升级速度差异');

  // Ratio CSV export requires auth and includes Daily Share %, clean hits, legacy hits, and calibrated DAU
  expect((await fetchPage('/admin/apps/export')).status).toBe(401);
  const csvRes = await fetchPage('/admin/apps/export?app=beecount&days=7&lang=en', asAdmin());
  expect(csvRes.status).toBe(200);
  const csvText = await csvRes.text();
  expect(csvText).toContain('Date (UTC),App,Platform,Channel,Clean Requests,Daily Share %,Legacy Requests,Estimated DAU');
  expect(csvText).toContain(`${yesterday},beecount,iOS,appstore,200,33.3,0,100`);
  expect(csvText).toContain(`${yesterday},beecount,Android,googleplay,80,13.3,0,50`);
  expect(csvText).toContain(`${yesterday},beecount,Android,apk,300,50.0,500,188`);

  // Cron cleans expired receipts without error (app_seen_daily is dropped)
  await db.prepare("INSERT INTO app_activity_receipts VALUES ('2020-01-01', 'expired', 'fp')").run();
  const cronRes = await post('/admin/cron/run', {}, adminCookie);
  expect(cronRes.status).toBe(200);
  expect(await db.prepare('SELECT COUNT(*) AS n FROM app_activity_receipts').first('n')).toBe(3);

  // Clear anchor removes stored config
  const cleared = await postAnchor({ app: 'beecount', action: 'clear' });
  expect(cleared.status).toBe(303);
  expect(cleared.headers.get('location')).toContain('notice=anchor_cleared');
  expect(await db.prepare('SELECT COUNT(*) AS n FROM app_activity_anchors').first('n')).toBe(0);
});

it('preserves period activity for valid days when a client-batch retry crosses the offline cutoff', async () => {
  await db.batch([
    db.prepare('DELETE FROM app_metrics_daily'),
    db.prepare('DELETE FROM app_metrics_period'),
    db.prepare('DELETE FROM app_activity_receipts'),
  ]);
  const expired = utcDay(-8);
  const valid = utcDay(-7);
  const id = randomUUID();
  const response = await fetchPage(feedPath('ipa', activityQuery(`${expired}:3:111,${valid}:2:100`, id)));
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ activityAck: id });

  const days = (await db.prepare("SELECT day, opens FROM app_metrics_daily WHERE channel = 'ipa'").all()).results;
  expect(days).toEqual([{ day: valid, opens: 2 }]);
  const periods = (await db.prepare(
    "SELECT granularity, active, opens FROM app_metrics_period WHERE channel = 'ipa' ORDER BY granularity"
  ).all()).results;
  expect(periods).toEqual([
    { granularity: 'month', active: Number(expired.slice(0, 7) === valid.slice(0, 7)), opens: 2 },
    { granularity: 'week', active: Number(isoWeekKey(expired) === isoWeekKey(valid)), opens: 2 },
  ]);
});
