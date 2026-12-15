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

// Plain-words check of MONGODB_URI for the log when the login is refused. It names the user, host and
// database (none of them secret) and describes the password without ever printing it.
export function mongoLoginHint(uri) {
  const text = String(uri ?? '');
  const notes = [];
  if (text !== text.trim()) notes.push('the value has a space or new line at the start or end');
  if (/^["']|["']$/.test(text.trim())) notes.push('the value is wrapped in quote marks');
  let url;
  try {
    url = new URL(text.trim().replace(/^["']|["']$/g, ''));
  } catch {
    notes.push('often this is a password with @ : / ? # in it, which must be written in %-form, or a stray space or quote mark');
    return `MONGODB_URI cannot be read as a web address (${notes.join('; ')}).`;
  }
  if ((text.match(/@/g) || []).length > 1) notes.push('there is more than one @ (a password with @ must be written as %40)');
  const password = decodeURIComponent(url.password || '');
  if (!url.username) notes.push('there is no user name in front of the colon');
  if (!url.password) notes.push('there is no password after the colon');
  if (/[<>]/.test(password) || /^(PASSWORD|db_password)$/i.test(password)) notes.push('the password is still a placeholder');
  if (/\s/.test(password)) notes.push('the password contains a space');
  if (/[^A-Za-z0-9\-_.~%]/.test(url.password)) notes.push('the password has characters that must be written in %-form (@ : / ? # etc.)');
  if (!/\.mongodb\.net$/.test(url.hostname)) notes.push('the host does not end in .mongodb.net');
  const database = decodeURIComponent(url.pathname.replace(/^\//, '')) || '(none, so MongoDB uses "test")';
  return [
    `user "${decodeURIComponent(url.username)}"`,
    `host "${url.hostname}"`,
    `database "${database}"`,
    `password length ${password.length}`,
    notes.length ? `Problems: ${notes.join('; ')}.` : 'Nothing looks wrong in the written form, so the user or password is not the one Atlas has.',
  ].join(', ');
}

async function mongoStore(uri) {
  const { MongoClient } = await import('mongodb');
  const client = new MongoClient(uri);
  try {
    await client.connect();
  } catch (error) {
    if (error?.code === 18 || error?.code === 8000 || /auth/i.test(error?.codeName ?? '')) {
      console.error(`\nMongoDB refused the login. MONGODB_URI has: ${mongoLoginHint(uri)}\n`);
    }
    throw error;
  }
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
