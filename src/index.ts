import { Hono } from 'hono';
import { WorkerEntrypoint } from 'cloudflare:workers';
import type { Env } from './types';
import { layout, notFoundBody } from './lib/html';
import { pages } from './routes/pages';
import { api } from './routes/api';
import { admin } from './routes/admin';
import { owner } from './routes/owner';
import { runDailyRollup } from './lib/cron';
import { localeOf } from './lib/locale';

const app = new Hono<{ Bindings: Env }>();

app.route('/', pages);
app.route('/', api);
app.route('/', owner);
app.route('/', admin);

app.notFound(c => {
  const locale = localeOf(c);
  return c.html(layout({ title: '404 · VoxPop', body: notFoundBody(locale), locale, path: c.req.path }), 404);
});

app.onError((err, c) => {
  console.error('voxpop error:', err);
  return c.text('internal error', 500);
});

/** A service binding can run this instance's maintenance without access to its database or admin key. */
export class DailyMaintenance extends WorkerEntrypoint<Env> {
  rollup() {
    return runDailyRollup(this.env);
  }
}

export default {
  fetch: app.fetch,
  /** Cron Trigger：每日聚合 events 到 event_daily 并清理过期明细 */
  scheduled: (_event: ScheduledController, env: Env, ctx: ExecutionContext) => {
    ctx.waitUntil(
      runDailyRollup(env).then((r) => console.log('voxpop rollup:', JSON.stringify(r)))
    );
    if (env.DEMO_MAINTENANCE) {
      ctx.waitUntil(env.DEMO_MAINTENANCE.rollup().then((r) => console.log('voxpop demo rollup:', JSON.stringify(r))));
    }
  },
};

