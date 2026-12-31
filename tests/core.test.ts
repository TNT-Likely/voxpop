import { describe, expect, it } from 'vitest';
import { parsePollInput } from '../src/lib/parse';
import { validateAnswers } from '../src/lib/validate';
import { cleanDim, clampInt, fmtDate, isClosed, parseOptionLines } from '../src/lib/util';
import { voterHash } from '../src/lib/identity';
import {
  buildAppRatioReport, classifyAppFeedBucket, computePeriodCalibration, detectAppOs, isAppFeedClient,
  type AppActivityAnchor, type AppFeedDailyRow,
} from '../src/lib/app-metrics';
import type { Env, OptionRow, PollRow, QuestionRow } from '../src/types';

// ---------- parseOptionLines ----------

describe('parseOptionLines', () => {
  it('按两个空格解析层级', () => {
    const r = parseOptionLines('iOS\n  iPhone\n    iOS 26\nAndroid');
    expect(r).toEqual([
      { label: 'iOS', depth: 0 },
      { label: 'iPhone', depth: 1 },
      { label: 'iOS 26', depth: 2 },
      { label: 'Android', depth: 0 },
    ]);
  });
  it('忽略空行与首尾空白', () => {
    const r = parseOptionLines('  A  \n\nB');
    expect(r).toEqual([{ label: 'A', depth: 1 }, { label: 'B', depth: 0 }]);
  });
});

// ---------- parsePollInput ----------

const basePoll = { title: '测试', questions: [] };

function q(over: Record<string, unknown> = {}) {
  return { type: 'single', title: 'Q1', required: true, optionsText: 'A\nB', ...over };
}

describe('parsePollInput', () => {
  it('标题必填且 ≤80', () => {
    expect(parsePollInput({ ...basePoll, title: '' }).error).toBe('title_too_long');
    expect(parsePollInput({ ...basePoll, title: 'x'.repeat(81) }).error).toBe('title_too_long');
    expect(parsePollInput({ ...basePoll, title: 'ok', questions: [q()] }).error).toBeUndefined();
  });

  it('题目数量上限', () => {
    const many = { title: 't', questions: Array.from({ length: 21 }, () => q()) };
    expect(parsePollInput({ ...many }).error).toBe('too_many_questions');
  });

  it('拒绝无法在日期控件中表示的截止时间，并能展示异常旧记录', () => {
    const body = { title: '截止日期', questions: [q()] };
    expect(parsePollInput({ ...body, closeAt: 253402300800 }).error).toBe('bad_deadline');
    expect(parsePollInput({ ...body, closeAt: 253402300799 }).error).toBeUndefined();
    expect(fmtDate(Number.MAX_SAFE_INTEGER, 'zh')).toBe('-');
  });

  it('选择/级联题至少两个选项', () => {
    expect(parsePollInput({ title: 't', questions: [q({ optionsText: 'A' })] }).error).toBe('options_too_few');
  });

  it('非级联题不允许缩进子选项', () => {
    expect(parsePollInput({ title: 't', questions: [q({ optionsText: 'A\n  B' })] }).error).toBe('bad_indent');
  });

  it('级联最深 3 层', () => {
    const deep = 'A\n  B\n    C\n      D';
    expect(parsePollInput({ title: 't', questions: [q({ type: 'cascade', optionsText: deep })] }).error).toBe('level_too_deep');
    const ok3 = 'A\n  B\n    C';
    const r = parsePollInput({ title: 't', questions: [q({ type: 'cascade', optionsText: ok3 })] });
    expect(r.error).toBeUndefined();
    expect(r.input!.questions[0].parsedOptions[2].depth).toBe(2);
  });

  it('英文选项必须与中文逐行对齐', () => {
    const ok = parsePollInput({
      title: 't',
      questions: [q({ optionsText: 'A\nB', optionsTextEn: 'A en\nB en', titleEn: 'T en' })],
    });
    expect(ok.error).toBeUndefined();
    expect(ok.input!.questions[0].parsedOptionsEn).toEqual(['A en', 'B en']);
    expect(parsePollInput({
      title: 't',
      questions: [q({ optionsText: 'A\nB', optionsTextEn: 'A en' })],
    }).error).toBe('en_mismatch');
    expect(parsePollInput({
      title: 't',
      questions: [q({ type: 'cascade', optionsText: 'A\n  B', optionsTextEn: 'A\nB' })],
    }).error).toBe('en_mismatch');
  });

  it('标签清洗：小写、去重、去非法、上限 8', () => {
    const r = parsePollInput({
      title: 't',
      apps: 'BeeCount, beecount, 坏!, X'.repeat(3) + ',a-b_c',
      questions: [q()],
    });
    expect(r.input!.apps.split(',').every((s) => /^[a-z0-9_-]{1,32}$/.test(s))).toBe(true);
    expect(new Set(r.input!.apps.split(',')).size).toBe(r.input!.apps.split(',').length);
    expect(r.input!.apps.split(',').length).toBeLessThanOrEqual(8);
  });

  it('extraKeys 仅管理员可用', () => {
    const body = { title: 't', extraKeys: 'src,app_ver', questions: [q()] };
    expect(parsePollInput(body, { allowExtraKeys: true }).input!.extraKeys).toBe('src,app_ver');
    expect(parsePollInput(body).input!.extraKeys).toBe('');
  });

  it('主题色归一为小写 #rrggbb', () => {
    expect(parsePollInput({ title: 't', accent: '#FF7043', questions: [q()] }).input!.accent).toBe('#ff7043');
    expect(parsePollInput({ title: 't', accent: 'zzz', questions: [q()] }).input!.accent).toBe('');
  });

  it('截止天数换算为时间戳', () => {
    const before = Math.floor(Date.now() / 1000);
    const r = parsePollInput({ title: 't', closeInDays: 7, questions: [q()] });
    expect(r.input!.closeAt).toBeGreaterThanOrEqual(before + 7 * 86400 - 5);
  });
});

