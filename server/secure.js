import crypto from 'node:crypto';

const keyFor = (secret, purpose) => crypto.createHash('sha256').update(`${purpose}:${secret}`).digest();

export function encrypt(secret, plain) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', keyFor(secret, 'encrypt'), iv);
  const body = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64url');
}

export function decrypt(secret, packed) {
  const buf = Buffer.from(packed, 'base64url');
  const decipher = crypto.createDecipheriv('aes-256-gcm', keyFor(secret, 'encrypt'), buf.subarray(0, 12));
  decipher.setAuthTag(buf.subarray(12, 28));
  return Buffer.concat([decipher.update(buf.subarray(28)), decipher.final()]).toString('utf8');
}

const mac = (secret, data) => crypto.createHmac('sha256', keyFor(secret, 'sign')).update(data).digest('base64url');

export function signToken(secret, payload) {
  const data = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return `${data}.${mac(secret, data)}`;
}

export function readToken(secret, token) {
  const [data, signature] = String(token ?? '').split('.');
  if (!data || !signature) return null;
  const expected = Buffer.from(mac(secret, data));
  const given = Buffer.from(signature);
  if (expected.length !== given.length || !crypto.timingSafeEqual(expected, given)) return null;
  return JSON.parse(Buffer.from(data, 'base64url').toString('utf8'));
}
