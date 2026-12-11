/**
 * 從原圖 URL 產生 Hosting 用 WebP 縮圖（~800px、quality 82）。
 * 檔名 = sha1(url).slice(0,20) + '.webp'，決定論、可快取。
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import os from 'node:os';

/** @param {string} url */
export function thumbHash(url) {
  return crypto.createHash('sha1').update(String(url)).digest('hex').slice(0, 20);
}

/** @param {string} url */
export function thumbPublicPath(url) {
  return `/thumbs/${thumbHash(url)}.webp`;
}

/**
 * @param {string} cmd
 * @param {string[]} args
 * @returns {Promise<void>}
 */
function run(cmd, args) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { stdio: ['ignore', 'ignore', 'pipe'] });
    let err = '';
    p.stderr.on('data', (d) => { err += d.toString(); });
    p.on('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`${cmd} exited ${code}: ${err.slice(-400)}`));
    });
  });
}

/**
 * @param {string} url
 * @param {string} outFile
 * @param {{ width?: number, quality?: number, maxBytes?: number }} [opts]
 */
async function encodeOne(url, outFile, opts = {}) {
  const width = opts.width || 800;
  let quality = opts.quality || 82;
  const maxBytes = opts.maxBytes || 100 * 1024;
  const tmp = path.join(os.tmpdir(), `barthon-thumb-${thumbHash(url)}-${Date.now()}`);
  try {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const buf = Buffer.from(await res.arrayBuffer());
    fs.writeFileSync(tmp, buf);
    // 若超過目標大小：先降 quality，再略縮寬度（仍遠高於卡片顯示需求）
    let w = width;
    for (let attempt = 0; attempt < 8; attempt++) {
      await run('ffmpeg', [
        '-y', '-i', tmp,
        '-vf', `scale=${w}:-2`,
        '-c:v', 'libwebp',
        '-quality', String(quality),
        outFile,
      ]);
      const size = fs.statSync(outFile).size;
      if (size <= maxBytes) break;
      if (quality > 55) quality -= 7;
      else if (w > 560) w -= 80;
      else break;
    }
  } finally {
    try { fs.unlinkSync(tmp); } catch { /* ignore */ }
  }
}

/**
 * @param {string[]} urls
 * @param {string} thumbsDir absolute path to public/thumbs
 * @param {{ concurrency?: number, width?: number, quality?: number }} [opts]
 * @returns {Promise<Record<string, string>>} originalUrl → /thumbs/….webp
 */
export async function generateThumbMap(urls, thumbsDir, opts = {}) {
  fs.mkdirSync(thumbsDir, { recursive: true });
  const unique = [...new Set(urls.filter(Boolean))];
  /** @type {Record<string, string>} */
  const map = {};
  const concurrency = opts.concurrency || 4;
  let i = 0;
  let ok = 0;
  let skip = 0;
  let fail = 0;

  async function worker() {
    while (i < unique.length) {
      const url = unique[i++];
      const file = path.join(thumbsDir, `${thumbHash(url)}.webp`);
      const pub = thumbPublicPath(url);
      if (fs.existsSync(file) && fs.statSync(file).size > 1024) {
        map[url] = pub;
        skip++;
        continue;
      }
      try {
        await encodeOne(url, file, opts);
        map[url] = pub;
        ok++;
      } catch (e) {
        fail++;
        console.warn(`[thumbs] fail ${url.slice(0, 80)}…`, e.message || e);
      }
    }
  }

  await Promise.all(Array.from({ length: concurrency }, () => worker()));
  console.log(`[thumbs] ${unique.length} urls → ok=${ok} cached=${skip} fail=${fail}`);
  return map;
}