// ---------- validateAnswers ----------

const questions: QuestionRow[] = [
  { id: 'q1', poll_id: 'p', type: 'single', title: '单选', required: 1, max_choices: 1, max_len: 200, sort: 0 },
  { id: 'q2', poll_id: 'p', type: 'multi', title: '多选', required: 1, max_choices: 2, max_len: 200, sort: 1 },
  { id: 'q3', poll_id: 'p', type: 'cascade', title: '级联', required: 1, max_choices: 1, max_len: 200, sort: 2 },
  { id: 'q4', poll_id: 'p', type: 'text', title: '文本', required: 1, max_choices: 1, max_len: 10, sort: 3 },
  { id: 'q5', poll_id: 'p', type: 'single', title: '选填', required: 0, max_choices: 1, max_len: 200, sort: 4 },
];
const optionsMap = new Map<string, OptionRow[]>([
  ['q1', [
    { id: 'a1', question_id: 'q1', parent_id: null, label: 'A', sort: 0 },
    { id: 'a2', question_id: 'q1', parent_id: null, label: 'B', sort: 1 },
  ]],
  ['q2', [
    { id: 'b1', question_id: 'q2', parent_id: null, label: 'X', sort: 0 },
    { id: 'b2', question_id: 'q2', parent_id: null, label: 'Y', sort: 1 },
    { id: 'b3', question_id: 'q2', parent_id: null, label: 'Z', sort: 2 },
  ]],
  ['q3', [
    { id: 'c1', question_id: 'q3', parent_id: null, label: '父', sort: 0 },
    { id: 'c2', question_id: 'q3', parent_id: 'c1', label: '子', sort: 1 },
  ]],
]);

