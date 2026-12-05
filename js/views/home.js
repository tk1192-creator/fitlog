// ホーム画面（ダッシュボード）
import { addDays, bmi, bmiCategory, energyPlan, exerciseDays, fmtInt, fmtNum, latestWeight, startWeight, todayStr, weekStart } from '../calc.js';
import { calorieBalance, dietTarget } from '../trend.js';
import { fmtDateShort, h } from '../ui.js';
import { goalCards, signed } from './home-goal.js';
import { reviewCard } from './home-review.js';
import { todayCard } from './home-today.js';
import { familyCard, familyNotice } from './home-family.js';
import { mealsCard } from './home-meals.js';
import { checkupCard } from './home-checkup.js';
import { englishCard } from './home-english.js';
import { tasksCard } from './home-tasks.js';
import { homeGoogleCard } from './google-ui.js';
import { getConfig as cloudConfig } from '../cloud.js';

/** iPhone・iPad の Safari で開いているか（ホーム画面のアプリではない） */
function isIOSSafariTab() {
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const standalone = navigator.standalone === true || window.matchMedia('(display-mode: standalone)').matches;
  return ios && !standalone;
}

/** 記録を守るための注意（Safari で開いている／GitHub への保存が未設定） */
function safetyCards(app) {
  const cards = [];
  if (isIOSSafariTab()) {
    cards.push(h('section', { class: 'card home-alert' },
      h('h2', { class: 'card-title', text: 'Safari で開いています' }),
      h('p', { class: 'card-note', text: 'ここで入力した記録は、ホーム画面の STRIDE とは別の場所に保存されます。記録はホーム画面の STRIDE アイコンから開いて入力してください。' }),
    ));
  }
  if (!cloudConfig()) {
    cards.push(h('section', { class: 'card home-alert' },
      h('h2', { class: 'card-title', text: '記録を GitHub に保存しましょう' }),
      h('p', { class: 'card-note', text: '今は記録がこの端末の中にしかありません。ホーム画面のアイコンを削除すると記録も消えます。GitHub への保存を設定すると、入れ直しても PC からでも同じ記録を使えます。' }),
      h('button', { type: 'button', class: 'btn btn-primary btn-block', text: '保存先を設定する', onclick: () => app.navigate('settings') }),
      h('p', { class: 'card-note center' }, h('a', { href: './guide/', text: 'はじめての手引きを見る' })),
    ));
  }
  if (!app.data.settings.heightCm) {
    cards.push(h('section', { class: 'card' },
      h('h2', { class: 'card-title', text: 'プロフィールを入力しましょう' }),
      h('p', { class: 'card-note', text: '身長・年齢・目標体重を入れると、BMI や目標までの残り、カロリーの目安を表示します。' }),
      h('button', { type: 'button', class: 'btn btn-block', text: 'プロフィールを入力する', onclick: () => app.navigate('settings') }),
    ));
  }
  return cards;
}

