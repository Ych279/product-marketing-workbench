import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { requireOutputRoot } from '../config.mjs';

function inside(root, file) {
  const rel = path.relative(root, file);
  return rel && !path.isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + path.sep);
}

export function renderDelivery({ state, workflow, stepLogs }, source = 'studio') {
  return {
    ok: true, source, workflowId: workflow.id, skuLabel: state.skuLabel, time: new Date().toISOString(),
    skuDir: state.skuDir, outDir: state.outDir, htmlPath: state.htmlPath, reportPath: state.reportPath,
    template: { id: state.template?.id, name: state.template?.name },
    ...(workflow.id === 'pdp-generator' && {
      flyerExtras: state.flyerExtras, flyerOutputs: state.flyerOutputs,
      flyerPhotoProcessing: state.flyerPhotoProcessing,
    }),
    ...(workflow.id === 'ecommerce-detail' && { ecommerceOutputs: state.ecommerceOutputs }),
    documents: state.documents ?? [], outputWarnings: state.outputWarnings ?? [],
    ...(state.mainHtmlPath && { mainHtmlPath:state.mainHtmlPath }),
    logo: state.logo?.id, theme: state.theme, width: state.width, sliceReport: state.sliceReport, stepLogs,
  };
}

// Keep local references only for the saved output root. Temporary exports are session-only.
export function exportHistory(rootDir, kind) {
  const dir = path.join(rootDir, 'data'), file = path.join(dir, kind + '-history.json');
  const limit = kind === 'table' ? 20 : 30;
  let savedRoot;
  const entries = [];
  function valid(item) {
    if (!item || typeof item.outDir !== 'string' || !inside(savedRoot, item.outDir) ||
        !fs.statSync(item.outDir, { throwIfNoEntry: false })?.isDirectory() ||
        !inside(fs.realpathSync(savedRoot), fs.realpathSync(item.outDir))) return false;
    if (kind === 'table') return typeof item.title === 'string' && Array.isArray(item.files) &&
      item.files.every(f => typeof f === 'string' && inside(item.outDir, f));
    if (item.outputWarnings !== undefined && (!Array.isArray(item.outputWarnings) ||
        !item.outputWarnings.every(w => typeof w === 'string'))) return false;
    if (item.documents !== undefined) {
      const names = new Set(['preview.html', 'qa-report.md']);
      if (item.workflowId === 'ecommerce-detail') names.add('main-preview.html');
      if (!Array.isArray(item.documents) || item.documents.length > names.size ||
          !item.documents.every(d => names.delete(d?.file) && Number.isFinite(Number(d.sizeKb)))) return false;
    }
    return ['ecommerce-detail', 'pdp-generator'].includes(item.workflowId) &&
      typeof item.template?.name === 'string' && Array.isArray(item.sliceReport) &&
      item.sliceReport.every(s => typeof s?.file === 'string' && /^(?:slices|full|main)[\\/][^\\/:]+\.(?:png|jpe?g)$/i.test(s.file)
        && [s.width, s.height, s.sizeKb].every(v => Number.isFinite(Number(v))));
  }
  function load(refresh = false) {
    let root;
    try { root = requireOutputRoot({ rootDir }); } catch { root = ''; }
    if (root === savedRoot && !refresh) return entries;
    if (root !== savedRoot) {
      savedRoot = root;
      entries.length = 0;
    }
    try {
      if (root && fs.lstatSync(dir).isDirectory() && fs.lstatSync(file).isFile() && fs.statSync(file).size < 4194304) {
        const data = JSON.parse(fs.readFileSync(file, 'utf8'));
        if (data.root === root) {
          // A separate MCP process may have exported since Studio opened.
          // Keep the live session's temporary exports in memory only.
          const known = new Set(entries.map(item => item.outDir));
          for (const item of data.entries) {
            if (!known.has(item?.outDir) && valid(item)) {
              entries.push(item);
              known.add(item.outDir);
            }
          }
          entries.sort((a, b) => String(b.time).localeCompare(String(a.time)));
          entries.splice(limit);
        }
      }
    } catch { /* A missing or damaged recent list must not block startup. */ }
    return entries;
  }
  function add(entry) {
    load(kind === 'render');
    entries.unshift(entry);
    entries.length = Math.min(entries.length, limit);
    try {
      if (!savedRoot || !valid(entry)) return false;
      if (!fs.existsSync(dir)) fs.mkdirSync(dir);
      if (!fs.lstatSync(dir).isDirectory()) return false;
      const tmp = file + '.' + randomUUID();
      fs.writeFileSync(tmp, JSON.stringify({ root: savedRoot, entries: entries.filter(valid) }), { flag: 'wx' });
      fs.renameSync(tmp, file);
      return true;
    } catch { return false; /* The export still succeeded if history is unavailable. */ }
  }
  return { load, add };
}
