import { randomUUID } from 'node:crypto';
import { extractProducts } from './product-extract.mjs';

// Keep source labels intact. Only the derived columns are changed by correction rules.
// All reads and writes belong to the current knowledge database and import transaction.
export const productSchema = `
  CREATE TABLE org_sources (
    docId TEXT PRIMARY KEY REFERENCES docs(id) ON DELETE CASCADE,
    assigned TEXT NOT NULL DEFAULT '', ignored INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE org_entries (
    id TEXT PRIMARY KEY, docId TEXT NOT NULL REFERENCES org_sources(docId) ON DELETE CASCADE,
    partId TEXT REFERENCES parts(id) ON DELETE CASCADE, method TEXT NOT NULL,
    rawModel TEXT NOT NULL, rawField TEXT NOT NULL, value TEXT NOT NULL,
    model TEXT NOT NULL, field TEXT NOT NULL, valueKey TEXT NOT NULL, warning TEXT NOT NULL
  );
  CREATE INDEX org_by_source ON org_entries(docId);
  CREATE INDEX org_by_part ON org_entries(partId);
  CREATE INDEX org_by_product ON org_entries(model,field,valueKey);
  CREATE TABLE org_rules (
    id TEXT PRIMARY KEY, type TEXT NOT NULL, match TEXT NOT NULL, replacement TEXT NOT NULL,
    UNIQUE(type,match)
  );
  CREATE TABLE org_choices (
    model TEXT NOT NULL, field TEXT NOT NULL, optionId TEXT NOT NULL REFERENCES org_entries(id) ON DELETE CASCADE,
    decision TEXT NOT NULL, note TEXT NOT NULL, PRIMARY KEY(model,field)
  );
  CREATE INDEX org_chosen ON org_choices(optionId);
  CREATE TRIGGER org_add AFTER INSERT ON org_entries WHEN new.field!='' BEGIN
    DELETE FROM org_choices WHERE model=new.model AND field=new.field;
  END;
  CREATE TRIGGER org_drop AFTER DELETE ON org_entries WHEN old.field!='' BEGIN
    DELETE FROM org_choices WHERE model=old.model AND field=old.field;
  END;
  CREATE TRIGGER org_move AFTER UPDATE OF model,field ON org_entries WHEN new.field!='' BEGIN
    DELETE FROM org_choices WHERE model=old.model AND field=old.field;
    DELETE FROM org_choices WHERE model=new.model AND field=new.field;
  END;
  CREATE VIEW org_fields AS
    SELECT e.model,e.field,coalesce(c.optionId,'') AS selectedId,coalesce(c.note,'') AS note,
      CASE WHEN c.optionId IS NOT NULL THEN 'confirmed'
           WHEN count(DISTINCT e.valueKey)>1 THEN 'conflict' ELSE 'pending' END AS status
    FROM org_entries e LEFT JOIN org_choices c ON c.model=e.model AND c.field=e.field
    WHERE e.model!='' AND e.field!='' GROUP BY e.model,e.field;
  PRAGMA user_version=2;
`;

