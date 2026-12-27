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

// The editor, preflight and renderer must agree on the exact source columns.
// An arbitrary first/second column can easily be a model or a private price.
export function specColumns({ headers, records }) {
  const matching = names => headers.filter(h => names.includes(String(h).trim().toLowerCase()));
  const labels = matching(['参数项', '参数名称', '参数名', '参数', 'label']);
  const values = matching(['参数值', '数值', '值', 'value']);
  const groups = matching(['分组', 'group']);
  if (labels.length !== 1 || values.length !== 1 || groups.length > 1) {
    return { error: '完整规格表需要唯一的「参数项」和「参数值」两列，「分组」可选。请核对工作表及重复表头。' };
  }
  const label = labels[0], value = values[0], group = groups[0];
  const filled = (row, key) => String(row[key] ?? '').trim().length > 0;
  const incomplete = records.filter(row => !filled(row, label) || !filled(row, value)).length;
  if (incomplete === records.length) return { error: '规格表没有同时填写参数名称和数值的数据行。' };
  return { label, value, group, incomplete };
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