export function render(root, app) {
  root.append(...safetyCards(app));
  // 家族のカードは一番下（v2.22.0）。先に作るのは、一覧を開いたときに既読にしてから上のお知らせを判定するため
  const family = familyCard(app);
  const notice = familyNotice(app);
  if (notice) root.append(notice);
  const { weights } = app.data;
  const { heightCm } = app.data.settings;
  const latest = latestWeight(weights);
  const start = startWeight(weights);

  if (!latest) {
    root.append(
      h('section', { class: 'hero-card bib' },
        bibBand(''),
        h('h2', { class: 'hero-headline', text: '今日から記録を始めよう' }),
        h('p', { class: 'hero-text', text: '下のボタンから体重を記録すると、ここに現在の体重や BMI が表示されます。' }),
      ),
      quickAdd(app),
      englishCard(app),
      tasksCard(),
      ...[].concat(homeGoogleCard(app) || []),
      ...[].concat(family || []),
      h('p', { class: 'card-note center', text: '動作を試すときは、設定画面の「危険な操作」からサンプルデータを生成できます。' }),
    );
    return;
  }

  const b = bmi(latest.weightKg, heightCm);
  const diff = start && start.id !== latest.id ? latest.weightKg - start.weightKg : null;
  if (app.data.settings.hideWeight && heroState.nav !== app.navCount) {
    root.append(hiddenHero(app));
  } else root.append(h('section', { class: 'hero-card bib', 'aria-label': '今の体重' },
    bibBand(`${fmtDateShort(latest.date)} の記録`),
    h('div', { class: 'hero' },
      h('span', { class: 'hero-value', text: fmtNum(latest.weightKg) }),
      h('span', { class: 'hero-unit', text: 'kg' }),
    ),
    h('div', { class: 'hero-stats' },
      heroStat('BMI', b ? String(b) : '-', bmiCategory(b)),
      heroStat('開始時から', diff == null ? '-' : `${signed(diff)}kg`, start ? `${fmtDateShort(start.date)} ${fmtNum(start.weightKg)}kg` : ''),
      latest.bodyFatPct != null ? heroStat('体脂肪率', `${fmtNum(latest.bodyFatPct)}%`, '') : null,
    ),
  ));

  const strip = calorieStrip(app, latest);
  if (strip) root.append(strip);
  root.append(quickAdd(app));
  root.append(linksCard(app));
  const today = todayCard(app);
  if (today) root.append(today);
  root.append(mealsCard(app));
  const review = reviewCard(app);
  if (review) root.append(review);
  root.append(tasksCard());
  const checkup = checkupCard(app);
  if (checkup) root.append(checkup);
  const english = englishCard(app);
  if (english) root.append(english);
  root.append(...goalCards(app, latest));
  const gcal = homeGoogleCard(app); // 今日と明日の Google の予定（v2.24.0。家族カードの上）
  if (gcal) root.append(gcal);
  if (family) root.append(...[].concat(family));
}

/* ---------- 今日のカロリーの帯（v2.17.0）：目標に対する今日の摂取と、直近 7 日の達成 ---------- */
function calorieStrip(app, latest) {
  const s = app.data.settings;
  const today = todayStr();
  const plan = energyPlan({ ...s, weightKg: latest.weightKg, today });
  const dt = dietTarget(plan, latest.weightKg, s.targetWeightKg);
  if (!dt) return null; // 身長・年齢・性別が未入力（ホームのプロフィールの案内に任せる）
  const b = calorieBalance(app.data, today, dt.kcal, plan.tdee);
  const k = b.today.intake;
  const pct = k == null ? 0 : Math.min(100, Math.round((k / dt.kcal) * 100));
  const over = k != null && k > dt.kcal;
  const ok = b.rows.filter((r) => r.intake != null && r.vsTarget <= 0).length;
  return h('button', {
    type: 'button', class: `kcal-strip${over ? ' over' : ''}`,
    'aria-label': `今日の摂取 ${k == null ? 'まだ記録なし' : `${fmtInt(k)} kcal`}、目標 ${fmtInt(dt.kcal)} kcal。直近 7 日で ${ok} 日達成。詳しく見る`,
    onclick: () => document.querySelector('.kcal-detail')?.scrollIntoView({ behavior: 'smooth', block: 'start' }),
  },
  h('span', { class: 'ks-head' },
    h('span', { class: 'ks-label', text: '今日のカロリー' }),
    h('span', { class: 'ks-num' }, h('strong', { text: k == null ? '0' : fmtInt(k) }), ` / ${fmtInt(dt.kcal)} kcal`)),
  h('span', { class: 'ks-bar', 'aria-hidden': 'true' }, h('span', { style: `width:${pct}%` })),
  h('span', { class: 'ks-foot' },
    h('span', { class: 'ks-left', text: k == null ? '食事を記録すると入ります' : over ? `目標を ${fmtInt(k - dt.kcal)} kcal 超えています` : `あと ${fmtInt(dt.kcal - k)} kcal` }),
    h('span', { class: 'ks-week' },
      h('span', { class: 'ks-dots', 'aria-hidden': 'true' }, b.rows.map((r) => h('i', { class: r.intake == null ? 'none' : r.vsTarget <= 0 ? 'ok' : 'ng' }))),
      `7 日中 ${ok} 日達成`)));
}

