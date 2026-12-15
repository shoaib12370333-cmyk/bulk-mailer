import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

function localSecret(dataDir) {
  const file = path.join(dataDir, 'secret.key');
  if (fs.existsSync(file)) return fs.readFileSync(file, 'utf8').trim();
  fs.mkdirSync(dataDir, { recursive: true });
  const secret = crypto.randomBytes(32).toString('hex');
  fs.writeFileSync(file, secret, { mode: 0o600 });
  return secret;
}

export function loadConfig(env = process.env) {
  const production = env.NODE_ENV === 'production' || Boolean(env.RENDER);
  const port = Number(env.PORT) || 3000;
  const baseUrl = (env.BASE_URL || env.RENDER_EXTERNAL_URL || `http://localhost:${port}`).replace(/\/+$/, '');
  const dataDir = env.DATA_DIR || path.join(ROOT, 'data');
  const google = env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET
    ? { clientId: env.GOOGLE_CLIENT_ID, clientSecret: env.GOOGLE_CLIENT_SECRET }
    : null;

  if (production) {
    const missing = ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'APP_SECRET', 'MONGODB_URI'].filter((k) => !env[k]);
    if (missing.length) throw new Error(`Server settings missing: ${missing.join(', ')}`);
  }

  return {
    production,
    port,
    // Outside production, listen on this computer only.
    host: env.HOST || (production ? '0.0.0.0' : '127.0.0.1'),
    baseUrl,
    dataDir,
    google,
    demo: !google,
    render: Boolean(env.RENDER),
    // Tests only: lets private mail point at a pretend server on this computer.
    allowLocalSmtp: !production && env.SMTP_ALLOW_LOCAL === '1',
    mongoUri: env.MONGODB_URI || '',
    secret: env.APP_SECRET || localSecret(dataDir),
    dailyLimit: Number(env.DAILY_LIMIT) || 450,
    delayMs: env.SEND_DELAY_MS === undefined || env.SEND_DELAY_MS === '' ? 1500 : Number(env.SEND_DELAY_MS),
  };
}
