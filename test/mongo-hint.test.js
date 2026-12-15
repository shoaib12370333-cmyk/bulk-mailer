import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mongoLoginHint } from '../server/store.js';

const HOST = 'cluster0.example1.mongodb.net';

test('the hint names user, host, database and password length but never the password', () => {
  const hint = mongoLoginHint(`mongodb+srv://bulkmailer:Abcd1234efgh5678@${HOST}/bulkmailer?appName=Cluster0`);
  assert.match(hint, /user "bulkmailer"/);
  assert.match(hint, new RegExp(`host "${HOST.replaceAll('.', '\\.')}"`));
  assert.match(hint, /database "bulkmailer"/);
  assert.match(hint, /password length 16/);
  assert.match(hint, /Nothing looks wrong/);
  assert.ok(!hint.includes('Abcd1234efgh5678'));
});

test('the hint points out a missing database, a placeholder and a wrapped value', () => {
  assert.match(mongoLoginHint(`mongodb+srv://bulkmailer:abc@${HOST}/?appName=x`), /database "\(none/);
  assert.match(mongoLoginHint(`mongodb+srv://bulkmailer:%3Cdb_password%3E@${HOST}/bulkmailer`), /placeholder/);
  assert.match(mongoLoginHint(`mongodb+srv://bulkmailer:PASSWORD@${HOST}/bulkmailer`), /placeholder/);
  assert.match(mongoLoginHint(`"mongodb+srv://bulkmailer:abc@${HOST}/bulkmailer"`), /quote marks/);
  assert.match(mongoLoginHint(` mongodb+srv://bulkmailer:abc@${HOST}/bulkmailer\n`), /space or new line/);
});

test('the hint warns about a password that needs %-form, and copes with nonsense', () => {
  assert.match(mongoLoginHint(`mongodb+srv://bulkmailer:ab#cd@${HOST}/bulkmailer`), /cannot be read.*%-form/);
  assert.match(mongoLoginHint(`mongodb+srv://bulkmailer:ab@cd@${HOST}/bulkmailer`), /more than one @/);
  assert.match(mongoLoginHint('not a link'), /cannot be read/);
  assert.match(mongoLoginHint(undefined), /cannot be read/);
});
