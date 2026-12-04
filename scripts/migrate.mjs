import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const wrangler = require.resolve('wrangler/bin/wrangler.js');
const flags = process.argv.slice(2);
if (flags.includes('--local') === flags.includes('--remote')) {
  throw new Error('Choose exactly one database target: --local or --remote');
}

function query(sql) {
  const args = [wrangler, 'd1', 'execute', 'DB', ...flags, '--json', '--command', sql];
  const result = execFileSync(process.execPath, args, { encoding: 'utf8' });
  return JSON.parse(result)[0].results;
}

// Earlier releases applied individual SQL files without a migration ledger.
// Recognize their actual columns before letting Wrangler apply remaining files.
const markers = new Set(query(`
  SELECT name AS marker FROM sqlite_schema WHERE type = 'table'
  UNION ALL
  SELECT m.name || '.' || p.name FROM sqlite_schema m JOIN pragma_table_info(m.name) p
  WHERE m.type = 'table' AND m.name IN ('polls', 'questions', 'options', 'responses')
  UNION ALL
  SELECT 'responses.unique_voter' FROM pragma_index_list('responses') i
  WHERE i."unique" = 1 AND (
    SELECT group_concat(name, ',') FROM (SELECT name FROM pragma_index_info(i.name) ORDER BY seqno)
  ) = 'poll_id,voter_hash'
`).map(row => row.marker));
const legacy = [
  ['0001_init.sql', ['polls', 'questions', 'options', 'responses', 'answers', 'events', 'responses.unique_voter']],
  ['0002_event_daily.sql', ['event_daily']],
  ['0003_m3.sql', ['polls.accent', 'polls.visibility', 'polls.creator_hash']],
  ['0004_channels.sql', ['polls.channels']],
  ['0005_apps.sql', ['polls.apps']],
  ['0006_registry.sql', ['registry']],
  ['0007_i18n_content.sql', ['polls.title_en', 'polls.description_en', 'questions.title_en', 'options.label_en']],
  ['0008_response_lang.sql', ['responses.lang']],
];
const recorded = new Set(markers.has('d1_migrations')
  ? query('SELECT name FROM d1_migrations').map(row => row.name)
  : []);
const applied = legacy.filter(([name, expected]) => {
  if (recorded.has(name)) return false;
  const missing = expected.filter(marker => !markers.has(marker));
  if (missing.length && missing.length < expected.length) {
    throw new Error('Incomplete legacy migration ' + name + '. Missing: ' + missing.join(', '));
  }
  return missing.length === 0;
}).map(([name]) => name);
if (applied.length) {
  query("CREATE TABLE IF NOT EXISTS d1_migrations(id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE, applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL)");
  query("INSERT OR IGNORE INTO d1_migrations(name) VALUES " + applied.map(name => "('" + name + "')").join(','));
}
execFileSync(process.execPath, [wrangler, 'd1', 'migrations', 'apply', 'DB', ...flags], { stdio: 'inherit' });
