// Private mail (any SMTP server): checking the settings, connecting safely, and reading errors.
import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import net from 'node:net';
import nodemailer from 'nodemailer';
import { isEmail } from '../shared/recipients.js';

export const SMTP_PORTS = [465, 587, 2525];

const HOST = /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

export class SettingsError extends Error {}

// allowLocal is for tests only: a pretend mail server on this computer, any port.
export function cleanSmtpSettings(input, { allowLocal = false } = {}) {
  const line = (value, max) => String(value ?? '').replace(/[\r\n\0]+/g, '').trim().slice(0, max);
  const email = line(input?.email, 200).toLowerCase();
  const host = line(input?.host, 253).toLowerCase().replace(/\.$/, '');
  const port = Number(input?.port);
  const username = line(input?.username, 200) || email;
  const password = String(input?.password ?? '');
  const name = line(input?.name, 80);

  if (!isEmail(email)) throw new SettingsError('Write the email address you want to send from.');
  if (!allowLocal && !HOST.test(host)) {
    throw new SettingsError('Write the mail server name, like smtp.yourcompany.com');
  }
  if (!allowLocal && !SMTP_PORTS.includes(port)) {
    throw new SettingsError(`The port must be one of ${SMTP_PORTS.join(', ')}.`);
  }
  if (!password || password.length > 500) throw new SettingsError('Write the mail password.');
  return { email, host, port, username, password, name };
}

// An account is what the mail server itself checked: that server and that login. Never the typed
// address alone, or anyone with their own mail server could open someone else's account.
export function smtpAccountId({ host, username }) {
  const login = username.includes('@') ? username.toLowerCase() : username;
  return `smtp:${crypto.createHash('sha256').update(`${host}\n${login}`).digest('hex').slice(0, 32)}`;
}

// People type the server name, so it must never lead into the network this site runs in.
const reserved = new net.BlockList();
for (const [address, bits] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16],
  ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15],
  ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
]) reserved.addSubnet(address, bits, 'ipv4');
for (const [address, bits] of [['2001::', 32], ['2001:db8::', 32], ['2002::', 16]]) {
  reserved.addSubnet(address, bits, 'ipv6');
}
const global6 = new net.BlockList();
global6.addSubnet('2000::', 3, 'ipv6');

export function isPublicAddress(address) {
  const family = net.isIP(address);
  if (family === 4) return !reserved.check(address, 'ipv4');
  if (family === 6) return global6.check(address, 'ipv6') && !reserved.check(address, 'ipv6');
  return false;
}

export async function resolvePublic(host, lookup = dns.lookup) {
  const found = await lookup(host, { all: true }).catch(() => []);
  if (!found.length) {
    throw Object.assign(new Error(`Could not find a mail server called ${host}.`), { code: 'EDNS' });
  }
  if (!found.every((f) => isPublicAddress(f.address))) {
    throw new SettingsError('That mail server address is not allowed.');
  }
  return (found.find((f) => f.family === 4) ?? found[0]).address;
}

async function connect(config, settings) {
  const local = config.allowLocalSmtp;
  // Connect to the address that was checked, so the name cannot point elsewhere a moment later.
  const address = local ? settings.host : await resolvePublic(settings.host);
  const secure = settings.port === 465;
  return nodemailer.createTransport({
    host: address,
    port: settings.port,
    secure,
    requireTLS: !secure && !local, // the password is never sent unencrypted
    tls: { servername: settings.host },
    auth: { user: settings.username, pass: settings.password },
    connectionTimeout: 15_000,
    greetingTimeout: 15_000,
    socketTimeout: 30_000,
  });
}

export async function verifySmtp(config, settings) {
  const transport = await connect(config, settings);
  try {
    await transport.verify();
  } finally {
    transport.close();
  }
}

export async function sendSmtp(config, settings, to, raw) {
  const transport = await connect(config, settings);
  try {
    await transport.sendMail({ envelope: { from: settings.email, to }, raw });
  } finally {
    transport.close();
  }
}

// The kinds are the ones the send queue understands (see SendError).
export function describeSmtpError(config, settings, error) {
  if (error instanceof SettingsError) return { kind: 'auth', message: error.message };
  if (error.code === 'EDNS') return { kind: 'network', message: error.message };

  const code = error.responseCode;
  const reply = String(error.response ?? '').slice(0, 200);
  if ((code >= 400 && code < 500) || /rate.?limit|limit exceeded|too many|quota/i.test(reply)) {
    return { kind: 'limit', message: reply || 'The mail server is busy. Try again later.' };
  }
  if (error.code === 'EAUTH' || [530, 534, 535].includes(code)) {
    return { kind: 'auth', message: 'The mail server did not accept this email or password.' };
  }
  if (code >= 500 && error.command === 'MAIL FROM') {
    return { kind: 'auth', message: `The mail server will not send from ${settings.email}. ${reply}` };
  }
  if (code >= 500) return { kind: 'recipient', message: reply };
  if (error.code === 'ETLS') {
    return { kind: 'auth', message: 'This mail server does not offer a secure connection on that port.' };
  }
  if (/certificate|altnames/i.test(error.message)) {
    return { kind: 'auth', message: "The mail server's security certificate does not match its name." };
  }

  let message = `Could not reach ${settings.host} on port ${settings.port}.`;
  if (config.render && settings.port !== 2525) {
    message += " Render's free plan blocks ports 465 and 587: use port 2525 if your mail company has it, or a paid plan.";
  }
  return { kind: 'network', message };
}
