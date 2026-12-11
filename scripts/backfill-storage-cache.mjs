#!/usr/bin/env node
/**
 * 可選：為既有 Firebase Storage 物件補上 cacheControl: public, max-age=31536000。
 *
 * 用法（本機或 workflow_dispatch）：
 *   GOOGLE_APPLICATION_CREDENTIALS=sa.json node scripts/backfill-storage-cache.mjs
 * 或：
 *   FIREBASE_SERVICE_ACCOUNT='{...json...}' node scripts/backfill-storage-cache.mjs
 *
 * 需要 firebase-admin（functions/ 已有依賴可共用，或 npm i firebase-admin）。
 * 不會改檔名／內容，只更新 metadata；與 CI 產生的 Hosting /thumbs 互補。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));

function loadCredential() {
  if (process.env.FIREBASE_SERVICE_ACCOUNT) {
    return JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT);
  }
  if (process.env.GOOGLE_APPLICATION_CREDENTIALS) {
    return JSON.parse(fs.readFileSync(process.env.GOOGLE_APPLICATION_CREDENTIALS, 'utf8'));
  }
  const local = path.join(__dirname, '..', 'service-account.json');
  if (fs.existsSync(local)) return JSON.parse(fs.readFileSync(local, 'utf8'));
  throw new Error('缺少 FIREBASE_SERVICE_ACCOUNT 或 GOOGLE_APPLICATION_CREDENTIALS');
}

async function main() {
  let admin;
  try {
    admin = require(path.join(__dirname, '..', 'functions', 'node_modules', 'firebase-admin'));
  } catch {
    admin = require('firebase-admin');
  }

  const cred = loadCredential();
  if (!admin.apps.length) {
    admin.initializeApp({
      credential: admin.credential.cert(cred),
      storageBucket: 'barthon-watch.firebasestorage.app',
    });
  }

  const bucket = admin.storage().bucket();
  const [files] = await bucket.getFiles({ prefix: 'watches/' });
  console.log(`[backfill] found ${files.length} objects under watches/`);

  let updated = 0;
  let skipped = 0;
  for (const file of files) {
    const [meta] = await file.getMetadata();
    const current = (meta.cacheControl || '').toLowerCase();
    if (current.includes('max-age=31536000') && current.includes('public')) {
      skipped++;
      continue;
    }
    await file.setMetadata({ cacheControl: 'public, max-age=31536000' });
    updated++;
    if (updated % 20 === 0) console.log(`[backfill] updated ${updated}…`);
  }
  console.log(`[backfill] done. updated=${updated} skipped=${skipped}`);
}

main().catch((e) => {
  console.error('[backfill] FAILED', e);
  process.exit(1);
});
