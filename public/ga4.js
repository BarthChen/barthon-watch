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

// 給 index.html 內聯腳本呼叫（非 module）
if (typeof window !== 'undefined') {
  window.__ga4 = {
    init: initGA4,
    trackPageView,
    isExcludedPath,
    currentPagePath,
    MEASUREMENT_ID
  };
}
