// Google カレンダー連携（v2.24.0。docs/design-gcal.md）
// アクセストークンと予定の内容はメモリだけに置き、端末にも GitHub にも保存しない（予定に仕事の情報が入るため）
import { addDays, fmtInt, fmtNum, todayStr } from './calc.js';
import { STUDY_KIND_LABEL } from './english.js';
import { toast } from './ui.js';

const GIS_URL = 'https://accounts.google.com/gsi/client';
const API = 'https://www.googleapis.com/calendar/v3';
export const GOOGLE_SCOPES = [
  'https://www.googleapis.com/auth/calendar.events.readonly', // 予定を見る
  'https://www.googleapis.com/auth/calendar.events.owned', // 自分のカレンダーに予定を登録
  'https://www.googleapis.com/auth/calendar.app.created', // 「STRIDE」カレンダーに記録を書き込む
].join(' ');
export const CLIENT_ID_RE = /^[0-9]+-[a-z0-9]+\.apps\.googleusercontent\.com$/;
const ID_KEY = 'stride.google.clientId'; // クライアント ID（秘密ではない）。この端末だけに置く
const WRITTEN_KEY = 'stride.google.written'; // 書き込んだ日ごとの内容の写し（同じ内容を書き直さないため）
export const WRITE_DAYS = 7; // 自動で書き込むのは直近 7 日
export const GCAL_ITEMS = [['jog', 'ジョギング'], ['strength', '筋トレ'], ['activity', 'ダンス・その他'], ['weight', '体重'], ['meal', '食事（カロリー）'], ['steps', '歩数'], ['english', '英語']];

let gisPromise = null;
let token = null; // { access_token, expiresAt }

/* ---------- 端末の設定 ---------- */

export const clientId = () => { try { return localStorage.getItem(ID_KEY) || ''; } catch { return ''; } };
export function setClientId(v) {
  if (v) localStorage.setItem(ID_KEY, v);
  else { localStorage.removeItem(ID_KEY); localStorage.removeItem(WRITTEN_KEY); } // 連携をやめたら記録の写しも消す
}
/** この端末で Google 連携を使うか（クライアント ID を入れた端末だけ。奥様の端末には出さない） */
export const googleOn = () => CLIENT_ID_RE.test(clientId());

/* ---------- サインイン ---------- */

