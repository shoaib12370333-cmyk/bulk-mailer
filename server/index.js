import fs from 'node:fs';
import path from 'node:path';
import { createApp } from './app.js';
import { loadConfig, ROOT } from './config.js';
import { createMailer } from './mailer.js';
import { createQueue } from './queue.js';
import { createStore } from './store.js';

const envFile = path.join(ROOT, '.env');
if (fs.existsSync(envFile)) process.loadEnvFile(envFile);

const config = loadConfig();
const store = await createStore(config);
const mailer = createMailer(config, store);
const queue = createQueue({ config, store, mailer });
const app = createApp({ config, store, mailer, queue });

app.listen(config.port, config.host, async (error) => {
  if (error) throw error;
  console.log(`Ready: ${config.baseUrl}`);
  console.log(`Storage: ${store.kind}`);
  if (config.demo) console.log('DEMO MODE: no real mail is sent. See README.md to connect Google.');
  await queue.start();
});
