// Used by both the website (upload / paste) and the server (re-checking).

const EMAIL = /^[^\s@<>(),;:"[\]\\]+@[^\s@<>(),;:"[\]\\]+\.[^\s@<>(),;:"[\]\\]{2,}$/;
const EMAIL_IN_TEXT = /[^\s@<>(),;:"'[\]\\]+@[^\s@<>(),;:"'[\]\\]+\.[^\s@<>(),;:"'[\]\\]{2,}/g;

export const MAX_RECIPIENTS = 2000;

export const isEmail = (value) => EMAIL.test(String(value ?? '').trim());

const cleanText = (value, max = 200) =>
  String(value ?? '').replace(/[\r\n\t]+/g, ' ').trim().slice(0, max);

const cleanKey = (value) =>
  cleanText(value, 40).toLowerCase().replace(/[^\p{L}\p{N}_ ]+/gu, ' ').replace(/\s+/g, ' ').trim();

export function cleanRecipients(list) {
  const seen = new Set();
  const valid = [];
  const invalid = [];
  let duplicates = 0;
  for (const item of Array.isArray(list) ? list : []) {
    const email = String(item?.email ?? '').trim().toLowerCase();
    if (!isEmail(email) || email.length > 254) {
      if (email) invalid.push(email.slice(0, 80));
      continue;
    }
    if (seen.has(email)) {
      duplicates++;
      continue;
    }
    seen.add(email);
    const fields = {};
    for (const [k, v] of Object.entries(item.fields ?? {}).slice(0, 20)) {
      const key = cleanKey(k);
      if (key && !['name', 'email', '__proto__'].includes(key)) fields[key] = cleanText(v);
    }
    valid.push({ email, name: cleanText(item.name, 100), fields });
  }
  return { valid, invalid, duplicates };
}

// Lines like: a@x.com  |  Ali, a@x.com  |  Ali <a@x.com>  |  a@x.com, b@y.com
export function parsePasted(text) {
  const out = [];
  for (const line of String(text ?? '').split(/\r?\n/)) {
    const emails = line.match(EMAIL_IN_TEXT) ?? [];
    if (emails.length === 1) {
      const name = line.replace(emails[0], '').replace(/[<>,;"\t]+/g, ' ').replace(/\s+/g, ' ').trim();
      out.push({ email: emails[0], name, fields: {} });
    } else {
      emails.forEach((email) => out.push({ email, name: '', fields: {} }));
    }
  }
  return out;
}

// rows: array of arrays from a CSV or Excel sheet.
export function rowsToRecipients(rows) {
  const data = rows
    .map((row) => row.map((cell) => String(cell ?? '').trim()))
    .filter((row) => row.some(Boolean));
  if (!data.length) return [];

  const hasHeader = !data[0].some(isEmail);
  const headers = hasHeader ? data[0].map(cleanKey) : [];
  const body = hasHeader ? data.slice(1) : data;
  if (!body.length) return [];

  let emailCol = headers.findIndex((h) => /e ?mail/.test(h));
  if (emailCol < 0) {
    const width = Math.max(...body.map((r) => r.length));
    emailCol = [...Array(width).keys()].find((i) => body.some((r) => isEmail(r[i]))) ?? -1;
  }
  if (emailCol < 0) return [];

  let nameCol = headers.findIndex((h) => h === 'name' || h === 'full name');
  if (nameCol < 0) nameCol = headers.findIndex((h) => h.includes('name') && !/company|business|user/.test(h));
  if (!hasHeader && data[0].length === 2) nameCol = emailCol === 0 ? 1 : 0;

  return body.map((row) => ({
    email: row[emailCol] ?? '',
    name: nameCol >= 0 ? row[nameCol] ?? '' : '',
    fields: Object.fromEntries(
      headers.map((h, i) => [h, row[i] ?? '']).filter(([h], i) => h && i !== emailCol && i !== nameCol)),
  }));
}