describe('validateAnswers', () => {
  it('必答缺失报 missing_answer', () => {
    const r = validateAnswers(questions, optionsMap, []);
    expect(r).toEqual({ ok: false, error: 'missing_answer' });
  });
  it('单选多值报 bad_answer，未知选项被过滤', () => {
    const r = validateAnswers(questions, optionsMap, [
      { questionId: 'q1', optionIds: ['a1', 'a2', 'ghost'] },
      { questionId: 'q2', optionIds: ['b1'] },
      { questionId: 'q3', optionIds: ['c2'] },
      { questionId: 'q4', text: 'hi' },
    ]);
    expect(r).toEqual({ ok: false, error: 'bad_answer' });
  });
  it('级联必须选到叶子', () => {
    const r = validateAnswers(questions, optionsMap, [
      { questionId: 'q1', optionIds: ['a1'] },
      { questionId: 'q2', optionIds: ['b1'] },
      { questionId: 'q3', optionIds: ['c1'] },
      { questionId: 'q4', text: 'hi' },
    ]);
    expect(r).toEqual({ ok: false, error: 'cascade_needs_leaf' });
  });
  it('多选超限报 too_many_choices', () => {
    const r = validateAnswers(questions, optionsMap, [
      { questionId: 'q1', optionIds: ['a1'] },
      { questionId: 'q2', optionIds: ['b1', 'b2', 'b3'] },
      { questionId: 'q3', optionIds: ['c2'] },
      { questionId: 'q4', text: 'hi' },
    ]);
    expect(r).toEqual({ ok: false, error: 'too_many_choices' });
  });
  it('文本超长报 text_too_long，选填缺失可跳过', () => {
    const answers = [
      { questionId: 'q1', optionIds: ['a1'] },
      { questionId: 'q2', optionIds: ['b1'] },
      { questionId: 'q3', optionIds: ['c2'] },
      { questionId: 'q4', text: 'x'.repeat(11) },
      { questionId: 'q5', optionIds: ['a2'] },
    ];
    expect(validateAnswers(questions, optionsMap, answers).ok).toBe(false);
    const noQ5 = answers.filter((a) => a.questionId !== 'q5');
    expect(validateAnswers(questions, optionsMap, noQ5.map((a, i) => i === 3 ? { questionId: 'q4', text: 'short' } : a)).ok).toBe(true);
  });
  it('合法答卷通过并保留顺序', () => {
    const r = validateAnswers(questions, optionsMap, [
      { questionId: 'q1', optionIds: ['a1'] },
      { questionId: 'q2', optionIds: ['b1', 'b2'] },
      { questionId: 'q3', optionIds: ['c2'] },
      { questionId: 'q4', text: 'hello' },
    ]);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.answers.map((a) => a.questionId)).toEqual(['q1', 'q2', 'q3', 'q4']);
  });
});

// ---------- 工具 ----------

describe('util', () => {
  it('cleanDim 只放行合法枚举串', () => {
    expect(cleanDim('Chrome')).toBe('Chrome');
    expect(cleanDim('<script>')).toBe('');
    expect(cleanDim(123)).toBe('');
  });
  it('clampInt 边界', () => {
    expect(clampInt(99, 1, 50, 3)).toBe(50);
    expect(clampInt('abc', 1, 50, 3)).toBe(3);
  });
  it('isClosed：显式截止或到期', () => {
    expect(isClosed({ status: 'closed', close_at: null })).toBe(true);
    expect(isClosed({ status: 'open', close_at: Math.floor(Date.now() / 1000) - 1 })).toBe(true);
    expect(isClosed({ status: 'open', close_at: Math.floor(Date.now() / 1000) + 999 })).toBe(false);
  });
});

// ---------- 防重身份 ----------

const env = { SERVER_SALT: 'test-salt' } as Env;
const poll: PollRow = {
  id: 'p1', title: '', description: '', dedup_mode: 'device', result_policy: 'after_vote',
  status: 'open', close_at: null, extra_keys: '', accent: '', visibility: 'listed',
  creator_hash: '', owner_browser_hash: '', owner_link_nonce: '', channels: '', apps: '', created_at: 0, closed_at: null,
};

