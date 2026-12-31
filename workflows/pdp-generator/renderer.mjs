import fs from 'node:fs';
import path from 'node:path';
import { getSectionTableRef, loadTableFile, resolveSectionTablePath, specColumns } from './table-loader.mjs';
import { resolveAssetFile, toRelativeMediaUrl } from './paths.mjs';
import { portableImageFile, portableImageResolver } from './portable-html.mjs';
import { loadWorkflowTemplate } from '../../core/registry.mjs';
import { fitProductImages } from './image-fit.mjs';
import { prepareFlyerPhotos } from './flyer-photos.mjs';
import { normalizeFlyerExtras } from './flyer-extras.mjs';
import { prepareComposition } from '../ecommerce-detail/composition.mjs';
import { renderShopCard, shopCss } from '../ecommerce-detail/card-render.mjs';
import { renderVisual, visualCss } from '../ecommerce-detail/visual-render.mjs';
import { kitPhotoInfo } from '../ecommerce-detail/kit-photo.mjs';
import { kitNames, kitCopy } from '../ecommerce-detail/kit-labels.mjs';
import { variantCss, variantPageCss, variantMarkup, variantsFor } from '../ecommerce-detail/variants.mjs';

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

function renderBadges(sec) {
  return (sec.badges || [])
    .map(
      (b) => `
      <div class="hero-badge">
        <div class="hero-badge__value num">${esc(b.value)}</div>
        <div class="hero-badge__label">${esc(b.label)}</div>
      </div>`
    )
    .join('');
}

