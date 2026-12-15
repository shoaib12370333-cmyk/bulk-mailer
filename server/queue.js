// Sends campaigns in the background, one mail at a time per user.
const DAY = 24 * 60 * 60 * 1000;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export const recentSends = (user) => (user?.sentLog ?? []).filter((t) => t > Date.now() - DAY);

export function createQueue({ config, store, mailer }) {
  const busy = new Set();
  let timer;
  let stopped = false;

  const isDue = (c) =>
    c && (c.status === 'sending' || (c.status === 'waiting' && c.resumeAt <= Date.now()));

  // Never overwrite a "stopped" set by the user while a mail was going out.
  async function setStatus(id, status, extra = {}) {
    const current = await store.getCampaign(id);
    if (current.status === 'stopped') return;
    await store.patchCampaign(id, { status, note: '', resumeAt: 0, ...extra });
  }

  async function run(id) {
    while (!stopped) {
      const campaign = await store.getCampaign(id);
      if (!isDue(campaign)) return;

      const index = campaign.recipients.findIndex((r) => r.status === 'pending');
      if (index < 0) return setStatus(id, 'done');

      const user = await store.getUser(campaign.owner);
      const sends = recentSends(user);
      if (sends.length >= config.dailyLimit) {
        return setStatus(id, 'waiting', {
          note: 'Daily limit reached. The rest will go out automatically.',
          resumeAt: Math.min(...sends) + DAY,
        });
      }
      if (campaign.status === 'waiting') await setStatus(id, 'sending');

      const recipient = campaign.recipients[index];
      const at = `recipients.${index}`;
      if ((await store.getUnsubscribes(campaign.owner)).has(recipient.email)) {
        await store.patchCampaign(id, { [`${at}.status`]: 'skipped', [`${at}.error`]: 'Unsubscribed' });
        continue;
      }

      // Marked before sending, so a crash can never send the same mail twice.
      await store.patchCampaign(id, { [`${at}.status`]: 'sending' });
      try {
        await mailer.send(user, campaign.design, recipient);
        await store.patchCampaign(id, { [`${at}.status`]: 'sent' });
      } catch (error) {
        if (error.kind === 'auth') {
          await store.patchCampaign(id, { [`${at}.status`]: 'pending' });
          return setStatus(id, 'paused', { note: error.message });
        }
        if (error.kind === 'limit') {
          await store.patchCampaign(id, { [`${at}.status`]: 'pending' });
          return setStatus(id, 'waiting', {
            note: 'The mail server asked us to slow down. Trying again in an hour.',
            resumeAt: Date.now() + 60 * 60 * 1000,
          });
        }
        await store.patchCampaign(id, { [`${at}.status`]: 'failed', [`${at}.error`]: error.message });
        if (error.kind === 'network') {
          return setStatus(id, 'waiting', {
            note: 'Connection problem. Trying again in 5 minutes.',
            resumeAt: Date.now() + 5 * 60 * 1000,
          });
        }
      }
      await sleep(config.delayMs);
    }
  }

  async function tick() {
    for (const campaign of await store.activeCampaigns()) {
      if (busy.has(campaign.owner) || !isDue(campaign)) continue;
      busy.add(campaign.owner);
      run(campaign.id)
        .catch((error) => console.error('Campaign failed:', error.message))
        .finally(() => busy.delete(campaign.owner));
    }
  }

  return {
    tick,
    async start() {
      // Anything left "sending" by a crash is unknown; do not send it again.
      for (const campaign of await store.activeCampaigns()) {
        for (const [index, r] of campaign.recipients.entries()) {
          if (r.status !== 'sending') continue;
          await store.patchCampaign(campaign.id, {
            [`recipients.${index}.status`]: 'failed',
            [`recipients.${index}.error`]: 'Server restarted. This mail may or may not have been sent.',
          });
        }
      }
      timer = setInterval(() => tick().catch((e) => console.error(e.message)), 5000);
      await tick();
    },
    stop() {
      stopped = true;
      clearInterval(timer);
    },
  };
}
