const { MongoClient } = require('mongodb');

async function connect(uri, name) {
  const client = new MongoClient(uri, { serverSelectionTimeoutMS: 5000 });
  await client.connect();
  const db = client.db(name);
  const exists = await db.listCollections({ name: 'checks' }).hasNext();
  if (!exists) {
    // Time-series collection; old data expires after 30 days
    await db.createCollection('checks', {
      timeseries: { timeField: 'ts', metaField: 'monitorId', granularity: 'seconds' },
      expireAfterSeconds: 30 * 86400,
    });
  }
  // At most one open incident per monitor
  await db.collection('incidents').createIndex(
    { monitorId: 1 },
    { unique: true, partialFilterExpression: { resolvedAt: null } }
  );
  return db;
}
module.exports = { connect };
