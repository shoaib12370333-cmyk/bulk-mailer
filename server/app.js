import crypto from 'node:crypto';
import path from 'node:path';
import cookieSession from 'cookie-session';
import express from 'express';
import { OAuth2Client } from 'google-auth-library';
import { cleanRecipients, isEmail, MAX_RECIPIENTS } from '../shared/recipients.js';
import { escapeHtml, safeUrl, unknownPlaceholders } from '../shared/templates.js';
import { ROOT } from './config.js';
import { emailOf } from './mailer.js';
import { recentSends } from './queue.js';
import { encrypt, readToken } from './secure.js';
import { cleanSmtpSettings, describeSmtpError, SettingsError, smtpAccountId, verifySmtp } from './smtp.js';

const SEND_SCOPE = 'https://www.googleapis.com/auth/gmail.send';
const DEMO_USER = { id: 'demo@example.com', name: 'Demo User' };

const LIMITS = {
  templateId: 30, fromName: 80, subject: 200, heading: 200, message: 10000,
  buttonText: 60, buttonUrl: 500, logoUrl: 500, footer: 500, color: 7, fallbackName: 40,
};

class BadRequest extends Error {}

// Each try counts until it succeeds, so this site cannot be used to guess mail passwords.
function createLimiter(windowMs) {
  const hits = new Map();
  const recent = (key) => (hits.get(key) ?? []).filter((t) => t > Date.now() - windowMs);
  return {
    take(limits) {
      if (hits.size > 5000) for (const key of hits.keys()) if (!recent(key).length) hits.delete(key);
      if (limits.some(([key, max]) => recent(key).length >= max)) return false;
      limits.forEach(([key]) => hits.set(key, [...recent(key), Date.now()]));
      return true;
    },
    giveBack(limits) {
      limits.forEach(([key]) => hits.set(key, recent(key).slice(0, -1)));
    },
  };
}

function cleanDesign(input) {
  const design = {};
  for (const [key, max] of Object.entries(LIMITS)) {
    design[key] = String(input?.[key] ?? '').slice(0, max);
  }
  design.subject = design.subject.replace(/[\r\n]+/g, ' ').trim();
  design.fromName = design.fromName.replace(/[\r\n]+/g, ' ').trim();
  if (!design.subject) throw new BadRequest('Write a subject first.');
  if (!design.message.trim()) throw new BadRequest('Write a message first.');
  if (design.buttonText && !safeUrl(design.buttonUrl)) {
    throw new BadRequest('The button needs a full link, starting with https://');
  }
  if (design.logoUrl && !safeUrl(design.logoUrl, ['https:'])) {
    throw new BadRequest('The logo link must start with https://');
  }
  return design;
}

const summary = (c) => {
  const counts = { pending: 0, sending: 0, sent: 0, failed: 0, skipped: 0 };
  c.recipients.forEach((r) => counts[r.status]++);
  return {
    id: c.id, subject: c.design.subject, status: c.status, note: c.note, resumeAt: c.resumeAt,
    createdAt: c.createdAt, total: c.recipients.length, counts,
    problems: c.recipients.filter((r) => r.status === 'failed' || r.status === 'skipped')
      .slice(0, 50).map((r) => ({ email: r.email, status: r.status, error: r.error })),
  };
};

const page = (body) => `<!DOCTYPE html><html><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>Unsubscribe</title></head>
<body style="font-family:Arial,sans-serif;text-align:center;padding:48px 16px;">${body}</body></html>`;

