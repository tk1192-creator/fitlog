// 英語の学習（v2.21.0。docs/design-english.md）：目標からの逆算・連続日数・週ごとの合計（純粋関数）
import { addDays, daysBetween, weekStart } from './calc.js';

export const STUDY_KINDS = [
  ['vocab', '単語・熟語'], ['grammar', '文法'], ['reading', '読む（長文）'], ['listening', '聞く（リスニング）'],
  ['writing', '書く（作文）'], ['speaking', '話す（英会話・面接練習）'], ['pastexam', '過去問・模試'], ['other', 'その他'],
];
export const STUDY_KIND_LABEL = Object.fromEntries(STUDY_KINDS);
export const DEFAULT_EXAM_NAME = '英検準2級';
export const EIKEN_URL = 'https://www.eiken.or.jp/eiken/'; // 試験日はコードに持たず、公式サイトで確かめて設定で入れてもらう
const PACE_WINDOW = 28; // 今のペースは直近 4 週で見る
const PACE_MIN_DAYS = 7; // 記録を始めて 7 日未満は見込みを出さない

/** 英語の記録を使う設定か */
export const englishEnabled = (data) => Boolean(data.settings.english && data.settings.english.enabled);
/** 英語を表示するか（設定がオフでも、記録があれば消えたように見せない） */
export const englishShown = (data) => englishEnabled(data) || (data.studies || []).length > 0;

const sumMin = (list) => list.reduce((a, r) => a + r.minutes, 0);

/** 「4 時間 30 分」「20 分」 */
export function fmtHM(min) {
  const m = Math.round(min);
  const hh = Math.floor(m / 60);
  return hh ? `${hh} 時間${m % 60 ? ` ${m % 60} 分` : ''}` : `${m} 分`;
}

/** 今日（記録がなければ昨日）から遡って続いている日数（習慣の habitStreak と同じ数え方） */
export function studyStreak(studies, today) {
  const days = new Set(studies.map((r) => r.date));
  let d = days.has(today) ? today : addDays(today, -1);
  let n = 0;
  while (days.has(d)) { n++; d = addDays(d, -1); }
  return n;
}

/** 直近 count 週（月曜始まり）の合計分 [{date: 月曜, minutes}] */
export function weeklyStudy(studies, today, count = 12) {
  const first = addDays(weekStart(today), -7 * (count - 1));
  return Array.from({ length: count }, (_, i) => {
    const from = addDays(first, 7 * i);
    const to = addDays(from, 6);
    return { date: from, minutes: sumMin(studies.filter((r) => r.date >= from && r.date <= to)) };
  });
}

/** 直近 7 日（今日を含む）の日ごとの合計分 [{date, minutes}] */
export function last7Days(studies, today) {
  return Array.from({ length: 7 }, (_, i) => {
    const date = addDays(today, i - 6);
    return { date, minutes: sumMin(studies.filter((r) => r.date === date)) };
  });
}

/**
 * 試験日・目標時間からの逆算と、今のペースでの見込み。分で返す。
 * @param english settings.english / studies 英語の記録 / today 'YYYY-MM-DD'
 */
export function englishPlan(english, studies, today) {
  const done = studies.filter((r) => r.date <= today);
  const totalMin = sumMin(done) + Math.round((english.hoursBefore || 0) * 60);
  const inRange = (from) => sumMin(done.filter((r) => r.date >= from));
  const first = done.reduce((a, r) => (a == null || r.date < a ? r.date : a), null);
  const tracked = first ? daysBetween(first, today) + 1 : 0;
  const win = Math.min(PACE_WINDOW, tracked);
  const pacePerDay = tracked >= PACE_MIN_DAYS ? inRange(addDays(today, -(win - 1))) / win : null;

  const days = english.examDate ? daysBetween(today, english.examDate) : null;
  const targetMin = english.targetHours ? english.targetHours * 60 : null;
  const remainMin = targetMin != null ? Math.max(0, targetMin - totalMin) : null;
  const future = days != null && days > 0;
  const needPerDay = future && remainMin != null ? remainMin / days : null;
  const projectedMin = future && pacePerDay != null ? Math.round(totalMin + pacePerDay * days) : null;
  return {
    days, totalMin, targetMin, remainMin,
    progress: targetMin ? Math.min(100, Math.round((totalMin / targetMin) * 100)) : null,
    needPerDay: needPerDay == null ? null : Math.round(needPerDay),
    needPerWeek: needPerDay == null ? null : Math.round(needPerDay * 7),
    last7: inRange(addDays(today, -6)),
    pacePerDay: pacePerDay == null ? null : Math.round(pacePerDay),
    projectedMin,
    reach: projectedMin != null && targetMin != null ? projectedMin >= targetMin : null,
    streak: studyStreak(done, today),
  };
}

/** バッジ用：その日までの最長の連続日数 [{date, value}] */
export function streakTimeline(studies) {
  const dates = [...new Set(studies.map((r) => r.date))].sort();
  const out = [];
  let run = 0;
  let best = 0;
  dates.forEach((d, i) => {
    run = i && addDays(dates[i - 1], 1) === d ? run + 1 : 1;
    best = Math.max(best, run);
    out.push({ date: d, value: best });
  });
  return out;
}