/** Google のサインインの部品（GIS）を読み込む */
export function loadGis() {
  if (gisReady()) return Promise.resolve();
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
export function signOut() { token = null; events.clear(); }

/** サインインして許可をもらう。ボタンを押した処理の中で（await の前に）呼ぶこと（ポップアップを止められないため） */
export function requestToken(id = clientId()) {
  return new Promise((resolve, reject) => {
    if (!gisReady()) {
      loadGis().catch(() => {});
      reject(new Error('Google のサインインの部品を準備しています。少し待ってもう一度押してください'));
      return;
    }
    const client = window.google.accounts.oauth2.initTokenClient({
      client_id: id,
      scope: GOOGLE_SCOPES,
      callback: (r) => {
        if (r.error) return reject(new Error(r.error_description || r.error));
        token = { access_token: r.access_token, expiresAt: Date.now() + (Number(r.expires_in || 3600) - 60) * 1000 };
        resolve(token);
      },
      error_callback: (e) => reject(new Error(
        e.type === 'popup_failed_to_open' ? 'サインインの画面（ポップアップ）を開けませんでした'
          : e.type === 'popup_closed' ? 'サインインの画面が閉じられました'
            : e.message || e.type || 'サインインできませんでした',
      )),
    });
    client.requestAccessToken({ prompt: '' });
  });
}

/** Calendar API を呼ぶ。401 ならサインインし直しが要る */
async function api(path, { method = 'GET', body, ok = [] } = {}) {
  if (!signedIn()) throw new Error('Google にサインインしていません');
  const r = await fetch(`${API}${path}`, {
    method,
    headers: { Authorization: `Bearer ${token.access_token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (r.status === 401) { token = null; throw new Error('Google のサインインが切れました。もう一度読み込んでください'); }
  if (!r.ok && !ok.includes(r.status)) {
    const err = new Error(`Google カレンダーとのやりとりに失敗しました（${r.status}）`);
    err.status = r.status;
    throw err;
  }
  return r.status === 204 || !r.ok ? { status: r.status } : { status: r.status, json: await r.json() };
}

/* ---------- A：予定を見る（メインのカレンダー） ---------- */

const events = new Map(); // 'YYYY-MM' → 予定の一覧（メモリだけ）

/** 予定の日付（時刻ありは日本時間の日付、終日は start.date）。shortcut: 何日も続く予定は始まる日にだけ出す。要望があれば期間で展開する */
export function eventDate(ev) {
  if (ev.start && ev.start.date) return ev.start.date;
  const d = new Date(ev.start && ev.start.dateTime);
  return Number.isNaN(d.getTime()) ? null : `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
export function eventTime(ev) {
  if (!ev.start || !ev.start.dateTime) return '';
  const d = new Date(ev.start.dateTime);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

export const monthLoaded = (ym) => events.has(ym);
export const forgetMonth = (ym) => events.delete(ym);

/** その月の予定を読む（読み終わったら true） */
export async function loadMonth(ym) {
  const [y, m] = ym.split('-').map(Number);
  const q = new URLSearchParams({
    timeMin: new Date(y, m - 1, 1).toISOString(), timeMax: new Date(y, m, 1).toISOString(),
    singleEvents: 'true', orderBy: 'startTime', maxResults: '250',
  });
  const r = await api(`/calendars/primary/events?${q}`);
  events.set(ym, (r.json.items || []).filter((e) => e.status !== 'cancelled'));
  return true;
}

/** 読み込み済みの予定のうち、その日のもの（時刻順。終日が先） */
export function eventsOn(date) {
  return (events.get(date.slice(0, 7)) || []).filter((e) => eventDate(e) === date)
    .sort((a, b) => eventTime(a).localeCompare(eventTime(b)));
}

/** 予定を登録する（メインのカレンダー）。id を渡すと、同じ予定の二重登録を防げる（409 なら登録済み） */
export async function insertEvent(body, id) {
  const r = await api('/calendars/primary/events', { method: 'POST', body: id ? { ...body, id } : body, ok: [409] });
  const ym = (body.start.date || body.start.dateTime).slice(0, 7);
  if (events.has(ym)) await loadMonth(ym).catch(() => {});
  return r.status === 409 ? 'exists' : 'created';
}

/** 予定の本文（時刻あり：minutes 分の予定、時刻なし：終日） */
export function eventBody({ title, date, time = '', minutes = 60, description = '' }) {
  if (!time) return { summary: title, description, start: { date }, end: { date: addDays(date, 1) } };
  const [hh, mm] = time.split(':').map(Number);
  const end = hh * 60 + mm + minutes;
  const pad = (n) => String(n).padStart(2, '0');
  const endDate = addDays(date, Math.floor(end / 1440));
  return {
    summary: title, description,
    start: { dateTime: `${date}T${pad(hh)}:${pad(mm)}:00`, timeZone: 'Asia/Tokyo' },
    end: { dateTime: `${endDate}T${pad(Math.floor((end % 1440) / 60))}:${pad(end % 60)}:00`, timeZone: 'Asia/Tokyo' },
  };
}

/** 文字列を Google の予定 ID に使える文字（0-9a-v）にする。同じ入力なら同じ ID */
export function toEventId(prefix, s) {
  return prefix + [...new TextEncoder().encode(s)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/* ---------- C：記録の 1 日のまとめ ---------- */

/** その日の記録のまとめ（記録がなければ null）。items は書き込む項目（false の項目は書かない） */
export function daySummary(data, date, items = {}) {
  const use = (k) => items[k] !== false;
  const on = (list) => (list || []).filter((r) => r.date === date);
  const title = [];
  const lines = [];

  const jogs = on(data.jogs);
  if (use('jog') && jogs.length) {
    const km = jogs.reduce((s, j) => s + (Number(j.distanceKm) || 0), 0);
    title.push(`🏃${km.toFixed(1)}km`);
    lines.push(`ジョギング：${jogs.map((j) => `${fmtNum(j.distanceKm, 2)}km ${Math.round((j.durationSec || 0) / 60)} 分`).join('、')}`);
  }
  const st = on(data.strength);
  if (use('strength') && st.length) {
    title.push('💪筋トレ');
    lines.push(`筋トレ：${st.map((r) => [r.exercise, r.weightKg ? `${fmtNum(r.weightKg)}kg` : null, r.reps ? `${r.reps} 回` : null, r.sets ? `${r.sets} セット` : null].filter(Boolean).join(' ')).join('、')}`);
  }
  const acts = on(data.activities);
  if (use('activity') && acts.length) {
    title.push(`🤸${acts[0].name}${acts.length > 1 ? ' ほか' : ''}`);
    lines.push(`ダンス・その他：${acts.map((r) => `${r.name}${r.minutes ? ` ${r.minutes} 分` : ''}`).join('、')}`);
  }
  const ws = on(data.weights);
  if (use('weight') && ws.length) {
    const w = ws[ws.length - 1];
    title.push(`⚖${Number(w.weightKg).toFixed(1)}kg`);
    lines.push(`体重：${Number(w.weightKg).toFixed(1)}kg${w.bodyFatPct != null ? `（体脂肪 ${fmtNum(w.bodyFatPct)}%）` : ''}`);
  }
  const daily = on(data.daily)[0];
  const meals = on(data.meals);
  const mealKcal = meals.filter((m) => m.kcal != null).reduce((s, m) => s + m.kcal, 0);
  const kcal = daily && daily.intakeKcal != null ? daily.intakeKcal : mealKcal || null;
  if (use('meal') && (kcal != null || meals.length)) {
    if (kcal != null) title.push(`🍚${fmtInt(kcal)}kcal`);
    const slot = { breakfast: '朝', lunch: '昼', dinner: '夕', snack: '間食' };
    lines.push(`食事：${kcal != null ? `${fmtInt(kcal)}kcal` : ''}${meals.length ? `（${meals.map((m) => `${slot[m.slot] || ''} ${m.text}${m.kcal != null ? ` ${fmtInt(m.kcal)}kcal` : ''}`).join('／')}）` : ''}`);
  }
  if (use('steps') && daily && daily.steps != null) {
    title.push(`👣${fmtInt(daily.steps)}歩`);
    lines.push(`歩数：${fmtInt(daily.steps)} 歩`);
  }
  const sts = on(data.studies);
  if (use('english') && sts.length) {
    const min = sts.reduce((s, r) => s + (Number(r.minutes) || 0), 0);
    title.push(`📖${min}分`);
    lines.push(`英語：${sts.map((r) => `${STUDY_KIND_LABEL[r.kind] || r.kind} ${r.minutes} 分`).join('、')}`);
  }
  if (!title.length) return null;
  return { title: `STRIDE ${title.join(' ')}`, description: `${lines.join('\n')}\n\n（STRIDE が自動で書き込みました。STRIDE で記録を直すと書き直されます）` };
}

/** その日の予定 ID（同じ日は同じ ID。上書きになり二重にならない） */
export const dayEventId = (date) => `stride${date.replace(/-/g, '')}`;

/** 書き込み直す日を選ぶ（純粋関数）。written は前回書いた内容 */
export function daysToWrite(data, today, items, written) {
  const out = [];
  for (let i = WRITE_DAYS - 1; i >= 0; i--) {
    const date = addDays(today, -i);
    const s = daySummary(data, date, items);
    const key = s ? JSON.stringify(s) : null;
    if (key !== (written[date] ?? null)) out.push({ date, summary: s, key });
  }
  return out;
}

function readWritten() { try { return JSON.parse(localStorage.getItem(WRITTEN_KEY)) || {}; } catch { return {}; } }
function saveWritten(w, today) {
  const from = addDays(today, -(WRITE_DAYS * 2));
  localStorage.setItem(WRITTEN_KEY, JSON.stringify(Object.fromEntries(Object.entries(w).filter(([d]) => d >= from))));
}

/** STRIDE 専用カレンダーの ID（無ければ作る。設定に保存して同期するので、別の端末でも同じカレンダーを使う） */
async function strideCalendar(app) {
  const saved = app.data.settings.gcal.calendarId;
  if (saved) {
    const r = await api(`/calendars/${encodeURIComponent(saved)}`, { ok: [404] }); // 作り直すのは消されていたときだけ（403 などは一時的なことがあるので止める）
    if (r.status === 200) return { id: saved, fresh: false };
  }
  const r = await api('/calendars', { method: 'POST', body: { summary: 'STRIDE', description: 'STRIDE の記録（1 日 1 件）', timeZone: 'Asia/Tokyo' } });
  const id = r.json.id;
  app.update((d) => { d.settings.gcal = { ...d.settings.gcal, calendarId: id }; });
  return { id, fresh: true };
}

let syncTimer = null;
let syncing = null;
let again = false; // 書き込み中に記録が変わったら、終わってからもう一度書く

/** 記録を変えたあとに呼ぶ（3 秒待ってまとめて書く） */
export function scheduleWrite(app) {
  if (!googleOn() || !signedIn() || !app.data.settings.gcal.autoWrite) return;
  clearTimeout(syncTimer);
  syncTimer = setTimeout(() => writeRecent(app).catch((e) => {
    console.warn(e);
    toast(`⚠ Google に書き込めませんでした（次にサインインしたときにもう一度書きます）：${e.message}`);
  }), 3000);
}

/**
 * 直近 7 日の記録を STRIDE カレンダーに書く（変わった日だけ）。記録が無くなった日は予定を消す。
 * @returns {Promise<number>} 書き直した日数
 */
export function writeRecent(app, { force = false } = {}) {
  if (!signedIn() || !app.data.settings.gcal.autoWrite) return Promise.resolve(0);
  if (syncing) { again = true; return syncing.then(() => writeRecent(app, { force })); }
  syncing = (async () => {
    const today = todayStr();
    let written = force ? {} : readWritten();
    let todo = daysToWrite(app.data, today, app.data.settings.gcal.items, written);
    if (!todo.length) return 0;
    const c = await strideCalendar(app);
    if (c.fresh) { written = {}; todo = daysToWrite(app.data, today, app.data.settings.gcal.items, written); } // 新しいカレンダーには全部書く
    const cal = encodeURIComponent(c.id);
    for (const t of todo) {
      const id = dayEventId(t.date);
      if (t.summary) {
        const body = { ...eventBody({ title: t.summary.title, date: t.date, description: t.summary.description }), status: 'confirmed', transparency: 'transparent' };
        const r = await api(`/calendars/${cal}/events/${id}`, { method: 'PUT', body, ok: [404] });
        // shortcut: Google 側で消した日の ID は作り直せない（409）ことがある。その日は書かずに進む。困ったら設定の「書き直す」で確認する
        if (r.status === 404) await api(`/calendars/${cal}/events`, { method: 'POST', body: { ...body, id }, ok: [409] });
      } else {
        await api(`/calendars/${cal}/events/${id}`, { method: 'DELETE', ok: [404, 410] });
      }
      written[t.date] = t.key;
      saveWritten(written, today); // 1 日書けるごとに覚える（途中で切れても、書けた日は書き直さない）
    }
    return todo.length;
  })().finally(() => {
    syncing = null;
    if (again) { again = false; scheduleWrite(app); }
  });
  return syncing;
}
