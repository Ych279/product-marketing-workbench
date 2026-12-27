import fs from 'node:fs';

/**
 * Lightweight RFC-4180 CSV parser supporting UTF-8 BOM (Excel exports),
 * quoted fields, escaped quotes (""), multiline values, and defensive
 * joining of unquoted trailing commas in the final column.
 */
export function parseCsvText(rawText) {
  const text = rawText.replace(/^\uFEFF/, '');
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const next = text[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        field += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field.trim());
      field = '';
    } else if (ch === '\r' && next === '\n') {
      row.push(field.trim());
      if (row.some((cell) => cell !== '')) rows.push(row);
      row = [];
      field = '';
      i++;
    } else if (ch === '\n' || ch === '\r') {
      row.push(field.trim());
      if (row.some((cell) => cell !== '')) rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }

  row.push(field.trim());
  if (row.some((cell) => cell !== '')) rows.push(row);

  if (rows.length === 0) return { headers: [], records: [] };
  const headers = rows[0];
  const records = rows.slice(1).map((cols) => {
    const obj = {};
    headers.forEach((h, idx) => {
      if (idx === headers.length - 1 && cols.length > headers.length) {
        obj[h] = cols.slice(idx).join(', ');
      } else {
        obj[h] = cols[idx] ?? '';
      }
    });
    return obj;
  });

  return { headers, records };
}

export function loadCsvFile(filePath) {
  const raw = fs.readFileSync(filePath, 'utf8');
  return parseCsvText(raw);
}