/* ---------- 体重を隠すとき（v2.11.0）：大きな欄には今週の運動日数を出す ---------- */
const heroState = { nav: null }; // 「表示」を押した画面の間だけ体重を出す（別の画面に移ると隠れる）

function hiddenHero(app) {
  const today = todayStr();
  const monday = weekStart(today);
  const days = [...exerciseDays(app.data)].filter((d) => d >= monday && d <= addDays(monday, 6)).length;
  const goal = app.data.settings.weeklyGoalDays;
  return h('section', { class: 'hero-card bib', 'aria-label': '今週の運動' },
    bibBand('今週の運動'),
    h('div', { class: 'hero' },
      h('span', { class: 'hero-value', text: String(days) }),
      h('span', { class: 'hero-unit', text: `/ ${goal} 日` }),
    ),
    h('div', { class: 'hero-stats' },
      heroStat('週の目標', days >= goal ? '達成！' : `あと ${goal - days} 日`, ''),
      h('button', {
        type: 'button', class: 'hero-stat hero-reveal', 'aria-label': '体重を表示する（もう一度ホームを開くと隠れます）',
        onclick: () => { heroState.nav = app.navCount; app.render(); },
      }, h('span', { class: 'hero-stat-label', text: '体重' }), h('span', { class: 'hero-stat-value', text: '表示' }), h('span', { class: 'hero-stat-sub', text: 'タップで表示' })),
    ),
  );
}

/** ゼッケンの上の帯（STRIDE の文字と、安全ピンの穴 4 つ） */
function bibBand(note) {
  return h('div', { class: 'bib-band' },
    h('span', { class: 'bib-brand', text: 'STRIDE' }),
    note ? h('span', { class: 'bib-note', text: note }) : null,
    ...['tl', 'tr', 'bl', 'br'].map((c) => h('i', { class: `bib-pin ${c}`, 'aria-hidden': 'true' })),
  );
}

function heroStat(label, value, sub) {
  return h('div', { class: 'hero-stat' },
    h('span', { class: 'hero-stat-label', text: label }),
    h('span', { class: 'hero-stat-value', text: value }),
    sub ? h('span', { class: 'hero-stat-sub', text: sub }) : null,
  );
}

/** よく使うリンク（設定で登録したもの。未登録なら追加の案内だけ） */
function linksCard(app) {
  const links = app.data.settings.links || [];
  if (!links.length) {
    return h('p', { class: 'links-empty' },
      h('button', { type: 'button', class: 'linklike', text: '＋ よく使うリンクを追加（例：ジムの会員ページ）', onclick: () => app.navigate('settings', { focus: 'links' }) }));
  }
  return h('nav', { class: 'links-row', 'aria-label': 'よく使うリンク' },
    links.map((l) => h('a', { class: 'link-chip', href: l.url, target: '_blank', rel: 'noopener noreferrer' },
      h('span', { class: 'link-title', text: l.title }),
      h('span', { class: 'link-host', text: new URL(l.url).hostname }),
    )));
}

function quickAdd(app) {
  const rt = app.data.settings.recordTypes || {};
  const buttons = [
    quickButton('体重', 'weight', app),
    rt.strength !== false ? quickButton('筋トレ', 'strength', app) : null,
    rt.jog !== false ? quickButton('ジョギング', 'jog', app) : null,
    rt.activity ? quickButton('ダンス等', 'activity', app) : null,
    app.data.settings.english && app.data.settings.english.enabled ? quickButton('英語', 'english', app) : null,
  ].filter(Boolean);
  return h('section', { class: 'quick-add', 'aria-label': '記録を入力', style: `grid-template-columns: repeat(${buttons.length}, 1fr)` }, buttons);
}

function quickButton(label, type, app) {
  return h('button', {
    type: 'button', class: `quick-btn quick-${type}`,
    onclick: () => app.navigate('records', { type }),
  },
  h('span', { class: 'quick-plus', 'aria-hidden': 'true', text: '＋' }),
  h('span', { class: 'quick-label', text: label }),
  h('small', { text: 'を記録' }));
}
