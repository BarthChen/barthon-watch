#!/usr/bin/env node
/**
 * BarthON SEO 靜態頁產生器
 * ------------------------------------------------------------
 * 從 Firestore REST API（公開讀取、named database `barthon`）
 * 拉出已上架腕錶，產生：
 *   - public/watches/<slug>/index.html
 *   - public/sitemap.xml
 *   - public/thumbs/*.webp（列表用輕量縮圖）
 *   - 注入 public/index.html 的 slug map / ItemList / 靜態連結 / thumb map
 *
 * 零 npm 依賴；Node 18+ 的原生 fetch + 系統 ffmpeg。CI 部署前執行。
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { generateThumbMap } from './lib-thumbs.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const PUBLIC = path.join(ROOT, 'public');
const WATCHES_DIR = path.join(PUBLIC, 'watches');
const THUMBS_DIR = path.join(PUBLIC, 'thumbs');
const SITE = 'https://barthon-watch.web.app';
const PROJECT = 'barthon-watch';
const DATABASE = 'barthon';
const FB_PAGE = 'https://www.facebook.com/profile.php?id=61590091392593';
const IG_PAGE = 'https://www.instagram.com/barthonwatch';

const MARKERS = {
  slugMap: ['<!-- SEO_SLUG_MAP_START -->', '<!-- SEO_SLUG_MAP_END -->'],
  thumbMap: ['<!-- SEO_THUMB_MAP_START -->', '<!-- SEO_THUMB_MAP_END -->'],
  itemList: ['<!-- SEO_ITEMLIST_START -->', '<!-- SEO_ITEMLIST_END -->'],
  watchLinks: ['<!-- SEO_WATCH_LINKS_START -->', '<!-- SEO_WATCH_LINKS_END -->'],
};

/** @type {Record<string, string>} */
let THUMB_MAP = {};

/** @param {string} [url] */
function thumbOf(url) {
  if (!url) return '';
  return THUMB_MAP[url] || url;
}

// ---------------------------------------------------------------------------
// Firestore REST helpers
// ---------------------------------------------------------------------------

/** @param {any} value */
function decodeValue(value) {
  if (value == null) return null;
  if ('stringValue' in value) return value.stringValue;
  if ('integerValue' in value) return Number(value.integerValue);
  if ('doubleValue' in value) return value.doubleValue;
  if ('booleanValue' in value) return value.booleanValue;
  if ('nullValue' in value) return null;
  if ('timestampValue' in value) return value.timestampValue;
  if ('arrayValue' in value) {
    return (value.arrayValue.values || []).map(decodeValue);
  }
  if ('mapValue' in value) {
    const out = {};
    for (const [k, v] of Object.entries(value.mapValue.fields || {})) {
      out[k] = decodeValue(v);
    }
    return out;
  }
  return null;
}

/** @param {any} doc */
function decodeDoc(doc) {
  const fields = doc.fields || {};
  /** @type {Record<string, any>} */
  const data = {};
  for (const [k, v] of Object.entries(fields)) data[k] = decodeValue(v);
  data.id = data.id || doc.name.split('/').pop();
  data._updateTime = doc.updateTime || null;
  data._createTime = doc.createTime || null;
  return data;
}

async function fetchAllWatches() {
  const base =
    `https://firestore.googleapis.com/v1/projects/${PROJECT}` +
    `/databases/${DATABASE}/documents/watches`;
  /** @type {any[]} */
  const docs = [];
  let pageToken = '';
  do {
    const url = new URL(base);
    url.searchParams.set('pageSize', '100');
    if (pageToken) url.searchParams.set('pageToken', pageToken);
    const res = await fetch(url);
    if (!res.ok) {
      throw new Error(`Firestore REST ${res.status}: ${await res.text()}`);
    }
    const body = await res.json();
    for (const doc of body.documents || []) docs.push(decodeDoc(doc));
    pageToken = body.nextPageToken || '';
  } while (pageToken);
  return docs;
}

// ---------------------------------------------------------------------------
// Slug / helpers
// ---------------------------------------------------------------------------

/** @param {string} text */
function slugify(text) {
  return String(text || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^\x00-\x7f]+/g, ' ') // 去掉中文等非 ASCII
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
}

/**
 * 決定論、URL-safe、碰撞安全的 slug。
 * 優先 brand + name + ref 的拉丁片段；不足時用 id 補強。
 * 會去掉重複 token（避免 name 已含 ref 時變成 …-336934-336934）。
 * @param {any} watch
 * @param {Set<string>} used
 */
function buildSlug(watch, used) {
  const brand = slugify(watch.brand);
  const name = slugify(watch.name);
  const ref = slugify(watch.ref);
  /** @type {string[]} */
  const tokens = [];
  for (const part of [brand, name, ref]) {
    if (!part) continue;
    for (const tok of part.split('-')) {
      if (!tok) continue;
      if (tokens.includes(tok)) continue;
      tokens.push(tok);
    }
  }
  let base = tokens.join('-') || slugify(watch.id) || 'watch';
  // 過長截斷，保留可讀性
  if (base.length > 80) base = base.slice(0, 80).replace(/-$/, '');
  let slug = base;
  if (!slug || used.has(slug)) {
    const idTail = String(watch.id || '').replace(/^w+/i, '') || String(Date.now());
    slug = `${base || 'watch'}-${idTail}`.replace(/-+/g, '-');
  }
  // 極端情況仍碰撞
  let n = 2;
  while (used.has(slug)) {
    slug = `${base}-${n++}`;
  }
  used.add(slug);
  return slug;
}

/** @param {any} watch */
function normalizeSaleState(watch) {
  if (watch.saleState === 'sale' || watch.saleState === 'reserved' || watch.saleState === 'sold') {
    return watch.saleState;
  }
  return watch.sold ? 'sold' : 'sale';
}

