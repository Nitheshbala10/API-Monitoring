require('dotenv').config();
const path = require('path');
const { createHash, timingSafeEqual } = require('crypto');
const express = require('express');
const { ObjectId } = require('mongodb');
const { connect } = require('./db');
const { sendTestEmail, emailSettings } = require('./alerts');
const { startScheduler } = require('./monitor');

const PORT = Number(process.env.PORT || 3000);
const wrap = (fn) => (req, res, next) => fn(req, res).catch(next);
const newMonitor = (name, url, expectedStatus = 200, intervalSec = 10, method = 'GET', timeoutMs = 5000) =>
  ({ name, url, method, expectedStatus, intervalSec, timeoutMs, status: 'pending', fails: 0, createdAt: new Date() });

const hash = (s) => createHash('sha256').update(s).digest();

async function main() {
  const { ADMIN_USER, ADMIN_PASSWORD } = process.env;
  if (!ADMIN_USER || !ADMIN_PASSWORD) throw new Error('Set ADMIN_USER and ADMIN_PASSWORD in .env');
  const expected = hash('Basic ' + Buffer.from(`${ADMIN_USER}:${ADMIN_PASSWORD}`).toString('base64'));
  const db = await connect(process.env.MONGO_URI || 'mongodb://127.0.0.1:27017', process.env.DB_NAME || 'api_monitor');
  const monitors = db.collection('monitors');
  if (!(await monitors.countDocuments())) {
    const base = `http://127.0.0.1:${PORT}/demo`;
    await monitors.insertMany([
      newMonitor('Healthy API', `${base}/ok`),
      newMonitor('Slow API', `${base}/slow`),
      newMonitor('Flaky payment API', `${base}/toggle`),
    ]);
  }

  const app = express();
  app.use(express.json());
  // Demo targets so alerts can be shown without the internet
  let broken = false;
  app.get('/demo/ok', (req, res) => res.json({ ok: true }));
  app.get('/demo/slow', (req, res) => setTimeout(() => res.json({ ok: true }), 300 + Math.random() * 900));
  app.get('/demo/toggle', (req, res) => res.status(broken ? 500 : 200).json({ broken }));


  // Everything below this line needs the admin sign-in
  app.use((req, res, next) => {
    if (timingSafeEqual(hash(req.headers.authorization || ''), expected)) return next();
    res.set('WWW-Authenticate', 'Basic realm="API Monitor"').status(401).send('Sign in required');
  });
  app.post('/demo/toggle', (req, res) => { broken = !broken; res.json({ broken }); });
  app.get('/api/email', (req,res) => res.json(emailSettings()));
  app.post('/api/email', wrap(async (req,res) => {
    const {host,port,user,pass,to} = req.body || {};
    if (![host,user,to].every(v=>typeof v==='string' && v.trim()) || ![465,587,25,2525].includes(Number(port)) || (pass !== undefined && typeof pass !== 'string')) return res.status(400).json({error:'Enter valid SMTP settings.'});
    Object.assign(process.env,{SMTP_HOST:host.trim(),SMTP_PORT:String(port),SMTP_USER:user.trim(),ALERT_TO:to.trim()});
    if(pass) process.env.SMTP_PASS=pass;
    res.json(emailSettings());
  }));
  app.post('/api/email/test', wrap(async (req,res)=>{try { await sendTestEmail(); res.json({ok:true}); } catch(e) { console.error(e.message); res.status(400).json({error:'Email failed. Check SMTP settings and server console.'}); }}));
  app.use(express.static(path.join(__dirname, '..', 'public')));

  app.patch('/api/monitors/:id', wrap(async (req, res) => {
    const { paused } = req.body || {};
    if (!ObjectId.isValid(req.params.id) || typeof paused !== 'boolean') return res.status(400).json({ error: 'Invalid request' });
    const id = new ObjectId(req.params.id);
    const out = await monitors.updateOne({ _id: id },
      { $set: { paused, status: paused ? 'paused' : 'pending', fails: 0, lastCheckedAt: null } });
    if (!out.matchedCount) return res.status(404).json({ error: 'Monitor not found' });
    if (paused) await db.collection('incidents').updateOne({ monitorId: id, resolvedAt: null }, { $set: { resolvedAt: new Date() } });
    res.status(204).end();
  }));

  app.get('/api/monitors/:id/export.csv', wrap(async (req, res) => {
    if (!ObjectId.isValid(req.params.id)) return res.status(400).send('Invalid id');
    const rows = await db.collection('checks')
      .find({ monitorId: new ObjectId(req.params.id), ts: { $gte: new Date(Date.now() - 86400000) } })
      .sort({ ts: 1 }).toArray();
    const quote = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    res.attachment('checks.csv').send(['time,ok,status,latency_ms,error',
      ...rows.map((r) => [r.ts.toISOString(), r.ok, r.statusCode, r.latencyMs, r.error].map(quote).join(','))].join('\n'));
  }));

  app.get('/api/dashboard', wrap(async (req, res) => {
    const since = new Date(Date.now() - 86400000);
    const list = await monitors.find().sort({ createdAt: 1 }).toArray();
    const items = await Promise.all(list.map(async (m) => {
      const checks = await db.collection('checks')
        .find({ monitorId: m._id, ts: { $gte: since } }).sort({ ts: -1 }).toArray();
      const times = checks.filter((c) => c.ok).map((c) => c.latencyMs).sort((a, b) => a - b);
      return {
        ...m,
        uptime: checks.length ? (checks.filter((c) => c.ok).length / checks.length) * 100 : null,
        avg: times.length ? Math.round(times.reduce((a, b) => a + b, 0) / times.length) : null,
        p95: times.length ? times[Math.ceil(times.length * 0.95) - 1] : null,
        recent: checks.slice(0, 60).reverse(),
      };
    }));
    const incidents = await db.collection('incidents').find().sort({ startedAt: -1 }).limit(500).toArray();
    const names = Object.fromEntries(list.map((m) => [String(m._id), m.name]));
    const errors = (await db.collection('checks').find({ ok: false }).sort({ ts: -1 }).limit(500).toArray())
      .map((e) => ({ ...e, name: names[String(e.monitorId)] }));
    res.json({ items, incidents, errors });
  }));

  app.post('/api/monitors', wrap(async (req, res) => {
    const { name, url, method = 'GET', expectedStatus = 200, intervalSec = 30, timeoutMs = 5000 } = req.body || {};
    const int = (v, min, max) => Number.isInteger(v) && v >= min && v <= max;
    if (typeof name !== 'string' || !name.trim() || !/^https?:\/\/\S+$/i.test(url || '') || !URL.canParse(url)
      || !['GET', 'HEAD'].includes(method) || !int(expectedStatus, 100, 599)
      || !int(intervalSec, 10, 3600) || !int(timeoutMs, 500, 30000)) {
      return res.status(400).json({ error: 'Enter a name, an http(s) URL, a status of 100-599 and an interval of 10-3600 seconds.' });
    }
    const doc = newMonitor(name.trim(), url, expectedStatus, intervalSec, method, timeoutMs);
    await monitors.insertOne(doc);
    res.status(201).json(doc);
  }));

  app.delete('/api/monitors/:id', wrap(async (req, res) => {
    if (!ObjectId.isValid(req.params.id)) return res.status(400).json({ error: 'Invalid id' });
    const id = new ObjectId(req.params.id);
    const out = await monitors.deleteOne({ _id: id });
    if (!out.deletedCount) return res.status(404).json({ error: 'Monitor not found' });
    await db.collection('checks').deleteMany({ monitorId: id });
    await db.collection('incidents').deleteMany({ monitorId: id });
    res.status(204).end();
  }));

  app.use((err, req, res, next) => {
    console.error(err);
    res.status(err.status || 500).json({ error: 'Request failed. Check the server console.' });
  });

  // Localhost by default; sign-in is sent unencrypted without HTTPS
  app.listen(PORT, process.env.HOST || '127.0.0.1', () => {
    console.log(`Dashboard: http://localhost:${PORT}`);
    startScheduler(db);
  });
}

main().catch((e) => { console.error('Startup failed (is MongoDB running?):', e.message); process.exit(1); });
