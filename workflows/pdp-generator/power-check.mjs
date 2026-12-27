import fs from 'node:fs';
import { getSectionTableRef, loadTableFile, resolveSectionTablePath } from './table-loader.mjs';

// Keep a power figure with its own column heading / caption. An impedance
// elsewhere in a catalogue cannot qualify another model's rating.
export function checkPowerRatings(spec, skuDir, checks = {}) {
  const warnings = [];
  let count = 0;

  function check(value, caption, where) {
    const text = String(value ?? '');
    const label = String(caption ?? '');
    for (const part of text.split(/[。；;\n]|\/(?!\s*[声道])/)) {
      if (!/\d(?:\.\d+)?\s*W(?![a-z])/i.test(part)) continue;
      const context = label + ' ' + part;
      if (/功耗|耗电|待机|失真|THD|能耗/i.test(context) && !/输出功率|推力/.test(context)) continue;
      count++;
      const missing = [];
      if (checks.requireImpedanceWithPower !== false && !/\d\s*(?:[ΩΩ欧]|ohms?)/i.test(context)) {
        missing.push('负载阻抗（Ω）');
      }
      if (checks.requirePowerType !== false && !/RMS|峰值|peak/i.test(context)) {
        missing.push('功率类型（RMS 或峰值）');
      }
      if (missing.length) warnings.push(where + '「' + part.trim().slice(0, 64) + '」请核实并标注' + missing.join('、'));
    }
  }

  function scan(obj, where) {
    if (Array.isArray(obj)) {
      obj.forEach((item, i) => scan(item, where + ' #' + (i + 1)));
    } else if (obj && typeof obj === 'object') {
      for (const [key, value] of Object.entries(obj)) {
        if (['image', 'csv', 'file', 'table', 'sheet', 'id', 'type', 'columns'].includes(key)) continue;
        if (typeof value === 'string') {
          const caption = key === 'value' ? obj.label : key === 'metric' ? obj.description : key;
          check(value, caption, where + ' · ' + key);
        } else scan(value, where + ' · ' + key);
      }
    } else if (typeof obj === 'string') check(obj, '', where);
  }

  scan(spec.meta, '产品信息');
  for (const section of spec.sections || []) {
    const name = section.id || section.type;
    scan(section, name);
    if (!getSectionTableRef(section)) continue;
    const resolved = resolveSectionTablePath(skuDir, section);
    if (!fs.existsSync(resolved.fullPath) || !fs.statSync(resolved.fullPath).isFile()) continue;
    const { records } = loadTableFile(resolved.fullPath, { sheet: resolved.sheet });
    records.forEach((row, index) => {
      for (const [column, value] of Object.entries(row)) {
        if (column === (section.image_col || '产品图')) continue;
        const caption = column === '参数值' || column === 'value' ? row['参数项'] || row.label : column;
        check(value, caption, resolved.raw + ' 第' + (index + 1) + '条 · ' + column);
      }
    });
  }
  return { count, warnings };
}
