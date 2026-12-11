// BarthON Google Analytics 4 (gtag.js)
// 僅供前台公開頁使用。/console（與 /admin）一律不送任何 hit。
// 與 public/analytics.js（Firestore）完全獨立，互不取代。

const MEASUREMENT_ID = 'G-KY4QDSVR3V';

/** @param {string} [pathname] */
export function isExcludedPath(pathname = location.pathname) {
  // cleanUrls：/console；直接檔名：/console.html；子路徑：/console/...
  const p = String(pathname || '/').replace(/\/+$/, '') || '/';
  const base = p.toLowerCase();
  return base === '/console' || base === '/console.html' || base.startsWith('/console/')
    || base === '/admin' || base === '/admin.html' || base.startsWith('/admin/');
}

/** 目前 location 對應的 page_path（含 hash，供腕錶深連結） */
export function currentPagePath() {
  return location.pathname + location.search + location.hash;
}

/**
 * @param {string} name
 * @param {Record<string, any>} [params]
 */
function sendEvent(name, params) {
  if (isExcludedPath()) return;
  if (typeof window.gtag !== 'function') return;
  /** @type {Record<string, any>} */
  const payload = {};
  if (params) {
    for (const [k, v] of Object.entries(params)) {
      if (v === undefined || v === null || v === '') continue;
      payload[k] = v;
    }
  }
  window.gtag('event', name, payload);
}

/**
 * 初始化 gtag；排除路徑直接 no-op。
 * send_page_view: false，由 trackPageView 統一送，避免初始載入與 hash 詳情雙計。
 * @returns {boolean} 是否已啟用
 */
export function initGA4() {
  if (isExcludedPath()) return false;
  if (window.__ga4Initialized) return true;

  window.dataLayer = window.dataLayer || [];
  // gtag 必須用 arguments，不能改成 rest 參數
  window.gtag = window.gtag || function gtag(){ window.dataLayer.push(arguments); };

  window.gtag('js', new Date());
  // 關閉自動 page_view，改由 trackPageView 統一送出（避免初始載入與 hash 詳情雙計）
  window.gtag('config', MEASUREMENT_ID, { send_page_view: false });

  const script = document.createElement('script');
  script.async = true;
  script.src = 'https://www.googletagmanager.com/gtag/js?id=' + encodeURIComponent(MEASUREMENT_ID);
  document.head.appendChild(script);

  window.__ga4Initialized = true;
  window.__ga4LastPath = null;

  // 初始 page_view（含落地 hash，例如 /#w123）
  trackPageView();
  return true;
}

/**
 * 送出 page_view。相同 path 連續重複會略過，避免初始載入 + openFromHash 雙計。
 * @param {string} [path]
 */
export function trackPageView(path) {
  if (isExcludedPath()) return;
  if (typeof window.gtag !== 'function') return;

  const pagePath = path != null ? String(path) : currentPagePath();
  if (pagePath === window.__ga4LastPath) return;
  window.__ga4LastPath = pagePath;

  const pageLocation = location.origin + pagePath;
  window.gtag('event', 'page_view', {
    page_path: pagePath,
    page_location: pageLocation,
    page_title: document.title
  });
}

/**
 * 開啟腕錶詳情／落地靜態腕錶頁。
 * @param {{ item_id: string, item_name: string, item_brand?: string, item_variant?: string, price?: number|null, sale_state?: string }} item
 */
export function trackViewItem(item) {
  if (!item || !item.item_id) return;
  /** @type {Record<string, any>} */
  const params = {
    currency: 'TWD',
    item_id: item.item_id,
    item_name: item.item_name,
    item_brand: item.item_brand,
    sale_state: item.sale_state,
    items: [{
      item_id: item.item_id,
      item_name: item.item_name,
      item_brand: item.item_brand,
      item_variant: item.item_variant || undefined,
      price: item.price != null ? item.price : undefined,
      quantity: 1
    }]
  };
  if (item.item_variant) params.item_variant = item.item_variant;
  if (item.price != null && Number.isFinite(item.price)) params.price = item.price;
  sendEvent('view_item', params);
}

/**
 * 聯絡按鈕點擊（LINE / Messenger / FB Marketplace / IG / 電話）。
 * @param {{ method: string, item_id?: string, item_name?: string }} p
 */
export function trackContactClick(p) {
  if (!p || !p.method) return;
  sendEvent('contact_click', {
    method: p.method,
    item_id: p.item_id,
    item_name: p.item_name
  });
}

/**
 * 詢問表單成功寫入 Firestore 後。
 * item_name 為空／未指定時省略該參數。
 * @param {{ item_name?: string }} [p]
 */
export function trackGenerateLead(p) {
  const itemName = p && typeof p.item_name === 'string' ? p.item_name.trim() : '';
  sendEvent('generate_lead', itemName ? { item_name: itemName } : {});
}

/**
 * 開啟燈箱放大檢視腕錶照片。
 * @param {{ item_id?: string, item_name?: string }} p
 */
export function trackImageView(p) {
  sendEvent('image_view', {
    item_id: p && p.item_id,
    item_name: p && p.item_name
  });
}

/**
 * 分享（FB / LINE / IG 複製 / 複製連結）。
 * @param {{ method: string, item_id?: string }} p
 */
export function trackShare(p) {
  if (!p || !p.method) return;
  sendEvent('share', {
    method: p.method,
    item_id: p.item_id,
    content_type: 'product'
  });
}

// 給 index.html / 靜態頁內聯腳本呼叫（非 module）
if (typeof window !== 'undefined') {
  window.__ga4 = {
    init: initGA4,
    trackPageView,
    trackViewItem,
    trackContactClick,
    trackGenerateLead,
    trackImageView,
    trackShare,
    isExcludedPath,
    currentPagePath,
    MEASUREMENT_ID
  };
}
