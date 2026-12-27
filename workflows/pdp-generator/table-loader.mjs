import fs from 'node:fs';
import path from 'node:path';
import { loadCsvFile } from './csv.mjs';
import { loadXlsxFile, listXlsxSheets } from './xlsx.mjs';
import { resolveTableFile } from './paths.mjs';

/**
 * Split optional `#SheetName` suffix for Excel refs (e.g. `tables/data.xlsx#规格参数`).
 * Never splits CSV or filenames that don't end with `.xlsx`/`.xlsm` before `#`.
 */
export function parseTableRef(rawRef, explicitSheet) {
  const str = String(rawRef || '').trim();
  const m = /^(.*?\.(?:xlsx|xlsm))#(.+)$/i.exec(str);
  if (m) {
    return { fileRef: m[1].trim(), sheet: explicitSheet || m[2].trim() };
  }
  return { fileRef: str, sheet: explicitSheet || '' };
}

export function getSectionTableRef(sec) {
  return sec?.file || sec?.table || sec?.csv || '';
}

export function resolveSectionTablePath(skuDir, sec) {
  const raw = getSectionTableRef(sec);
  if (!raw) return null;
  const { fileRef, sheet } = parseTableRef(raw, sec?.sheet);
  return {
    raw,
    fileRef,
    sheet,
    fullPath: resolveTableFile(skuDir, fileRef),
  };
}

/**
 * Unified CSV / Excel (.xlsx) loader.
 * Returns { headers, records, ext, sheetName?, sheets? }.
 */
export function loadTableFile(filePath, { sheet } = {}) {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.xlsx' || ext === '.xlsm') {
    const res = loadXlsxFile(filePath, sheet);
    return { ...res, ext };
  }
  const res = loadCsvFile(filePath);
  return { ...res, ext: ext || '.csv', sheetName: '', sheets: [] };
}

export function extractTablePlainText(filePath, { sheet } = {}) {
  if (!filePath || !fs.existsSync(filePath)) return '';
  const { headers, records } = loadTableFile(filePath, { sheet });
  const lines = [headers.join(' ')];
  for (const row of records) {
    lines.push(Object.values(row).join(' '));
  }
  return lines.join('\n');
}

export { listXlsxSheets };
