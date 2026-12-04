// ホーム画面の「目標」と「今週の運動」カード
import { addDays, daysBetween, energyPlan, exerciseDays, fmtInt, fmtNum, startWeight, streakWeeks, todayStr, weekStart, weeklyChangeNeeded } from '../calc.js';
import { goalDirection, meetsGoal } from '../pb.js';
import { INTAKE_MIN_DAYS, calorieBalance, dietTarget, estimatedExpenditure, forecastGoal, weightTrend } from '../trend.js';
import { evaluateBadges, milestoneState } from '../badges.js';
import { trackGraphic } from './track.js';
import { fmtDateLong, h } from '../ui.js';

export function stat(label, value, sub) {
  return h('div', { class: 'stat' },
    h('span', { class: 'stat-label', text: label }),
    h('span', { class: 'stat-value', text: value }),
    sub ? h('span', { class: 'stat-sub', text: sub }) : null,
  );
}

export function signed(v, digits = 1) {
  const n = Number(fmtNum(v, digits));
  if (n === 0) return '±0';
  return (n > 0 ? '+' : '') + fmtNum(v, digits);
}

export function goalCards(app, latest) {
  return [goalCard(app, latest), energyCard(app, latest), weekCard(app)];
}

/* ---------- 目標 ---------- */

function goalCard(app, latest) {
  const { targetWeightKg: target, targetDate } = app.data.settings;
  const card = h('section', { class: 'card' }, h('h2', { class: 'card-title', text: '目標' }));
  if (!target) {
    card.append(
      h('p', { class: 'card-note', text: '目標体重を設定すると、残りの体重や 1 週間あたりの目安を表示します。' }),
      h('button', { type: 'button', class: 'btn btn-block', text: '目標を設定する', onclick: () => app.navigate('settings') }),
    );
    return card;
  }

  const today = todayStr();
  const start = startWeight(app.data.weights);
  const direction = goalDirection(app.data.weights, target);
  const remain = latest.weightKg - target; // 減量なら正
  const reached = meetsGoal(latest.weightKg, target, direction);

  // 進捗（開始時 → 目標 のうち、どこまで来たか）
  let progress = null;
  if (start && direction) {
    const total = Math.abs(start.weightKg - target);
    const done = direction === 'loss' ? start.weightKg - latest.weightKg : latest.weightKg - start.weightKg;
    progress = Math.max(0, Math.min(100, Math.round((done / total) * 100)));
  }

  // トラックの絵を出すとき（開始時と目標の向きが分かるとき）は、目標体重と残りは絵の中に書くので重ねて出さない
  const stats = progress != null ? [] : [
    stat('目標体重', `${fmtNum(target)}kg`),
    stat('目標まで', reached ? '達成！' : `あと ${fmtNum(Math.abs(remain))}kg`, reached ? '目標を達成しています' : direction === 'gain' ? '増量' : '減量'),
  ];

  if (targetDate) {
    const days = daysBetween(today, targetDate);
    const need = weeklyChangeNeeded(latest.weightKg, target, today, targetDate);
    stats.push(stat('目標達成日まで', days > 0 ? `残り ${days}日` : days === 0 ? '今日' : '期日超過', fmtDateLong(targetDate)));
    if (!reached && need != null) {
      const perWeek = Math.abs(need);
      stats.push(stat('1週間あたりの目安', `${need > 0 ? '-' : '+'}${fmtNum(perWeek, 2)}kg`, paceNote(perWeek, latest.weightKg)));
    }
  }

  // 今のペースと達成見込み（直近 4 週の体重の傾向）
  const trend = weightTrend(app.data.weights, today);
  if (trend) {
    stats.push(stat('今のペース', `${signed(trend.perWeek, 2)}kg/週`, '直近 4 週の傾向'));
    if (!reached) stats.push(forecastStat(forecastGoal(trend, target, today), direction, targetDate, today));
  }

  card.append(h('div', { class: 'stats' }, stats));
  if (!trend) card.append(h('p', { class: 'card-note', text: '体重を 2 週間以上（5 回以上）記録すると、今のペースと目標の達成見込みを表示します。' }));
  // 400m トラック：開始時から目標までを 1 周として、今どこまで来たか（タイトルのすぐ下に置く）
  if (progress != null) {
    const track = h('div', { class: 'track-box' }, trackGraphic(progress, {
      title: `目標 ${fmtNum(target)}kg`,
      value: reached ? '達成！' : `あと ${fmtNum(Math.abs(remain))}kg`,
      sub: app.data.settings.hideWeight ? `${progress}% 達成` : `${progress}%（開始 ${fmtNum(start.weightKg)}kg から）`,
    }));
    card.insertBefore(track, card.children[1]);
  }
  // 次の節目（目標までを 1kg ごとに区切ったもの。7 日平均で判定）
  const ms = reached ? null : milestoneState(app.data);
  if (ms && ms.next != null) {
    card.append(h('p', { class: 'milestone-note' },
      '🎯 次の節目 ', h('strong', { text: `${fmtNum(ms.next)}kg` }), ' まで あと ', h('strong', { text: `${fmtNum(ms.remain, 1)}kg` }),
      h('span', { class: 'milestone-sub', text: app.data.settings.hideWeight ? `（節目 ${ms.reached.length}/${ms.steps.length} 達成）` : `（7 日平均 ${fmtNum(ms.current, 1)}kg・節目 ${ms.reached.length}/${ms.steps.length} 達成）` }),
    ));
  }
  return card;
}

