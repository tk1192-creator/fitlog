// 食事の写真（v2.13.0）：この端末の中（IndexedDB）にだけ置き、30 日たったら消す。
// GitHub は消したファイルも履歴に残り容量が減らないため、写真は送らない。数値（品目・kcal）は記録として同期する。
const DB = 'stride-photos';
const STORE = 'photos';
export const KEEP_DAYS = 30;
const MAX_SIDE = 1024; // AI に送る・保存する大きさ（長い辺）

function open() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
async function run(mode, fn) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, mode);
    const req = fn(tx.objectStore(STORE));
    tx.oncomplete = () => { db.close(); resolve(req && req.result); };
    tx.onerror = () => { db.close(); reject(tx.error); };
  });
}

/** 写真を保存する（dataUrl：JPEG の data: URL） */
export function savePhoto(id, dataUrl, savedAt = Date.now()) {
  return run('readwrite', (s) => s.put({ dataUrl, savedAt }, id));
}
export async function getPhoto(id) {
  try { return ((await run('readonly', (s) => s.get(id))) || {}).dataUrl || null; } catch (_) { return null; }
}
export function deletePhoto(id) {
  return run('readwrite', (s) => s.delete(id)).catch(() => {});
}

/** 保存から KEEP_DAYS 日を過ぎた写真を消す。消した数を返す */
export async function purgeOldPhotos(now = Date.now()) {
  const cutoff = now - KEEP_DAYS * 86400000;
  const db = await open();
  return new Promise((resolve, reject) => {
    let n = 0;
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).openCursor().onsuccess = (e) => {
      const c = e.target.result;
      if (!c) return;
      if (!(c.value && c.value.savedAt >= cutoff)) { c.delete(); n++; }
      c.continue();
    };
    tx.oncomplete = () => { db.close(); resolve(n); };
    tx.onerror = () => { db.close(); reject(tx.error); };
  });
}

/** 選んだ写真を、長い辺 1024px の JPEG（data: URL）に縮める */
export async function shrinkPhoto(file) {
  const bmp = await createImageBitmap(file);
  const r = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * r);
  c.height = Math.round(bmp.height * r);
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close?.();
  return c.toDataURL('image/jpeg', 0.8);
}
