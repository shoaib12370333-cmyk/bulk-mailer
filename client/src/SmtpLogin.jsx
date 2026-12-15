import { useState } from 'react';
import { api } from './api.js';

// Usual settings of some mail companies. The company's own help page has the final word.
const COMPANIES = [
  { name: 'Other / cPanel', host: '', port: 465 },
  { name: 'Hostinger', host: 'smtp.hostinger.com', port: 465 },
  { name: 'Namecheap Private Email', host: 'mail.privateemail.com', port: 465 },
  { name: 'GoDaddy', host: 'smtpout.secureserver.net', port: 465 },
  { name: 'Zoho', host: 'smtp.zoho.com', port: 465 },
  { name: 'Brevo', host: 'smtp-relay.brevo.com', port: 2525 },
];
const PORTS = [465, 587, 2525];

export default function SmtpLogin({ onDone }) {
  const [form, setForm] = useState({ email: '', password: '', host: '', port: 465, username: '', name: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));

  function choose(e) {
    const { host, port } = COMPANIES[e.target.value];
    setForm((f) => ({ ...f, host, port }));
  }

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await api('/auth/smtp', form);
      await onDone();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit}>
      <label>Mail company
        <select onChange={choose}>
          {COMPANIES.map((c, i) => <option key={c.name} value={i}>{c.name}</option>)}
        </select>
      </label>
      <label>Your email
        <input type="email" required value={form.email} onChange={set('email')}
          placeholder="info@yourcompany.com" autoComplete="username" />
      </label>
      <label>Mail password
        <input type="password" required value={form.password} onChange={set('password')}
          autoComplete="current-password" />
      </label>
      <div className="row">
        <label>SMTP server
          <input required value={form.host} onChange={set('host')} placeholder="mail.yourcompany.com" />
        </label>
        <label className="port">Port
          <select value={form.port} onChange={set('port')}>
            {PORTS.map((p) => <option key={p} value={p}>{p}</option>)}
          </select>
        </label>
      </div>
      <label>Login name, only if it is not your email
        <input value={form.username} onChange={set('username')} autoComplete="off" />
      </label>
      <label>Your name
        <input value={form.name} onChange={set('name')} autoComplete="name" />
      </label>
      {error && <p className="error" role="alert">{error}</p>}
      <button className="primary" disabled={busy}>{busy ? 'Checking…' : 'Connect my mail'}</button>
      <p className="hint">The password is stored encrypted and used to send your mail.</p>
    </form>
  );
}
