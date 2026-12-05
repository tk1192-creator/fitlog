import { test, eq } from './harness.js';
import { googleCalendarUrl, habitStreak, notifyStatusOf, planDone, plansOn, restAlertDue, restDays, restMessage } from '../js/plans.js';
import { defaultData, normalize } from '../js/storage.js';

const S = (id, date) => ({ id, date, exercise: 'ベンチプレス', weightKg: 50, reps: 10, sets: 3, memo: '' });
const J = (id, date) => ({ id, date, distanceKm: 5, durationSec: 1800, memo: '秘密のメモ' });
const W = (id, date) => ({ id, date, weightKg: 70.5, bodyFatPct: null, memo: '' });
const P = (id, date, kind, time = '', title = '') => ({ id, date, kind, time, title, memo: 'メモ' });
function data(patch, settings) {
  const d = normalize({ ...defaultData(), ...patch });
  Object.assign(d.settings, settings || {});
  return d;
}

test('予定: 種類ごとに「できた」を判定（その他は筋トレかジョギング）', () => {
  const d = data({ strength: [S('s', '2026-11-10')], jogs: [J('j', '2026-11-11')] });
  eq(planDone(P('a', '2026-11-10', 'strength'), d), true);
  eq(planDone(P('b', '2026-11-10', 'jog'), d), false);
  eq(planDone(P('c', '2026-11-11', 'other'), d), true);
  eq(planDone(P('d', '2026-11-12', 'other'), d), false);
});
test('予定: その日の予定は時刻順（時刻なしは後ろ）', () => {
  const d = data({ plans: [P('a', '2026-11-10', 'jog'), P('b', '2026-11-10', 'strength', '19:00'), P('c', '2026-11-10', 'other', '07:30'), P('x', '2026-11-11', 'jog')] });
  eq(plansOn(d, '2026-11-10').map((p) => p.id), ['c', 'b', 'a']);
});
test('予定・習慣: 読み込みで検証する（不正な時刻・種類・消した習慣のチェック・重複）', () => {
  const d = normalize({
    ...defaultData(),
    plans: [{ id: 'a', date: '2026-11-10', time: '25:00', kind: 'yoga', title: 'x'.repeat(50) }, { id: 'b', date: 'bad' }],
    habits: [{ id: 'h1', name: ' ストレッチ ' }, { id: 'h2', name: '' }],
    habitLogs: [{ id: 'l1', date: '2026-11-10', habitId: 'h1' }, { id: 'l2', date: '2026-11-10', habitId: 'h1' }, { id: 'l3', date: '2026-11-10', habitId: 'gone' }],
  });
  eq([d.plans.length, d.plans[0].time, d.plans[0].kind, d.plans[0].title.length], [1, '', 'other', 30]);
  eq(d.habits, [{ id: 'h1', name: 'ストレッチ' }]);
  eq(d.habitLogs.map((l) => l.id), ['l1']);
});
test('予定・習慣: v2.6.0 以前のデータでは空、休みのお知らせは既定でオン（3 日・筋トレ）', () => {
  const d = normalize({ settings: {}, weights: [], strength: [], jogs: [] });
  eq([d.plans, d.habits, d.habitLogs], [[], [], []]);
  eq(d.settings.restAlert, { enabled: true, days: 3, scope: 'strength' });
});
test('休み: 最後の筋トレから何日たったか（今日やれば 0）', () => {
  const d = data({ strength: [S('a', '2026-11-05'), S('b', '2026-11-07')], jogs: [J('j', '2026-11-09')] });
  eq(restDays(d, '2026-11-10'), { days: 3, last: '2026-11-07', scope: 'strength' });
  eq(restDays(d, '2026-11-07').days, 0);
  eq(restDays(data({}), '2026-11-10'), null);
});
test('休み: 3 日でお知らせ。運動すべてならジョギングも数える。オフなら出さない', () => {
  const d = data({ strength: [S('a', '2026-11-07')], jogs: [J('j', '2026-11-09')] });
  eq(restAlertDue(d, '2026-11-09'), null); // 2 日
  eq(restAlertDue(d, '2026-11-10').days, 3);
  eq(restMessage(restAlertDue(d, '2026-11-10')), 'ジム（筋トレ）に 3 日行っていません。明日は行きましょう！');
  eq(restAlertDue(data({ strength: [S('a', '2026-11-07')], jogs: [J('j', '2026-11-09')] }, { restAlert: { enabled: true, days: 3, scope: 'all' } }), '2026-11-10'), null);
  eq(restAlertDue(data({ strength: [S('a', '2026-11-01')] }, { restAlert: { enabled: false, days: 3, scope: 'strength' } }), '2026-11-10'), null);
});
test('習慣: 連続日数（今日まだなら昨日まで）', () => {
  const logs = ['2026-11-07', '2026-11-08', '2026-11-09'].map((date, i) => ({ id: `l${i}`, date, habitId: 'h' }));
  const d = data({ habits: [{ id: 'h', name: '水' }], habitLogs: logs });
  eq(habitStreak(d, 'h', '2026-11-10'), 3);
  eq(habitStreak(d, 'h', '2026-11-09'), 3);
  eq(habitStreak(d, 'h', '2026-11-11'), 0);
});
test('通知用の情報: 最後の記録日・今日から 30 日の予定・設定だけ（値やメモは入れない）', () => {
  const d = data({
    weights: [W('w', '2026-11-09')], strength: [S('s', '2026-11-08')], jogs: [J('j', '2026-11-09')],
    plans: [P('old', '2026-11-09', 'jog'), P('a', '2026-11-12', 'strength', '19:00', 'ジム'), P('b', '2026-11-10', 'jog'), P('far', '2026-12-31', 'jog')],
  });
  const st = notifyStatusOf(d, '2026-11-10');
  eq([st.lastWeightDate, st.lastStrengthDate, st.lastJogDate, st.lastExerciseDate], ['2026-11-09', '2026-11-08', '2026-11-09', '2026-11-09']);
  eq(st.plans, [{ date: '2026-11-10', time: '', kind: 'jog', title: 'ジョギング' }, { date: '2026-11-12', time: '19:00', kind: 'strength', title: 'ジム' }]);
  const text = JSON.stringify(st);
  eq(['70.5', 'メモ', '秘密'].some((k) => text.includes(k)), false);
});