/** @param {string} saleState */
function availabilityUrl(saleState) {
  if (saleState === 'sold') return 'https://schema.org/SoldOut';
  if (saleState === 'reserved') return 'https://schema.org/LimitedAvailability';
  return 'https://schema.org/InStock';
}

/** @param {string} saleState */
function availabilityLabel(saleState) {
  if (saleState === 'sold') return '已售出';
  if (saleState === 'reserved') return '已收訂';
  return '現貨';
}

/**
 * 從價格字串抽出數字；非公開數字價回傳 null。
 * @param {any} price
 * @returns {number|null}
 */
function parsePriceNumber(price) {
  if (price == null || price === '') return null;
  const str = String(price).trim();
  // 「詢問」「洽詢」等非數字
  if (!/\d/.test(str)) return null;
  const digits = str.replace(/[^\d]/g, '');
  if (!digits) return null;
  const n = parseInt(digits, 10);
  return Number.isFinite(n) && n > 0 ? n : null;
}

/** @param {any} price */
function formatPriceDisplay(price) {
  const n = parsePriceNumber(price);
  if (n == null) {
    const s = String(price || '').trim();
    return s || '價格請洽';
  }
  return 'NT$ ' + n.toLocaleString('en-US');
}

/** @param {string} s */
function escapeHtml(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** @param {any} v */
function escapeJson(v) {
  return JSON.stringify(v);
}

/** @param {string} source @param {string} start @param {string} end @param {string} inner */
function replaceBetween(source, start, end, inner) {
  const i = source.indexOf(start);
  const j = source.indexOf(end);
  if (i < 0 || j < 0 || j < i) {
    throw new Error(`找不到標記 ${start} … ${end}`);
  }
  return source.slice(0, i + start.length) + '\n' + inner + '\n' + source.slice(j);
}

// ---------------------------------------------------------------------------
// SEO copy builders
// ---------------------------------------------------------------------------

/**
 * brand + name + ref 顯示名稱；name 已含 ref 時不重複。
 * @param {any} w
 * @param {{ includeRef?: boolean }} [opts]
 */
function watchDisplayName(w, opts = {}) {
  const includeRef = opts.includeRef !== false;
  const brand = String(w.brand || '').trim();
  const name = String(w.name || '').trim();
  const ref = String(w.ref || '').trim();
  let model = name;
  if (includeRef && ref) {
    const already = name && name.toLowerCase().includes(ref.toLowerCase());
    if (!already) model = [name, ref].filter(Boolean).join(' ');
    else if (!name) model = ref;
  }
  return [brand, model].filter(Boolean).join(' ');
}

/** @param {any} w */
function pageTitle(w) {
  const sold = normalizeSaleState(w) === 'sold';
  const cond = w.condition ? String(w.condition) : '';
  const bits = [watchDisplayName(w), cond].filter(Boolean);
  const suffix = sold ? '已售出紀錄' : '台灣現貨實拍';
  return `${bits.join(' ')}｜BarthON 鐘錶 ${suffix}`;
}

/** @param {any} w */
function pageDescription(w) {
  const saleState = normalizeSaleState(w);
  const sold = saleState === 'sold';
  const cond = w.condition || '';
  const price = formatPriceDisplay(w.price);
  const avail = availabilityLabel(saleState);
  const parts = [
    `BarthON 鐘錶精選 ${watchDisplayName(w, { includeRef: false })}`.trim(),
    cond ? `${cond}` : '',
    `${avail}`,
    price && price !== '價格請洽' ? `售價 ${price}` : '',
    sold
      ? '台灣面交驗錶・已售出紀錄・正品保證'
      : '台灣面交驗錶・現貨實拍・正品保證',
  ].filter(Boolean);
  return parts.join('，');
}

/**
 * 已售出推薦：同品牌現貨優先，其次同類型，最多 4 支。
 * @param {any} watch
 * @param {any[]} all
 */
function recommendSimilar(watch, all) {
  const state = normalizeSaleState(watch);
  if (state !== 'sold') return [];
  const inStock = all.filter(
    (w) => w.id !== watch.id && normalizeSaleState(w) === 'sale'
  );
  const scored = inStock.map((w) => {
    let score = 0;
    if (w.brand && watch.brand && w.brand === watch.brand) score += 10;
    if (w.cat && watch.cat && w.cat === watch.cat) score += 5;
    if (w.condition && watch.condition && w.condition === watch.condition) score += 1;
    return { w, score };
  });
  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, 4).map((x) => x.w);
}

/** @param {any} w */
function buildJsonLd(w) {
  const saleState = normalizeSaleState(w);
  const images = Array.isArray(w.images) ? w.images.filter(Boolean) : [];
  const price = parsePriceNumber(w.price);
  const ref = String(w.ref || '').trim();

  /** @type {Record<string, any>} */
  const offer = {
    '@type': 'Offer',
    url: `${SITE}/watches/${w.slug}/`,
    priceCurrency: 'TWD',
    availability: availabilityUrl(saleState),
    itemCondition:
      w.condition === '全新'
        ? 'https://schema.org/NewCondition'
        : 'https://schema.org/UsedCondition',
  };
  if (price != null) offer.price = String(price);

  /** @type {Record<string, any>} */
  const product = {
    '@context': 'https://schema.org',
    '@type': 'Product',
    name: watchDisplayName(w),
    description: pageDescription(w),
    brand: { '@type': 'Brand', name: w.brand || 'BarthON' },
    image: images.length ? images : [`${SITE}/og-image.png`],
    url: `${SITE}/watches/${w.slug}/`,
    offers: offer,
  };
  if (ref) {
    product.sku = ref;
    product.mpn = ref;
  }
  return product;
}

// ---------------------------------------------------------------------------
// HTML templates
// ---------------------------------------------------------------------------

