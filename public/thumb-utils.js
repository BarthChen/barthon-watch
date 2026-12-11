// BarthON 輕量縮圖解析：CI 產生的 Hosting `/thumbs/*.webp` 對照表。
// 缺圖時回退原圖，不影響 lightbox 原圖解析度。

/**
 * @param {string} [url]
 * @returns {string}
 */
export function thumbUrl(url) {
  if (!url) return '';
  const mapped = (typeof window !== 'undefined' && window.__THUMB_MAP && window.__THUMB_MAP[url]) || '';
  return mapped || url;
}

/**
 * 給非 module 內聯腳本使用。
 * @param {string} [url]
 */
export function bindThumbHelpers() {
  if (typeof window === 'undefined') return;
  window.__thumbUrl = thumbUrl;
}

if (typeof window !== 'undefined') {
  window.__thumbUrl = thumbUrl;
}
