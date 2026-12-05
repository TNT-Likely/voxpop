import { isIsoDay } from './util';

const columns = {
  app: 'source_app',
  channel: 'source_channel',
  os: 'os',
  device: 'device',
  browser: 'browser',
  language: 'lang',
  country: 'country',
} as const;

export type ResultDimension = keyof typeof columns;
export const resultDimensions = Object.keys(columns) as ResultDimension[];
export const untagged = '~untagged';
export type ResultFilterChoices = Record<ResultDimension, string[]>;

export interface ResultFilters {
  from: string;
  to: string;
  dimensions: Partial<Record<ResultDimension, string>>;
}

export function readResultFilters(params: URLSearchParams): ResultFilters | null {
  const from = params.get('from') || '';
  const to = params.get('to') || '';
  if ((from && !isIsoDay(from)) || (to && !isIsoDay(to)) || (from && to && from > to)) return null;

  const dimensions: ResultFilters['dimensions'] = {};
  for (const key of resultDimensions) {
    const value = params.get(key);
    if (!value) continue;
    if (value.length > 64 || /\p{Cc}/u.test(value)) return null;
    dimensions[key] = value;
  }
  return { from, to, dimensions };
}

export function resultFilterParams(filters: ResultFilters): URLSearchParams {
  const params = new URLSearchParams();
  if (filters.from) params.set('from', filters.from);
  if (filters.to) params.set('to', filters.to);
  for (const [key, value] of Object.entries(filters.dimensions)) params.set(key, value);
  return params;
}

export function resultDateBounds(filters?: ResultFilters) {
  return {
    start: filters?.from ? Date.parse(filters.from + 'T00:00:00Z') / 1000 : null,
    end: filters?.to ? Date.parse(filters.to + 'T00:00:00Z') / 1000 + 86400 : null,
  };
}

export function resultDimensionWhere(filters: ResultFilters | undefined, prefix = '', numberedFrom = 0) {
  const values: string[] = [];
  let clause = '';
  for (const key of resultDimensions) {
    const value = filters?.dimensions[key];
    if (value === undefined) continue;
    const parameter = numberedFrom ? '?' + (numberedFrom + values.length) : '?';
    clause += ' AND ' + prefix + columns[key] + ' = ' + parameter;
    values.push(value === untagged ? '' : value);
  }
  return { clause, values };
}

export function responseWhere(filters?: ResultFilters) {
  const { clause: dimensions, values: selections } = resultDimensionWhere(filters, 'r.');
  const { start, end } = resultDateBounds(filters);
  let clause = dimensions;
  const values: (number | string)[] = [...selections];
  if (start !== null) {
    clause += ' AND r.created_at >= ?';
    values.push(start);
  }
  if (end !== null) {
    clause += ' AND r.created_at < ?';
    values.push(end);
  }
  return { clause, values };
}

export function usesArchivedPageviews(filters?: ResultFilters): boolean {
  // event_daily has device, browser, OS and region, while app, channel and language need raw events.
  return !filters?.dimensions.app && !filters?.dimensions.channel && !filters?.dimensions.language;
}

export async function getResultFilterChoices(db: D1Database, pollId: string): Promise<ResultFilterChoices> {
  const aggregates = resultDimensions.map(key => 'json_group_array(DISTINCT ' + columns[key] + ') AS ' + key);
  const row = await db.prepare('SELECT ' + aggregates.join(', ') + ' FROM responses WHERE poll_id = ?')
    .bind(pollId).first<Record<ResultDimension, string>>();
  return Object.fromEntries(resultDimensions.map(key => [key, JSON.parse(row?.[key] ?? '[]')])) as ResultFilterChoices;
}