/** 達成見込み（今のペースが続いた場合に目標体重に届く日） */
function forecastStat(f, direction, targetDate, today) {
  if (f.status === 'ok') {
    const [y, m, d] = f.date.split('-').map(Number);
    let sub = 'このペースが続いた場合';
    if (targetDate && targetDate >= today) {
      const gap = daysBetween(f.date, targetDate); // 正なら目標日より早い
      sub = gap > 0 ? `目標日より ${gap} 日早い見込み` : gap < 0 ? `⚠ 目標日より ${-gap} 日遅れる見込み` : '目標日ちょうどの見込み';
    }
    return stat('達成見込み', `${y}/${m}/${d}`, sub);
  }
  const text = {
    reached: ['もうすぐ', '傾向では目標に届いています'],
    flat: ['横ばい', '体重がほとんど変わっていません'],
    away: ['逆向き', direction === 'gain' ? '体重が減る傾向です' : '体重が増える傾向です'],
    far: ['2 年以上先', '今のペースでは時間がかかります'],
  }[f.status];
  return stat('達成見込み', text[0], text[1]);
}

/** 1 週間あたりの変化量が大きすぎないかの目安（体重の 1%/週 を超えたら注意） */
function paceNote(perWeek, weightKg) {
  return perWeek > weightKg * 0.01 ? '⚠ 急なペースです。期日の見直しも検討を' : '無理のないペースです';
}

/* ---------- 今日のカロリー・歩数 ---------- */

