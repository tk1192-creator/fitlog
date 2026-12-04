// ホームの「英検までの目標」（v2.21.0。docs/design-english.md）。英語の記録を使う設定のときだけ出す
import { todayStr } from '../calc.js';
import { englishEnabled, englishPlan, fmtHM, last7Days } from '../english.js';
import { fmtDateLong, h } from '../ui.js';
import { stat } from './home-goal.js';

const WD = ['日', '月', '火', '水', '木', '金', '土'];

export function englishCard(app) {
  if (!englishEnabled(app.data)) return null;
  const e = app.data.settings.english;
  const studies = app.data.studies || [];
  const today = todayStr();
  const p = englishPlan(e, studies, today);
  const card = h('section', { class: 'card english-card' }, h('h2', { class: 'card-title', text: `${e.examName}までの目標` }));

  if (e.examDate) {
    card.append(h('p', { class: 'checkup-date' }, `${fmtDateLong(e.examDate)} の試験まで `,
      h('strong', { text: p.days > 0 ? `あと ${p.days} 日` : p.days === 0 ? '今日' : '過ぎました' })));
  }
  const done = p.remainMin === 0;
  const short = p.needPerWeek != null && p.last7 < p.needPerWeek;
  card.append(h('div', { class: 'stats' },
    stat('これまで', fmtHM(p.totalMin), p.targetMin ? `目標 ${e.targetHours} 時間` : '目標の時間は未設定'),
    stat('連続', `${p.streak} 日`, p.streak ? '今日も続けよう' : '今日から始めよう'),
    stat('直近 7 日', fmtHM(p.last7), p.needPerWeek == null ? '' : short ? `必要なペースまで あと ${fmtHM(p.needPerWeek - p.last7)}` : '必要なペースを達成'),
    stat('必要なペース（1 週）', done ? '達成！' : p.needPerWeek == null ? '-' : fmtHM(p.needPerWeek), done ? '目標の時間に届いています' : p.needPerDay == null ? '' : `1 日 約 ${fmtHM(p.needPerDay)}`),
  ));
  if (p.progress != null) {
    card.append(
      h('div', { class: 'progress', role: 'progressbar', 'aria-label': '目標の学習時間までの進み具合', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': String(p.progress) },
        h('div', { class: 'progress-bar', style: `width:${p.progress}%` })),
      h('p', { class: 'card-note', text: `目標の学習時間（${e.targetHours} 時間）の ${p.progress}%` }),
    );
  }
  card.append(weekBars(studies, today));

  if (!e.examDate || !e.targetHours) {
    card.append(h('p', { class: 'card-note', text: '設定の「英語の学習」で受ける試験の日と目標の学習時間を入れると、必要なペースを出します。' }),
      h('button', { type: 'button', class: 'btn btn-sm', text: '設定を開く', onclick: () => app.navigate('settings', { focus: 'english' }) }));
  } else if (p.days < 0) {
    card.append(h('p', { class: 'card-note', text: '試験日を過ぎました。設定で次の目標（試験の名前・日・学習時間）を入れてください。' }));
  } else if (!done && p.projectedMin != null) {
    card.append(h('p', { class: `notice ${p.reach ? '' : 'notice-warn'}`, text: p.reach
      ? `✅ 今のペース（1 日 約 ${fmtHM(p.pacePerDay)}）なら、試験日までに 約 ${fmtHM(p.projectedMin)}。目標に届く見込みです`
      : `⚠ 今のペース（1 日 約 ${fmtHM(p.pacePerDay)}）だと、試験日までに 約 ${fmtHM(p.projectedMin)}。目標まで 約 ${fmtHM(p.targetMin - p.projectedMin)} 足りません` }));
  } else if (!done) {
    card.append(h('p', { class: 'card-note', text: '1 週間記録すると、今のペースでの見込みを出します。' }));
  }
  card.append(h('button', { type: 'button', class: 'btn btn-block', text: '＋ 英語を記録する', onclick: () => app.navigate('records', { type: 'english' }) }));
  return card;
}

/** 直近 7 日の棒（1 日ごとの分） */
function weekBars(studies, today) {
  const days = last7Days(studies, today);
  const max = Math.max(30, ...days.map((d) => d.minutes));
  return h('div', { class: 'eng-week', role: 'img', 'aria-label': `直近 7 日の学習時間：${days.map((d) => `${Number(d.date.slice(8))}日 ${d.minutes} 分`).join('、')}` },
    days.map((d) => h('span', { class: `eng-day${d.date === today ? ' today' : ''}`, 'aria-hidden': 'true' },
      h('small', { class: 'eng-min', text: d.minutes ? String(d.minutes) : '' }),
      h('span', { class: 'eng-bar' }, h('i', { style: `height:${Math.round((d.minutes / max) * 100)}%` })),
      h('small', { text: WD[new Date(`${d.date}T00:00:00`).getDay()] }))));
}
