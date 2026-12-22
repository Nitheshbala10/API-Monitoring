const cron = require('node-cron');
const { nextState } = require('./state');
const { sendAlert } = require('./alerts');

const running = new Set(); // stops overlapping checks of one monitor

async function probe(m) {
  const start = performance.now();
  let statusCode = null;
  let error = null;
  try {
    const res = await fetch(m.url, { method: m.method, signal: AbortSignal.timeout(m.timeoutMs) });
    statusCode = res.status;
    await res.body?.cancel();
    if (statusCode !== m.expectedStatus) error = `Expected ${m.expectedStatus}, got ${statusCode}`;
  } catch (e) {
    error = e.name === 'TimeoutError' ? `Timeout after ${m.timeoutMs} ms` : e.cause?.code || e.message;
  }
  return { ok: !error, statusCode, error, latencyMs: Math.round(performance.now() - start) };
}

async function check(db, m) {
  const result = await probe(m);
  const ts = new Date();
  const s = nextState(m, result.ok, Number(process.env.FAIL_THRESHOLD || 3));
  const upd = await db.collection('monitors').updateOne(
    { _id: m._id, paused: { $ne: true } },
    { $set: { status: s.status, fails: s.fails, lastCheckedAt: ts } }
  );
  if (!upd.matchedCount) return; // deleted or paused while being checked
  await db.collection('checks').insertOne({ monitorId: m._id, ts, ...result });

  if (s.event === 'down') {
    await db.collection('incidents').insertOne({
      monitorId: m._id, name: m.name, startedAt: ts, resolvedAt: null, cause: result.error,
    });
    await sendAlert(`DOWN: ${m.name}`, `${m.url} - ${result.error} (${ts.toISOString()})`);
  } else if (s.event === 'recovered') {
    await db.collection('incidents').updateOne(
      { monitorId: m._id, resolvedAt: null }, { $set: { resolvedAt: ts } }
    );
    await sendAlert(`RECOVERED: ${m.name}`, `${m.url} is up again (${ts.toISOString()})`);
  }
}

function startScheduler(db) {
  // Every 5 seconds, run whichever monitors are due
  cron.schedule('*/5 * * * * *', async () => {
    try {
      const now = Date.now();
      for (const m of await db.collection('monitors').find().toArray()) {
        const due = !m.lastCheckedAt || now - m.lastCheckedAt >= m.intervalSec * 1000 - 1000;
        if (m.paused || !due || running.has(String(m._id))) continue;
        running.add(String(m._id));
        check(db, m)
          .catch((e) => console.error('Check failed:', e.message))
          .finally(() => running.delete(String(m._id)));
      }
    } catch (e) {
      console.error('Scheduler error:', e.message);
    }
  });
}
module.exports = { startScheduler };
