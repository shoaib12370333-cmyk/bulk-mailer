import Papa from 'papaparse';
import { useState } from 'react';
import { readSheet } from 'read-excel-file/browser';
import { parsePasted, rowsToRecipients } from '../../shared/recipients.js';

const readCsv = (file) => new Promise((resolve, reject) => {
  Papa.parse(file, { complete: (result) => resolve(result.data), error: reject });
});

export default function Recipients({ pasted, setPasted, sheet, setSheet, result }) {
  const [error, setError] = useState('');

  async function upload(event) {
    const file = event.target.files[0];
    event.target.value = '';
    if (!file) return;
    setError('');
    try {
      const rows = /\.xlsx$/i.test(file.name) ? await readSheet(file) : await readCsv(file);
      const list = rowsToRecipients(rows);
      if (!list.length) throw new Error('No email addresses found in this file.');
      setSheet({ name: file.name, list, columns: Object.keys(list[0].fields) });
    } catch (e) {
      setError(e.message || 'Could not read this file.');
    }
  }

  return (
    <>
      <label>
        Upload a sheet (.xlsx or .csv)
        <input type="file" accept=".xlsx,.csv,text/csv" onChange={upload} />
      </label>
      {sheet && (
        <p className="chip">
          {sheet.name}: {sheet.list.length} rows
          {sheet.columns.length > 0 && <> · you can also use {sheet.columns.map((c) => `{${c}}`).join(' ')}</>}
          <button type="button" className="link" onClick={() => setSheet(null)}>Remove</button>
        </p>
      )}
      <label>
        Or paste emails, one per line
        <textarea rows="4" value={pasted} onChange={(e) => setPasted(e.target.value)}
          placeholder={'Ali Khan, ali@example.com\nsara@example.com'} />
      </label>
      {error && <p className="error">{error}</p>}
      <p className="hint">
        <b>{result.valid.length}</b> ready
        {result.duplicates > 0 && <> · {result.duplicates} duplicate removed</>}
        {result.invalid.length > 0 && <span className="error"> · {result.invalid.length} wrong: {result.invalid.slice(0, 3).join(', ')}</span>}
      </p>
    </>
  );
}