export function createApp({ config, store, mailer, queue }) {
  const app = express();
  const origin = new URL(config.baseUrl).origin;
  const redirectUri = `${config.baseUrl}/auth/google/callback`;
  const oauth = () => new OAuth2Client(config.google.clientId, config.google.clientSecret, redirectUri);

  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use(cookieSession({
    name: 'mailer',
    keys: [config.secret],
    maxAge: 7 * 24 * 60 * 60 * 1000,
    httpOnly: true,
    sameSite: 'lax',
    secure: config.baseUrl.startsWith('https://'),
  }));

  // Unsubscribe: opened from inside the mail, so it needs no login.
  const unsubscribeData = (req) => readToken(config.secret, req.query.t);
  app.get('/unsubscribe', (req, res) => {
    const data = unsubscribeData(req);
    if (!data) return res.status(400).send(page('<h2>This link is not valid.</h2>'));
    res.send(page(`<h2>Stop emails to ${escapeHtml(data.e)}?</h2>
      <form method="post" action="/unsubscribe?t=${escapeHtml(req.query.t)}">
      <button style="padding:12px 24px;">Unsubscribe</button></form>`));
  });
  app.post('/unsubscribe', async (req, res) => {
    const data = unsubscribeData(req);
    if (!data) return res.status(400).send(page('<h2>This link is not valid.</h2>'));
    await store.addUnsubscribe(data.o, data.e);
    res.send(page('<h2>Done. You will not get these emails again.</h2>'));
  });

  // Other websites must not be able to make a signed-in browser send mail.
  app.use((req, res, next) => {
    if (req.method !== 'GET' && req.headers.origin && req.headers.origin !== origin) {
      return res.status(403).json({ error: `Open the tool at ${origin}` });
    }
    next();
  });
  app.use(express.json({ limit: '2mb' }));

  // A demo login left over in the browser must not survive connecting Google.
  app.use((req, res, next) => {
    if (!config.demo && req.session.user?.id === DEMO_USER.id) req.session.user = null;
    next();
  });

  app.get('/auth/google', (req, res) => {
    if (config.demo) return res.redirect('/');
    req.session.state = crypto.randomBytes(16).toString('hex');
    res.redirect(oauth().generateAuthUrl({
      access_type: 'offline',
      prompt: 'consent',
      scope: ['openid', 'email', 'profile', SEND_SCOPE],
      state: req.session.state,
    }));
  });

  app.get('/auth/google/callback', async (req, res) => {
    const { code, state } = req.query;
    if (config.demo || !code || !state || state !== req.session.state) return res.redirect('/?login=failed');
    req.session.state = null;
    try {
      const client = oauth();
      const { tokens } = await client.getToken(String(code));
      if (!tokens.scope?.split(' ').includes(SEND_SCOPE)) return res.redirect('/?login=permission');
      const ticket = await client.verifyIdToken({ idToken: tokens.id_token, audience: config.google.clientId });
      const profile = ticket.getPayload();
      if (!profile.email_verified || !tokens.refresh_token) return res.redirect('/?login=failed');
      const email = profile.email.toLowerCase();
      const user = { id: email, email, name: profile.name || '' };
      await store.saveUser({ ...user, refreshToken: encrypt(config.secret, tokens.refresh_token) });
      req.session.user = user;
      res.redirect('/');
    } catch (error) {
      console.error('Google login failed:', error.message);
      res.redirect('/?login=failed');
    }
  });

  app.post('/auth/demo', async (req, res) => {
    if (!config.demo || config.production) return res.status(404).json({ error: 'Not available' });
    await store.saveUser(DEMO_USER);
    req.session.user = DEMO_USER;
    res.json({ ok: true });
  });

  const logins = createLimiter(15 * 60 * 1000);
  app.post('/auth/smtp', async (req, res) => {
    const settings = cleanSmtpSettings(req.body, { allowLocal: config.allowLocalSmtp });
    const id = smtpAccountId(settings);
    const limits = [[`ip:${req.ip}`, 10], [`account:${id}`, 20]];
    if (!logins.take(limits)) {
      return res.status(429).json({ error: 'Too many tries. Wait 15 minutes and try again.' });
    }
    try {
      await verifySmtp(config, settings);
    } catch (error) {
      return res.status(400).json({ error: describeSmtpError(config, settings, error).message });
    }
    logins.giveBack(limits);

    const { email, name, host, port, username, password } = settings;
    const user = { id, email, name, provider: 'smtp' };
    await store.saveUser({ ...user, smtp: { host, port, username, password: encrypt(config.secret, password) } });
    req.session.user = user;
    res.json({ ok: true });
  });

  app.post('/auth/logout', (req, res) => {
    req.session = null;
    res.json({ ok: true });
  });

  app.get('/api/me', async (req, res) => {
    const user = req.session.user;
    res.json({
      user: user ? { ...user, email: emailOf(user) } : null,
      demo: config.demo && user?.provider !== 'smtp',
      dailyLimit: config.dailyLimit,
      sentToday: user ? recentSends(await store.getUser(user.id)).length : 0,
    });
  });

  app.use('/api', (req, res, next) =>
    req.session.user ? next() : res.status(401).json({ error: 'Please sign in first.' }));

  app.post('/api/test', async (req, res) => {
    const user = await store.getUser(req.session.user.id);
    const design = cleanDesign(req.body.design);
    if (recentSends(user).length >= config.dailyLimit) throw new BadRequest('Daily limit reached.');
    const [sample] = cleanRecipients([req.body.sample]).valid;
    // A test mail only ever goes to the signed-in person.
    const to = emailOf(user);
    await mailer.send(user, design, { name: sample?.name || user.name, fields: sample?.fields ?? {}, email: to });
    res.json({ to });
  });

  app.post('/api/campaigns', async (req, res) => {
    const owner = req.session.user.id;
    const design = cleanDesign(req.body.design);
    if (req.body.consent !== true) throw new BadRequest('Confirm that these people agreed to get your mail.');
    const { valid } = cleanRecipients(req.body.recipients);
    if (!valid.length) throw new BadRequest('Add at least one valid email address.');
    if (valid.length > MAX_RECIPIENTS) throw new BadRequest(`Maximum ${MAX_RECIPIENTS} addresses at a time.`);
    const unknown = unknownPlaceholders(design, valid);
    if (unknown.length) {
      throw new BadRequest(`Your sheet has no column for: ${unknown.map((u) => `{${u}}`).join(', ')}`);
    }
    const active = (await store.activeCampaigns()).filter((c) => c.owner === owner);
    if (active.length >= 3) throw new BadRequest('Wait for your current sends to finish.');

    const campaign = {
      id: crypto.randomUUID(), owner, design, createdAt: Date.now(),
      status: 'sending', note: '', resumeAt: 0,
      recipients: valid.map((r) => ({ ...r, status: 'pending', error: '' })),
    };
    await store.insertCampaign(campaign);
    await queue.tick();
    res.status(201).json({ id: campaign.id });
  });

  app.get('/api/campaigns', async (req, res) => {
    res.json((await store.listCampaigns(req.session.user.id)).map(summary));
  });

  async function ownCampaign(req) {
    const campaign = await store.getCampaign(req.params.id);
    if (!campaign || campaign.owner !== req.session.user.id) throw new BadRequest('Not found.');
    return campaign;
  }

  app.post('/api/campaigns/:id/stop', async (req, res) => {
    const campaign = await ownCampaign(req);
    if (campaign.status !== 'done') {
      await store.patchCampaign(campaign.id, { status: 'stopped', note: '', resumeAt: 0 });
    }
    res.json({ ok: true });
  });

  app.post('/api/campaigns/:id/resume', async (req, res) => {
    const campaign = await ownCampaign(req);
    if (campaign.status === 'paused' || campaign.status === 'stopped') {
      await store.patchCampaign(campaign.id, { status: 'sending', note: '', resumeAt: 0 });
      await queue.tick();
    }
    res.json({ ok: true });
  });

  app.get('/api/unsubscribes', async (req, res) => {
    res.json([...(await store.getUnsubscribes(req.session.user.id))]);
  });

  app.post('/api/unsubscribes', async (req, res) => {
    const email = String(req.body.email ?? '').trim().toLowerCase();
    if (!isEmail(email)) throw new BadRequest('That is not a valid email address.');
    await store.addUnsubscribe(req.session.user.id, email);
    res.json({ ok: true });
  });

  app.use(express.static(path.join(ROOT, 'dist')));

  app.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    if (error instanceof BadRequest || error instanceof SettingsError) {
      return res.status(400).json({ error: error.message });
    }
    if (error.kind) return res.status(502).json({ error: error.message });
    if (error.status === 413) return res.status(413).json({ error: 'That list is too big.' });
    // Not logged: a broken request body can hold a password.
    if (error.status >= 400 && error.status < 500) return res.status(error.status).json({ error: 'Bad request.' });
    console.error(error);
    res.status(500).json({ error: 'Something went wrong on the server.' });
  });

  return app;
}