describe('voterHash', () => {
  it('同输入同哈希（device 模式 Cookie 身份稳定）', async () => {
    const a = await voterHash(env, poll, 'vid-1', '1.2.3.4', 'UA');
    const b = await voterHash(env, poll, 'vid-1', '1.2.3.4', 'UA');
    expect(a).toBe(b);
    expect(a).not.toBe(await voterHash(env, poll, 'vid-2', '1.2.3.4', 'UA'));
  });
  it('无 Cookie 退化为 ip+UA，仍稳定', async () => {
    const a = await voterHash(env, poll, '', '1.2.3.4', 'UA');
    const b = await voterHash(env, poll, '', '5.6.7.8', 'UA');
    expect(a).not.toBe(b);
    expect(a).toBe(await voterHash(env, poll, '', '1.2.3.4', 'UA'));
  });
  it('open 模式每次随机（宽松语义）', async () => {
    const a = await voterHash(env, { ...poll, dedup_mode: 'open' }, 'vid-1', '1.2.3.4', 'UA');
    const b = await voterHash(env, { ...poll, dedup_mode: 'open' }, 'vid-1', '1.2.3.4', 'UA');
    expect(a).not.toBe(b);
  });
  it('不同问卷哈希不同', async () => {
    const a = await voterHash(env, poll, 'vid-1', '1.2.3.4', 'UA');
    expect(a).not.toBe(await voterHash(env, { ...poll, id: 'p2' }, 'vid-1', '1.2.3.4', 'UA'));
  });
});

// ---------- 应用渠道请求过滤与锚点活跃反推 ----------

