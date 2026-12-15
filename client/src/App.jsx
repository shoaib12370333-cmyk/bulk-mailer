import { useCallback, useEffect, useMemo, useState } from 'react';
import { cleanRecipients, parsePasted as parsePastedList } from '../../shared/recipients.js';
import { renderEmail, TEMPLATES, unknownPlaceholders } from '../../shared/templates.js';
import { api } from './api.js';
import History from './History.jsx';
import Recipients from './Recipients.jsx';
import SmtpLogin from './SmtpLogin.jsx';

const LOGIN_ERRORS = {
  failed: 'Google sign-in did not finish. Please try again.',
  permission: 'Please tick the "Send email on your behalf" box on the Google screen.',
};

const fromTemplate = (t, previous = {}) => ({
  fromName: '', logoUrl: '', footer: '', fallbackName: 'there', ...previous,
  templateId: t.id, color: t.color, subject: t.subject, heading: t.heading,
  message: t.message, buttonText: t.buttonText, buttonUrl: t.buttonUrl,
});

function loadDraft() {
  try {
    return JSON.parse(localStorage.getItem('draft')) || fromTemplate(TEMPLATES[0]);
  } catch {
    return fromTemplate(TEMPLATES[0]);
  }
}

export default function App() {
  const [me, setMe] = useState(null);
  const [design, setDesign] = useState(loadDraft);
  const [pasted, setPasted] = useState('');
  const [sheet, setSheet] = useState(null);
  const [consent, setConsent] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState({ text: '', bad: false });
  const [campaigns, setCampaigns] = useState([]);
  const [privateMail, setPrivateMail] = useState(false);

  const result = useMemo(
    () => cleanRecipients([...(sheet?.list ?? []), ...parsePastedList(pasted)]), [sheet, pasted]);
  const count = result.valid.length;
  const sample = result.valid[0] ?? { email: 'ali@example.com', name: 'Ali', fields: {} };
  const preview = useMemo(() => renderEmail(design, sample), [design, result]);
  const unknown = unknownPlaceholders(design, result.valid);

  const refreshMe = useCallback(() => api('/api/me').then(setMe), []);
  const refresh = useCallback(async () => {
    setCampaigns(await api('/api/campaigns'));
    await refreshMe();
  }, [refreshMe]);

  useEffect(() => { refreshMe().catch((e) => setMessage({ text: e.message, bad: true })); }, [refreshMe]);
  useEffect(() => { localStorage.setItem('draft', JSON.stringify(design)); }, [design]);
  useEffect(() => { if (me?.user) refresh(); }, [me?.user?.id, refresh]);

  const active = campaigns.some((c) => c.status === 'sending');
  useEffect(() => {
    if (!active) return undefined;
    const timer = setInterval(refresh, 2000);
    return () => clearInterval(timer);
  }, [active, refresh]);

  // Any change to the mail or the list cancels a half-confirmed send.
  useEffect(() => { setConfirming(false); }, [design, result]);

  const set = (key) => (e) => setDesign((d) => ({ ...d, [key]: e.target.value }));
  const field = (key, label, props = {}) => (
    <label>{label}<input value={design[key]} onChange={set(key)} {...props} /></label>
  );

  async function run(action) {
    setBusy(true);
    setMessage({ text: '', bad: false });
    try {
      setMessage({ text: await action(), bad: false });
      await refresh();
    } catch (e) {
      setMessage({ text: e.message, bad: true });
    } finally {
      setBusy(false);
      setConfirming(false);
    }
  }

  const sendTest = () => run(async () => {
    const { to } = await api('/api/test', { design, sample });
    return me.demo ? 'Demo: test mail was prepared, nothing was really sent.' : `Test mail sent to ${to}. Check your inbox.`;
  });

  const sendAll = () => run(async () => {
    await api('/api/campaigns', { design, recipients: result.valid, consent });
    setConsent(false);
    return 'Started. See the progress under "Sent campaigns".';
  });

  if (!me) return <main className="login"><p>{message.text || 'Loading…'}</p></main>;

  if (!me.user) {
    const loginError = LOGIN_ERRORS[new URLSearchParams(location.search).get('login')];
    return (
      <main className="login">
        <div className="card">
          <h1>Bulk Mailer</h1>
          <p>Design one mail and send it to your whole list, each person separately.</p>
          {loginError && <p className="error">{loginError}</p>}
          {me.demo ? (
            <>
              <button className="primary" onClick={() => api('/auth/demo', {}).then(refreshMe)}>Try the demo</button>
              <p className="hint">Google is not connected yet, so no real mail is sent.</p>
            </>
          ) : (
            <a className="button primary" href="/auth/google">Sign in with Google</a>
          )}
          <p className="hint">or</p>
          {privateMail ? <SmtpLogin onDone={refreshMe} /> : (
            <button type="button" onClick={() => setPrivateMail(true)}>Use private mail (your own domain)</button>
          )}
        </div>
      </main>
    );
  }

  return (
    <main>
      <nav>
        <b>Bulk Mailer</b>
        <span>{me.user.email} · {me.sentToday}/{me.dailyLimit} in 24h</span>
        <button className="link" onClick={() => api('/auth/logout', {}).then(() => location.assign('/'))}>Sign out</button>
      </nav>
      {me.demo && <p className="banner">Demo mode: no real mail is sent.</p>}

      <div className="columns">
        <div>
          <section className="card">
            <h2>1. Template</h2>
            <div className="templates">
              {TEMPLATES.map((t) => (
                <button key={t.id} type="button" className={design.templateId === t.id ? 'selected' : ''}
                  style={{ borderTopColor: t.color }}
                  onClick={() => setDesign((d) => (d.templateId === t.id ? d : fromTemplate(t, d)))}>
                  {t.name}
                </button>
              ))}
            </div>
          </section>

          <section className="card">
            <h2>2. Message</h2>
            {field('fromName', 'Sender name', { placeholder: me.user.name })}
            {field('subject', 'Subject')}
            {field('heading', 'Heading')}
            <label>Message<textarea rows="7" value={design.message} onChange={set('message')} /></label>
            <p className="hint">Write {'{name}'} where each person's name should appear.</p>
            <div className="row">
              {field('buttonText', 'Button text')}
              {field('buttonUrl', 'Button link', { placeholder: 'https://' })}
            </div>
            {field('logoUrl', 'Logo image link', { placeholder: 'https://' })}
            {field('footer', 'Footer (company name, address)')}
            <div className="row">
              {field('color', 'Colour', { type: 'color' })}
              {field('fallbackName', 'If a name is missing, write')}
            </div>
          </section>

          <section className="card">
            <h2>3. People</h2>
            <Recipients {...{ pasted, setPasted, sheet, setSheet, result }} />
          </section>

          <section className="card">
            <h2>4. Send</h2>
            {unknown.length > 0 && count > 0 && (
              <p className="error">Your list has no column for {unknown.map((u) => `{${u}}`).join(', ')}</p>
            )}
            <label className="check">
              <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
              These people agreed to get my mail
            </label>
            <div className="row">
              <button type="button" onClick={sendTest} disabled={busy}>Send test to me</button>
              <button type="button" className="primary" disabled={busy || !count || !consent || unknown.length > 0}
                onClick={() => (confirming ? sendAll() : setConfirming(true))}>
                {confirming ? `Yes, send to ${count} now` : `Send to ${count} people`}
              </button>
            </div>
            {message.text && <p className={message.bad ? 'error' : 'ok'} role="status">{message.text}</p>}
          </section>
        </div>

        <div className="side">
          <section className="card">
            <h2>Preview</h2>
            <p className="hint">Subject: <b>{preview.subject}</b></p>
            <iframe title="Mail preview" sandbox="" srcDoc={preview.html} />
          </section>
          <History campaigns={campaigns} refresh={refresh} />
        </div>
      </div>
    </main>
  );
}
