// Used by both the server (real mail) and the website (preview).

export const TEMPLATES = [
  {
    id: 'clean',
    name: 'Clean',
    color: '#2563eb',
    subject: 'Hello {name}',
    heading: 'Hello {name},',
    message: 'I hope you are doing well.\n\nWrite your message here.',
    buttonText: '',
    buttonUrl: '',
  },
  {
    id: 'announcement',
    name: 'Announcement',
    color: '#7c3aed',
    subject: 'Big news for you, {name}',
    heading: 'We have an announcement',
    message: 'Dear {name},\n\nShare your news here.',
    buttonText: 'Read more',
    buttonUrl: 'https://example.com',
  },
  {
    id: 'offer',
    name: 'Offer',
    color: '#ea580c',
    subject: '{name}, a special offer for you',
    heading: '30% off this week',
    message: 'Hi {name},\n\nDescribe your offer and when it ends.',
    buttonText: 'Get the offer',
    buttonUrl: 'https://example.com',
  },
  {
    id: 'newsletter',
    name: 'Newsletter',
    color: '#0f766e',
    subject: 'This month\'s update',
    heading: 'Monthly update',
    message: 'Hi {name},\n\nFirst story.\n\nSecond story.',
    buttonText: 'Visit our website',
    buttonUrl: 'https://example.com',
  },
];

export const escapeHtml = (value) =>
  String(value ?? '').replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

export function safeUrl(value, protocols = ['https:', 'http:', 'mailto:']) {
  try {
    const url = new URL(String(value).trim());
    return protocols.includes(url.protocol) ? url.href : '';
  } catch {
    return '';
  }
}

const PLACEHOLDER = /\{([\p{L}\p{N}_ ]{1,40})\}/gu;
const TEXT_FIELDS = ['subject', 'heading', 'message', 'buttonText', 'footer'];

export function fill(text, recipient, fallbackName = 'there') {
  return String(text ?? '').replace(PLACEHOLDER, (match, raw) => {
    const key = raw.trim().toLowerCase();
    if (key === 'name') return recipient.name || fallbackName;
    if (key === 'email') return recipient.email || '';
    return Object.hasOwn(recipient.fields ?? {}, key) ? recipient.fields[key] : '';
  });
}

// Placeholders like {company} that no uploaded column can fill.
export function unknownPlaceholders(design, recipients) {
  const known = new Set(['name', 'email']);
  for (const r of recipients) Object.keys(r.fields ?? {}).forEach((k) => known.add(k));
  const unknown = new Set();
  for (const field of TEXT_FIELDS) {
    for (const [, raw] of String(design[field] ?? '').matchAll(PLACEHOLDER)) {
      if (!known.has(raw.trim().toLowerCase())) unknown.add(raw.trim());
    }
  }
  return [...unknown];
}

export function renderEmail(design, recipient, { unsubscribeUrl = '#' } = {}) {
  const value = (field) => fill(design[field], recipient, design.fallbackName || 'there');
  const subject = value('subject').replace(/[\r\n]+/g, ' ').trim();
  const heading = value('heading');
  const message = value('message').replace(/\r\n/g, '\n');
  const footer = value('footer');
  const color = /^#[0-9a-f]{6}$/i.test(design.color) ? design.color : '#2563eb';
  const logo = safeUrl(design.logoUrl, ['https:']);
  const buttonUrl = safeUrl(design.buttonUrl);
  const buttonText = buttonUrl ? value('buttonText') : '';
  const style = design.templateId;
  const centered = style === 'offer';
  const align = centered ? 'center' : 'left';
  const banner = style === 'announcement';

  const logoHtml = logo
    ? `<img src="${escapeHtml(logo)}" alt="" style="max-height:48px;max-width:200px;margin-bottom:16px;">`
    : '';
  const headingHtml = heading
    ? `<h1 style="margin:0;font-size:${centered ? 32 : 24}px;line-height:1.3;color:${banner ? '#ffffff' : centered ? color : '#111827'};">${escapeHtml(heading)}</h1>`
    : '';
  const paragraphs = message
    .split(/\n{2,}/)
    .filter((p) => p.trim())
    .map((p) => `<p style="margin:0 0 16px;">${escapeHtml(p).replace(/\n/g, '<br>')}</p>`)
    .join('');
  const button = buttonText
    ? `<p style="margin:24px 0 0;"><a href="${escapeHtml(buttonUrl)}" style="display:inline-block;background:${color};color:#ffffff;text-decoration:none;font-weight:bold;padding:12px 28px;border-radius:6px;">${escapeHtml(buttonText)}</a></p>`
    : '';

  const header = banner
    ? `<tr><td style="background:${color};padding:32px;text-align:left;">${logoHtml ? `<div>${logoHtml}</div>` : ''}${headingHtml}</td></tr>`
    : `<tr><td style="padding:32px 32px 0;text-align:${align};${style === 'newsletter' ? `border-bottom:3px solid ${color};padding-bottom:20px;` : ''}">${logoHtml ? `<div>${logoHtml}</div>` : ''}${headingHtml}</td></tr>`;

  const html = `<!DOCTYPE html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#f3f4f6;font-family:Arial,Helvetica,sans-serif;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f3f4f6;"><tr><td align="center" style="padding:24px 12px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#ffffff;border-radius:8px;overflow:hidden;${style === 'clean' ? `border-top:4px solid ${color};` : ''}">
${header}
<tr><td style="padding:24px 32px 32px;font-size:16px;line-height:1.6;color:#374151;text-align:${align};">${paragraphs}${button}</td></tr>
<tr><td style="padding:20px 32px;background:#f9fafb;font-size:12px;line-height:1.5;color:#6b7280;text-align:center;">
${footer ? `${escapeHtml(footer).replace(/\n/g, '<br>')}<br>` : ''}<a href="${escapeHtml(unsubscribeUrl)}" style="color:#6b7280;">Unsubscribe</a>
</td></tr>
</table>
</td></tr></table>
</body></html>`;

  const text = [
    heading,
    message,
    buttonText ? `${buttonText}: ${buttonUrl}` : '',
    footer,
    `Unsubscribe: ${unsubscribeUrl}`,
  ].filter(Boolean).join('\n\n');

  return { subject, html, text };
}