function meter(label, value, unit, target, cls, sub) {
  const pct = target > 0 && value != null ? Math.min(100, Math.round((value / target) * 100)) : 0;
  return h('div', { class: 'meter' },
    h('div', { class: 'meter-head' },
      h('span', { text: label }),
      h('span', {}, h('strong', { text: value == null ? '-' : fmtInt(value) }), ` / ${target ? fmtInt(target) : '-'} ${unit}`),
    ),
    h('div', { class: 'meter-track', role: 'progressbar', 'aria-label': label, 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': String(pct) },
      h('div', { class: `meter-fill ${cls}`, style: `width:${pct}%` }),
    ),
    sub ? h('p', { class: 'meter-sub', text: sub }) : null,
  );
}

function energyCard(app, latest) {
  const s = app.data.settings;
  const today = todayStr();
  const rec = app.data.daily.find((x) => x.date === today);
  const plan = energyPlan({ ...s, weightKg: latest.weightKg, today });
  const card = h('section', { class: 'card kcal-detail' }, h('h2', { class: 'card-title', text: 'カロリーの目標と収支' }));

  if (!plan) {
    card.append(
      h('p', { class: 'card-note', text: '設定で性別を入力すると、基礎代謝と 1 日のカロリーの目安を表示します。' }),
      h('button', { type: 'button', class: 'btn btn-block', text: '性別を設定する', onclick: () => app.navigate('settings') }),
    );
  } else {
    const dt = dietTarget(plan, latest.weightKg, s.targetWeightKg);
    const target = dt.kcal;
    const basisText = dt.basis === 'date' ? `目標日 ${fmtDateLong(s.targetDate)} に ${fmtNum(s.targetWeightKg)}kg`
      : dt.basis === 'pace' ? '週 0.5kg 減のペース（目標日を入れると合わせて計算）' : '今の体重を保つ量';
    card.append(h('div', { class: 'stats stats-3' },
      stat('基礎代謝', `${fmtInt(plan.bmr)}`, s.bmrOverride ? '体重計の値（設定）' : '寝ていても使う量（計算式）'),
      stat('維持に必要', `${fmtInt(plan.tdee)}`, `今の体重を保つ量（×${plan.factor}）`),
      stat('ダイエットの目標', `${fmtInt(target)}`, `1 日の摂取 kcal`),
    ));
    card.append(h('p', { class: 'card-note', text: `目標の根拠：${basisText}。年齢・身長・体重・性別・活動量から計算しています。` }));
    if (plan.belowBmr) {
      card.append(h('p', { class: 'notice notice-warn', text: '⚠ 摂取の目安が基礎代謝を下回っています。無理な減量ペースなので、目標達成日を延ばすことを検討してください。' }));
    }
    const k = rec?.intakeKcal ?? null;
    const over = k != null && k > target;
    const sign = (v) => `${v > 0 ? '+' : v < 0 ? '−' : '±'}${fmtInt(Math.abs(v))}`;
    card.append(meter('今日の摂取', k, 'kcal', target, over ? 'over' : 'kcal',
      k == null ? 'まだ記録がありません（食事を記録すると自動で入ります）'
        : `目標より ${sign(k - target)} kcal（維持より ${sign(k - plan.tdee)} kcal）${over ? '　⚠ 目標を超えています' : ''}`));
    card.append(balanceChart(calorieBalance(app.data, today, target, plan.tdee), sign));
    card.append(expenditureNote(app, plan, today));
  }

  const st = rec?.steps ?? null;
  const done = st != null && st >= s.stepGoal;
  card.append(meter('歩数', st, '歩', s.stepGoal, done ? 'done' : '',
    st == null ? 'まだ記録がありません' : done ? '今日の目標達成！' : `目標まであと ${fmtInt(s.stepGoal - st)} 歩`));
  card.append(h('button', { type: 'button', class: 'btn btn-block', text: '＋ 食事を記録', onclick: () => app.navigate('records', { type: 'meal' }) }));
  card.append(h('p', { class: 'card-note', text: '基礎代謝は国立健康・栄養研究所の式による推定値、カロリーは脂肪 1kg ≒ 7,200kcal で計算した目安です。' }));
  return card;
}

/** 直近 7 日の収支（目標との差）の棒と、維持との差の合計を脂肪の量に直したもの */
function balanceChart(b, sign) {
  const max = Math.max(300, ...b.rows.map((r) => Math.abs(r.vsTarget || 0)));
  const box = h('div', { class: 'balance' },
    h('h3', { class: 'balance-title', text: '直近 7 日の収支（目標との差）' }),
    h('ul', { class: 'balance-rows' }, b.rows.map((r) => {
      const v = r.vsTarget;
      const w = v == null ? 0 : Math.round((Math.abs(v) / max) * 50);
      const [, mo, da] = r.date.split('-').map(Number);
      return h('li', { class: 'balance-row', 'aria-label': `${mo}/${da} ${v == null ? '記録なし' : `目標より ${sign(v)} kcal`}` },
        h('span', { class: 'b-date', text: `${mo}/${da}` }),
        h('span', { class: 'b-track', 'aria-hidden': 'true' },
          v == null ? null : h('span', { class: `b-bar ${v > 0 ? 'plus' : 'minus'}`, style: v > 0 ? `left:50%;width:${w}%` : `right:50%;width:${w}%` })),
        h('span', { class: `b-val${v > 0 ? ' plus' : ''}`, text: v == null ? '-' : sign(v) }));
    })),
  );
  if (b.recorded) {
    box.append(h('p', { class: `balance-sum${b.sumMaintain > 0 ? ' plus' : ''}` },
      `記録した ${b.recorded} 日で、維持より合計 `, h('strong', { text: `${sign(b.sumMaintain)} kcal` }),
      `（脂肪にすると 約 ${b.fatKg > 0 ? '+' : ''}${fmtNum(b.fatKg, 2)}kg 分）`));
  } else {
    box.append(h('p', { class: 'card-note', text: '食事を記録すると、日ごとの収支が出ます。' }));
  }
  box.append(h('p', { class: 'card-note', text: '青＝目標より少なく食べた日、赤＝目標より多く食べた日。今日は食べ終わっていないので合計に入れていません。' }));
  return box;
}

/** 記録から見た実際の消費（食事の記録と体重の変化から逆算） */
function expenditureNote(app, plan, today) {
  const e = estimatedExpenditure(app.data, today);
  let text;
  if (!e) text = '体重を 2 週間以上・食事を 14 日以上記録すると、記録から見た「実際の消費」を推定します。';
  else if (e.status === 'short') text = `食事をあと ${INTAKE_MIN_DAYS - e.have} 日記録すると、記録から見た「実際の消費」を推定します（直近 4 週で ${e.have} 日）。`;
  else if (e.status === 'odd') text = '食事の記録と体重の変化が合わないため、実際の消費を推定できません（食事の記録漏れがないか確認してください）。';
  if (text) return h('p', { class: 'card-note', text });
  const diff = e.tdee - plan.tdee;
  return h('div', { class: 'estimate' },
    h('div', { class: 'estimate-head' },
      h('span', { text: '記録から見た実際の消費' }),
      h('span', {}, h('strong', { text: fmtInt(e.tdee) }), ' kcal/日'),
    ),
    h('p', { class: 'meter-sub', text: `直近 4 週：平均摂取 ${fmtInt(e.avgIntake)}kcal（${e.days} 日）・体重 ${signed(e.perWeek, 2)}kg/週。式の目安より ${diff >= 0 ? `${fmtInt(diff)}kcal 多い` : `${fmtInt(-diff)}kcal 少ない`}` }),
  );
}

/* ---------- 今週の運動 ---------- */

function weekCard(app) {
  const today = todayStr();
  const goal = app.data.settings.weeklyGoalDays;
  const days = exerciseDays(app.data);
  const monday = weekStart(today);
  const week = Array.from({ length: 7 }, (_, i) => addDays(monday, i));
  const strengthDays = new Set(app.data.strength.map((r) => r.date));
  const jogDays = new Set(app.data.jogs.map((r) => r.date));
  const actDays = new Set((app.data.activities || []).map((r) => r.date));
  const count = week.filter((d) => days.has(d)).length;
  const streak = streakWeeks(days, goal, today);
  const achieved = count >= goal;

  return h('section', { class: 'card' },
    h('h2', { class: 'card-title', text: '今週の運動' }),
    h('div', { class: 'week-head' },
      h('span', { class: 'week-count' }, h('strong', { text: String(count) }), ` / ${goal} 日`),
      achieved ? h('span', { class: 'badge', text: '今週の目標達成！' }) : h('span', { class: 'card-note', text: `あと ${goal - count} 日` }),
    ),
    h('ol', { class: 'week-dots', 'aria-label': '今週の運動した日' },
      week.map((d, i) => {
        const s = strengthDays.has(d);
        const j = jogDays.has(d);
        const a = actDays.has(d);
        const label = ['月', '火', '水', '木', '金', '土', '日'][i];
        const what = [s ? '筋トレ' : null, j ? 'ジョギング' : null, a ? 'ダンス・その他' : null].filter(Boolean).join('・') || (d > today ? '' : 'なし');
        return h('li', { class: `week-day${d === today ? ' today' : ''}`, 'aria-label': `${label}曜日 ${what}` },
          h('span', { class: 'wd', text: label }),
          h('span', { class: 'marks' },
            s ? h('i', { class: 'mark mark-strength' }) : null,
            j ? h('i', { class: 'mark mark-jog' }) : null,
            a ? h('i', { class: 'mark mark-activity' }) : null,
            !s && !j && !a ? h('i', { class: 'mark mark-none' }) : null,
          ),
        );
      }),
    ),
    h('p', { class: 'streak' }, '🔥 連続達成 ', h('strong', { text: `${streak} 週` }), streak ? '' : '（今週から始めましょう）'),
    badgeLink(app),
    h('button', { type: 'button', class: 'btn btn-block week-plan-btn', text: '＋ 運動の予定を入れる', onclick: () => app.navigate('calendar', { date: todayStr() }) }),
  );
}

/** バッジの獲得数（タップでバッジの一覧へ） */
function badgeLink(app) {
  const all = evaluateBadges(app.data);
  const got = all.filter((b) => b.earned).length;
  return h('button', { type: 'button', class: 'week-badges', onclick: () => app.navigate('charts', { kind: 'bests' }) },
    h('span', {}, '🏅 バッジ ', h('strong', { text: `${got} / ${all.length}` })),
    h('span', { 'aria-hidden': 'true', text: '›' }));
}