test('よく使うリンク: https だけ・名前がなければドメイン・6 件まで', async () => {
  const { normalizeLinks } = await import('../js/storage.js');
  const r = normalizeLinks([
    { title: 'ジム', url: 'https://example.com/member/' },
    { title: '危険', url: 'javascript:alert(1)' },
    { title: '暗号化なし', url: 'http://example.com/' },
    { title: '', url: 'https://example.org/a' },
    ...Array.from({ length: 10 }, (_, i) => ({ title: `x${i}`, url: `https://example.net/${i}` })),
  ]);
  eq(r.slice(0, 2), [{ title: 'ジム', url: 'https://example.com/member/' }, { title: 'example.org', url: 'https://example.org/a' }]);
  eq(r.length, 6);
  eq(normalize({ ...defaultData() }).settings.links, []);
});

/* ---------- ダンス・その他・表示の設定（v2.11.0） ---------- */
test('ダンス・その他: 読み込みで検証し、運動した日に数える', async () => {
  const { exerciseDays } = await import('../js/calc.js');
  const d = normalize({ ...defaultData(), activities: [
    { id: 'a', date: '2026-11-10', name: ' ダンス ', minutes: 60, memo: '' },
    { id: 'b', date: '2026-11-11', name: '', minutes: 30 },
    { id: 'c', date: 'bad', name: 'ヨガ' },
    { id: 'd', date: '2026-11-12', name: 'ヨガ', minutes: 9999 },
  ] });
  eq(d.activities.map((r) => [r.id, r.name, r.minutes]), [['a', 'ダンス', 60], ['d', 'ヨガ', null]]);
  eq([...exerciseDays(d)].sort(), ['2026-11-10', '2026-11-12']);
});
test('ダンス・その他: 予定の「できた」と休みのお知らせ（ダンスだけで数える）', () => {
  const d = data({ activities: [{ id: 'a', date: '2026-11-07', name: 'ダンス', minutes: 60, memo: '' }] }, { restAlert: { enabled: true, days: 3, scope: 'activity' } });
  eq(planDone(P('p', '2026-11-07', 'activity'), d), true);
  eq(planDone(P('q', '2026-11-07', 'other'), d), true);
  eq(planDone(P('r', '2026-11-07', 'strength'), d), false);
  eq(restMessage(restAlertDue(d, '2026-11-10')), 'ダンス・その他の運動を 3 日休んでいます。明日は体を動かしましょう！');
  eq(notifyStatusOf(d, '2026-11-10').lastActivityDate, '2026-11-07');
});
test('表示の設定: 既定は筋トレ・ジョギングあり、ダンス・その他なし、体重は表示', () => {
  const s = normalize({ settings: {}, weights: [], strength: [], jogs: [] }).settings;
  eq([s.recordTypes, s.hideWeight, s.activityNames.includes('ダンス')], [{ strength: true, jog: true, activity: false }, false, true]);
  const t = normalize({ ...defaultData(), settings: { recordTypes: { strength: false, activity: true }, hideWeight: true } }).settings;
  eq([t.recordTypes, t.hideWeight], [{ strength: false, jog: true, activity: true }, true]);
});

