import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { createApp } from '../server/app.js';
import { loadConfig } from '../server/config.js';
import { buildMessage, createMailer, SendError } from '../server/mailer.js';
import { createQueue } from '../server/queue.js';
import { decrypt, encrypt, readToken, signToken } from '../server/secure.js';
import { createStore } from '../server/store.js';
import { cleanRecipients, parsePasted, rowsToRecipients } from '../shared/recipients.js';
import { renderEmail, TEMPLATES, unknownPlaceholders } from '../shared/templates.js';

const design = { ...TEMPLATES[0], templateId: 'clean', message: 'Hi {name} from {city}', fallbackName: 'friend' };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

test('names are filled in and HTML is escaped', () => {
  const mail = renderEmail(design, { email: 'a@x.com', name: '<script>x</script>', fields: { city: 'Lahore' } });
  assert.ok(!mail.html.includes('<script>'));
  assert.ok(mail.html.includes('&lt;script&gt;'));
  assert.ok(mail.text.includes('from Lahore'));
  assert.ok(renderEmail(design, { email: 'a@x.com', name: '' }).subject.includes('friend'));
});

test('dangerous button links are dropped', () => {
  const mail = renderEmail({ ...design, buttonText: 'Go', buttonUrl: 'javascript:alert(1)' }, { email: 'a@x.com' });
  assert.ok(!mail.html.includes('javascript:'));
});

test('missing columns are reported', () => {
  assert.deepEqual(unknownPlaceholders(design, [{ email: 'a@x.com', fields: {} }]), ['city']);
});

test('lists are read from paste and sheets, without duplicates', () => {
  const pasted = parsePasted('Ali Khan, ali@x.com\nsara@x.com, omar@x.com\nZed <zed@x.com>');
  assert.equal(pasted.length, 4);
  assert.equal(pasted[0].name, 'Ali Khan');
  assert.equal(pasted[3].name, 'Zed');

  const sheet = rowsToRecipients([['Company Name', 'Name', 'Email Address'], ['Acme', 'Ali', 'ALI@x.com']]);
  assert.equal(sheet[0].name, 'Ali');
  assert.equal(sheet[0].fields['company name'], 'Acme');

  const cleaned = cleanRecipients([...pasted, ...sheet, { email: 'bad@' }]);
  assert.equal(cleaned.valid.length, 4);
  assert.equal(cleaned.duplicates, 1);
  assert.equal(cleaned.invalid.length, 1);
});

test('secrets are encrypted and tokens cannot be changed', () => {
  assert.equal(decrypt('s', encrypt('s', 'refresh')), 'refresh');
  const token = signToken('s', { o: 'a', e: 'b' });
  assert.deepEqual(readToken('s', token), { o: 'a', e: 'b' });
  assert.equal(readToken('other', token), null);
  assert.equal(readToken('s', `x${token}`), null);
});

test('a real message is built with an unsubscribe header', async () => {
  const config = { baseUrl: 'https://tool.example.com', secret: 's' };
  const raw = (await buildMessage(config, { id: 'me@x.com', name: 'Me' }, design,
    { email: 'a@x.com', name: 'A', fields: {} })).toString();
  assert.match(raw, /^To: a@x\.com$/m);
  assert.match(raw, /List-Unsubscribe-Post: List-Unsubscribe=One-Click/);
});

async function setup(t, env = {}, mailerOverride) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mailer-'));
  const config = loadConfig({ DATA_DIR: dataDir, SEND_DELAY_MS: '0', APP_SECRET: 'test', ...env });
  const store = await createStore(config);
  const mailer = mailerOverride ?? createMailer(config, store);
  const queue = createQueue({ config, store, mailer });
  const server = createApp({ config, store, mailer, queue }).listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  t.after(() => {
    queue.stop();
    server.close();
    fs.rmSync(dataDir, { recursive: true, force: true });
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  let cookie = '';
  const call = async (url, body, headers = {}) => {
    const res = await fetch(base + url, {
      method: body ? 'POST' : 'GET',
      headers: { cookie, 'Content-Type': 'application/json', ...headers },
      body: body && JSON.stringify(body),
    });
    const set = res.headers.getSetCookie();
    if (set.length) cookie = set.map((c) => c.split(';')[0]).join('; ');
    return { status: res.status, data: await res.json().catch(() => null) };
  };
  call.cookie = () => cookie;
  const finished = async () => {
    for (let i = 0; i < 100; i++) {
      const [first] = (await call('/api/campaigns')).data;
      if (first.status !== 'sending') return first;
      await wait(20);
    }
    throw new Error('campaign did not finish');
  };
  return { call, finished, store };
}

const people = [1, 2, 3].map((n) => ({ email: `p${n}@x.com`, name: `P${n}`, fields: { city: 'K' } }));

test('demo flow sends to the list and skips unsubscribed people', async (t) => {
  const { call, finished } = await setup(t);
  assert.equal((await call('/api/campaigns')).status, 401);
  await call('/auth/demo', {});
  await call('/api/unsubscribes', { email: 'p2@x.com' });
  assert.equal((await call('/api/campaigns', { design, recipients: people })).status, 400); // no consent
  assert.equal((await call('/api/campaigns', { design, recipients: people, consent: true })).status, 201);
  const done = await finished();
  assert.equal(done.status, 'done');
  assert.equal(done.counts.sent, 2);
  assert.equal(done.counts.skipped, 1);
});

test('the daily limit makes the rest wait', async (t) => {
  const { call, finished } = await setup(t, { DAILY_LIMIT: '2' });
  await call('/auth/demo', {});
  await call('/api/campaigns', { design, recipients: people, consent: true });
  const result = await finished();
  assert.equal(result.status, 'waiting');
  assert.equal(result.counts.sent, 2);
  assert.equal(result.counts.pending, 1);
});

test('an expired Google login pauses instead of failing everyone', async (t) => {
  const mailer = { send: async () => { throw new SendError('auth', 'Sign in again'); } };
  const { call, finished } = await setup(t, {}, mailer);
  await call('/auth/demo', {});
  await call('/api/campaigns', { design, recipients: people, consent: true });
  const result = await finished();
  assert.equal(result.status, 'paused');
  assert.equal(result.counts.pending, 3);
});

test('a demo login stops working once Google is connected', async (t) => {
  const { call } = await setup(t);
  await call('/auth/demo', {});
  assert.equal((await call('/api/me')).data.user.id, 'demo@example.com');
  const google = await setup(t, { GOOGLE_CLIENT_ID: 'id', GOOGLE_CLIENT_SECRET: 'secret' });
  // Same APP_SECRET, so the demo cookie is readable by the second server.
  const cookie = call.cookie();
  const res = await google.call('/api/me', undefined, { cookie });
  assert.equal(res.data.user, null);
});

test('another website cannot use a signed-in browser', async (t) => {
  const { call } = await setup(t);
  await call('/auth/demo', {});
  const res = await call('/api/campaigns', { design, recipients: people, consent: true },
    { origin: 'https://evil.example' });
  assert.equal(res.status, 403);
});