function renderHero(sec, meta, photo, logo) {
  const fitClass = sec.image_fit === 'contain' ? ' hero-stage--contain' : '';
  const badges = renderBadges(sec);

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

function renderHighlightCards(sec, photo) {
  return (sec.items || [])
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
}

function renderHighlights(sec, idx, photo) {
  const alt = idx % 2 === 1 ? ' pdp-section--alt' : '';
  const cards = renderHighlightCards(sec, photo);

  return `
    <section class="pdp-section${alt}" data-slice="${esc(sec.id || `highlights-${idx}`)}">
      ${renderSectionHeader(sec)}
      <div class="bento-grid">${cards}</div>
    </section>
  `;
}

// Keep the photo and its adjacent feature list in a single export slice.
function renderStageHero(sec, meta, photoFor, logo, highlights) {
  const photo = photoFor(sec);
  const model = sec.model || meta.model;
  const title = sec.title || meta.title;
  const modelLength = String(model || '').trim().replace(/\s+/g, ' ').replace(/[^\x00-\x7F]/g, 'xx').length;
  const badges = renderBadges(sec);
  const features = highlights?.items || [];
  const numberIntro = sec.description && features.length < 3;
  const intro = numberIntro ? String(sec.description).split(/\r?\n/).filter(line => line.trim()) : [];
  const cards = renderHighlightCards({ items: intro.map(description => ({ description })) }, photo) +
    (highlights ? renderHighlightCards(highlights, photoFor(highlights)) : '');
  const featureTitle = highlights?.title || '功能特点';

  return `
    <section class="pdp-section pdp-section--hero stage-cover" data-slice="${esc(sec.id || 'hero')}">
      ${renderBrand(logo, meta.brand, sec.tag)}
      <h1 class="stage-heading">
        ${title && title !== model ? `<span>${nl2br(title)}</span>` : ''}
        ${model ? `<strong class="num" style="--model-length:${Math.max(1, modelLength)}">${esc(model)}</strong>` : ''}
      </h1>
      ${sec.description && !numberIntro ? `<p class="stage-intro">${nl2br(sec.description)}</p>` : ''}
      ${cards ? `<h2 class="stage-label">${nl2br(featureTitle)}</h2>` : ''}
      ${highlights?.subtitle ? `<p class="stage-intro">${nl2br(highlights.subtitle)}</p>` : ''}
      <div class="stage-display">
        ${cards ? `<div class="stage-features">${cards}</div>` : ''}
        ${sec.image ? `<div class="hero-stage"><img ${photo(sec.image)} alt="${esc(title || model)}" /></div>` : ''}
      </div>
      ${badges ? `<div class="hero-badges">${badges}</div>` : ''}
    </section>`;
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

// Older AI and spreadsheet inputs can encode the same sales note as a field.
// Match exact labels only. "适用阻抗" and other technical limits must survive.
function isUsageField(label) {
  return /^[*＊]?\s*(?:适用|适用场景|适用场合|适用范围|推荐场景)\s*[：:]?$/.test(String(label).trim());
}

function startsWithUsage(text) {
  const colon = text.search(/[：:]/);
  return colon >= 0 && isUsageField(text.slice(0, colon));
}

// Earlier products can have "* 适用：…。表中未列…" in one footnote.
// Keep sentence boundaries and Excel's "label：value；label：value" separators.
function selectUsageText(text, keepUsage) {
  if (typeof text !== 'string') return text;
  const parts = text.split(/(?<=[。！？；;\n])/);
  const kept = parts.filter(part => startsWithUsage(part) === keepUsage);
  return kept.length === parts.length ? text : kept.join('').trim().replace(/[；;]$/, '');
}

function renderTableFootnote(sec, display) {
  let note = sec.footnote;
  if (display.flyer) {
    // An explicit usage field replaces the old embedded usage sentence only.
    const usage = display.usage ? String(sec.usage ?? '').trim() : '';
    const keepLegacyUsage = display.usage && !usage;
    if (keepLegacyUsage !== display.notes) note = selectUsageText(note, keepLegacyUsage);
    else if (!display.notes) note = '';
    if (usage) {
      const label = startsWithUsage(usage) ? usage : `适用：${usage}`;
      note = [label, note].filter(Boolean).join('\n');
    }
  }
  return note ? `<p class="table-footnote">${nl2br(note)}</p>` : '';
}

function flyerHero(sec) {
  return {
    ...sec,
    description: selectUsageText(sec.description, false),
    badges: sec.badges?.filter(b => !isUsageField(b.label)),
  };
}

function renderImageTable(sec, idx, photo, table, display) {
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
  const columns =
    sec.columns && sec.columns.length > 0 ? sec.columns : headers.filter((h) => !reserved.has(h));
  const dataCols = display.usage ? columns : columns.filter(col => !isUsageField(col));
  const rowNote = row => {
    const note = row[noteCol] || '';
    if (display.usage) return note;
    return isUsageField(noteCol) ? '' : selectUsageText(note, false);
  };

  let bodyHtml = '';

  if (mode === 'cards-table') {
    const itemsHtml = rows
      .map((row) => {
        const hl = isTruthy(row[highlightCol]) ? ' is-highlight' : '';
        const img = row[imageCol] || '';
        const name = row[nameCol] || '';
        const badge = row[badgeCol] || '';
        const note = rowNote(row);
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
                ${sec.sub_col && row[sec.sub_col] && (display.usage || !isUsageField(sec.sub_col)) ? `<span class="card-table-item__sub">${esc(row[sec.sub_col])}</span>` : ''}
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
        const note = rowNote(row);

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
      ${renderTableFootnote(sec, display)}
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

function specSheetMarker(groups) {
  return groups.some(g => g.rows?.some(row =>
    String(row.label ?? '').trim() && String(row.value ?? '').trim())) ? 'true' : 'empty';
}

function renderStageSpecs(sec, idx, groups, footnote) {
  // Lift only a supplied type into the ribbon. Other rows retain their group
  // and reading order. Paired cells share a physical row for safe slice cuts.
  const type = groups.flatMap(g => g.rows || []).find(r =>
    /^(类型|产品类型|音箱类型|产品类别|类别)$/.test(String(r.label).trim()) && r.value);
  const caption = type ? `${esc(type.label)}：${nl2br(type.value)}` : nl2br(sec.subtitle || sec.title);
  const groupTables = groups.map(g => {
    const rows = (g.rows || []).filter(r => r !== type);
    if (!rows.length) return '';
    const half = Math.ceil(rows.length / 2);
    const pair = r => r
      ? `<td><span>${esc(r.label)}：</span>${nl2br(r.value)}</td>`
      : '<td></td>';
    const heading = g.title && g.title !== '核心规格参数' && g.title !== sec.title;
    return `<div class="spec-group">
      ${heading ? `<h3 class="spec-group__head">${esc(g.title)}</h3>` : ''}
      <table class="spec-table"><tbody>${rows.slice(0, half).map((r, i) =>
        `<tr>${pair(r)}${pair(rows[half + i])}</tr>`).join('')}</tbody></table>
    </div>`;
  }).join('');
  return `<section class="pdp-section stage-specs" data-slice="${esc(sec.id || `specs-${idx}`)}" data-spec-sheet="${specSheetMarker(groups)}">
    <div class="stage-ribbon"><h2>详细参数</h2>
      <div>${caption !== '详细参数' ? caption : ''}</div>
    </div>
    ${type && sec.subtitle ? `<p class="stage-intro">${nl2br(sec.subtitle)}</p>` : ''}
    ${groupTables}
    ${footnote}
  </section>`;
}

function renderSpecSheet(sec, idx, skuDir, display, stage) {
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

  const footnote = renderTableFootnote(sec, display);
  if (display.flyer) {
    if (!display.usage) {
      groups = groups.map(g => ({ ...g, rows: (g.rows || []).filter(r => !isUsageField(r.label)) }));
    }
    groups = groups.filter(g => g.rows?.length);
    if (!groups.length && !footnote) return '';
  }
  if (stage) return renderStageSpecs(sec, idx, groups, footnote);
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
    <section class="pdp-section${alt}" data-slice="${esc(sec.id || `specs-${idx}`)}" data-spec-sheet="${specSheetMarker(groups)}">
      ${renderSectionHeader(sec)}
      ${groupsHtml}
      ${footnote}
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

// The two workflows share spec.yaml. The e-commerce plan must never change
// the flyer, including its QA, template, and legacy section order.
export function specForWorkflow(spec, workflowId, skuDir, inputs) {
  if (workflowId === 'ecommerce-detail' && spec?.ecommerce?.enabled) {
    return prepareComposition(spec, skuDir, inputs);
  }
  if (!spec?.ecommerce && !spec?.variants) return spec;
  const { ecommerce, variants, ...plain } = spec;
  const visible = variantsFor(variants,workflowId);
  if (visible) plain.variants = visible;
  return plain;
}

export function mainImageSections(cards) {
  return cards.map((card, i) => ({
    type: 'shop_card', id: 'shop-main-' + String(i + 1).padStart(2, '0'), card,
    image: card.backgroundImage, items: card.items,
  }));
}

function resolvePage(options) {
  const { rootDir, workflowId = 'pdp-generator', templateId, templateObj, skuDir } = options;
  const spec = specForWorkflow(options.spec, workflowId, skuDir);
  const template = templateObj || loadWorkflowTemplate(rootDir, workflowId, templateId || spec.template);
  const composition = workflowId === 'ecommerce-detail' && spec.ecommerce?.enabled ? spec.ecommerce : null;
  const main = composition && (composition.target === 'main' ||
    (options.compositionPreview === 'main' && composition.target !== 'detail'));
  // The composer stores the final order. Applying an older custom template's
  // hide/sort list here would silently remove or displace the final specs.
  const sections = main && composition.target === 'both' ? mainImageSections(composition.main)
    : composition ? spec.sections : applyTemplateSectionRules(spec.sections || [], template);
  return { ...options, spec, template, sections, composition, main };
}

// Both MCP review and rendering use exactly the visible product photos.
// Interface diagrams have coordinates and must never pass through this path.
function productPhotos({skuDir,sections,imageFit}) {
  const tables = new Map(), files = new Set();
  if (imageFit?.mode === 'auto') {
    for (const sec of sections) {
      if (sec.image_fit === 'template') continue;
      if (['hero', 'gallery_story'].includes(sec.type) && sec.image) files.add(sec.image);
      if (sec.type === 'highlights' || (sec.type === 'shop_card' && !sec.card.kitLayout && ['grid','poster'].includes(sec.card.type))) {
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
  return {tables,files};
}

export function flyerPhotoFiles(options) {
  return productPhotos(resolvePage({...options,workflowId:'pdp-generator'})).files;
}

export async function renderWorkflowPage(options) {
  const page = resolvePage(options);
  const { skuDir, sections, imageFit } = page;
  const { tables,files } = productPhotos(page);
  // Only Studio's fictional, in-memory sample has no product files.
  if (page.sampleImages) for (const file of page.sampleImages.keys()) files.delete(file);
  const kitPhotos = new Map();
  const toMeasure = new Set();
  const kitFiles = new Set();
  for (const sec of sections) {
    if (sec.type==='shop_card' && sec.card.type==='poster' && sec.card.scene!=='white' && imageFit?.mode==='auto') {
      for (const {image} of sec.card.items) if (image && !page.sampleImages?.has(image)) {
        kitFiles.add(image);
        toMeasure.add(image);
      }
    }
    if (sec.type !== 'shop_card' || !(sec.card.kitLayout || sec.card.visual)) continue;
    for (const {image,photoTreatment} of sec.card.items) {
      if (!image) continue;
      kitFiles.add(image);
      if (sec.card.visual || photoTreatment==='auto' || !photoTreatment && imageFit?.mode==='auto' && sec.image_fit!=='template') toMeasure.add(image);
    }
  }
  for (const image of kitFiles) {
    const sample = page.sampleImages?.get(image);
    if (sample) {
      kitPhotos.set(image,{...sample.info,enabled:imageFit?.mode==='auto'});
      continue;
    }
    const {fullPath,size} = portableImageFile(skuDir,image);
    const info=size<=10*1024*1024 ? await kitPhotoInfo(fs.readFileSync(fullPath),{measure:toMeasure.has(image)}) : {isolated:false};
    kitPhotos.set(image,{...info,enabled:imageFit?.mode==='auto'});
  }
  if (page.portable) for (const file of files) portableImageFile(skuDir, file);
  const processing = (!page.workflowId || page.workflowId === 'pdp-generator') && page.flyerPhotoProcessing && page.flyerPhotoProcessing !== 'off';
  const flyerPhotos = processing ? await prepareFlyerPhotos(skuDir,files,page.flyerPhotoProcessing,page.flyerPhotoReview,imageFit) : new Map();
  const fits = processing ? new Map() : await fitProductImages(skuDir, files, imageFit);
  const html = renderDocument({ ...page, fits, tables, kitPhotos, flyerPhotos });
  const isolated = [...kitPhotos].filter(([file,p])=>p.isolated && (!files.has(file) || (p.mask && !fits.has(file)))).length;
  const handled = [...flyerPhotos.values()];
  return { html, adjusted: fits.size + isolated + handled.filter(p=>p.fit).length, total: new Set([...files,...kitPhotos.keys()]).size,
    repaired:handled.filter(p=>p.repaired).length };
}

const fitCss = `
  @supports (object-view-box:inset(1%)) {
    .pdp-canvas img[data-flyer-mask] { mask:var(--flyer-mask) center/contain no-repeat; }
  }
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

// The final technical data block follows the same DOM row boundaries as an
// ordinary spec sheet. Scope the print palette to it, not the source modules.
const shopSpecCss = `
  .pdp-canvas [data-slice="shop-specs"] {
    width:100%; container-type:inline-size; padding:0; border:0;
    background:white; color:#192738; overflow-wrap:anywhere;
  }
  [data-slice="shop-specs"] .sec-header {
    display:block; margin:0 0 4cqw; padding:5cqw 5.5cqw;
    border:0; text-align:left; background:linear-gradient(100deg,#101a29,#2b3d54);
  }
  [data-slice="shop-specs"] .sec-eyebrow {
    display:block; margin:0 0 1.4cqw; font:600 2.5cqw/1.2 "Segoe UI",sans-serif;
    color:#edc588; letter-spacing:.2em;
  }
  [data-slice="shop-specs"] .sec-eyebrow::before,
  [data-slice="shop-specs"] .sec-eyebrow::after { display:none; }
  [data-slice="shop-specs"] .sec-title {
    margin:0; color:white; font-size:5.6cqw; line-height:1.25; letter-spacing:.045em;
  }
  [data-slice="shop-specs"] .spec-group {
    margin:0 5cqw; border:none; border-radius:0; background:white;
  }
  [data-slice="shop-specs"] .spec-group:last-child { margin-bottom:5cqw; }
  [data-slice="shop-specs"] .spec-group__head {
    background:#eaf0f6; color:#21374d; font-size:3.6cqw; line-height:1.42;
    padding:1.85cqw 2.7cqw; letter-spacing:0; border:0;
  }
  [data-slice="shop-specs"] .spec-group__head::before {
    content:""; display:inline-block; background:#b57f34; width:.74cqw; height:3.4cqw;
    margin-right:1.9cqw; vertical-align:-.4cqw;
  }
  [data-slice="shop-specs"] .spec-table { table-layout:fixed; }
  [data-slice="shop-specs"] .spec-table tr { border:0; }
  [data-slice="shop-specs"] .spec-table :is(th,td) {
    padding:2.2cqw 2.7cqw; color:inherit; text-align:left;
    background:white; border-bottom:1px solid #e1e7ee;
    font-size:3.5cqw; line-height:1.46; font-variant-numeric:tabular-nums;
  }
  [data-slice="shop-specs"] .spec-table th { width:40%; color:#506378; font-weight:400; }
`;

export function renderDetailPageHtml(options) {
  return renderDocument(resolvePage(options));
}

function renderDocument({
  spec,
  skuDir,
  outDir,
  rootDir,
  workflowId = 'pdp-generator',
  template,
  sections,
  composition,
  main,
  logo,
  imageFit,
  fits,
  flyerPhotos,
  kitPhotos,
  tables,
  themeOverride,
  activePack = 'audio-hifi',
  defaultFooter,
  flyerExtras,
  width,
  imgUrlTransform,
  sampleImages,
  portable = false,
}) {
  const themeName = themeOverride || spec.theme || template?.defaults?.theme || 'dark-gold';
  if (!/^[\w-]+$/.test(themeName) || !/^[\w-]+$/.test(activePack)) throw new Error('主题名或规则包名无效');
  const effectiveWidth = main ? composition.size : Number(width) || Number(template?.defaults?.width) || 750;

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
  // E-commerce keeps the original data and ignores flyer-only preferences.
  const flyer = workflowId === 'pdp-generator';
  const extras = flyer ? normalizeFlyerExtras(flyerExtras).split(',') : [];
  const display = {
    flyer,
    usage: !flyer || extras.includes('usage'),
    notes: !flyer || extras.includes('notes'),
    footer: !flyer || extras.includes('footer'),
  };
  const stage = flyer && template?.layout === 'stage-teal';
  if (portable && logo && !/^data:image\/png;base64,[a-z0-9+/]+=*$/i.test(logo.src)) {
    throw new Error('导出网页需要已核对的本机公司 Logo。');
  }
  const resolveUrl = portable ? portableImageResolver(skuDir) : imgUrlTransform || makeImgUrlResolver(skuDir, outDir);
  const imageSources = portable || sampleImages ? 'data:' : "'self' file:" + (logo || kitPhotos?.size || flyerPhotos?.size ? ' data:' : '');
  const imgUrl = (filename) => esc(resolveUrl(filename));

  const photoFor = sec => filename => {
    const photo = sec.image_fit !== 'template' && flyerPhotos?.get(filename);
    const src = `src="${portable ? esc(resolveUrl(filename,photo)) : imgUrl(filename)}"` + (photo?.repaired ? ' data-flyer-repair' : '');
    if (!imageFit || imageFit.mode === 'template' || sec.image_fit === 'template') return src;
    const fit = photo?.fit || fits?.get(filename);
    if (!fit) return src + ' data-product-fit="contain"';
    const style = `object-view-box:inset(${fit.inset});--photo-ratio:${fit.ratio};` +
      (fit.transparent ? '' : 'background-color:white;') +
      (fit.scale ? 'scale:' + fit.scale + ';' : '') +
      (fit.mask ? '--flyer-mask:url(' + fit.mask + ');' : '');
    return src + (fit.mask ? ' data-flyer-mask' : '') + ` data-product-fit="auto" style="${esc(style)}"`;
  };
  const logoIndex = logo ? sections.findIndex(sec =>
    !(sec.type === 'shop_card' && sec.card?.scene === 'white')) : -1;
  if (logo && logoIndex < 0 && !sections.every(sec=>sec.card?.kitLayout==='white' || sec.card?.visual?.layout==='white')) {
    throw new Error('没有可放置 Logo 的画面。请增加一张非白底画面，或取消本次 Logo。');
  }
  const names = composition?.category==='kit' ? kitNames(composition) : undefined;
  const bodySections = sections
    .map((sec, idx) => {
      const photo = photoFor(sec);
      switch (sec.type) {
        case 'shop_card':
          if (!composition) throw new Error('电商组图仅可用于已启用的电商方案。');
          if (sec.card.visual) return renderVisual(sec.card, {
            src:resolveUrl,escape:esc,square:main,id:sec.id,kitPhotos,
            logoHtml:idx===logoIndex ? renderBrand(logo) : '',
          });
          return renderShopCard(sec.card, {
            src: resolveUrl, productPhoto: photo, square: main, id: sec.id, kitPhotos, names,
            style: template?.layout || template?.id, brand: meta.brand, variants:spec.variants,
            logoHtml: idx === logoIndex ? renderBrand(logo) : '',
          });
        case 'hero': {
          const hero = display.usage ? sec : flyerHero(sec);
          if (stage) {
            const next = sections[idx + 1];
            const highlights = next?.type === 'highlights' ? next : null;
            return renderStageHero(hero, meta, photoFor, idx === logoIndex ? logo : null, highlights);
          }
          return renderHero(hero, meta, photo, idx === logoIndex ? logo : null);
        }
        case 'highlights':
          if (stage && sections[idx - 1]?.type === 'hero') return '';
          return renderHighlights(sec, idx, photo);
        case 'gallery_story':
          return renderGalleryStory(sec, idx, photo);
        case 'image_table':
          return renderImageTable(sec, idx, photo, tables?.get(sec) || resolveTableRows(sec, skuDir), display);
        case 'io_diagram':
          return renderIoDiagram(sec, idx, imgUrl);
        case 'acoustic_metrics':
          return renderAcousticMetrics(sec, idx);
        case 'spec_sheet':
          return renderSpecSheet(sec, idx, skuDir, display, stage);
        case 'notes_and_box':
          return renderNotesAndBox(sec, idx);
        default:
          throw new Error(`不支持的模块类型: "${sec.type}"`);
      }
    }).filter(Boolean);

  // Keep white-background photos clean even when reordered to the front.
  if (logoIndex >= 0 && !['hero', 'shop_card'].includes(sections[logoIndex].type)) {
    bodySections[logoIndex] = bodySections[logoIndex].replace(/<section\b[^>]*>/, start => start + renderBrand(logo));
  }

  // Variant data belongs to the product, independent of template ordering.
  // When no other technical rows exist it is itself the final shop sheet.
  const compare = !main && spec.variants;
  if (compare) {
    const only = composition && !sections.at(-1)?.groups?.length;
    const section = '<section data-slice="' + (only ? 'shop-specs' : 'variant-options') +
      '" data-spec-sheet="variants">' + variantMarkup(compare) + '</section>';
    if (only) bodySections.splice(-1,1,section);
    else bodySections.splice(1,0,section);
  }

  const footerText =
    meta.footer ||
    defaultFooter ||
    '* 产品外观、规格与使用要求以对应型号的铭牌和说明书为准。';

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  ${spec.variants ? `<meta name="variant-count" content="${spec.variants.rows.length}" />` : ''}
  ${composition ? `<meta name="shop-target" content="${composition.target}" data-main-size="${composition.size}" data-category="${composition.category}" />` : ''}
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${imageSources}; style-src 'unsafe-inline'; base-uri 'none'" />
  <meta name="viewport" content="width=${effectiveWidth}, initial-scale=1.0" />
  <title>${esc(names ? kitCopy(meta.title || '',names) || '套装详情' : meta.title || meta.model || '产品详情彩页')}</title>
  <style>
    :root { --page-width: ${effectiveWidth}px; }
    ${themeCss}
    ${baseCss}
    ${logo ? logoCss : ''}
    ${compare ? variantPageCss : ''}
    ${templateCss}
    ${imageFit && imageFit.mode !== 'template' ? fitCss : ''}
    ${composition ? shopCss + (main ? '' : shopSpecCss) : ''}
    ${composition && sections.some(s=>s.card?.visual) ? visualCss(sections) : ''}
    ${compare ? variantCss : ''}
  </style>
</head>
<body data-template="${esc(template?.id || 'default')}" data-theme="${esc(themeName)}">
  <main class="pdp-canvas">
    ${bodySections.join('\n')}
    ${display.footer && !composition ? `<footer class="pdp-footer">${nl2br(footerText)}</footer>` : ''}
  </main>
</body>
</html>
`;
}