/* ---------- 食事（v2.12.0） ---------- */
test('食事: 読み込みで検証し、その日の合計を摂取カロリーに入れる（kcal なしなら手入力を残す）', async () => {
  const { syncMealTotal, slotForHour } = await import('../js/storage.js');
  const d = normalize({ ...defaultData(), meals: [
    { id: 'a', date: '2026-12-04', slot: 'breakfast', text: 'パンとコーヒー', kcal: 350 },
    { id: 'b', date: '2026-12-04', slot: 'snack', text: 'チョコ', kcal: 150.4 },
    { id: 'c', date: '2026-12-04', slot: 'brunch', text: 'x', kcal: 1 },
    { id: 'd', date: '2026-12-04', slot: 'lunch', text: '', kcal: 1 },
  ], daily: [{ id: 'k', date: '2026-12-03', intakeKcal: 1800, steps: 5000 }] });
  eq(d.meals.map((m) => [m.id, m.kcal]), [['a', 350], ['b', 150]]);
  syncMealTotal(d, '2026-12-04');
  eq(d.daily.find((x) => x.date === '2026-12-04').intakeKcal, 500);
  syncMealTotal(d, '2026-12-03');
  eq(d.daily.find((x) => x.date === '2026-12-03').intakeKcal, 1800);
  eq([slotForHour(7), slotForHour(12), slotForHour(19), slotForHour(16), slotForHour(23)], ['breakfast', 'lunch', 'dinner', 'snack', 'snack']);
});
test('AI: 見積もりの返答を確かめて取り出す（おかしな値は使わない）', async () => {
  const { parseEstimate } = await import('../js/ai.js');
  const r = parseEstimate(JSON.stringify({ items: [{ name: 'ご飯', amount: '150g', kcal: 234 }], total_kcal: 234.4, note: '一般的な量' }));
  eq([r.total, r.items[0].kcal, r.note], [234, 234, '一般的な量']);
  let msg = '';
  try { parseEstimate(JSON.stringify({ items: [], total_kcal: 99999, note: '' })); } catch (e) { msg = e.message; }
  eq(msg.includes('おかしい'), true);
});