export function hasIndex(db) {
  return !!db && db.prepare('PRAGMA user_version').get().user_version === 2;
}
export const fold = s => s.normalize('NFKC').replace(/[\u200b-\u200d\ufeff]/g, '').trim().replace(/\s+/g, ' ');
export const modelKey = s => fold(s).replace(/[‐‑‒–—−]/g, '-').replace(/\s*-\s*/g, '-').toUpperCase();
const fieldAliases = new Map([
  ['WEIGHT','重量'], ['产品重量','重量'], ['机身重量','重量'], ['NET WEIGHT','净重'], ['GROSS WEIGHT','毛重'],
  ['DIMENSIONS','尺寸'], ['产品尺寸','尺寸'], ['机身尺寸','尺寸'], ['SIZE','尺寸'],
  ['OUTPUT POWER','输出功率'], ['功率输出','输出功率'], ['额定输出功率','输出功率'], ['额定功率','输出功率'],
  ['颜色','颜色'], ['COLOR','颜色'], ['COLOUR','颜色'], ['产品颜色','颜色'], ['机身颜色','颜色'],
  ['频率响应','频响'], ['FREQUENCY RESPONSE','频响'], ['信噪比','信噪比'], ['SNR','信噪比'],
  ['品牌名称','品牌'], ['BRAND','品牌'], ['产品名称','名称'], ['产品名','名称'],
]);
function commonField(s) {
  const raw = fold(s).replace(/[：:]$/, '').trim();
  return fieldAliases.get(raw.toUpperCase()) || raw;
}
function quantity(s) {
  return fold(s).replace(/(\d)\s*(千克|公斤|克|毫米|厘米|瓦特|瓦|欧姆|欧|赫兹|千赫兹|千赫)/g, (_, n, u) =>
    n + ({ 千克:'kg', 公斤:'kg', 克:'g', 毫米:'mm', 厘米:'cm', 瓦特:'W', 瓦:'W', 欧姆:'Ω', 欧:'Ω', 赫兹:'Hz', 千赫:'kHz', 千赫兹:'kHz' }[u]))
    .replace(/(\d)\s*ohms?\b/gi, '$1Ω').replace(/\s+/g, '').replace(/[×✕]/g, 'x');
}
function comparison(value) {
  const raw = quantity(value);
  const m = raw.match(/^(\d+(?:\.\d+)?(?:[xX]\d+(?:\.\d+)?){0,2})(kg|g|mm|cm|m|hz|khz|mhz|w|mw|Ω|db|v|ma|a)$/i);
  if (!m) return fold(value);
  const unit = m[2].toLowerCase();
  // Express equivalent measurements in the same base unit without floating-point rounding.
  const [base, places] = ({ kg:['g',3], cm:['mm',1], m:['mm',3], khz:['hz',3], mhz:['hz',6],
    w:['mw',3], a:['ma',3] })[unit] || [unit, 0];
  return m[1].split(/x/i).map(num => {
    const [integer, fraction=''] = num.split('.');
    const digits = integer + fraction.padEnd(places, '0');
    const point = integer.length + places;
    const tail = digits.slice(point).replace(/0+$/, '');
    return digits.slice(0, point).replace(/^0+(?=\d)/, '') + (tail ? '.' + tail : '');
  }).join('x') + base;
}

export function normalizeFact(label, value) {
  const name = commonField(label);
  const result = { field: name, valueKey: comparison(value), warning: '' };
  const rating = quantity(value).replace(/有效值/gi, 'RMS').replace(/峰值功率|峰值/gi, 'PEAK').toUpperCase();
  const source = quantity(label).toUpperCase() + ' ' + rating;
  if (!/(?:输出功率|功率输出|额定功率|峰值功率|OUTPUTPOWER|^功率$|RMS功率)/i.test(name) &&
      (!/\dM?W/.test(rating) || /功耗|输入|电源|耗电|消耗/.test(name))) return result;
  const loads = [...new Set(Array.from(source.matchAll(/(\d+(?:\.\d+)?)Ω/g), m => m[1]))];
  const rms = /RMS|有效值/.test(source), peak = /峰值|PEAK/.test(source);
  if (loads.length !== 1 || rms === peak || !/\d\s*M?W/.test(source)) {
    result.warning = '输出功率需有明确的 W 数值、负载阻抗及 RMS 或峰值口径。请在原件中核对并分项记录。';
    return result;
  }
  const mode = rms ? 'RMS' : '峰值';
  const powerName = name.replace(/\(?\s*\d+(?:\.\d+)?\s*(?:Ω|欧姆?|ohms?)\s*\)?/ig,'')
    .replace(/峰值|有效值|RMS|PEAK|[(\s),/]/gi,'');
  result.field = (['功率','输出功率','额定功率','额定输出功率'].includes(powerName) ? '输出功率' : powerName || name) +
    ' · ' + loads[0] + 'Ω ' + mode;
  const bare = rating.replace(/\d+(?:\.\d+)?Ω/g,'').replace(/RMS|PEAK|[()@/,，、]/g,'');
  if (/^\d+(?:\.\d+)?M?W$/.test(bare)) result.valueKey = comparison(bare);
  return result;
}

