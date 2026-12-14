// Two storages with the same methods: MongoDB (when MONGODB_URI is set) or a local JSON file.
import fs from 'node:fs';
import path from 'node:path';

const ACTIVE = ['sending', 'waiting'];
const KEEP_SENDS = 2500;

function fileStore(dataDir) {
  fs.mkdirSync(dataDir, { recursive: true });
  const file = path.join(dataDir, 'db.json');
  const db = fs.existsSync(file)
    ? JSON.parse(fs.readFileSync(file, 'utf8'))
    : { users: {}, campaigns: {}, unsubscribes: {} };
  const save = () => {
    fs.writeFileSync(`${file}.tmp`, JSON.stringify(db));
    fs.renameSync(`${file}.tmp`, file);
  };
  const copy = (value) => (value ? structuredClone(value) : null);

  return {
    kind: 'file',
    async getUser(id) { return copy(db.users[id]); },
    async saveUser(user) { db.users[user.id] = { ...db.users[user.id], ...user }; save(); },
    async recordSend(id, time) {
      const user = (db.users[id] ??= { id });
      user.sentLog = [...(user.sentLog ?? []), time].slice(-KEEP_SENDS);
      save();
    },
    async insertCampaign(c) { db.campaigns[c.id] = copy(c); save(); },
    async getCampaign(id) { return Object.hasOwn(db.campaigns, id) ? copy(db.campaigns[id]) : null; },
    async listCampaigns(owner) {
      return copy(Object.values(db.campaigns).filter((c) => c.owner === owner)
        .sort((a, b) => b.createdAt - a.createdAt).slice(0, 20));
    },
    async activeCampaigns() {
      return copy(Object.values(db.campaigns).filter((c) => ACTIVE.includes(c.status))
        .sort((a, b) => a.createdAt - b.createdAt));
    },
    // keys may be dot paths, e.g. "recipients.3.status"
    async patchCampaign(id, changes) {
      for (const [key, value] of Object.entries(changes)) {
        const parts = key.split('.');
        const last = parts.pop();
        parts.reduce((node, part) => node[part], db.campaigns[id])[last] = value;
      }
      save();
    },
    async addUnsubscribe(owner, email) {
      const list = (db.unsubscribes[owner] ??= []);
      if (!list.includes(email)) list.push(email);
      save();
    },
    async getUnsubscribes(owner) { return new Set(db.unsubscribes[owner] ?? []); },
    async close() {},
  };
}

async function mongoStore(uri) {
  const { MongoClient } = await import('mongodb');
  const client = new MongoClient(uri);
  await client.connect();
  const db = client.db();
  const users = db.collection('users');
  const campaigns = db.collection('campaigns');
  const unsubscribes = db.collection('unsubscribes');
  await campaigns.createIndex({ owner: 1, createdAt: -1 });
  await campaigns.createIndex({ status: 1 });
  await unsubscribes.createIndex({ owner: 1 });
  const out = (doc) => {
    if (!doc) return null;
    const { _id, ...rest } = doc;
    return { id: _id, ...rest };
  };

  return {
    kind: 'mongodb',
    async getUser(id) { return out(await users.findOne({ _id: id })); },
    async saveUser({ id, ...rest }) { await users.updateOne({ _id: id }, { $set: rest }, { upsert: true }); },
    async recordSend(id, time) {
      await users.updateOne({ _id: id }, { $push: { sentLog: { $each: [time], $slice: -KEEP_SENDS } } }, { upsert: true });
    },
    async insertCampaign({ id, ...rest }) { await campaigns.insertOne({ _id: id, ...rest }); },
    async getCampaign(id) { return out(await campaigns.findOne({ _id: id })); },
    async listCampaigns(owner) {
      return (await campaigns.find({ owner }).sort({ createdAt: -1 }).limit(20).toArray()).map(out);
    },
    async activeCampaigns() {
      return (await campaigns.find({ status: { $in: ACTIVE } }).sort({ createdAt: 1 }).toArray()).map(out);
    },
    async patchCampaign(id, changes) { await campaigns.updateOne({ _id: id }, { $set: changes }); },
    async addUnsubscribe(owner, email) {
      await unsubscribes.updateOne({ _id: `${owner}|${email}` }, { $set: { owner, email } }, { upsert: true });
    },
    async getUnsubscribes(owner) {
      return new Set((await unsubscribes.find({ owner }).toArray()).map((u) => u.email));
    },
    async close() { await client.close(); },
  };
}

export const createStore = async (config) =>
  config.mongoUri ? mongoStore(config.mongoUri) : fileStore(config.dataDir);
