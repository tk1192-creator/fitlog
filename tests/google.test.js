import { test, eq } from './harness.js';
import { dayEventId, daySummary, daysToWrite, eventBody, eventDate, toEventId } from '../js/google.js';
import { defaultData, normalize } from '../js/storage.js';

// 架空の値だけを使う（利用者の記録は入れない）
function data(patch) { return normalize({ ...defaultData(), ...patch }); }
const D = '2026-01-10';
const full = () => data({
  jogs: [{ id: 'j', date: D, distanceKm: 5.25, durationSec: 1800, memo: '' }],
  strength: [{ id: 's', date: D, exercise: 'スクワット', weightKg: 40, reps: 10, sets: 3, memo: '' }],
  weights: [{ id: 'w', date: D, weightKg: 60, bodyFatPct: null, memo: '' }],
  daily: [{ id: 'd', date: D, intakeKcal: 1800, steps: 8000, memo: '' }],
  studies: [{ id: 'e', date: D, kind: 'vocab', minutes: 30, material: '', memo: '' }],
});

test('Google: 1 日のまとめのタイトル（記録のある項目だけ）', () => {
  eq(daySummary(full(), D).title, 'STRIDE 🏃5.3km 💪筋トレ ⚖60.0kg 🍚1,800kcal 👣8,000歩 📖30分');
  eq(daySummary(full(), '2026-01-11'), null);
});

test('Google: 書かない項目は外す', () => {
  eq(daySummary(full(), D, { weight: false, meal: false }).title, 'STRIDE 🏃5.3km 💪筋トレ 👣8,000歩 📖30分');
  eq(daySummary(full(), D, { jog: false, strength: false, weight: false, meal: false, steps: false, english: false }), null);
});

test('Google: 予定 ID は日付で決まり、使える文字（0-9a-v）だけ', () => {
  eq(dayEventId(D), 'stride20260110');
  const id = toEventId('stridep', '3f2a-xyz');
  eq(/^[0-9a-v]{5,1024}$/.test(id), true);
  eq(id, toEventId('stridep', '3f2a-xyz'));
});

test('Google: 書き直す日は内容が変わった日だけ。記録が消えた日は消す', () => {
  const d = full();
  const first = daysToWrite(d, D, {}, {});
  eq(first.map((t) => t.date), [D]);
  const written = { [D]: first[0].key };
  eq(daysToWrite(d, D, {}, written).length, 0);
  d.weights = [];
  eq(daysToWrite(d, D, {}, written).length, 1);
  const gone = daysToWrite(data({}), D, {}, written);
  eq(gone.length, 1);
  eq(gone[0].summary, null);
  eq(daysToWrite(d, '2026-01-20', {}, {}).length, 0); // 7 日より前は書かない
});

test('Google: 予定の本文（時刻あり・日付をまたぐ・終日）', () => {
  eq(eventBody({ title: 'a', date: D, time: '23:30', minutes: 60 }).end, { dateTime: '2026-01-11T00:30:00', timeZone: 'Asia/Tokyo' });
  eq(eventBody({ title: 'a', date: D }).end, { date: '2026-01-11' });
  eq(eventDate({ start: { date: D } }), D);
});

test('Google: 設定 gcal の読み込み（項目は false だけ残す）', () => {
  const s = normalize({ ...defaultData(), settings: { ...defaultData().settings, gcal: { autoWrite: 1, items: { weight: false, jog: true }, calendarId: 'x@group' } } }).settings.gcal;
  eq(s, { autoWrite: true, items: { weight: false }, calendarId: 'x@group' });
  eq(normalize(defaultData()).settings.gcal, { autoWrite: false, items: {}, calendarId: null });
});
