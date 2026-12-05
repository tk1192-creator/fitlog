// Google カレンダー連携の画面部品（v2.24.0。docs/design-gcal.md）。クライアント ID を入れた端末だけに出す
import { addDays, todayStr } from '../calc.js';
import { field, fmtDateShort, h, toast } from '../ui.js';
import { eventBody, eventTime, eventsOn, googleOn, insertEvent, loadMonth, monthLoaded, requestToken, signedIn, writeRecent } from '../google.js';

const loading = new Set(); // 読み込み中の月
const failed = new Set(); // 読み込めなかった月（自動では読み直さない。ボタンで読み直す）
export const addedPlans = new Set(); // このあいだに Google に登録した運動の予定（メモリだけ）
const editing = () => /^(INPUT|SELECT|TEXTAREA)$/.test((document.activeElement || {}).tagName || '');
const rerender = (app) => { if (!editing()) app.render(); };

/** その月の予定を読む（サインイン中で、まだ読んでいなければ）。読めたら描き直す */
export function ensureMonth(app, ym) {
  if (!googleOn() || !signedIn() || monthLoaded(ym) || loading.has(ym) || failed.has(ym)) return;
  loading.add(ym);
  loadMonth(ym).then(() => { loading.delete(ym); rerender(app); })
    .catch((e) => { loading.delete(ym); if (signedIn()) failed.add(ym); toast(`⚠ ${e.message}`); app.render(); });
}

/** Google にサインインして、予定を読み、記録を書き込む。ボタンを押した処理の中で呼ぶ */
export function connectGoogle(app) {
  requestToken()
    .then(async () => {
      loading.clear();
      failed.clear();
      toast('Google と連携しました');
      app.render();
      const n = await writeRecent(app).catch((e) => { toast(`⚠ Google に記録を書き込めませんでした（次にサインインしたときにもう一度書きます）：${e.message}`); return 0; });
      if (n) toast(`記録を Google カレンダー（STRIDE）に書き込みました（${n} 日分）`);
    })
    .catch((e) => toast(`⚠ ${e.message}`));
}

export const connectButton = (app, text = 'Google の予定を読み込む') =>
  h('button', { type: 'button', class: 'btn btn-block', text, onclick: () => connectGoogle(app) });

/** 読み込み中・失敗の表示（読めていれば null） */
function monthStatus(app, ym) {
  if (monthLoaded(ym)) return null;
  if (!failed.has(ym)) return h('p', { class: 'card-note', text: '読み込んでいます…' });
  return h('p', { class: 'card-note' }, '⚠ 予定を読み込めませんでした。',
    h('button', { type: 'button', class: 'btn btn-sm', text: 'もう一度読む', onclick: () => { failed.delete(ym); ensureMonth(app, ym); app.render(); } }));
}

const eventRow = (ev) => h('li', {},
  h('div', { class: 'day-item day-gcal' },
    h('span', { class: 'day-kind', text: `${eventTime(ev) || '終日'}　${ev.summary || '（タイトルなし）'}` }),
    ev.location ? h('span', { class: 'day-detail', text: ev.location }) : null));

/** ホーム「今日と明日の予定」 */
export function homeGoogleCard(app) {
  if (!googleOn()) return null;
  const card = h('section', { class: 'card gcal-card' }, h('h2', { class: 'card-title', text: '今日と明日の予定（Google）' }));
  if (!signedIn()) {
    card.append(h('p', { class: 'card-note', text: 'Google カレンダーの予定を表示します（約 1 時間でサインインが切れます）。' }), connectButton(app));
    return card;
  }
  const today = todayStr();
  const days = [today, addDays(today, 1)];
  days.forEach((d) => ensureMonth(app, d.slice(0, 7)));
  for (const [i, d] of days.entries()) {
    const list = eventsOn(d);
    card.append(h('h3', { class: 'day-sub', text: `${i ? '明日' : '今日'}（${fmtDateShort(d)}）` }),
      monthStatus(app, d.slice(0, 7)) || (list.length ? h('ul', { class: 'day-list' }, list.map(eventRow)) : h('p', { class: 'card-note', text: '予定はありません' })));
  }
  return card;
}

/** カレンダーの日付シートの「Google の予定」と「Google に予定を追加」 */
export function googleDaySection(app, date) {
  if (!googleOn()) return null;
  const box = h('div', { class: 'plan-box' }, h('h3', { class: 'day-sub', text: 'Google の予定' }));
  if (!signedIn()) {
    box.append(connectButton(app));
    return box;
  }
  const ym = date.slice(0, 7);
  ensureMonth(app, ym);
  const list = eventsOn(date);
  box.append(monthStatus(app, ym) || (list.length ? h('ul', { class: 'day-list' }, list.map(eventRow)) : h('p', { class: 'card-note', text: 'この日の予定はありません' })));

  const title = h('input', { type: 'text', maxlength: '100', required: true, placeholder: '例：歯医者' });
  const time = h('input', { type: 'time', step: '300' });
  const minutes = h('select', {}, [[30, '30 分'], [60, '1 時間'], [90, '1 時間半'], [120, '2 時間'], [180, '3 時間']]
    .map(([v, l]) => h('option', { value: String(v), text: l, selected: v === 60 })));
  const submit = h('button', { type: 'submit', class: 'btn btn-primary btn-block', text: '＋ Google に予定を追加' });
  const form = h('form', { class: 'plan-form' },
    field('タイトル', title),
    h('div', { class: 'row-2' }, field('時刻（空欄なら終日）', time), field('長さ', minutes)),
    submit);
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const t = title.value.trim();
    if (!t) return;
    submit.disabled = true;
    insertEvent(eventBody({ title: t, date, time: time.value, minutes: Number(minutes.value) }))
      .then(() => { toast('Google カレンダーに予定を登録しました'); title.value = ''; app.render(); })
      .catch((err) => { toast(`⚠ ${err.message}`); submit.disabled = false; });
  });
  box.append(h('details', { class: 'gcal-add' }, h('summary', { text: '＋ Google に予定を追加' }), form));
  return box;
}