// Single-file corrections outrank file-name rules. Never apply a blanket model
// to a multi-model sheet. Ignore rules exclude sources even if explicitly assigned.
export function rulesFor(db) {
  const rules = db.prepare('SELECT * FROM org_rules ORDER BY length(match) DESC,id').all();
  const aliases = new Map(), fields = new Map(), ignores = [], filenames = [];
  for (const r of rules) {
    if (r.type === 'alias') aliases.set(modelKey(r.match), modelKey(r.replacement));
    if (r.type === 'field') fields.set(fold(r.match).toUpperCase(), fold(r.replacement));
    if (r.type === 'filename') filenames.push([fold(r.match).toUpperCase(), modelKey(r.replacement)]);
    if (r.type === 'ignore') ignores.push(fold(r.match).toUpperCase());
  }
  function follow(map, value) {
    let current = value;
    const seen = new Set();
    while (map.has(current.toUpperCase())) {
      const key = current.toUpperCase();
      if (seen.has(key)) throw new Error('纠错规则会循环引用，请修改名称或先撤回旧规则。');
      seen.add(key);
      current = map.get(key);
    }
    return current;
  }
  for (const map of [aliases, fields]) for (const key of map.keys()) follow(map, key);
  return {
    model: name => follow(aliases, modelKey(name)),
    source(name, assigned, multi) {
      const key = fold(name).toUpperCase();
      const ignored = ignores.some(word => key.includes(word));
      const forced = !multi && (assigned || filenames.find(([word]) => key.includes(word))?.[1]);
      return { ignored, model: raw => ignored ? '' : follow(aliases, modelKey(forced || raw)) };
    },
    fact: (name, value) => normalizeFact(follow(fields, fold(name)), value),
  };
}

function addEntries(db, doc, products, method, rules) {
  const insert = db.prepare('INSERT INTO org_entries VALUES(?,?,?,?,?,?,?,?,?,?,?)');
  const existing = db.prepare('SELECT rawModel,rawField,value,partId FROM org_entries WHERE docId=?').all(doc.id);
  const models = new Set([...existing.map(e => e.rawModel), ...products.map(p => p.model)].filter(Boolean).map(modelKey));
  const source = rules.source(doc.name, doc.assigned, models.size > 1);
  const key = (model, label, value, part) => JSON.stringify([model, label, value, part]);
  const seen = new Set(existing.map(e => key(e.rawModel, e.rawField, e.value, e.partId)));
  let added = 0;
  for (const product of products) {
    const raw = product.model || '';
    const model = source.model(raw);
    const add = (name, value, partId) => {
      const tag = key(raw, name, value, partId);
      if (seen.has(tag)) return;
      seen.add(tag);
      const fact = rules.fact(name, value);
      insert.run(randomUUID(), doc.id, partId, method, raw, name, value, model, fact.field, fact.valueKey, fact.warning);
      added++;
    };
    if (raw || !product.facts.length) add('', '', null);
    for (const fact of product.facts) add(fact.field, fact.value, fact.partId);
  }
  if (source.ignored) db.prepare('UPDATE org_sources SET ignored=1 WHERE docId=?').run(doc.id);
  if (method === 'ai' && added) remap(db, doc.id, rules);
  return added;
}

// Updating a rule remaps only derived labels. Import never re-parses unchanged files.
export function remap(db, id, rules = rulesFor(db)) {
  const rows = db.prepare('SELECT id,rawModel,model,rawField,field,value FROM org_entries WHERE docId=?');
  const update = db.prepare('UPDATE org_entries SET model=?,field=?,valueKey=?,warning=? WHERE id=?');
  const mark = db.prepare('UPDATE org_sources SET ignored=? WHERE docId=?');
  let affected = 0;
  const docs = db.prepare('SELECT d.id,d.name,s.assigned,s.ignored FROM org_sources s JOIN docs d ON d.id=s.docId' +
    (id ? ' WHERE d.id=?' : '')).all(...(id ? [id] : []));
  for (const doc of docs) {
    const entries = rows.all(doc.id);
    const multi = new Set(entries.map(e => modelKey(e.rawModel)).filter(Boolean)).size > 1;
    const source = rules.source(doc.name, doc.assigned, multi);
    if (doc.ignored !== +source.ignored) mark.run(+source.ignored, doc.id);
    for (const e of entries) {
      const model = source.model(e.rawModel);
      const fact = rules.fact(e.rawField, e.value);
      if (model !== e.model || fact.field !== e.field) {
        update.run(model, fact.field, fact.valueKey, fact.warning, e.id);
        affected++;
      }
    }
  }
  return affected;
}

export function indexProduct(db, doc, parts, rules = rulesFor(db)) {
  const result = extractProducts({ name: doc.name, kind: doc.kind, parts });
  const products = result.products.length ? result.products : [{model:'', facts:[]}];
  db.prepare('INSERT INTO org_sources(docId) VALUES(?)').run(doc.id);
  return addEntries(db, doc, products, 'local', rules);
}

export function appendSuggestions(db, doc, products) {
  const source = db.prepare('SELECT assigned FROM org_sources WHERE docId=?').get(doc.id);
  if (!source) throw new Error('请先补充整理这份资料。');
  return addEntries(db, { ...doc, assigned: source.assigned }, products, 'ai', rulesFor(db));
}