describe('app-metrics', () => {
  it('区分 App 客户端与浏览器/爬虫探测，并按旧版参数分桶', () => {
    expect(isAppFeedClient(new Headers({ 'user-agent': 'Dart/3.6 (dart:io)' }))).toBe(true);
    expect(isAppFeedClient(new Headers({ 'user-agent': 'BeeCount/4.3 CFNetwork/1496 Darwin/23.5' }))).toBe(true);
    expect(isAppFeedClient(new Headers({ 'user-agent': 'okhttp/4.12.0' }))).toBe(true);
    expect(isAppFeedClient(new Headers())).toBe(true);

    expect(isAppFeedClient(new Headers({ 'sec-fetch-mode': 'navigate', 'user-agent': 'Dart/3.6' }))).toBe(false);
    expect(isAppFeedClient(new Headers({ 'user-agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X) Safari/605.1.15' }))).toBe(false);
    expect(isAppFeedClient(new Headers({ 'user-agent': 'curl/8.7.1' }))).toBe(false);
    expect(isAppFeedClient(new Headers({ 'user-agent': 'Googlebot/2.1' }))).toBe(false);
    expect(isAppFeedClient(new Headers({ purpose: 'prefetch' }))).toBe(false);

    expect(classifyAppFeedBucket({ app: 'beecount', channel: 'appstore', lang: 'zh' })).toBe('clean');
    expect(classifyAppFeedBucket({ activity_id: '11111111-1111-4111-8111-111111111111' })).toBe('legacy');
    expect(classifyAppFeedBucket({ activity_days: '2026-12-30:1:111' })).toBe('legacy');
    expect(classifyAppFeedBucket({ nd: '1', opens: '1' })).toBe('legacy');

    expect(detectAppOs('appstore')).toBe('iOS');
    expect(detectAppOs('ipa')).toBe('iOS');
    expect(detectAppOs('apk')).toBe('Android');
    expect(detectAppOs('googleplay')).toBe('Android');
    expect(detectAppOs('custom')).toBe('Other');
  });

  const makeAnchor = (over: Partial<AppActivityAnchor> = {}): AppActivityAnchor => ({
    app: 'beecount',
    iosChannel: 'appstore',
    androidChannel: 'googleplay',
    iosOptInPct: 31,
    iosDau: 31,
    iosWau: 0,
    iosMau: 0,
    androidDau: 0,
    androidWau: 0,
    androidMau: 0,
    note: '',
    updatedAt: 1700000000,
    ...over,
  });

  const sampleRows: AppFeedDailyRow[] = [
    // Completed days (2026-12-28 & 2026-12-29): avg/day => appstore 200, ipa 20, apk 300, googleplay 80
    { day: '2026-12-28', app: 'beecount', channel: 'appstore', os: 'iOS', bucket: 'clean', hits: 180 },
    { day: '2026-12-28', app: 'beecount', channel: 'ipa', os: 'iOS', bucket: 'clean', hits: 20 },
    { day: '2026-12-28', app: 'beecount', channel: 'apk', os: 'Android', bucket: 'clean', hits: 300 },
    { day: '2026-12-28', app: 'beecount', channel: 'googleplay', os: 'Android', bucket: 'clean', hits: 80 },
    { day: '2026-12-29', app: 'beecount', channel: 'appstore', os: 'iOS', bucket: 'clean', hits: 220 },
    { day: '2026-12-29', app: 'beecount', channel: 'ipa', os: 'iOS', bucket: 'clean', hits: 20 },
    { day: '2026-12-29', app: 'beecount', channel: 'apk', os: 'Android', bucket: 'clean', hits: 300 },
    { day: '2026-12-29', app: 'beecount', channel: 'googleplay', os: 'Android', bucket: 'clean', hits: 80 },
    // Partial today (should not distort completed-day lambda)
    { day: '2026-12-30', app: 'beecount', channel: 'appstore', os: 'iOS', bucket: 'clean', hits: 40 },
    { day: '2026-12-30', app: 'beecount', channel: 'apk', os: 'Android', bucket: 'clean', hits: 60 },
    // Legacy 30m hits should be isolated in clean mode
    { day: '2026-12-29', app: 'beecount', channel: 'apk', os: 'Android', bucket: 'legacy', hits: 999 },
  ];

  it('单锚点按 Opt-in 还原全量 iOS 活跃并按已完成自然日反推全渠道 DAU', () => {
    const cal = computePeriodCalibration({
      allAppRows: sampleRows.filter(r => r.bucket === 'clean'),
      startDay: '2026-12-24',
      todayDay: '2026-12-30',
      periodDays: 1,
      anchor: makeAnchor(),
      iosReported: 31,
      androidReported: 0,
    });
    expect(cal.mode).toBe('ios');
    expect(cal.refDays).toBe(2);
    expect(cal.fullIosAnchor).toBe(100);
    expect(cal.lambdaIos).toBeCloseTo(2.0, 6);
    expect(cal.appTotal).toBe(300); // 100 + 10 + 150 + 40
    expect(cal.scopedIos).toBe(110);
    expect(cal.scopedAndroid).toBe(190);
    expect(cal.range).toBeNull();
  });

  it('双锚点独立标定 Android 请求系数并输出交叉校验区间', () => {
    const cal = computePeriodCalibration({
      allAppRows: sampleRows.filter(r => r.bucket === 'clean'),
      startDay: '2026-12-24',
      todayDay: '2026-12-30',
      periodDays: 1,
      anchor: makeAnchor({ androidDau: 50 }),
      iosReported: 31,
      androidReported: 50,
    });
    expect(cal.mode).toBe('dual');
    expect(cal.lambdaIos).toBeCloseTo(2.0, 6);
    expect(cal.lambdaAndroid).toBeCloseTo(1.6, 6); // 80 / 50
    // iOS: 100 + 10 = 110; Android: (300 + 80) / 1.6 = 237.5 -> 238; total = 348
    expect(cal.appTotal).toBe(348);
    expect(cal.singleAnchorAppTotal).toBe(300);
    expect(cal.range).toEqual([300, 348]);
    expect(cal.scopedAndroid).toBe(238);
  });

  it('筛选单个平台/渠道时仍沿用全应用标定系数，并计算平台占比、相对主锚点倍数与 WAU/MAU', () => {
    const report = buildAppRatioReport({
      allRows: sampleRows,
      days: 7,
      startSec: Date.parse('2026-12-24T00:00:00Z') / 1000,
      startDay: '2026-12-24',
      prevStartDay: '2026-12-17',
      todayDay: '2026-12-30',
      yesterdayDay: '2026-12-29',
      rolling7Start: '2026-12-24',
      rolling30Start: '2026-12-01',
      wauAnchorStart: '2026-12-23',
      mauAnchorStart: '2026-11-30',
      weekKeys: ['2026-W52', '2026-W53'],
      monthKeys: ['2026-11', '2026-12'],
      bucket: 'clean',
      osFilter: 'Android',
      channelFilter: '',
      anchor: makeAnchor({ iosWau: 93, iosMau: 155 }), // full WAU=300, MAU=500
      pollStats: [],
    });
    // Full app clean hits in window: iOS 480 (appstore 440, ipa 40) + Android 820 (apk 660, gp 160) = 1300
    expect(report.windowShare).toMatchObject({
      totalHits: 1300,
      iosHits: 480,
      androidHits: 820,
      iosPct: 36.9,
      androidPct: 63.1,
      androidToIosRatio: 1.71,
      anchorChannel: 'appstore',
      anchorHits: 440,
      totalToAnchorMultiplier: 2.95,
    });
    // Full app DAU = 300 (Android 190); full app MAU = 500 * (600/200) = 1500 (Android 500 * 380/200 = 950)
    expect(report.dauCalibration.scopedTotal).toBe(190);
    expect(report.wauCalibration.scopedTotal).toBe(570); // 300 * (380/200)
    expect(report.mauCalibration.scopedTotal).toBe(950); // 500 * (380/200)
    expect(report.stickinessPct).toBe(20); // 190 / 950
    expect(report.legacyHits).toBe(999);
    const apk = report.channelBreakdown.find(c => c.key === 'apk');
    expect(apk).toMatchObject({
      sharePct: 80.5, // 660 / 820 within Android filter
      multiplierVsAnchor: 1.5, // 660 / 440 relative to appstore anchor
      estDau: 150,
      estWau: 450,
      estMau: 750,
    });
    const dec29 = report.days.find(d => d.day === '2026-12-29');
    expect(dec29).toMatchObject({
      androidHits: 380,
      anchorHits: 220,
      totalToAnchorMultiplier: 1.73,
    });
    // Completed-day average hits (380/d) should not be dragged down by partial today (60)
    expect(report.avgDailyHits).toBe(380);
    // Monthly series scales observed completed days to 30-day MAU basis (matching mauCalibration.scopedTotal = 950)
    const decMonth = report.monthlySeries.find(m => m.period === '2026-12');
    expect(decMonth?.estActive).toBe(950);
    const curWeek = report.weeklySeries.find(w => w.period === '2026-W53');
    expect(curWeek?.estActive).toBe(570);
  });

  it('支持仅 Android 锚点及锚点渠道暂无样本时的降级处理', () => {
    const androidOnly = computePeriodCalibration({
      allAppRows: sampleRows.filter(r => r.bucket === 'clean'),
      startDay: '2026-12-24',
      todayDay: '2026-12-30',
      periodDays: 1,
      anchor: makeAnchor({ iosDau: 0, androidDau: 40 }),
      iosReported: 0,
      androidReported: 40,
    });
    expect(androidOnly.mode).toBe('android');
    expect(androidOnly.lambdaAndroid).toBeCloseTo(2.0, 6);
    expect(androidOnly.appTotal).toBe(300);

    const missing = computePeriodCalibration({
      allAppRows: [],
      startDay: '2026-12-24',
      todayDay: '2026-12-30',
      periodDays: 1,
      anchor: makeAnchor(),
      iosReported: 31,
      androidReported: 0,
    });
    expect(missing.mode).toBe('none');
    expect(missing.missingAnchorHits).toBe(true);
  });
});
