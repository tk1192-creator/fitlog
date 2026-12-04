// ホームの「次の健診までの目標」（v2.20.0）。設定で健診日と目標体重を入れたときだけ出す
import { fmtInt, fmtNum, latestWeight, todayStr } from '../calc.js';
import { checkupPlan, weightTrend } from '../trend.js';
import { fmtDateLong, h } from '../ui.js';
import { stat } from './home-goal.js';

export function checkupCard(app) {
  const c = app.data.settings.checkup;
  const latest = latestWeight(app.data.weights);
  if (!c || !latest) return null;
  const today = todayStr();
  const p = checkupPlan(c, latest.weightKg, app.data.settings.heightCm, weightTrend(app.data.weights, today), today);
  const card = h('section', { class: 'card checkup-card' },
    h('h2', { class: 'card-title', text: '次の健診までの目標' }),
    h('p', { class: 'checkup-date' }, `${fmtDateLong(c.date)} まで `, h('strong', { text: p.days > 0 ? `あと ${p.days} 日` : p.days === 0 ? '今日' : '過ぎました' })),
  );
  const done = p.remain <= 0;
  card.append(h('div', { class: 'stats' },
    stat('今', `${fmtNum(latest.weightKg)}kg`, p.bmiNow ? `BMI ${p.bmiNow}` : ''),
    stat('健診の目標', `${fmtNum(c.targetKg)}kg`, p.bmiTarget ? `BMI ${p.bmiTarget}` : ''),
    stat('あと', done ? '達成！' : `${fmtNum(p.remain)}kg`, done ? '目標に届いています' : p.fromLast != null ? `前回の健診から ${p.fromLast > 0 ? '+' : ''}${fmtNum(p.fromLast)}kg` : ''),
    stat('必要なペース', done || p.perWeek == null ? '-' : `−${fmtNum(p.perWeek, 2)}kg/週`, done || p.kcalPerDay == null ? '' : `1 日 約 ${fmtInt(p.kcalPerDay)} kcal 減らす`),
  ));
  if (p.progress != null) {
    card.append(
      h('div', { class: 'progress', role: 'progressbar', 'aria-label': '前回の健診から目標までの進み具合', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': String(p.progress) },
        h('div', { class: 'progress-bar', style: `width:${p.progress}%` })),
      h('p', { class: 'card-note', text: `前回の健診（${fmtNum(c.lastKg)}kg）から目標までの ${p.progress}%` }),
    );
  }
  if (!done && p.projected != null) {
    card.append(h('p', { class: `notice ${p.reach ? '' : 'notice-warn'}`, text: p.reach
      ? `✅ 今のペースなら、${p.reachDate ? `${fmtDateLong(p.reachDate)}ごろ` : '健診日までに'}目標に届く見込みです`
      : `⚠ 今のペースだと、健診日に 約 ${fmtNum(p.projected)}kg の見込みです（目標まで あと ${fmtNum(p.projected - c.targetKg)}kg 足りない）` }));
  } else if (!done) {
    card.append(h('p', { class: 'card-note', text: '体重を 2 週間以上（5 回以上）記録すると、健診日の見込みを出します。' }));
  }
  return card;
}
