import { OAuth2Client } from 'google-auth-library';
import MailComposer from 'nodemailer/lib/mail-composer/index.js';
import { renderEmail } from '../shared/templates.js';
import { decrypt, signToken } from './secure.js';
import { describeSmtpError, sendSmtp } from './smtp.js';

const SEND_URL = 'https://gmail.googleapis.com/gmail/v1/users/me/messages/send';

// kind: "recipient" (only this mail failed), "auth" (login again), "limit" or "network" (try later)
export class SendError extends Error {
  constructor(kind, message) {
    super(message);
    this.kind = kind;
  }
}

// Google accounts saved before private mail existed have the address only as their id.
export const emailOf = (user) => user.email ?? user.id;

export async function buildMessage(config, user, design, recipient) {
  const address = emailOf(user);
  // A link on localhost is useless to the person receiving the mail, so ask by reply instead.
  const publicSite = config.baseUrl.startsWith('https://');
  const unsubscribeUrl = publicSite
    ? `${config.baseUrl}/unsubscribe?t=${signToken(config.secret, { o: user.id, e: recipient.email })}`
    : `mailto:${address}?subject=Unsubscribe`;
  const { subject, html, text } = renderEmail(design, recipient, { unsubscribeUrl });
  const headers = { 'List-Unsubscribe': `<${unsubscribeUrl}>` };
  if (publicSite) headers['List-Unsubscribe-Post'] = 'List-Unsubscribe=One-Click';

  return new MailComposer({
    from: { name: design.fromName || user.name || '', address },
    to: recipient.email,
    subject,
    html,
    text,
    headers,
  }).compile().build();
}

async function sendWithGmail(config, user, raw) {
  const client = new OAuth2Client(config.google.clientId, config.google.clientSecret);
  let token;
  try {
    client.setCredentials({ refresh_token: decrypt(config.secret, user.refreshToken) });
    ({ token } = await client.getAccessToken());
  } catch (error) {
    if (error.response?.data?.error === 'invalid_grant' || !user.refreshToken) {
      throw new SendError('auth', 'Google login expired. Please sign in again.');
    }
    throw new SendError('network', 'Could not reach Google.');
  }

  let response;
  try {
    response = await fetch(SEND_URL, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ raw: raw.toString('base64url') }),
      signal: AbortSignal.timeout(30_000),
    });
  } catch {
    throw new SendError('network', 'Connection to Gmail broke. This mail may or may not have been sent.');
  }
  if (response.ok) return;

  const { error } = await response.json().catch(() => ({}));
  const message = error?.message || `Gmail error ${response.status}`;
  const reason = error?.errors?.[0]?.reason || '';
  if (response.status === 429 || /limitExceeded/i.test(reason)) throw new SendError('limit', message);
  if (response.status === 401 || reason === 'insufficientPermissions') throw new SendError('auth', message);
  if (response.status >= 500) throw new SendError('network', message);
  throw new SendError('recipient', message);
}

async function sendWithSmtp(config, user, to, raw) {
  const settings = { ...user.smtp, email: user.email };
  try {
    settings.password = decrypt(config.secret, user.smtp.password);
  } catch {
    throw new SendError('auth', 'Please sign in again.');
  }
  try {
    await sendSmtp(config, settings, to, raw);
  } catch (error) {
    const { kind, message } = describeSmtpError(config, settings, error);
    throw new SendError(kind, message);
  }
}

export function createMailer(config, store) {
  return {
    async send(user, design, recipient) {
      const raw = await buildMessage(config, user, design, recipient);
      // Private mail always sends. Demo mode builds a Gmail mail but sends nothing.
      if (user.smtp) await sendWithSmtp(config, user, recipient.email, raw);
      else if (!config.demo) await sendWithGmail(config, user, raw);
      await store.recordSend(user.id, Date.now());
    },
  };
}