/** @param {any} w @param {any[]} similar */
function renderWatchPage(w, similar) {
  const saleState = normalizeSaleState(w);
  const title = pageTitle(w);
  const desc = pageDescription(w);
  const url = `${SITE}/watches/${w.slug}/`;
  const images = Array.isArray(w.images) ? w.images.filter(Boolean) : [];
  const primaryFull = images[0] || `${SITE}/og-image.png`;
  const primary = thumbOf(primaryFull) || primaryFull; // 頁面顯示用縮圖；og:image 仍用原圖
  const priceDisp = formatPriceDisplay(w.price);
  const priceNum = parsePriceNumber(w.price);
  const jsonLd = buildJsonLd(w);
  const set = w.set || {};
  const accParts = [];
  if (set.box) accParts.push('原廠盒');
  if (set.card) accParts.push('保證卡');
  if (set.manual) accParts.push('說明書');
  if (set.strap) accParts.push('多餘錶帶');
  const accText =
    (set.box && set.card && set.manual && set.strap
      ? '全套'
      : accParts.join('、')) ||
    w.accessories ||
    '';

  const specs = [
    ['型號 Ref.', w.ref],
    ['年份 Year', w.year],
    ['機芯 Movement', w.movement],
    ['錶徑 Size', w.size],
    ['材質 Case', w.material],
    ['防水 W.R.', w.water],
    ['類型 Type', w.cat],
    ['成色 Condition', w.condition],
    ['配件 Set', accText],
    ['保固 Warranty', w.warranty],
    ['來源 Origin', w.origin],
  ];

  const badges = [
    ...(Array.isArray(w.badges) ? w.badges : []),
    ...(w.badge ? [w.badge] : []),
  ].filter(Boolean);

  const thumbs = images
    .map((src, i) => {
      const t = thumbOf(src) || src;
      return `<button type="button" class="thumb${i === 0 ? ' is-active' : ''}" data-full="${escapeHtml(src)}" data-src="${escapeHtml(t)}" aria-label="照片 ${i + 1}"><img src="${escapeHtml(t)}" alt="${escapeHtml(w.brand)} ${escapeHtml(w.name)} 實拍 ${i + 1}" loading="lazy" decoding="async"></button>`;
    })
    .join('\n          ');

  const similarHtml =
    similar.length === 0
      ? ''
      : `
<section class="similar" aria-labelledby="similar-title">
  <div class="wrap">
    <div class="sec-head">
      <span class="eyebrow">You May Also Like</span>
      <h2 id="similar-title">目前可入手的相近錶款</h2>
      <p>這支已售出。以下為同品牌或同類型、目前仍在售的精選。</p>
    </div>
    <div class="similar-grid">
      ${similar
        .map((s) => {
          const img = (s.images && s.images[0]) || '';
          const t = img ? thumbOf(img) || img : '';
          return `<a class="scard" href="/watches/${escapeHtml(s.slug)}/">
        <div class="scard-media">${t ? `<img src="${escapeHtml(t)}" alt="${escapeHtml(s.brand)} ${escapeHtml(s.name)}" loading="lazy" onerror="this.onerror=null;this.src='${escapeHtml(img)}'">` : ''}</div>
        <div class="scard-body">
          <div class="scard-brand">${escapeHtml(s.brand)}</div>
          <div class="scard-name">${escapeHtml(s.name)}</div>
          <div class="scard-price">${escapeHtml(formatPriceDisplay(s.price))}</div>
        </div>
      </a>`;
        })
        .join('\n      ')}
    </div>
    <p class="similar-more"><a href="/#collection">瀏覽全部現貨 →</a></p>
  </div>
</section>`;

  const soldBanner =
    saleState === 'sold'
      ? `<div class="status-banner sold">此錶已售出 · Sold Out — 歡迎參考下方相近現貨，或<a href="/#contact">私訊預約調貨</a></div>`
      : saleState === 'reserved'
        ? `<div class="status-banner reserved">已收訂 · Reserved — 若訂單取消將重新開放，歡迎<a href="/#contact">私訊詢問</a></div>`
        : '';

  const inquireLabel =
    saleState === 'sold' ? '私訊預約同款／調貨' : '私訊詢問此錶';

  return `<!DOCTYPE html>
<html lang="zh-Hant-TW">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<meta name="theme-color" content="#070b10">
<link rel="icon" type="image/svg+xml" href="/assets/barthon-avatar.svg">
<title>${escapeHtml(title)}</title>
<meta name="description" content="${escapeHtml(desc)}">
<meta name="robots" content="index, follow">
<link rel="canonical" href="${escapeHtml(url)}">
<meta property="og:type" content="product">
<meta property="og:site_name" content="BarthON 鐘錶">
<meta property="og:title" content="${escapeHtml(title)}">
<meta property="og:description" content="${escapeHtml(desc)}">
<meta property="og:url" content="${escapeHtml(url)}">
<meta property="og:locale" content="zh_TW">
<meta property="og:image" content="${escapeHtml(primaryFull)}">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${escapeHtml(title)}">
<meta name="twitter:description" content="${escapeHtml(desc)}">
<meta name="twitter:image" content="${escapeHtml(primaryFull)}">
<script type="application/ld+json">
${JSON.stringify(jsonLd)}
</script>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Cormorant+Garamond:ital,wght@0,400;0,500;0,600;0,700;1,400&family=Noto+Sans+TC:wght@300;400;500;700&family=Noto+Serif+TC:wght@400;500;600;700&display=swap" rel="stylesheet">
<script defer src="https://unpkg.com/lucide@0.460.0/dist/umd/lucide.min.js" onload="window.lucide&&lucide.createIcons()"></script>
<script type="module">
  import { initGA4 } from '/ga4.js';
  initGA4();
</script>
<style>
  :root{
    --night:#070b10;--ivory:#f4f1ea;--bg:var(--night);--bg-2:#0a1017;
    --panel:#0d141c;--panel-2:#111a24;--line:rgba(244,241,234,.09);
    --line-strong:rgba(244,241,234,.22);--gold:#c8a667;--gold-bright:#dfc38c;
    --gold-dim:rgba(200,166,103,.38);--ink:var(--ivory);
    --ink-soft:rgba(244,241,234,.84);--muted:rgba(244,241,234,.6);
    --muted-2:rgba(244,241,234,.44);
    --serif-tc:"Noto Serif TC",serif;--serif-en:"Cormorant Garamond","Noto Serif TC",serif;
    --sans-tc:"Noto Sans TC",sans-serif;
  }
  *{box-sizing:border-box;margin:0;padding:0}
  html{scroll-behavior:smooth}
  body{background:var(--bg);color:var(--ink);font-family:var(--sans-tc);font-weight:300;line-height:1.7;-webkit-font-smoothing:antialiased}
  ::selection{background:var(--gold);color:var(--night)}
  a{color:inherit;text-decoration:none}
  img{display:block;max-width:100%}
  .wrap{max-width:1180px;margin:0 auto;padding:0 40px}
  .eyebrow{display:flex;align-items:center;gap:14px;font-size:12px;letter-spacing:.3em;text-transform:uppercase;color:var(--gold);font-weight:400}
  .eyebrow::before{content:"";width:28px;height:1px;background:rgba(244,241,234,.5);flex:none}
  .btn{display:inline-flex;align-items:center;gap:9px;font-family:var(--sans-tc);font-size:14px;font-weight:500;letter-spacing:.12em;padding:15px 30px;border-radius:999px;cursor:pointer;border:1px solid transparent;transition:all .35s cubic-bezier(.22,.61,.36,1);white-space:nowrap}
  .btn i{width:16px;height:16px}
  .btn-gold{background:var(--ivory);color:var(--night);border-color:var(--ivory)}
  .btn-gold:hover{background:var(--gold);border-color:var(--gold);transform:translateY(-2px)}
  .btn-ghost{background:transparent;color:var(--ivory);border-color:rgba(244,241,234,.5)}
  .btn-ghost:hover{border-color:var(--gold);color:var(--gold);transform:translateY(-2px)}
  .topbar{background:var(--night);border-bottom:1px solid rgba(244,241,234,.08);font-size:12px;letter-spacing:.12em;color:rgba(244,241,234,.62);text-align:center;padding:9px 16px}
  .topbar b{color:var(--gold);font-weight:500}
  header.nav{position:sticky;top:0;z-index:50;background:rgba(7,11,16,.84);backdrop-filter:blur(14px);border-bottom:1px solid var(--line)}
  .nav-inner{display:flex;align-items:center;justify-content:space-between;height:78px}
  .brand{display:flex;align-items:baseline;gap:10px}
  .brand .mark{font-family:var(--serif-en);font-weight:600;font-size:27px;letter-spacing:.06em;color:var(--ink)}
  .brand .mark em{color:var(--gold);font-style:normal}
  .brand .sub{font-size:11px;letter-spacing:.42em;color:var(--muted);font-weight:400;text-transform:uppercase}
  .nav-links{display:flex;gap:28px;align-items:center}
  .nav-links a{font-size:14px;letter-spacing:.06em;color:var(--ink-soft)}
  .nav-links a:hover{color:var(--gold-bright)}
  .crumb{padding:28px 0 8px;font-size:13px;color:var(--muted);letter-spacing:.04em}
  .crumb a{color:var(--gold);border-bottom:1px solid transparent}
  .crumb a:hover{border-bottom-color:var(--gold)}
  .crumb span{margin:0 8px;opacity:.5}
  .product{padding:12px 0 72px}
  .product-grid{display:grid;grid-template-columns:1.05fr .95fr;gap:48px;align-items:start}
  .gallery{position:sticky;top:100px}
  .g-main{position:relative;border:1px solid var(--line-strong);background:var(--panel);aspect-ratio:1/1;overflow:hidden}
  .g-main img{width:100%;height:100%;object-fit:cover}
  .g-main .sold-mask,.g-main .reserved-mask{position:absolute;inset:0;display:grid;place-items:center;background:rgba(7,11,16,.42)}
  .sold-stamp,.reserved-stamp{font-family:var(--serif-en);font-size:28px;letter-spacing:.18em;text-transform:uppercase;border:2px solid;padding:10px 22px;transform:rotate(-8deg);background:rgba(7,11,16,.55)}
  .sold-stamp{color:#e0664d;border-color:#e0664d}
  .reserved-stamp{color:#e3c98c;border-color:#e3c98c}
  .g-thumbs{display:grid;grid-template-columns:repeat(auto-fill,minmax(72px,1fr));gap:10px;margin-top:12px}
  .thumb{border:1px solid var(--line);background:var(--panel);padding:0;cursor:pointer;aspect-ratio:1;overflow:hidden;opacity:.72;transition:opacity .2s,border-color .2s}
  .thumb.is-active,.thumb:hover{opacity:1;border-color:var(--gold)}
  .thumb img{width:100%;height:100%;object-fit:cover}
  .info .brand-line{font-size:13px;letter-spacing:.22em;text-transform:uppercase;color:var(--gold);margin-bottom:10px}
  .info h1{font-family:var(--serif-tc);font-weight:600;font-size:clamp(26px,3.2vw,36px);line-height:1.25;margin-bottom:14px}
  .price{font-family:var(--serif-en);font-size:32px;color:var(--gold-bright);margin-bottom:16px}
  .badges{display:flex;gap:8px;flex-wrap:wrap;margin-bottom:20px}
  .badge{font-size:11.5px;letter-spacing:.08em;color:var(--gold-bright);border:1px solid var(--gold-dim);padding:5px 11px}
  .badge.sold{border-color:rgba(224,102,77,.5);color:#e0664d}
  .badge.reserved{border-color:rgba(200,166,103,.6);color:#e3c98c}
  .desc{font-size:15px;color:var(--ink-soft);white-space:pre-line;margin-bottom:26px}
  .specs{display:grid;grid-template-columns:1fr 1fr;gap:0;border-top:1px solid var(--line);margin-bottom:28px}
  .specs .row{display:flex;flex-direction:column;gap:3px;padding:14px 0;border-bottom:1px solid var(--line)}
  .specs .row:nth-child(odd){padding-right:18px}
  .specs dt{font-size:11px;letter-spacing:.14em;text-transform:uppercase;color:var(--muted)}
  .specs dd{font-size:14.5px;color:var(--ink);font-weight:400}
  .cta{display:flex;gap:12px;flex-wrap:wrap;margin-bottom:18px}
  .status-banner{margin:18px 0 8px;padding:14px 18px;border:1px solid var(--line-strong);background:var(--panel-2);font-size:14px;color:var(--ink-soft)}
  .status-banner.sold{border-color:rgba(224,102,77,.35)}
  .status-banner a{color:var(--gold);border-bottom:1px solid var(--gold-dim)}
  .share{display:flex;align-items:center;gap:9px;flex-wrap:wrap;margin-top:8px}
  .share-label{font-size:11px;letter-spacing:.18em;text-transform:uppercase;color:var(--muted)}
  .share-btn{display:inline-flex;align-items:center;gap:6px;padding:8px 13px;border:1px solid var(--gold-dim);border-radius:999px;background:transparent;color:var(--gold-bright);font-size:12.5px;cursor:pointer}
  .share-btn:hover{background:rgba(200,166,103,.08)}
  .similar{padding:64px 0 80px;border-top:1px solid var(--line);background:linear-gradient(180deg,var(--bg-2),var(--bg))}
  .sec-head{margin-bottom:28px}
  .sec-head h2{font-family:var(--serif-tc);font-size:28px;margin:12px 0 8px}
  .sec-head p{color:var(--muted);font-size:14.5px}
  .similar-grid{display:grid;grid-template-columns:repeat(4,1fr);gap:18px}
  .scard{border:1px solid var(--line);background:var(--panel);transition:border-color .25s,transform .25s}
  .scard:hover{border-color:var(--gold-dim);transform:translateY(-3px)}
  .scard-media{aspect-ratio:1;background:var(--panel-2);overflow:hidden}
  .scard-media img{width:100%;height:100%;object-fit:cover}
  .scard-body{padding:14px 14px 16px}
  .scard-brand{font-size:11px;letter-spacing:.16em;text-transform:uppercase;color:var(--gold);margin-bottom:4px}
  .scard-name{font-family:var(--serif-tc);font-size:15px;line-height:1.35;margin-bottom:8px}
  .scard-price{font-family:var(--serif-en);color:var(--gold-bright);font-size:16px}
  .similar-more{margin-top:22px}
  .similar-more a{color:var(--gold);letter-spacing:.06em}
  .contact-row{display:flex;flex-wrap:wrap;gap:10px;margin-top:14px}
  .contact-row a{font-size:12px;letter-spacing:.06em;padding:8px 12px;border:1px solid var(--line-strong);border-radius:999px;color:var(--ink-soft)}
  .contact-row a:hover{border-color:var(--gold);color:var(--gold-bright)}
  .g-main{cursor:zoom-in}
  .lightbox{position:fixed;inset:0;z-index:120;display:none;align-items:center;justify-content:center;background:rgba(3,5,8,.95)}
  .lightbox.open{display:flex}
  .lb-img{max-width:92vw;max-height:88vh;object-fit:contain}
  .lb-btn{position:absolute;width:48px;height:48px;display:grid;place-items:center;background:rgba(7,11,16,.72);border:1px solid var(--line-strong);border-radius:50%;color:var(--ink);cursor:pointer}
  .lb-close{top:20px;right:20px}.lb-prev{left:24px;top:50%;transform:translateY(-50%)}.lb-next{right:24px;top:50%;transform:translateY(-50%)}
  .lb-count{position:absolute;bottom:24px;left:50%;transform:translateX(-50%);font-size:13px;color:var(--ink-soft);background:rgba(7,11,16,.72);padding:6px 14px;border-radius:20px}
  footer.site{border-top:1px solid var(--line);padding:40px 0 28px;color:var(--muted);font-size:13px}
  .foot-brand .mark{font-family:var(--serif-en);font-size:22px;color:var(--ink);margin-bottom:8px}
  .foot-brand .mark em{color:var(--gold);font-style:normal}
  .foot-bottom{display:flex;justify-content:space-between;gap:16px;flex-wrap:wrap;margin-top:28px;padding-top:18px;border-top:1px solid var(--line);font-size:12px}
  @media (max-width:900px){
    .product-grid{grid-template-columns:1fr;gap:28px}
    .gallery{position:static}
    .similar-grid{grid-template-columns:repeat(2,1fr)}
    .nav-links{display:none}
    .wrap{padding:0 20px}
  }
</style>
</head>
<body>
<div class="topbar">全館現貨實拍 ・ 台灣本島可<b>面交驗錶</b> ・ 海外進口・正品保證</div>
<header class="nav">
  <div class="wrap nav-inner">
    <a href="/" class="brand">
      <span class="mark">Barth<em>ON</em></span>
      <span class="sub">鐘錶 ・ Timepieces</span>
    </a>
    <nav class="nav-links">
      <a href="/#collection">精選腕錶</a>
      <a href="/#trust">購買保障</a>
      <a href="/#about">關於我們</a>
      <a href="/#contact">聯絡</a>
    </nav>
  </div>
</header>

<main>
  <div class="wrap crumb">
    <a href="/">BarthON 鐘錶</a><span>/</span>
    <a href="/#collection">精選腕錶</a><span>/</span>
    <span>${escapeHtml(w.brand || '')} ${escapeHtml(w.name || '')}</span>
  </div>

  ${soldBanner}

  <section class="product">
    <div class="wrap product-grid">
      <div class="gallery">
        <div class="g-main" id="gMain" title="點擊放大原圖">
          <img id="mainImg" src="${escapeHtml(primary)}" data-full="${escapeHtml(primaryFull)}" alt="${escapeHtml(w.brand)} ${escapeHtml(w.name)} 實拍" onerror="if(this.dataset.full&&this.src!==this.dataset.full){this.onerror=null;this.src=this.dataset.full}">
          ${
            saleState === 'sold'
              ? '<div class="sold-mask"><span class="sold-stamp">已售出</span></div>'
              : saleState === 'reserved'
                ? '<div class="reserved-mask"><span class="reserved-stamp">已收訂</span></div>'
                : ''
          }
        </div>
        ${images.length > 1 ? `<div class="g-thumbs">${thumbs}</div>` : ''}
      </div>
      <div class="info">
        <div class="brand-line">${escapeHtml(w.brand || '')}</div>
        <h1>${escapeHtml(w.name || '')}</h1>
        <div class="price">${escapeHtml(priceDisp)}</div>
        <div class="badges">
          ${saleState === 'sold' ? '<span class="badge sold">已售出</span>' : ''}
          ${saleState === 'reserved' ? '<span class="badge reserved">已收訂</span>' : ''}
          ${saleState === 'sale' ? '<span class="badge">現貨</span>' : ''}
          ${w.condition ? `<span class="badge">${escapeHtml(w.condition)}</span>` : ''}
          ${badges.map((b) => `<span class="badge">${escapeHtml(b)}</span>`).join('')}
          <span class="badge">正品保證</span>
          <span class="badge">台灣面交驗錶</span>
        </div>
        ${w.desc ? `<p class="desc">${escapeHtml(w.desc)}</p>` : ''}
        <dl class="specs">
          ${specs
            .map(
              ([k, v]) =>
                `<div class="row"><dt>${escapeHtml(k)}</dt><dd>${escapeHtml(v || '—')}</dd></div>`
            )
            .join('\n          ')}
        </dl>
        <div class="cta">
          <a class="btn btn-gold" href="/#contact" id="inquireBtn"><i data-lucide="message-square"></i>${inquireLabel}</a>
          <a class="btn btn-ghost" href="/#collection"><i data-lucide="arrow-left"></i>返回精選</a>
        </div>
        <div class="contact-row">
          <a href="${escapeHtml(FB_PAGE)}" data-link="messenger" target="_blank" rel="noopener">Messenger</a>
          <a href="${escapeHtml(FB_PAGE)}" data-link="fb-marketplace" target="_blank" rel="noopener">FB Marketplace</a>
          <a href="${escapeHtml(IG_PAGE)}" data-link="instagram" target="_blank" rel="noopener">Instagram</a>
          <a href="https://line.me/R/ti/p/~barthchen" data-link="line" target="_blank" rel="noopener">LINE</a>
          <a href="tel:0930869399" data-link="phone">電話</a>
        </div>
        <div class="share">
          <span class="share-label">分享</span>
          <a class="share-btn" data-share="fb" href="https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(url)}" target="_blank" rel="noopener">FB</a>
          <a class="share-btn" data-share="line" href="https://social-plugin.line.me/lineit/share?url=${encodeURIComponent(url)}&text=${encodeURIComponent(title)}" target="_blank" rel="noopener">LINE</a>
          <button class="share-btn" type="button" data-share="copy" id="copyLink">複製連結</button>
        </div>
      </div>
    </div>
  </section>

  ${similarHtml}
</main>

<div class="lightbox" id="lightbox" aria-hidden="true">
  <button class="lb-btn lb-close" id="lbClose" type="button" aria-label="關閉">×</button>
  <button class="lb-btn lb-prev" id="lbPrev" type="button" aria-label="上一張">‹</button>
  <img class="lb-img" id="lbImg" alt="">
  <button class="lb-btn lb-next" id="lbNext" type="button" aria-label="下一張">›</button>
  <div class="lb-count" id="lbCount"></div>
</div>

<footer class="site">
  <div class="wrap">
    <div class="foot-brand">
      <div class="mark">Barth<em>ON</em> 鐘錶</div>
      <p>一個愛錶的人，分享自己的收藏。正品保證，現貨實拍，台灣本島可面交驗錶。</p>
    </div>
    <div class="foot-bottom">
      <span>© <span id="yr"></span> BarthON 鐘錶 ・ Imported Timepieces</span>
      <span>商品以實物為準・價格可議</span>
    </div>
  </div>
</footer>

<script type="module">
  import { firebaseConfig } from '/firebase-config.js';
  import { initializeApp } from 'https://www.gstatic.com/firebasejs/11.9.0/firebase-app.js';
  import * as fs from 'https://www.gstatic.com/firebasejs/11.9.0/firebase-firestore.js';
  import { Analytics } from '/analytics.js';

  const WATCH_ID = ${escapeJson(w.id)};
  const WATCH_BRAND = ${escapeJson(w.brand || '')};
  const WATCH_NAME = ${escapeJson(w.name || '')};
  const WATCH_REF = ${escapeJson(String(w.ref || '').trim())};
  const SALE_STATE = ${escapeJson(saleState)};
  const PRICE_NUM = ${escapeJson(priceNum)};
  const GALLERY = ${escapeJson(images)};
  const ITEM_NAME = ${escapeJson([w.brand, w.name].filter(Boolean).join(' '))};
  const INQUIRE = ${escapeJson(`${w.brand || ''} ${w.name || ''}`.trim())};

  window.__ga4ActiveItem = { item_id: WATCH_ID, item_name: ITEM_NAME };

  if (window.__ga4 && window.__ga4.trackViewItem) {
    window.__ga4.trackViewItem({
      item_id: WATCH_ID,
      item_name: ITEM_NAME,
      item_brand: WATCH_BRAND,
      item_variant: WATCH_REF || undefined,
      price: PRICE_NUM,
      sale_state: SALE_STATE
    });
  }

  try {
    const app = initializeApp(firebaseConfig);
    const db = fs.getFirestore(app, 'barthon');
    const analytics = new Analytics(db, fs);
    window.__analytics = analytics;
    analytics.trackPageView(location.pathname);
    analytics.trackProductView(WATCH_ID, WATCH_BRAND, WATCH_NAME);
    window.addEventListener('beforeunload', () => analytics.flush());
  } catch (e) {
    console.warn('analytics init failed', e);
  }

  // 縮圖列：切換主圖顯示（仍用輕量圖）；點主圖開 lightbox 用原圖
  document.querySelectorAll('.thumb').forEach((btn) => {
    btn.addEventListener('click', () => {
      const src = btn.getAttribute('data-src');
      const full = btn.getAttribute('data-full');
      const main = document.getElementById('mainImg');
      if (main && src) { main.src = src; if (full) main.dataset.full = full; }
      document.querySelectorAll('.thumb').forEach((b) => b.classList.remove('is-active'));
      btn.classList.add('is-active');
    });
  });

  // lightbox：永遠載入原圖
  const lightbox = document.getElementById('lightbox');
  const lbImg = document.getElementById('lbImg');
  const lbCount = document.getElementById('lbCount');
  let lbIdx = 0;
  function lbShow() {
    lbImg.src = GALLERY[lbIdx] || '';
    lbCount.textContent = (lbIdx + 1) + ' / ' + GALLERY.length;
  }
  function openLightbox(idx) {
    if (!GALLERY.length) return;
    lbIdx = idx || 0;
    const multi = GALLERY.length > 1;
    document.getElementById('lbPrev').style.display = multi ? 'grid' : 'none';
    document.getElementById('lbNext').style.display = multi ? 'grid' : 'none';
    lbCount.style.display = multi ? 'block' : 'none';
    lbShow();
    lightbox.classList.add('open');
    lightbox.setAttribute('aria-hidden', 'false');
    if (window.__ga4 && window.__ga4.trackImageView) {
      window.__ga4.trackImageView({ item_id: WATCH_ID, item_name: ITEM_NAME });
    }
  }
  document.getElementById('gMain').addEventListener('click', () => {
    const full = document.getElementById('mainImg').dataset.full;
    const idx = Math.max(0, GALLERY.indexOf(full));
    openLightbox(idx);
  });
  document.getElementById('lbClose').onclick = () => {
    lightbox.classList.remove('open');
    lightbox.setAttribute('aria-hidden', 'true');
  };
  document.getElementById('lbPrev').onclick = (e) => { e.stopPropagation(); lbIdx = (lbIdx - 1 + GALLERY.length) % GALLERY.length; lbShow(); };
  document.getElementById('lbNext').onclick = (e) => { e.stopPropagation(); lbIdx = (lbIdx + 1) % GALLERY.length; lbShow(); };
  lightbox.addEventListener('click', (e) => { if (e.target === lightbox) document.getElementById('lbClose').click(); });

  // share
  const shareMethod = { fb: 'facebook', line: 'line', copy: 'copy_link' };
  document.querySelectorAll('[data-share]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const kind = btn.getAttribute('data-share');
      if (window.__ga4 && window.__ga4.trackShare) {
        window.__ga4.trackShare({ method: shareMethod[kind] || kind, item_id: WATCH_ID });
      }
      if (kind === 'copy') {
        try { await navigator.clipboard.writeText(location.href); btn.textContent = '已複製'; }
        catch (_) { btn.textContent = '請手動複製'; }
        setTimeout(() => { btn.textContent = '複製連結'; }, 1800);
      }
    });
  });

  // contact_click
  const contactMethodMap = {
    'fb-marketplace': 'fb_marketplace',
    messenger: 'messenger',
    line: 'line',
    instagram: 'instagram',
    phone: 'phone'
  };
  document.querySelectorAll('[data-link]').forEach((a) => {
    a.addEventListener('click', () => {
      const method = contactMethodMap[a.getAttribute('data-link')];
      if (method && window.__ga4 && window.__ga4.trackContactClick) {
        window.__ga4.trackContactClick({ method, item_id: WATCH_ID, item_name: ITEM_NAME });
      }
    });
  });

  const inq = document.getElementById('inquireBtn');
  if (inq) {
    inq.addEventListener('click', () => {
      try { sessionStorage.setItem('barthon_inquire_watch', INQUIRE); } catch (_) {}
    });
  }

  document.getElementById('yr').textContent = new Date().getFullYear();
  if (window.lucide) lucide.createIcons();
</script>
</body>
</html>
`;
}

