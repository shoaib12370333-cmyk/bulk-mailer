import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { createApp } from '../server/app.js';
import { loadConfig } from '../server/config.js';
import { createMailer } from '../server/mailer.js';
import { createQueue } from '../server/queue.js';
import {
  cleanSmtpSettings, describeSmtpError, isPublicAddress, resolvePublic, smtpAccountId,
} from '../server/smtp.js';
import { createStore } from '../server/store.js';
import { TEMPLATES } from '../shared/templates.js';
import { fakeSmtp, TEST_LOGIN } from './fake-smtp.js';

const design = { ...TEMPLATES[0], templateId: 'clean', message: 'Hi {name}', fallbackName: 'friend' };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const people = [1, 2, 3].map((n) => ({ email: `p${n}@x.com`, name: `P${n}`, fields: {} }));

async function setup(t, options = {}) {
  const smtp = await fakeSmtp(options);
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mailer-'));
  const config = loadConfig({ DATA_DIR: dataDir, SEND_DELAY_MS: '0', APP_SECRET: 'test', SMTP_ALLOW_LOCAL: '1' });
  const store = await createStore(config);
  const mailer = createMailer(config, store);
  const queue = createQueue({ config, store, mailer });
  const server = createApp({ config, store, mailer, queue }).listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  t.after(() => {
    queue.stop();
    server.close();
    smtp.close();
    fs.rmSync(dataDir, { recursive: true, force: true });
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  let cookie = '';
  const call = async (url, body) => {
    const res = await fetch(base + url, {
      method: body ? 'POST' : 'GET',
      headers: { cookie, 'Content-Type': 'application/json' },
      body: typeof body === 'string' ? body : body && JSON.stringify(body),
    });
    const set = res.headers.getSetCookie();
    if (set.length) cookie = set.map((c) => c.split(';')[0]).join('; ');
    return { status: res.status, data: await res.json().catch(() => null) };
  };
  const login = (changes = {}) => call('/auth/smtp', {
    email: TEST_LOGIN.user, password: TEST_LOGIN.pass, host: '127.0.0.1', port: smtp.port, ...changes,
  });
  return { call, login, store, smtp, config };
}

test('mail server settings are checked', () => {
  const good = { email: 'A@Shop.com', password: 'p', host: 'SMTP.Shop.com.', port: 465 };
  const settings = cleanSmtpSettings(good);
  assert.equal(settings.host, 'smtp.shop.com');
  assert.equal(settings.username, 'a@shop.com');
  assert.throws(() => cleanSmtpSettings({ ...good, port: 25 }), /port/);
  assert.throws(() => cleanSmtpSettings({ ...good, host: '127.0.0.1' }), /server name/);
  assert.throws(() => cleanSmtpSettings({ ...good, host: 'localhost' }), /server name/);
  assert.throws(() => cleanSmtpSettings({ ...good, password: '' }), /password/);
  assert.throws(() => cleanSmtpSettings({ ...good, email: 'nope' }), /email/);
});

test('a server name that leads into a private network is refused', async () => {
  for (const address of ['127.0.0.1', '10.1.2.3', '172.20.0.1', '192.168.1.1', '169.254.169.254',
    '0.0.0.0', '::1', 'fc00::1', 'fe80::1', '::ffff:127.0.0.1']) {
    assert.equal(isPublicAddress(address), false, address);
  }
  assert.equal(isPublicAddress('8.8.8.8'), true);
  assert.equal(isPublicAddress('2607:f8b0:4004::1'), true);

  const answers = (...list) => async () => list.map((address) => ({ address, family: 4 }));
  await assert.rejects(resolvePublic('smtp.x.com', answers('8.8.8.8', '10.0.0.1')), /not allowed/);
  assert.equal(await resolvePublic('smtp.x.com', answers('8.8.8.8')), '8.8.8.8');
});

test('the account follows the server and login, not the typed address', () => {
  const a = smtpAccountId({ host: 'smtp.a.com', username: 'x@shop.com' });
  assert.equal(smtpAccountId({ host: 'smtp.a.com', username: 'X@Shop.com' }), a);
  assert.notEqual(smtpAccountId({ host: 'smtp.evil.com', username: 'x@shop.com' }), a);
});

test('blocked ports on Render are explained', () => {
  const error = Object.assign(new Error('Connection timeout'), { code: 'ETIMEDOUT' });
  const result = describeSmtpError({ render: true }, { host: 'smtp.a.com', port: 465 }, error);
  assert.equal(result.kind, 'network');
  assert.match(result.message, /free plan blocks/);
});

test('private mail signs in, sends a test and a campaign', async (t) => {
  const { call, login, store, smtp } = await setup(t, { reject: ['p2@x.com'] });

  const wrong = await login({ password: 'not-it' });
  assert.equal(wrong.status, 400);
  assert.match(wrong.data.error, /did not accept/);
  assert.equal((await call('/api/me')).data.user, null);

  assert.equal((await login()).status, 200);
  const me = (await call('/api/me')).data;
  assert.equal(me.user.email, TEST_LOGIN.user);
  assert.equal(me.demo, false);
  const saved = await store.getUser(me.user.id);
  assert.ok(!JSON.stringify(saved).includes(TEST_LOGIN.pass), 'password is stored encrypted');

  const sent = await call('/api/test', { design, sample: people[0] });
  assert.deepEqual(sent.data, { to: TEST_LOGIN.user });
  assert.deepEqual(smtp.messages[0].to, [TEST_LOGIN.user]);

  assert.equal((await call('/api/campaigns', { design, recipients: people, consent: true })).status, 201);
  let campaign;
  for (let i = 0; i < 200; i++) {
    [campaign] = (await call('/api/campaigns')).data;
    if (campaign.status !== 'sending') break;
    await wait(20);
  }
  assert.equal(campaign.status, 'done');
  assert.equal(campaign.counts.sent, 2);
  assert.equal(campaign.counts.failed, 1);
  assert.deepEqual(smtp.messages.slice(1).map((m) => m.to[0]), ['p1@x.com', 'p3@x.com']);
  assert.equal(smtp.messages[1].from, TEST_LOGIN.user);
  assert.match(smtp.messages[1].data, /^To: p1@x\.com$/m);
});

test('a private mail login cannot open a Google account with the same address', async (t) => {
  const { call, login, store } = await setup(t);
  await store.saveUser({ id: TEST_LOGIN.user, name: 'Google owner', refreshToken: 'x' });
  await store.insertCampaign({
    id: 'c1', owner: TEST_LOGIN.user, design, status: 'done', createdAt: 1, recipients: [],
  });
  await login();
  assert.match((await call('/api/me')).data.user.id, /^smtp:/);
  assert.deepEqual((await call('/api/campaigns')).data, []);
});

test('too many wrong passwords are blocked', async (t) => {
  const { login } = await setup(t);
  for (let i = 0; i < 10; i++) assert.equal((await login({ password: 'no' })).status, 400);
  assert.equal((await login({ password: 'no' })).status, 429);
});

test('a broken request does not put the password in the logs', async (t) => {
  const { call } = await setup(t);
  const logged = t.mock.method(console, 'error', () => {});
  const res = await call('/auth/smtp', '{"password":"secret-word",');
  assert.equal(res.status, 400);
  assert.equal(logged.mock.callCount(), 0);
});
