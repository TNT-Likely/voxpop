import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { expect, it } from 'vitest';

const exec = promisify(execFile);
const wrangler = createRequire(import.meta.url).resolve('wrangler/bin/wrangler.js');
const migrate = fileURLToPath(new URL('../scripts/migrate.mjs', import.meta.url));
const migrationsDir = fileURLToPath(new URL('../migrations/', import.meta.url));
const files = (await readdir(migrationsDir)).filter(name => name.endsWith('.sql')).sort();

// Exercise the same CLI as self-hosters, with a separate config, database ID and storage for each test.
async function localDatabase(run: (tools: {
  upgrade: () => Promise<unknown>;
  query: (sql: string) => Promise<Record<string, unknown>[]>;
  applyLegacy: (count: number) => Promise<void>;
}) => Promise<void>) {
  const dir = await mkdtemp(join(tmpdir(), 'voxpop-migrations-'));
  try {
    const config = join(dir, 'wrangler.json');
    await writeFile(config, JSON.stringify({
      name: 'voxpop-migrations-test', compatibility_date: '2025-10-01',
      d1_databases: [{ binding: 'DB', database_name: 'local-test', database_id: randomUUID(), migrations_dir: migrationsDir }],
    }));
    const local = ['--local', '--config', config, '--persist-to', join(dir, 'state')];
    const options = { cwd: dir, env: {
      PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, CI: 'true', XDG_CONFIG_HOME: dir,
      WRANGLER_SEND_METRICS: 'false', WRANGLER_LOG_PATH: dir, CLOUDFLARE_CF_FETCH_ENABLED: 'false',
    } };
    const execute = async (args: string[]) => {
      const { stdout } = await exec(process.execPath, [wrangler, 'd1', 'execute', 'DB', ...local, '--json', ...args], options);
      return JSON.parse(stdout).at(-1).results;
    };
    await run({
      upgrade: () => exec(process.execPath, [migrate, ...local], options),
      query: sql => execute(['--command', sql]),
      applyLegacy: async count => {
        const legacy = await Promise.all(files.slice(0, count).map(name => readFile(join(migrationsDir, name), 'utf8')));
        const path = join(dir, 'legacy.sql');
        await writeFile(path, legacy.join('\n'));
        await execute(['--file', path]);
      },
    });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

it('creates a fresh D1 schema and can reapply a fully recorded migration history', async () => {
  await localDatabase(async ({ upgrade, query }) => {
    await upgrade();
    await query("DELETE FROM registry WHERE kind='app' AND slug='beecount'");
    await upgrade();
    expect((await query('SELECT name FROM d1_migrations ORDER BY name')).map(row => row.name)).toEqual(files);
    expect(await query("SELECT name FROM sqlite_schema WHERE type='trigger' AND name='polls_public_daily_limit'"))
      .toEqual([{ name: 'polls_public_daily_limit' }]);
    expect(await query("SELECT slug FROM registry WHERE kind='app' AND slug='beecount'")).toEqual([]);
  });
}, 90_000);

it.each([1, 8])('upgrades a manual installation through migration %i without rewriting its data', async count => {
  await localDatabase(async ({ applyLegacy, upgrade, query }) => {
    await applyLegacy(count);
    await query("INSERT INTO polls(id,title,created_at) VALUES ('old','旧问卷',1); INSERT INTO responses(id,poll_id,voter_hash,created_at) VALUES ('r','old','hash',2)");
    if (count === 8) await query("DELETE FROM registry WHERE kind='channel' AND slug='ipa'");
    await upgrade();
    expect((await query('SELECT name FROM d1_migrations ORDER BY name')).map(row => row.name)).toEqual(files);
    expect(await query('SELECT title,title_en,owner_browser_hash,owner_link_nonce FROM polls')).toEqual([
      { title: '旧问卷', title_en: '', owner_browser_hash: '', owner_link_nonce: '' },
    ]);
    expect(await query('SELECT id,lang,source_app,source_channel FROM responses')).toEqual([
      { id: 'r', lang: '', source_app: '', source_channel: '' },
    ]);
    expect(await query("SELECT slug FROM registry WHERE kind='channel' AND slug='ipa'"))
      .toEqual(count === 8 ? [] : [{ slug: 'ipa' }]);
  });
}, 90_000);

it('keeps existing Wrangler records while adopting newer manual migrations and applying pending ones', async () => {
  await localDatabase(async ({ applyLegacy, upgrade, query }) => {
    await applyLegacy(8);
    await query("CREATE TABLE d1_migrations(id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE, applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL)");
    const existing = files.slice(0, 6).map(name => "('" + name + "','2025-01-01')").join(',');
    await query('INSERT INTO d1_migrations(name,applied_at) VALUES ' + existing);
    await upgrade();
    expect((await query("SELECT name FROM d1_migrations WHERE applied_at='2025-01-01' ORDER BY name")).map(row => row.name))
      .toEqual(files.slice(0, 6));
    expect((await query('SELECT name FROM d1_migrations ORDER BY name')).map(row => row.name)).toEqual(files);
  });
}, 90_000);

it('reports an interrupted legacy migration before recording it', async () => {
  await localDatabase(async ({ applyLegacy, upgrade, query }) => {
    await applyLegacy(2);
    await query("ALTER TABLE polls ADD COLUMN accent TEXT NOT NULL DEFAULT ''");
    await expect(upgrade()).rejects.toThrow(/Incomplete legacy migration 0003_m3.sql.*polls.visibility/);
    expect(await query("SELECT name FROM sqlite_schema WHERE name='d1_migrations'")).toEqual([]);
  });
}, 90_000);
