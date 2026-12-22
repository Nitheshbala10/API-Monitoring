# Real-Time API Monitoring and Error Logging Dashboard

## Install first
1. Node.js 22 LTS (20 or newer works): https://nodejs.org
2. MongoDB Community Server 7 or 8, installed as a service: https://www.mongodb.com/try/download/community
   (or a free MongoDB Atlas cluster: put its connection string in MONGO_URI)
3. Optional: VS Code, MongoDB Compass (to view the data)

## Run
Open a terminal in this folder.

    npm install
    copy .env.example .env      (Windows)
    cp .env.example .env        (macOS / Linux)
    npm start

On Windows you can instead double-click `start.bat`.

Open http://localhost:3000 and sign in with admin / changeme123 (change it in .env). Run tests with `npm test`.

## Demo
Click "Break or fix demo API". After 3 failed checks (about 30 seconds) the
endpoint turns red, an incident opens and an alert prints in the terminal.
Click again to see the recovery alert. For Slack, Discord or email alerts,
fill in .env and restart.

## Troubleshooting
- "Startup failed": MongoDB is not running (Windows: Services > MongoDB > Start).
- Port in use: change PORT in .env, then delete the three demo endpoints and add them with the new port.

## Interview talking points
- Status codes: a check passes only if the code matches the expected one; timeouts and DNS errors are logged separately.
- Scheduling: cron ticks every 5 s and runs due monitors; a lock prevents overlapping checks.
- Time series: MongoDB time-series collection with 30-day expiry.
- Reliability: a failure threshold reduces false alarms; one alert per outage and one on recovery.
- Metrics: uptime, average and p95 latency over 24 hours.

## Known limits (good "what next" answers)
One admin account and no HTTPS (so keep it on localhost), a single process, failed alerts are
not retried, and dashboard stats are computed in the app rather than pre-aggregated.

## Run with Docker instead (no MongoDB or Node.js install)
Install Docker Desktop, then run `docker compose up --build` in this folder.

## Database (MongoDB, created automatically)
| Collection | Fields |
|---|---|
| monitors | name, url, method, expectedStatus, intervalSec, timeoutMs, status, fails, paused, lastCheckedAt |
| checks (time series) | monitorId, ts, ok, statusCode, latencyMs, error |
| incidents | monitorId, name, startedAt, resolvedAt, cause |
