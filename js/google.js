// Google カレンダー連携（v2.23.0 は iPhone のホーム画面アプリでサインインできるかの試験）
// アクセストークンはメモリだけに置き、端末にも GitHub にも保存しない（予定に仕事の情報が入るため）
const GIS_URL = 'https://accounts.google.com/gsi/client';
export const GOOGLE_SCOPES = [
  'https://www.googleapis.com/auth/calendar.events.readonly', // 予定を見る
  'https://www.googleapis.com/auth/calendar.events.owned', // 自分のカレンダーに予定を登録
  'https://www.googleapis.com/auth/calendar.app.created', // 「STRIDE」カレンダーに記録を書き込む
].join(' ');
export const CLIENT_ID_RE = /^[0-9]+-[a-z0-9]+\.apps\.googleusercontent\.com$/;

let gisPromise = null;
let token = null; // { access_token, expiresAt }

/** Google のサインインの部品（GIS）を読み込む */
export function loadGis() {
  if (window.google && window.google.accounts && window.google.accounts.oauth2) return Promise.resolve();
  gisPromise ||= new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = GIS_URL;
    s.async = true;
    s.onload = () => resolve();
    s.onerror = () => { gisPromise = null; reject(new Error('Google のサインインの部品を読み込めませんでした（電波を確認してください）')); };
    document.head.append(s);
  });
  return gisPromise;
}

export const gisReady = () => Boolean(window.google && window.google.accounts && window.google.accounts.oauth2);
export const signedIn = () => Boolean(token && token.expiresAt > Date.now());

/** サインインして許可をもらう。ボタンを押した処理の中で（await の前に）呼ぶこと（ポップアップを止められないため） */
export function requestToken(clientId) {
  return new Promise((resolve, reject) => {
    const client = window.google.accounts.oauth2.initTokenClient({
      client_id: clientId,
      scope: GOOGLE_SCOPES,
      callback: (r) => {
        if (r.error) return reject(new Error(r.error_description || r.error));
        token = { access_token: r.access_token, expiresAt: Date.now() + (Number(r.expires_in || 3600) - 60) * 1000 };
        resolve(token);
      },
      error_callback: (e) => reject(new Error(
        e.type === 'popup_failed_to_open' ? 'サインインの画面（ポップアップ）を開けませんでした'
          : e.type === 'popup_closed' ? 'サインインの画面が閉じられました（結果が STRIDE に戻らなかった可能性があります）'
            : e.message || e.type || 'サインインできませんでした',
      )),
    });
    client.requestAccessToken({ prompt: '' });
  });
}

/** 今から先の予定（メインのカレンダー） */
export async function upcomingEvents(max = 5) {
  if (!signedIn()) throw new Error('Google と連携していません');
  const q = new URLSearchParams({ timeMin: new Date().toISOString(), maxResults: String(max), singleEvents: 'true', orderBy: 'startTime' });
  const r = await fetch(`https://www.googleapis.com/calendar/v3/calendars/primary/events?${q}`, {
    headers: { Authorization: `Bearer ${token.access_token}` },
  });
  if (!r.ok) throw new Error(`Google カレンダーを読めませんでした（${r.status}）`);
  return (await r.json()).items || [];
}
