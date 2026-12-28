import fs from 'node:fs';
import path from 'node:path';
import { getSectionTableRef, loadTableFile, resolveSectionTablePath, specColumns } from './table-loader.mjs';
import { resolveAssetFile, toRelativeMediaUrl } from './paths.mjs';
import { loadWorkflowTemplate } from '../../core/registry.mjs';
import { fitProductImages } from './image-fit.mjs';

const ESC_MAP = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

function esc(value) {
  if (value === null || value === undefined) return '';
  return String(value).replace(/[&<>"']/g, (ch) => ESC_MAP[ch]);
}

function nl2br(value) {
  return esc(value).replace(/\n/g, '<br>');
}

function makeImgUrlResolver(skuDir, outDir) {
  const baseOut = outDir || path.join(skuDir, 'output');
  return (filename) => {
    if (!filename) return '';
    const resolved = resolveAssetFile(skuDir, filename);
    return toRelativeMediaUrl(baseOut, resolved.fullPath);
  };
}

function isTruthy(val) {
  if (typeof val === 'boolean') return val;
  if (!val) return false;
  return ['1', 'true', 'yes', 'y', '是', '高亮', '当前款', '推荐'].includes(
    String(val).trim().toLowerCase()
  );
}

function renderSectionHeader(sec) {
  if (!sec.eyebrow && !sec.title && !sec.subtitle) return '';
  const center = sec.align === 'center' ? ' sec-header--center' : '';
  return `
    <div class="sec-header${center}">
      ${sec.eyebrow ? `<div class="sec-eyebrow">${esc(sec.eyebrow)}</div>` : ''}
      ${sec.title ? `<h2 class="sec-title">${nl2br(sec.title)}</h2>` : ''}
      ${sec.subtitle ? `<p class="sec-subtitle">${nl2br(sec.subtitle)}</p>` : ''}
    </div>
  `;
}

// This header is also available in older workspaces with a customized base.css.
const logoCss = `
  .pdp-logo-row { display:flex; align-items:center; gap:16px; margin-bottom:26px; }
  .pdp-logo-row .hero-tag { margin-left:auto; min-width:0; overflow-wrap:anywhere; }
  .pdp-logo-row--right { flex-direction:row-reverse; }
  .pdp-logo-row--right .hero-tag { margin:0 auto 0 0; }
  .pdp-logo-row--center { flex-direction:column; }
  .pdp-logo-row--center .hero-tag { margin:0; }
  .pdp-logo { display:block; flex:none; max-width:48%; object-fit:contain; object-position:left center; }
  .pdp-logo-row--right .pdp-logo { object-position:right center; }
  .pdp-logo-row--center .pdp-logo { object-position:center; max-width:100%; }
  .pdp-logo--small { width:128px; height:36px; }
  .pdp-logo--medium { width:180px; height:52px; }
  .pdp-logo--large { width:244px; height:76px; }
`;

function renderBrand(logo, brand, tag) {
  const badge = tag ? `<div class="hero-tag">${esc(tag)}</div>` : '';
  if (logo) return `<div class="pdp-logo-row pdp-logo-row--${esc(logo.position)}">
    <img class="pdp-logo pdp-logo--${esc(logo.size)}" src="${esc(logo.src)}" alt="公司 Logo" />
    ${badge}</div>`;
  return brand || tag ? `<div class="hero-top">
    ${brand ? `<div class="brand-mark"><span class="brand-dot"></span>${esc(brand)}</div>` : ''}
    ${badge}</div>` : '';
}

function renderHero(sec, meta, photo, logo) {
  const fitClass = sec.image_fit === 'contain' ? ' hero-stage--contain' : '';
  const badges = (sec.badges || [])
    .map(
      (b) => `
      <div class="hero-badge">
        <div class="hero-badge__value num">${esc(b.value)}</div>
        <div class="hero-badge__label">${esc(b.label)}</div>
      </div>`
    )
    .join('');

  return `
    <section class="pdp-section pdp-section--hero" data-slice="${esc(sec.id || 'hero')}">
      ${renderBrand(logo, meta.brand, sec.tag)}
      <div class="hero-copy">
        ${sec.model ? `<div class="hero-model num">${esc(sec.model)}</div>` : ''}
        <h1 class="hero-title">${nl2br(sec.title || meta.title || meta.model || '')}</h1>
        ${sec.description ? `<p class="hero-desc">${nl2br(sec.description)}</p>` : ''}
      </div>
      ${
        sec.image
          ? `<div class="hero-stage${fitClass}">
              <img ${photo(sec.image)} alt="${esc(sec.title || meta.model)}" />
            </div>`
          : ''
      }
      ${badges ? `<div class="hero-badges">${badges}</div>` : ''}
    </section>
  `;
}

function renderHighlights(sec, idx, photo) {
  const alt = idx % 2 === 1 ? ' pdp-section--alt' : '';
  const cards = (sec.items || [])
    .map((item) => {
      const wide = item.wide ? ' bento-card--wide' : '';
      const body = `
        <div>
          ${item.kicker ? `<div class="bento-card__kicker">${esc(item.kicker)}</div>` : ''}
          ${item.metric ? `<div class="bento-card__metric num">${esc(item.metric)}</div>` : ''}
          ${item.title ? `<div class="bento-card__title">${esc(item.title)}</div>` : ''}
          ${item.description ? `<p class="bento-card__desc">${nl2br(item.description)}</p>` : ''}
        </div>
      `;
      const thumb = item.image
        ? `<img class="bento-card__thumb" ${photo(item.image)} alt="${esc(item.title || '')}" />`
        : '';
      return `<div class="bento-card${wide}">${item.wide ? body + thumb : thumb + body}</div>`;
    })
    .join('');

  return `
    <section class="pdp-section${alt}" data-slice="${esc(sec.id || `highlights-${idx}`)}">
      ${renderSectionHeader(sec)}
      <div class="bento-grid">${cards}</div>
    </section>
  `;
}

function renderGalleryStory(sec, idx, photo) {
  const alt = idx % 2 === 1 ? ' pdp-section--alt' : '';
  const layout = sec.layout || 'full';
  const pointsHtml = (sec.points || []).length
    ? `<ul class="story-points">${sec.points
        .map((p) =>
          typeof p === 'string'
            ? `<li>${nl2br(p)}</li>`
            : `<li>${p.label ? `<strong>${esc(p.label)}：</strong>` : ''}${nl2br(p.text || '')}</li>`
        )
        .join('')}</ul>`
    : '';

  let content = '';
  if (layout === 'split-left' || layout === 'split-right') {
    const imgEl = sec.image
      ? `<img class="story-split__img" ${photo(sec.image)} alt="${esc(sec.title || '')}" />`
      : '';
    const textEl = `<div>${
      sec.body ? `<p class="sec-subtitle" style="margin-bottom:14px;">${nl2br(sec.body)}</p>` : ''
    }${pointsHtml}</div>`;
    content = `
      <div class="story-split${layout === 'split-right' ? ' story-split--reverse' : ''}">
        ${layout === 'split-left' ? imgEl + textEl : textEl + imgEl}
      </div>
    `;
  } else {
    const containClass = sec.image_fit === 'contain' ? ' story-media--contain' : '';
    content = `
      <div class="story-stack">
        ${
          sec.image
            ? `<div class="story-media${containClass}">
                <img ${photo(sec.image)} alt="${esc(sec.title || '')}" />
                ${sec.caption ? `<div class="story-caption">${nl2br(sec.caption)}</div>` : ''}
              </div>`
            : ''
        }
        ${sec.body ? `<p class="sec-subtitle">${nl2br(sec.body)}</p>` : ''}
        ${pointsHtml}
      </div>
    `;
  }

  const noteHtml = sec.note ? `<div class="story-note-box" style="margin-top:20px;">${nl2br(sec.note)}</div>` : '';

  return `
    <section class="pdp-section${alt}" data-slice="${esc(sec.id || `story-${idx}`)}">
      ${renderSectionHeader(sec)}
      ${content}
      ${noteHtml}
    </section>
  `;
}

export function resolveTableRows(sec, skuDir) {
  if (getSectionTableRef(sec)) {
    const resolved = resolveSectionTablePath(skuDir, sec);
    const { headers, records } = loadTableFile(resolved.fullPath, { sheet: resolved.sheet });
    return { headers, rows: records };
  }
  const rows = sec.rows || [];
  const headers = sec.columns || (rows[0] ? Object.keys(rows[0]) : []);
  return { headers, rows };
}

function renderImageTable(sec, idx, photo, table) {
  const alt = idx % 2 === 1 ? ' pdp-section--alt' : '';
  const mode = sec.mode || 'rows';
  const { headers, rows } = table;

  const imageCol = sec.image_col || '产品图';
  const nameCol = sec.name_col || '型号';
  const badgeCol = sec.badge_col || '标签';
  const highlightCol = sec.highlight_col || '高亮';
  const noteCol = sec.note_col || '说明';
  const fitContain = sec.image_fit === 'contain';

  const reserved = new Set([imageCol, nameCol, badgeCol, highlightCol, noteCol]);
  const dataCols =
    sec.columns && sec.columns.length > 0 ? sec.columns : headers.filter((h) => !reserved.has(h));

  let bodyHtml = '';

  if (mode === 'cards-table') {
    const itemsHtml = rows
      .map((row) => {
        const hl = isTruthy(row[highlightCol]) ? ' is-highlight' : '';
        const img = row[imageCol] || '';
        const name = row[nameCol] || '';
        const badge = row[badgeCol] || '';
        const note = row[noteCol] || '';
        const kvHtml = dataCols
          .map(
            (col) => `
            <div class="mini-kv">
              <span class="mini-kv__k">${esc(col)}</span>
              <span class="mini-kv__v num">${esc(row[col] ?? '-')}</span>
            </div>`
          )
          .join('');

        return `
          <div class="card-table-item${hl}">
            <div class="card-table-item__media${fitContain ? ' card-table-item__media--contain' : ''}">
              ${img ? `<img ${photo(img)} alt="${esc(name)}" />` : ''}
              ${badge ? `<span class="card-table-item__tag">${esc(badge)}</span>` : ''}
            </div>
            <div>
              <div class="card-table-item__title">
                <span>${esc(name)}</span>
                ${sec.sub_col && row[sec.sub_col] ? `<span class="card-table-item__sub">${esc(row[sec.sub_col])}</span>` : ''}
              </div>
              <div class="mini-kv-grid">${kvHtml}</div>
              ${note ? `<p class="card-table-item__desc">${nl2br(note)}</p>` : ''}
            </div>
          </div>
        `;
      })
      .join('');

    bodyHtml = `<div class="card-table-list">${itemsHtml}</div>`;
  } else {
    const thead = `
      <thead>
        <tr>
          <th class="img-table__prod-cell">${esc(sec.product_col_label || '产品型号与图示')}</th>
          ${dataCols.map((c) => `<th>${esc(c)}</th>`).join('')}
        </tr>
      </thead>
    `;

    const tbodyRows = rows
      .map((row) => {
        const hl = isTruthy(row[highlightCol]) ? ' is-highlight' : '';
        const img = row[imageCol] || '';
        const name = row[nameCol] || '';
        const badge = row[badgeCol] || '';
        const note = row[noteCol] || '';

        const mainRow = `
          <tr class="${hl.trim()}">
            <td class="img-table__prod-cell">
              <div class="prod-mini">
                ${
                  img
                    ? `<div class="prod-mini__img-box${fitContain ? ' prod-mini__img-box--contain' : ''}">
                        <img ${photo(img)} alt="${esc(name)}" />
                      </div>`
                    : ''
                }
                <div class="prod-mini__name num">${esc(name)}</div>
                ${badge ? `<span class="prod-mini__badge">${esc(badge)}</span>` : ''}
              </div>
            </td>
            ${dataCols.map((c) => `<td class="num">${nl2br(row[c] ?? '-')}</td>`).join('')}
          </tr>
        `;

        const noteRow =
          sec.show_row_notes !== false && note
            ? `<tr class="img-table__note-row${hl}"><td colspan="${dataCols.length + 1}"><strong>说明：</strong>${nl2br(note)}</td></tr>`
            : '';

        return mainRow + noteRow;
      })
      .join('');

    bodyHtml = `
      <div class="img-table-wrap">
        <table class="img-table">
          ${thead}
          <tbody>${tbodyRows}</tbody>
        </table>
      </div>
    `;
  }

  return `
    <section class="pdp-section${alt}" data-slice="${esc(sec.id || `image-table-${idx}`)}">
      ${renderSectionHeader(sec)}
      ${bodyHtml}
      ${sec.footnote ? `<p class="table-footnote">${nl2br(sec.footnote)}</p>` : ''}
    </section>
  `;
}

function renderIoDiagram(sec, idx, imgUrl) {
  const alt = idx % 2 === 1 ? ' pdp-section--alt' : '';
  const items = sec.ports || [];

  const pinsHtml = items
    .filter((p) => typeof p.x === 'number' && typeof p.y === 'number')
    .map(
      (p, i) => `
      <div class="io-pin num" style="left:${p.x}%;top:${p.y}%;">${esc(p.num ?? i + 1)}</div>`
    )
    .join('');

  const listHtml = items
    .map(
      (p, i) => `
      <div class="io-item">
        <div class="io-item__num num">${esc(p.num ?? i + 1)}</div>
        <div>
          <div class="io-item__name">${esc(p.name)}${
        p.direction ? `<span class="io-item__type">${esc(p.direction)}</span>` : ''
      }</div>
          <div class="io-item__desc">${nl2br(p.description || '')}</div>
        </div>
      </div>`
    )
    .join('');

  return `
    <section class="pdp-section${alt}" data-slice="${esc(sec.id || `io-${idx}`)}">
      ${renderSectionHeader(sec)}
      ${
        sec.image
          ? `<div class="io-board">
              <img src="${imgUrl(sec.image)}" alt="${esc(sec.title || '接口解析')}" />
              ${pinsHtml}
            </div>`
          : ''
      }
      <div class="io-list">${listHtml}</div>
      ${sec.note ? `<div class="story-note-box" style="margin-top:20px;">${nl2br(sec.note)}</div>` : ''}
    </section>
  `;
}

function renderAcousticMetrics(sec, idx) {
  const alt = idx % 2 === 1 ? ' pdp-section--alt' : '';
  const bars = (sec.bars || [])
    .map(
      (b) => `
      <div class="mbar-row">
        <div class="mbar-row__top">
          <span class="mbar-row__label">${esc(b.label)}</span>
          <span class="mbar-row__val num">${esc(b.value)}</span>
        </div>
        <div class="mbar-track">
          <div class="mbar-fill" style="width:${Math.max(5, Math.min(100, Number(b.percent) || 50))}%;"></div>
        </div>
        ${b.condition ? `<div class="mbar-row__sub">${esc(b.condition)}</div>` : ''}
      </div>`
    )
    .join('');

  return `
    <section class="pdp-section${alt}" data-slice="${esc(sec.id || `metrics-${idx}`)}">
      ${renderSectionHeader(sec)}
      <div class="metric-bars">${bars}</div>
      ${sec.note ? `<div class="story-note-box">${nl2br(sec.note)}</div>` : ''}
    </section>
  `;
}

function renderSpecSheet(sec, idx, skuDir) {
  const alt = idx % 2 === 1 ? ' pdp-section--alt' : '';
  let groups = sec.groups || [];

  if (getSectionTableRef(sec)) {
    const resolved = resolveSectionTablePath(skuDir, sec);
    const table = loadTableFile(resolved.fullPath, { sheet: resolved.sheet });
    const fields = specColumns(table);
    if (fields.error) throw new Error(resolved.raw + ' · ' + fields.error);
    const map = new Map();
    for (const r of table.records) {
      const g = (fields.group && r[fields.group]) || '核心规格参数';
      if (!map.has(g)) map.set(g, []);
      map.get(g).push({
        label: r[fields.label] ?? '',
        value: r[fields.value] ?? '',
      });
    }
    groups = [...map.entries()].map(([title, rows]) => ({ title, rows }));
  }

  const groupsHtml = groups
    .map(
      (g) => `
      <div class="spec-group">
        <div class="spec-group__head">${esc(g.title)}</div>
        <table class="spec-table">
          <tbody>
            ${(g.rows || [])
              .map(
                (r) => `
              <tr>
                <th>${esc(r.label)}</th>
                <td class="num">${nl2br(r.value)}</td>
              </tr>`
              )
              .join('')}
          </tbody>
        </table>
      </div>`
    )
    .join('');

  return `
    <section class="pdp-section${alt}" data-slice="${esc(sec.id || `specs-${idx}`)}">
      ${renderSectionHeader(sec)}
      ${groupsHtml}
      ${sec.footnote ? `<p class="table-footnote">${nl2br(sec.footnote)}</p>` : ''}
    </section>
  `;
}

function renderNotesAndBox(sec, idx) {
  const alt = idx % 2 === 1 ? ' pdp-section--alt' : '';
  const boxHtml = (sec.packing_list || []).length
    ? `<div class="box-grid">${sec.packing_list
        .map(
          (item) => `
        <div class="box-item">
          <span>${esc(item.name)}</span>
          <span class="box-item__qty num">${esc(item.qty || '× 1')}</span>
        </div>`
        )
        .join('')}</div>`
    : '';

  const noticesHtml = (sec.notices || []).length
    ? `<div class="notice-card">
        <div class="notice-card__title">${esc(sec.notice_title || '接线与使用注意事项')}</div>
        <ul class="notice-list">${sec.notices.map((n) => `<li>${nl2br(n)}</li>`).join('')}</ul>
      </div>`
    : '';

  const serviceHtml = (sec.services || []).length
    ? `<div class="service-bar">${sec.services
        .map(
          (s) => `
        <div class="service-pill">
          <div class="service-pill__main">${esc(s.title)}</div>
          <div class="service-pill__sub">${esc(s.sub || '')}</div>
        </div>`
        )
        .join('')}</div>`
    : '';

  return `
    <section class="pdp-section${alt}" data-slice="${esc(sec.id || `notes-${idx}`)}">
      ${renderSectionHeader(sec)}
      ${boxHtml}
      ${noticesHtml}
      ${serviceHtml}
    </section>
  `;
}

export function resolveThemeDir(rootDir, activePack = 'audio-hifi') {
  const packThemes = path.join(rootDir, 'packs', activePack, 'themes');
  if (fs.existsSync(packThemes)) return packThemes;
  return path.join(rootDir, 'brand', 'themes');
}

function applyTemplateSectionRules(sections, template) {
  let list = [...sections];
  const hidden = new Set(template?.hiddenSections || []);
  if (hidden.size > 0) {
    list = list.filter((s) => !hidden.has(s.id) && !hidden.has(s.type));
  }
  const order = template?.sectionOrder || [];
  if (order.length > 0) {
    const rank = (sec) => {
      const byId = order.indexOf(sec.id);
      if (byId >= 0) return byId;
      const byType = order.indexOf(sec.type);
      return byType >= 0 ? byType : order.length + 100;
    };
    list.sort((a, b) => rank(a) - rank(b));
  }
  return list;
}

// Analyze exactly the visible product photos. Interface diagrams have pin
// coordinates in the original image and must never pass through this path.
export async function renderWorkflowPage(options) {
  const { skuDir, spec, templateObj, imageFit } = options;
  const tables = new Map(), files = new Set();
  if (imageFit.mode === 'auto') {
    for (const sec of applyTemplateSectionRules(spec.sections || [], templateObj)) {
      if (sec.image_fit === 'template') continue;
      if (['hero', 'gallery_story'].includes(sec.type) && sec.image) files.add(sec.image);
      if (sec.type === 'highlights') {
        for (const item of sec.items || []) if (item.image) files.add(item.image);
      }
      if (sec.type === 'image_table') {
        const table = resolveTableRows(sec, skuDir);
        tables.set(sec, table);
        const col = sec.image_col || '产品图';
        for (const row of table.rows) if (row[col]) files.add(row[col]);
      }
    }
  }
  const fits = await fitProductImages(skuDir, files, imageFit);
  const html = renderDetailPageHtml({ ...options, fits, tables });
  return { html, adjusted: fits.size, total: files.size };
}

const fitCss = `
  .pdp-canvas img[data-product-fit] { object-fit:contain; object-position:center; padding:0; }
  .pdp-canvas .hero-stage img[data-product-fit] {
    height:auto; aspect-ratio:var(--photo-ratio, auto); min-height:calc(var(--page-width) * .36);
    max-height:calc(var(--page-width) * .90);
  }
  .pdp-canvas .story-media img[data-product-fit="auto"] { aspect-ratio:var(--photo-ratio); }
  .pdp-canvas .bento-card:has(> img[data-product-fit]) { min-width:0; }
  .pdp-canvas .bento-card__thumb[data-product-fit] {
    width:100%; height:auto; aspect-ratio:var(--photo-ratio, auto); max-height:calc(var(--page-width) * .34);
  }
  .pdp-canvas .bento-card:only-child:has(> img[data-product-fit]) {
    grid-column:1 / -1; flex-direction:row; gap:24px; align-items:center;
  }
  .pdp-canvas :is(.bento-card--wide, .bento-card:only-child) .bento-card__thumb[data-product-fit] {
    width:48%;
  }
`;

export function renderDetailPageHtml({
  spec,
  skuDir,
  outDir,
  rootDir,
  workflowId = 'pdp-generator',
  templateId,
  templateObj,
  logo,
  imageFit,
  fits,
  tables,
  themeOverride,
  activePack = 'audio-hifi',
  defaultFooter,
  width,
  imgUrlTransform,
}) {
  const template =
    templateObj || loadWorkflowTemplate(rootDir, workflowId, templateId || spec.template);
  const themeName = themeOverride || spec.theme || template?.defaults?.theme || 'dark-gold';
  if (!/^[\w-]+$/.test(themeName) || !/^[\w-]+$/.test(activePack)) throw new Error('主题名或规则包名无效');
  const effectiveWidth = Number(width) || Number(template?.defaults?.width) || 750;

  const themesDir = resolveThemeDir(rootDir, activePack);
  const baseCssPath = path.join(themesDir, 'base.css');
  const themeCssPath = path.join(themesDir, `${themeName}.css`);

  if (!fs.existsSync(themeCssPath)) {
    throw new Error(`未找到主题样式文件: ${themeCssPath}`);
  }

  const baseCss = fs.readFileSync(baseCssPath, 'utf8');
  const themeCss = fs.readFileSync(themeCssPath, 'utf8');
  const templateCss = template?.cssPath ? fs.readFileSync(template.cssPath, 'utf8') : '';

  const meta = spec.meta || {};
  const sections = applyTemplateSectionRules(spec.sections || [], template);
  const resolveUrl = imgUrlTransform || makeImgUrlResolver(skuDir, outDir);
  const imgUrl = (filename) => esc(resolveUrl(filename));

  const bodySections = sections
    .map((sec, idx) => {
      const photo = filename => {
        const src = `src="${imgUrl(filename)}"`;
        if (!imageFit || imageFit.mode === 'template' || sec.image_fit === 'template') return src;
        const fit = fits?.get(filename);
        if (!fit) return src + ' data-product-fit="contain"';
        const style = `object-view-box:inset(${fit.inset});--photo-ratio:${fit.ratio};` +
          (fit.transparent ? '' : 'background-color:white;');
        return src + ` data-product-fit="auto" style="${esc(style)}"`;
      };
      switch (sec.type) {
        case 'hero':
          return renderHero(sec, meta, photo, idx === 0 ? logo : null);
        case 'highlights':
          return renderHighlights(sec, idx, photo);
        case 'gallery_story':
          return renderGalleryStory(sec, idx, photo);
        case 'image_table':
          return renderImageTable(sec, idx, photo, tables?.get(sec) || resolveTableRows(sec, skuDir));
        case 'io_diagram':
          return renderIoDiagram(sec, idx, imgUrl);
        case 'acoustic_metrics':
          return renderAcousticMetrics(sec, idx);
        case 'spec_sheet':
          return renderSpecSheet(sec, idx, skuDir);
        case 'notes_and_box':
          return renderNotesAndBox(sec, idx);
        default:
          throw new Error(`不支持的模块类型: "${sec.type}"`);
      }
    });

  // Attach to the first visible slice even when the template hides/reorders the hero.
  if (logo && sections[0]?.type !== 'hero') {
    if (!bodySections.length) throw new Error('当前模板没有可放置公司 Logo 的可见模块。');
    bodySections[0] = bodySections[0].replace(/<section\b[^>]*>/, start => start + renderBrand(logo));
  }

  const footerText =
    meta.footer ||
    defaultFooter ||
    '* 产品外观、规格与使用要求以对应型号的铭牌和说明书为准。';

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src 'self' file:${logo ? ' data:' : ''}; style-src 'unsafe-inline'; base-uri 'none'" />
  <meta name="viewport" content="width=${effectiveWidth}, initial-scale=1.0" />
  <title>${esc(meta.title || meta.model || '产品详情彩页')}</title>
  <style>
    :root { --page-width: ${effectiveWidth}px; }
    ${themeCss}
    ${baseCss}
    ${logo ? logoCss : ''}
    ${templateCss}
    ${imageFit && imageFit.mode !== 'template' ? fitCss : ''}
  </style>
</head>
<body data-template="${esc(template?.id || 'default')}" data-theme="${esc(themeName)}">
  <main class="pdp-canvas">
    ${bodySections.join('\n')}
    <footer class="pdp-footer">${nl2br(footerText)}</footer>
  </main>
</body>
</html>
`;
}
