import { clampInt, isMetricKey, MAX_DATE_SECONDS, nowSec, parseOptionLines } from './util';
import type { DedupMode, PollInput, QuestionType, ResultPolicy } from '../types';

export interface ParseOptions {
  /** 公共建票时可收紧题目数上限 */
  maxQuestions?: number;
  /** extraKeys 是管理员专属能力 */
  allowExtraKeys?: boolean;
}

/** 应用/渠道标签规则：开源友好——任意小写标签，部署方自定义 */
const TAG_RE = /^[a-z0-9_-]{1,32}$/;
export const PUBLIC_DAILY_LIMIT = 5;

function parseTags(raw: unknown): string {
  return (typeof raw === 'string' ? raw : '')
    .split(/[,，\s]+/)
    .filter(Boolean)
    .map((tag) => tag.toLowerCase())
    .filter((tag) => TAG_RE.test(tag))
    .filter((tag, i, arr) => arr.indexOf(tag) === i)
    .slice(0, 8)
    .join(',');
}

/**
 * 解析创建问卷的 JSON 输入（后台与自助建票共用）。
 * 错误返回稳定错误码，由前端按语言映射文案。
 */
export function parsePollInput(
  raw: Record<string, unknown>,
  opts: ParseOptions = {}
): { input?: PollInput; error?: string } {
  const s = (v: unknown) => (typeof v === 'string' ? v : '');
  const title = s(raw.title).trim();
  if (!title || title.length > 80) return { error: 'title_too_long' };
  const titleEn = s(raw.titleEn).trim();
  if (titleEn.length > 80) return { error: 'title_too_long' };
  const description = s(raw.description).trim().slice(0, 300);
  const descriptionEn = s(raw.descriptionEn).trim().slice(0, 300);

  const dedupMode: DedupMode = 'device';
  const resultPolicy = (['always', 'after_vote', 'after_close'] as const).includes(s(raw.resultPolicy) as ResultPolicy)
    ? (s(raw.resultPolicy) as ResultPolicy)
    : 'after_vote';

  const closeInDays = raw.closeInDays == null ? null : clampInt(raw.closeInDays, 1, 365, 0);
  let closeAt = closeInDays && closeInDays > 0 ? nowSec() + closeInDays * 86400 : null;
  if (raw.closeAt != null) {
    const value = Number(raw.closeAt);
    if (!Number.isSafeInteger(value) || value <= nowSec() || value > MAX_DATE_SECONDS) return { error: 'bad_deadline' };
    closeAt = value;
  }

  const accentRaw = s(raw.accent).trim().replace('#', '');
  const accent = /^[0-9a-fA-F]{6}$/.test(accentRaw) ? '#' + accentRaw.toLowerCase() : '';

  const extraKeys = opts.allowExtraKeys
    ? s(raw.extraKeys)
        .split(/[,，\s]+/)
        .filter(Boolean)
        .filter(isMetricKey)
        .slice(0, 8)
        .join(',')
    : '';

  const visibility = raw.visibility === 'unlisted' ? 'unlisted' : 'listed';
  const creatorHash = s(raw.creatorHash).slice(0, 64);
  const channels = parseTags(raw.channels);
  const apps = parseTags(raw.apps);

  const rawQuestions = Array.isArray(raw.questions) ? raw.questions : [];
  const maxQuestions = opts.maxQuestions ?? 20;
  if (rawQuestions.length === 0 || rawQuestions.length > maxQuestions) {
    return { error: 'too_many_questions' };
  }
  const questions: PollInput['questions'] = [];
  for (const rq of rawQuestions) {
    const q = (rq ?? {}) as Record<string, unknown>;
    const type = s(q.type) as QuestionType;
    if (!['single', 'multi', 'cascade', 'text'].includes(type)) return { error: 'bad_question' };
    const qTitle = s(q.title).trim();
    if (!qTitle || qTitle.length > 120) return { error: 'title_too_long' };
    const required = q.required !== false;
    const maxChoices = type === 'multi' ? clampInt(q.maxChoices, 2, 50, 3) : 1;
    const maxLen = type === 'text' ? clampInt(q.maxLen, 1, 500, 200) : 0;
    let parsedOptions: { label: string; depth: number }[] = [];
    let parsedOptionsEn: string[] = [];
    if (type !== 'text') {
      // Structured options keep missing translations aligned. Older clients send indented lines.
      if (Array.isArray(q.options)) {
        for (const item of q.options) {
          if (!item || typeof item !== 'object') return { error: 'bad_question' };
          const label = s(item.label).trim(), depth = Number(item.depth ?? 0);
          if (!label || label.length > 240 || s(item.labelEn).length > 240) return { error: 'bad_question' };
          if (!Number.isInteger(depth) || depth < 0 || depth > (parsedOptions.at(-1)?.depth ?? -1) + 1) return { error: 'bad_indent' };
          parsedOptions.push({ label, depth });
          parsedOptionsEn.push(s(item.labelEn).trim());
        }
      } else {
        parsedOptions = parseOptionLines(s(q.optionsText));
      }
      if (parsedOptions.length < 2) return { error: 'options_too_few' };
      if (parsedOptions.length > 200) return { error: 'options_too_many' };
      if (type !== 'cascade' && parsedOptions.some((o) => o.depth > 0)) {
        return { error: 'bad_indent' };
      }
      if (parsedOptions.some((o) => o.depth > 2)) return { error: 'level_too_deep' };
    }
    // 英文选项：行数与层级结构必须与中文一致（逐行对齐），留空 = 未翻译
    const optionsTextEn = s(q.optionsTextEn).trim();
    if (type !== 'text' && !Array.isArray(q.options) && optionsTextEn) {
      const enParsed = parseOptionLines(optionsTextEn);
      if (enParsed.length !== parsedOptions.length) return { error: 'en_mismatch' };
      for (let i = 0; i < enParsed.length; i++) {
        if (enParsed[i].depth !== parsedOptions[i].depth) return { error: 'en_mismatch' };
        if (!enParsed[i].label) return { error: 'en_mismatch' };
      }
      parsedOptionsEn = enParsed.map((o) => o.label);
    }
    const qTitleEn = s(q.titleEn).trim();
    if (qTitleEn.length > 120) return { error: 'title_too_long' };
    questions.push({
      type, title: qTitle, titleEn: qTitleEn, required, maxChoices, maxLen,
      parsedOptions, parsedOptionsEn,
    });
  }
  return {
    input: { title, titleEn, description, descriptionEn, dedupMode, resultPolicy, closeAt, extraKeys, accent, visibility, creatorHash, channels, apps, questions },
  };
}
