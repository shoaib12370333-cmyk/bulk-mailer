import { useState } from 'react';
import { api } from './api.js';

const STATUS = { sending: 'Sending', waiting: 'Waiting', paused: 'Paused', stopped: 'Stopped', done: 'Done' };

export default function History({ campaigns, refresh }) {
  const [blocked, setBlocked] = useState('');
  const [note, setNote] = useState('');

  const act = async (id, action) => {
    await api(`/api/campaigns/${id}/${action}`, {}).catch((e) => setNote(e.message));
    refresh();
  };

  async function block(event) {
    event.preventDefault();
    try {
      await api('/api/unsubscribes', { email: blocked });
      setNote(`${blocked} will not get your mail again.`);
      setBlocked('');
    } catch (e) {
      setNote(e.message);
    }
  }

  return (
    <section className="card">
      <h2>Sent campaigns</h2>
      {!campaigns.length && <p className="hint">Nothing sent yet.</p>}
      {campaigns.map((c) => (
        <article key={c.id} className="campaign">
          <header>
            <b>{c.subject}</b>
            <span className={`badge ${c.status}`}>{STATUS[c.status]}</span>
          </header>
          <progress max={c.total} value={c.total - c.counts.pending - c.counts.sending} />
          <p className="hint">
            {c.counts.sent} sent · {c.counts.failed} failed · {c.counts.skipped} skipped · {c.counts.pending} left
          </p>
          {c.note && <p className="hint">{c.note}</p>}
          {c.problems.length > 0 && (
            <details>
              <summary>Problems</summary>
              <ul>{c.problems.map((p) => <li key={p.email}>{p.email}: {p.error}</li>)}</ul>
            </details>
          )}
          {['sending', 'waiting'].includes(c.status) && <button type="button" onClick={() => act(c.id, 'stop')}>Stop</button>}
          {['paused', 'stopped'].includes(c.status) && c.counts.pending > 0 && (
            <button type="button" onClick={() => act(c.id, 'resume')}>Continue</button>
          )}
        </article>
      ))}
      <form onSubmit={block} className="row">
        <input type="email" required value={blocked} onChange={(e) => setBlocked(e.target.value)}
          placeholder="Someone asked you to stop? Enter their email" aria-label="Email to block" />
        <button>Block</button>
      </form>
      {note && <p className="hint">{note}</p>}
    </section>
  );
}