/** @param {any[]} watches */
function renderSitemap(watches) {
  const today = new Date().toISOString().slice(0, 10);
  const urls = [
    {
      loc: `${SITE}/`,
      lastmod: today,
      changefreq: 'daily',
      priority: '1.0',
    },
    ...watches.map((w) => ({
      loc: `${SITE}/watches/${w.slug}/`,
      lastmod: (w._updateTime || today).slice(0, 10),
      changefreq: 'weekly',
      priority: normalizeSaleState(w) === 'sale' ? '0.9' : '0.6',
    })),
  ];
  const body = urls
    .map(
      (u) => `  <url>
    <loc>${u.loc}</loc>
    <lastmod>${u.lastmod}</lastmod>
    <changefreq>${u.changefreq}</changefreq>
    <priority>${u.priority}</priority>
  </url>`
    )
    .join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${body}
</urlset>
`;
}

/** @param {any[]} watches */
function renderItemListJsonLd(watches) {
  const elements = watches.map((w, i) => ({
    '@type': 'ListItem',
    position: i + 1,
    url: `${SITE}/watches/${w.slug}/`,
    name: watchDisplayName(w),
  }));
  return {
    '@context': 'https://schema.org',
    '@type': 'ItemList',
    name: 'BarthON 鐘錶精選腕錶',
    itemListElement: elements,
  };
}

/** @param {any[]} watches */
function renderWatchLinksHtml(watches) {
  const links = watches
    .map(
      (w) =>
        `  <li><a href="/watches/${escapeHtml(w.slug)}/">${escapeHtml(watchDisplayName(w))}（${escapeHtml(availabilityLabel(normalizeSaleState(w)))}）</a></li>`
    )
    .join('\n');
  return `<nav class="seo-watch-index" aria-label="腕錶目錄（搜尋引擎）">
<ul>
${links}
</ul>
</nav>`;
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

async function main() {
  console.log('[seo] Fetching watches from Firestore REST…');
  const raw = await fetchAllWatches();
  const published = raw.filter((w) => w.status === 'published');
  console.log(`[seo] ${raw.length} docs, ${published.length} published`);

  const used = new Set();
  for (const w of published) {
    w.slug = buildSlug(w, used);
    w.saleState = normalizeSaleState(w);
  }

  // 穩定排序：在售 → 已收訂 → 已售；同組依 updateTime 新→舊
  const rank = (s) => (s === 'sale' ? 0 : s === 'reserved' ? 1 : 2);
  published.sort((a, b) => {
    const d = rank(a.saleState) - rank(b.saleState);
    if (d) return d;
    return String(b._updateTime || '').localeCompare(String(a._updateTime || ''));
  });

  // 輕量 WebP 縮圖（列表／推薦卡／靜態頁縮圖列）；lightbox / og:image 仍用原圖
  const allImageUrls = published.flatMap((w) =>
    Array.isArray(w.images) ? w.images.filter(Boolean) : []
  );
  // 也納入 Storage thumbs[]（若後台已上傳），仍以原圖 URL 為 map key
  console.log(`[seo] Generating WebP thumbs for ${new Set(allImageUrls).size} unique images…`);
  THUMB_MAP = await generateThumbMap(allImageUrls, THUMBS_DIR, {
    width: 800,
    quality: 82,
    concurrency: 4,
  });

  // 清掉舊靜態頁
  fs.mkdirSync(WATCHES_DIR, { recursive: true });
  for (const name of fs.readdirSync(WATCHES_DIR)) {
    const p = path.join(WATCHES_DIR, name);
    if (name === '.gitkeep') continue;
    const st = fs.statSync(p);
    if (st.isDirectory()) {
      fs.rmSync(p, { recursive: true, force: true });
    } else {
      fs.unlinkSync(p);
    }
  }

  for (const w of published) {
    const similar = recommendSimilar(w, published);
    const html = renderWatchPage(w, similar);
    const dir = path.join(WATCHES_DIR, w.slug);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'index.html'), html, 'utf8');
  }
  console.log(`[seo] Wrote ${published.length} watch pages → public/watches/`);

  const sitemap = renderSitemap(published);
  fs.writeFileSync(path.join(PUBLIC, 'sitemap.xml'), sitemap, 'utf8');
  console.log('[seo] Wrote public/sitemap.xml');

  // 注入 index.html
  const indexPath = path.join(PUBLIC, 'index.html');
  let indexHtml = fs.readFileSync(indexPath, 'utf8');

  /** @type {Record<string, string>} */
  const slugMap = {};
  for (const w of published) slugMap[w.id] = w.slug;

  const slugMapInner = `<script>window.__WATCH_SLUGS=${JSON.stringify(slugMap)};</script>`;
  const thumbMapInner = `<script>window.__THUMB_MAP=${JSON.stringify(THUMB_MAP)};</script>`;
  const itemListInner = `<script type="application/ld+json">\n${JSON.stringify(renderItemListJsonLd(published))}\n</script>`;
  const linksInner = renderWatchLinksHtml(published);

  indexHtml = replaceBetween(indexHtml, MARKERS.slugMap[0], MARKERS.slugMap[1], slugMapInner);
  indexHtml = replaceBetween(indexHtml, MARKERS.thumbMap[0], MARKERS.thumbMap[1], thumbMapInner);
  indexHtml = replaceBetween(indexHtml, MARKERS.itemList[0], MARKERS.itemList[1], itemListInner);
  indexHtml = replaceBetween(indexHtml, MARKERS.watchLinks[0], MARKERS.watchLinks[1], linksInner);

  fs.writeFileSync(indexPath, indexHtml, 'utf8');
  console.log('[seo] Injected slug map / thumb map / ItemList / watch links into index.html');

  // 摘要
  const emptyRef = published.filter((w) => !String(w.ref || '').trim()).length;
  const sold = published.filter((w) => w.saleState === 'sold').length;
  const sale = published.filter((w) => w.saleState === 'sale').length;
  console.log(`[seo] Done. sale=${sale} reserved=${published.length - sale - sold} sold=${sold} emptyRef=${emptyRef}`);
  console.log('[seo] Sample slugs:');
  for (const w of published.slice(0, 5)) {
    console.log(`  /watches/${w.slug}/  ← ${w.id}`);
  }
}

main().catch((err) => {
  console.error('[seo] FAILED', err);
  process.exit(1);
});