/* ---------- 写真（端末に 30 日）・食事と体重の週ごとの変化（v2.13.0） ---------- */
test('写真: 30 日を過ぎたものだけ消える', async () => {
  const ph = await import('../js/photos.js');
  const now = Date.parse('2026-12-04T00:00:00Z');
  await ph.savePhoto('t-old', 'data:image/jpeg;base64,AA', now - 31 * 86400000);
  await ph.savePhoto('t-new', 'data:image/jpeg;base64,BB', now - 29 * 86400000);
  const n = await ph.purgeOldPhotos(now);
  eq([n >= 1, await ph.getPhoto('t-old'), await ph.getPhoto('t-new')], [true, null, 'data:image/jpeg;base64,BB']);
  await ph.deletePhoto('t-new');
  eq(await ph.getPhoto('t-new'), null);
});
test('食事と体重: 週ごとの 1 日平均と体重の前週差', async () => {
  const { weeklyIntakeWeight } = await import('../js/views/charts.js');
  const d = normalize({ ...defaultData(),
    daily: [{ id: 'a', date: '2026-11-24', intakeKcal: 2000 }, { id: 'b', date: '2026-11-25', intakeKcal: 1800 }, { id: 'c', date: '2026-12-01', intakeKcal: 1600 }],
    weights: [{ id: 'w1', date: '2026-11-24', weightKg: 70 }, { id: 'w2', date: '2026-12-02', weightKg: 69.5 }] });
  const w = weeklyIntakeWeight(d, '2026-12-04', 2);
  eq(w.map((x) => [x.weekStart, x.avgKcal, x.days, x.avgWeight, x.diff]), [['2026-11-23', 1900, 2, 70, null], ['2026-11-30', 1600, 1, 69.5, -0.5]]);
});

/* ---------- 食事の 1 日ごとの合計（v2.14.0） ---------- */
test('食事: 1 日ごとの合計と朝・昼・夕・間食の内訳（新しい日から、kcal なしは 0）', async () => {
  const { mealDailyTotals } = await import('../js/storage.js');
  const r = mealDailyTotals([
    { date: '2026-12-03', slot: 'breakfast', kcal: 400 }, { date: '2026-12-04', slot: 'lunch', kcal: 650 },
    { date: '2026-12-04', slot: 'snack', kcal: 150 }, { date: '2026-12-04', slot: 'snack', kcal: null },
  ]);
  eq(r.map((d) => [d.date, d.total, d.bySlot.snack, d.count]), [['2026-12-04', 800, 150, 3], ['2026-12-03', 400, 0, 1]]);
});

/* ---------- どの食事が多い？（v2.19.0） ---------- */
test('食事: 直近 7 日の朝・昼・夕・間食の 1 日平均と、いちばん多い食事', async () => {
  const { mealSlotAverages } = await import('../js/storage.js');
  const meals = [
    { date: '2026-12-04', slot: 'dinner', kcal: 900 }, { date: '2026-12-04', slot: 'breakfast', kcal: 300 },
    { date: '2026-12-02', slot: 'dinner', kcal: 700 }, { date: '2026-12-02', slot: 'snack', kcal: 200 },
    { date: '2026-11-20', slot: 'lunch', kcal: 5000 }, // 7 日より前は数えない
  ];
  const a = mealSlotAverages(meals, '2026-12-04');
  eq([a.days, a.avg.dinner, a.avg.breakfast, a.avg.snack, a.avg.lunch, a.top, a.total], [2, 800, 150, 100, 0, 'dinner', 1050]);
  eq(mealSlotAverages([], '2026-12-04'), { days: 0, total: 0, avg: { breakfast: 0, lunch: 0, dinner: 0, snack: 0 }, top: null });
});

/* ---------- Google カレンダーに追加（v2.22.0） ---------- */
test('Google カレンダー: 時刻ありは 1 時間（日をまたぐ）、なしは終日', () => {
  const q = (p) => new URL(googleCalendarUrl(p)).searchParams;
  const a = q({ date: '2026-12-10', time: '19:30', kind: 'strength', title: 'ジム', memo: '' });
  eq([a.get('action'), a.get('text'), a.get('dates'), a.get('ctz')], ['TEMPLATE', 'ジム', '20261210T193000/20261210T203000', 'Asia/Tokyo']);
  eq(q({ date: '2026-12-31', time: '23:30', kind: 'jog', title: '', memo: '' }).get('dates'), '20261231T233000/20270101T003000');
  const c = q({ date: '2026-12-31', time: '', kind: 'other', title: '', memo: 'メモ' });
  eq([c.get('dates'), c.get('ctz'), c.get('text'), c.get('details')], ['20261231/20270101', null, 'どの運動でも', 'STRIDE の運動の予定（どの運動でも）\nメモ']);
});
