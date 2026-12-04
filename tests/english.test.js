// 英語の学習（v2.21.0。docs/design-english.md 7.1）
import { test, eq } from './harness.js';
import { addDays } from '../js/calc.js';
import { englishPlan, fmtHM, streakTimeline, studyStreak, weeklyStudy } from '../js/english.js';
import { defaultData, normalize } from '../js/storage.js';
import { evaluateBadges } from '../js/badges.js';
import * as cloud from '../js/cloud.js';

const TODAY = '2026-12-10'; // 木曜日
const S = (id, date, minutes, kind = 'vocab') => ({ id, date, kind, minutes, material: '', memo: '' });
/** 今日まで days 日、毎日 min 分 */
const daily = (days, min) => Array.from({ length: days }, (_, i) => S(`s${i}`, addDays(TODAY, -i), min));
const data = (patch) => normalize({ ...defaultData(), ...patch });

test('英語: 時間の表示', () => eq([fmtHM(270), fmtHM(20), fmtHM(120)], ['4 時間 30 分', '20 分', '2 時間']));

test('英語: 連続日数（今日なしなら昨日から・途中で切れる）', () => {
  eq(studyStreak(daily(3, 10), TODAY), 3);
  eq(studyStreak([S('a', '2026-12-06', 10), S('b', '2026-12-08', 10), S('c', '2026-12-09', 10)], TODAY), 2);
  eq(studyStreak([], TODAY), 0);
});

test('英語: 逆算（残り・必要なペース・直近 7 日・今のペース・見込み）', () => {
  const p = englishPlan({ examDate: '2027-01-09', targetHours: 10, hoursBefore: 1 }, daily(14, 30), TODAY);
  eq([p.totalMin, p.days, p.targetMin, p.remainMin, p.progress], [480, 30, 600, 120, 80]);
  eq([p.needPerDay, p.needPerWeek, p.last7, p.pacePerDay], [4, 28, 210, 30]);
  eq([p.projectedMin, p.reach, p.streak], [1380, true, 14]);
});
test('英語: 足りない見込み', () => {
  const p = englishPlan({ examDate: '2027-01-09', targetHours: 100, hoursBefore: 0 }, daily(10, 20), TODAY);
  eq([p.pacePerDay, p.projectedMin, p.reach], [20, 800, false]); // 200 ＋ 20 × 30
});
test('英語: 記録 7 日未満は見込みを出さない・未来の記録は数えない', () => {
  const p = englishPlan({ examDate: '2027-01-09', targetHours: 10 }, [...daily(3, 30), S('f', addDays(TODAY, 1), 60)], TODAY);
  eq([p.totalMin, p.pacePerDay, p.projectedMin, p.reach], [90, null, null, null]);
});
test('英語: 達成済み・試験日を過ぎた・未設定', () => {
  const done = englishPlan({ examDate: '2027-01-09', targetHours: 10, hoursBefore: 20 }, [], TODAY);
  eq([done.remainMin, done.progress], [0, 100]);
  const past = englishPlan({ examDate: '2026-12-01', targetHours: 10 }, daily(10, 30), TODAY);
  eq([past.days, past.needPerWeek, past.projectedMin], [-9, null, null]);
  const none = englishPlan({ examDate: null, targetHours: null }, daily(10, 30), TODAY);
  eq([none.days, none.targetMin, none.progress, none.needPerWeek], [null, null, null, null]);
});
test('英語: 週ごとの合計（月曜始まり）と、最長の連続日数', () => {
  eq(weeklyStudy([S('a', '2026-12-01', 20), S('b', '2026-12-07', 30), S('c', '2026-12-10', 10)], TODAY, 2),
    [{ date: '2026-11-30', minutes: 20 }, { date: '2026-12-07', minutes: 40 }]);
  eq(streakTimeline(['2026-12-01', '2026-12-02', '2026-12-04', '2026-12-05', '2026-12-06'].map((d, i) => S(`x${i}`, d, 10))).map((p) => p.value),
    [1, 2, 2, 2, 3]);
});

test('英語: 保存データの検証（不正な記録は除く・知らない種類は「その他」）', () => {
  const d = data({ studies: [
    S('ok', '2026-12-01', 30, 'listening'), S('zero', '2026-12-01', 0), S('over', '2026-12-01', 601),
    S('bad', '2026/12/01', 30), S('kind', '2026-12-02', 15, 'dance'), { ...S('mat', '2026-12-03', 10), material: '  問題集  ' },
  ] });
  eq(d.studies.map((r) => r.id), ['ok', 'kind', 'mat']);
  eq([d.studies[1].kind, d.studies[2].material], ['other', '問題集']);
  const s = normalize({ ...defaultData(), settings: { english: { enabled: true, examDate: 'x', targetHours: 5000, hoursBefore: -1, materials: ['a', 'a', ''] } } }).settings.english;
  eq(s, { enabled: true, examName: '英検準2級', examDate: null, targetHours: null, hoursBefore: 0, materials: ['a'] });
});
test('英語: v2.20.0 の形のデータ（英語なし）を読んでも、既存の記録は変わらない', () => {
  const old = {
    schemaVersion: 2, settings: { heightCm: 160, recordTypes: { strength: true, jog: false, activity: true } },
    weights: [{ id: 'w', date: '2026-12-01', weightKg: 60, bodyFatPct: null, memo: '' }], strength: [], jogs: [], daily: [],
    activities: [{ id: 'a', date: '2026-12-02', name: 'ダンス', minutes: 60, memo: '' }],
    meals: [{ id: 'm', date: '2026-12-02', slot: 'lunch', text: 'うどん', kcal: 400, items: [], note: '' }],
  };
  const d = normalize(JSON.parse(JSON.stringify(old)));
  eq([d.weights, d.activities, d.meals.map((m) => [m.id, m.kcal])], [old.weights, old.activities, [['m', 400]]]);
  eq([d.settings.recordTypes, d.studies, d.settings.english.enabled], [{ strength: true, jog: false, activity: true }, [], false]);
});

test('英語: バッジは英語を使う人だけ・3 日連続で獲得', () => {
  eq(evaluateBadges(data({})).some((b) => b.group === '英語'), false);
  const on = evaluateBadges(data({ studies: daily(3, 10) }));
  eq([on.find((b) => b.id === 'eng3').earned, on.find((b) => b.id === 'eng7').earned], [TODAY, null]);
});
test('英語: 同期で 2 台の端末の記録が両方残る', () => {
  const local = data({ studies: [S('a', '2026-12-01', 10), S('l', '2026-12-02', 20)] });
  const remote = data({ studies: [S('a', '2026-12-01', 10), S('r', '2026-12-02', 30)] });
  eq(cloud.mergeRecords({ studies: ['a'] }, local, remote).studies.map((x) => x.id).sort(), ['a', 'l', 'r']);
});
