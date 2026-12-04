// 記録画面: 体重・筋トレ・ジョギングの入力、一覧、編集、削除
import { bmi, energyPlan, epley1RM, fmtInt, fmtNum, formatDuration, formatPace, latestWeight, paceSecPerKm, sortByDate, todayStr } from '../calc.js';
import { MEAL_SLOTS, mealDailyTotals, mealSlotAverages, newId, slotForHour, syncMealTotal } from '../storage.js';
import { aiKey, estimateMeal } from '../ai.js';
import { KEEP_DAYS, deletePhoto, getPhoto, savePhoto, shrinkPhoto } from '../photos.js';
import { confirmDialog, field, fmtDateShort, h, segmented, toast } from '../ui.js';
import { afterSave } from '../hooks.js';
import { STUDY_KINDS, STUDY_KIND_LABEL } from '../english.js';

const ALL_TYPES = [['weight', '体重'], ['meal', '食事'], ['strength', '筋トレ'], ['jog', 'ジョギング'], ['activity', 'ダンス・その他'], ['english', '英語'], ['daily', '歩数・kcal']];
const LIST_KEY = { weight: 'weights', meal: 'meals', strength: 'strength', jog: 'jogs', activity: 'activities', english: 'studies', daily: 'daily' };
const SLOT_LABEL = Object.fromEntries(MEAL_SLOTS);

/** 設定の「使う記録の種類」で選んだものだけ（体重と食事・歩数はいつも出す。編集中・指定された種類は出す） */
function typesFor(app, keep) {
  const s = app.data.settings;
  const rt = s.recordTypes || {};
  const optIn = { activity: rt.activity, english: s.english && s.english.enabled }; // 初期値オフの種類
  return ALL_TYPES.filter(([k]) => k === 'weight' || k === 'meal' || k === 'daily' || k === keep || (k in optIn ? optIn[k] : rt[k] !== false));
}
const PAGE = 30;

// 画面をまたいで保持する状態
const state = { type: 'weight', editingId: null, shown: PAGE, lastExercise: null, presetDate: null };

export function render(root, app, params) {
  if (params.type) {
    state.type = params.type;
    state.editingId = null;
    state.shown = PAGE;
  }
  // カレンダーから「この日の記録を追加」で来たときは、その日付を初期値にする
  state.presetDate = params.date || null;
  state.presetSlot = params.slot || null;
  if (params.editId) {
    state.type = params.type || state.type;
    state.editingId = params.editId;
  }

  const types = typesFor(app, state.type);
  if (!types.some(([k]) => k === state.type)) state.type = 'weight';
  root.append(
    segmented(types, state.type, (t) => {
      state.type = t;
      state.editingId = null;
      state.shown = PAGE;
      app.render();
    }, '記録の種類'),
  );

  const list = app.data[LIST_KEY[state.type]];
  const editing = state.editingId ? list.find((x) => x.id === state.editingId) : null;
  if (state.editingId && !editing) state.editingId = null;

  const form = state.type === 'weight' ? weightForm(app, editing)
    : state.type === 'strength' ? strengthForm(app, editing)
      : state.type === 'jog' ? jogForm(app, editing)
        : state.type === 'activity' ? activityForm(app, editing)
          : state.type === 'english' ? englishForm(app, editing)
          : state.type === 'meal' ? mealForm(app, editing)
            : dailyForm(app, editing);
  root.append(h('section', { class: 'card' + (editing ? ' editing' : '') },
    h('h2', { class: 'card-title', text: editing ? `記録を編集（${fmtDateShort(editing.date)}）` : '新しい記録' }),
    form,
  ));

  if (state.type === 'meal') root.append(mealSlotSection(app), mealTotalsSection(app));
  root.append(listSection(app, list));
}

/* ---------- 共通 ---------- */

function dateInput(value) {
  return h('input', { type: 'date', name: 'date', required: true, value: value || state.presetDate || todayStr(), max: todayStr() });
}

function numberInput(name, value, { step = '0.1', min = '0', placeholder = '', required = false, inputmode = 'decimal' } = {}) {
  return h('input', {
    type: 'number', name, step, min, placeholder, inputmode, required,
    value: value == null ? '' : String(value),
  });
}

function memoInput(value) {
  return h('input', { type: 'text', name: 'memo', value: value || '', placeholder: '任意', maxlength: '200' });
}

function formActions(app, editing, kind) {
  return h('div', { class: 'form-actions' },
    h('button', { type: 'submit', class: 'btn btn-primary btn-lg', text: editing ? '更新する' : '保存する' }),
    editing ? h('button', {
      type: 'button', class: 'btn', text: 'キャンセル',
      onclick: () => { state.editingId = null; app.render(); },
    }) : null,
    editing ? h('button', {
      type: 'button', class: 'btn btn-danger', text: '削除',
      onclick: () => removeRecord(app, kind, editing),
    }) : null,
  );
}

async function removeRecord(app, kind, rec) {
  const ok = await confirmDialog(`${fmtDateShort(rec.date)} の${labelOf(kind)}記録を削除します。\nこの操作は元に戻せません。`, { okText: '削除する', danger: true });
  if (!ok) return;
  state.editingId = null;
  app.update((d) => {
    d[LIST_KEY[kind]] = d[LIST_KEY[kind]].filter((x) => x.id !== rec.id);
    if (kind === 'meal') syncMealTotal(d, rec.date);
  });
  if (kind === 'meal') deletePhoto(rec.id);
  toast('削除しました');
}

/** 筋トレの内容の文（重量が空欄なら「自重」で、推定 1RM は出さない） */
export function strengthText(r) {
  if (r.reps == null) return 'ジムに行った（重量・回数なし）';
  if (r.weightKg == null) return `自重 × ${r.reps}回 × ${r.sets}セット`;
  return `${fmtNum(r.weightKg)}kg × ${r.reps}回 × ${r.sets}セット　1RM ${fmtNum(epley1RM(r.weightKg, r.reps))}kg`;
}

function labelOf(kind) {
  return ALL_TYPES.find(([k]) => k === kind)[1];
}

/* ---------- 食事（v2.12.0）：朝・昼・夕・間食に食べたものと kcal（AI の見積もりか手入力） ---------- */

function mealForm(app, editing) {
  let estimate = editing ? { items: editing.items || [], note: editing.note || '' } : null;
  const slot = h('select', { name: 'slot' }, MEAL_SLOTS.map(([v, l]) => h('option', {
    value: v, text: l, selected: v === (editing?.slot || state.presetSlot || slotForHour(new Date().getHours())),
  })));
  const text = h('textarea', { name: 'text', rows: '3', maxlength: '200', placeholder: '例：ご飯 茶碗 1 杯、焼き鮭、味噌汁、ほうれん草のおひたし' });
  text.value = editing?.text || '';
  const kcal = numberInput('kcal', editing?.kcal, { step: '1', min: '0', placeholder: 'AI の見積もりか手入力', inputmode: 'numeric' });
  // 写真（端末の中だけに保存し、30 日で消す）
  let photo = null;
  let photoRemoved = false;
  const img = h('img', { class: 'meal-photo', alt: '食事の写真', hidden: true });
  const showPhoto = (url) => { photo = url; img.src = url || ''; img.hidden = !url; removeBtn.hidden = !url; };
  const fileInput = h('input', { type: 'file', accept: 'image/*', class: 'visually-hidden', 'aria-label': '食事の写真を選ぶ' });
  const pickBtn = h('button', { type: 'button', class: 'btn btn-block', text: '📷 写真を撮る・選ぶ', onclick: () => fileInput.click() });
  const removeBtn = h('button', { type: 'button', class: 'btn btn-sm', text: '写真を外す', hidden: true, onclick: () => { showPhoto(null); photoRemoved = true; } });
  fileInput.addEventListener('change', async () => {
    const f = fileInput.files[0];
    fileInput.value = '';
    if (!f) return;
    try { showPhoto(await shrinkPhoto(f)); photoRemoved = false; } catch (_) { toast('写真を読み込めませんでした'); }
  });
  if (editing) getPhoto(editing.id).then((u) => { if (u && !photo && !photoRemoved) showPhoto(u); });
  const result = h('div', { class: 'ai-result', 'aria-live': 'polite' });
  const showEstimate = () => {
    result.replaceChildren();
    if (!estimate || !estimate.items.length) return;
    result.append(
      h('ul', { class: 'ai-items' }, estimate.items.map((x) => h('li', {}, h('span', { text: `${x.name}（${x.amount}）` }), h('strong', { text: `${fmtInt(x.kcal)} kcal` })))),
      estimate.note ? h('p', { class: 'card-note', text: `メモ：${estimate.note}` }) : null,
      h('p', { class: 'card-note', text: 'AI の見積もりは目安です（量や油の量で 2〜3 割ずれることがあります）。kcal の欄は直せます。' }),
    );
  };
  showEstimate();
  const aiBtn = h('button', { type: 'button', class: 'btn btn-block ai-btn', text: aiKey() ? '🤖 AI でカロリーを見積もる' : '🤖 AI で見積もる（設定で API キーを入れると使えます）' });
  aiBtn.addEventListener('click', async () => {
    if (!aiKey()) return app.navigate('settings', { focus: 'ai' });
    if (!text.value.trim() && !photo) return toast('食べたものを書くか、写真を選んでください');
    aiBtn.disabled = true;
    aiBtn.textContent = '見積もっています…（数秒）';
    try {
      estimate = await estimateMeal(text.value.trim(), photo);
      kcal.value = String(estimate.total);
      if (!text.value.trim()) text.value = estimate.items.map((x) => x.name).join('、').slice(0, 200); // 写真だけのときは品目を書き入れる
      showEstimate();
      toast(`約 ${fmtInt(estimate.total)} kcal と見積もりました`);
    } catch (e) {
      toast(e.message || '見積もれませんでした');
    } finally {
      aiBtn.disabled = false;
      aiBtn.textContent = '🤖 AI でカロリーを見積もる';
    }
  });
  // 食べたものを書き直したら、前の見積もりの内訳は消す（kcal の欄はそのまま）
  text.addEventListener('input', () => { if (estimate) { estimate = null; showEstimate(); } });

  const form = h('form', { class: 'form', novalidate: true },
    h('div', { class: 'row-2' }, field('日付', dateInput(editing?.date)), field('食事', slot)),
    field('食べたもの', text, '何をどのくらい食べたかを、ふだんの言葉で（写真だけでも見積もれます）'),
    pickBtn, fileInput,
    h('div', { class: 'meal-photo-box' }, img, removeBtn),
    h('p', { class: 'card-note', text: `写真はこの端末の中だけに保存し、${KEEP_DAYS} 日たつと自動で消えます（品目と kcal は残ります）。AI で見積もるときは写真も Anthropic に送ります。` }),
    aiBtn,
    result,
    field('カロリー (kcal)', kcal, 'その日の合計は「歩数・kcal」の摂取カロリーに自動で入ります'),
    formActions(app, editing, 'meal'),
  );
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const f = new FormData(form);
    const date = f.get('date');
    const t = String(f.get('text') || '').trim().slice(0, 200);
    const k = f.get('kcal') === '' ? null : Math.round(Number(f.get('kcal')));
    if (!date) return toast('日付を入力してください');
    if (date > todayStr()) return toast('未来の日付は入力できません');
    if (!t) return toast('食べたものを入れてください（写真だけのときは、先に AI で見積もると品目が入ります）');
    if (k != null && !(k >= 0 && k <= 10000)) return toast('カロリーは 0〜10,000kcal で入力してください');
    const rec = { id: editing?.id || newId(), date, slot: f.get('slot'), text: t, kcal: k, items: estimate ? estimate.items : [], note: estimate ? estimate.note : '' };
    state.editingId = null;
    app.update((d) => {
      if (editing) d.meals = d.meals.map((x) => (x.id === rec.id ? rec : x));
      else d.meals.push(rec);
      syncMealTotal(d, date);
      if (editing && editing.date !== date) syncMealTotal(d, editing.date);
    });
    if (photo) savePhoto(rec.id, photo).catch(() => toast('写真を保存できませんでした（記録は保存済み）'));
    else if (photoRemoved) deletePhoto(rec.id);
    const handled = afterSave(app, 'meal', rec, Boolean(editing));
    if (!handled) toast(editing ? '更新しました' : `${SLOT_LABEL[rec.slot]}を記録しました${k != null ? `（${fmtInt(k)} kcal）` : ''}`);
  });
  return form;
}

/** 朝・昼・夕・間食の 1 日平均（直近 7 日）。いちばん多い食事に印 */
function mealSlotSection(app) {
  const a = mealSlotAverages(app.data.meals, todayStr());
  const section = h('section', { class: 'card' }, h('h2', { class: 'card-title', text: 'どの食事が多い？（直近 7 日の 1 日平均）' }));
  if (!a.days) {
    section.append(h('p', { class: 'empty', text: '直近 7 日に食事の記録がありません。' }));
    return section;
  }
  const max = Math.max(...Object.values(a.avg));
  section.append(h('ul', { class: 'slot-avg' }, MEAL_SLOTS.map(([k, label]) => {
    const v = a.avg[k];
    const share = a.total ? Math.round((v / a.total) * 100) : 0;
    const top = k === a.top;
    return h('li', { class: `sa-row${top ? ' top' : ''}`, 'aria-label': `${label} 1 日平均 ${fmtInt(v)} kcal（全体の ${share}%）${top ? '。いちばん多い' : ''}` },
      h('span', { class: 'sa-label', text: label }),
      h('span', { class: 'sa-track', 'aria-hidden': 'true' }, h('span', { style: `width:${max ? Math.round((v / max) * 100) : 0}%` })),
      h('span', { class: 'sa-val' }, h('strong', { text: fmtInt(v) }), ` kcal・${share}%`));
  })));
  const topLabel = MEAL_SLOTS.find(([k]) => k === a.top)[1];
  section.append(h('p', { class: 'sa-hint' }, '🎯 いちばん多いのは ', h('strong', { text: topLabel }),
    `（1 日平均 ${fmtInt(a.avg[a.top])} kcal）。減らすなら、まずここから。`));
  section.append(h('p', { class: 'card-note', text: `食事を記録した ${a.days} 日の平均です（1 日平均の合計 ${fmtInt(a.total)} kcal）。kcal が空欄の食事は 0 として数えています。` }));
  return section;
}

/** 食事の 1 日ごとの合計（直近 30 日分。行を押すとカレンダーのその日） */
function mealTotalsSection(app) {
  const days = mealDailyTotals(app.data.meals).slice(0, 30);
  const s = app.data.settings;
  const latest = latestWeight(app.data.weights);
  const plan = latest ? energyPlan({ ...s, weightKg: latest.weightKg, today: todayStr() }) : null;
  const target = plan ? (plan.intakeTarget ?? plan.tdee) : null;
  const section = h('section', { class: 'card' }, h('h2', { class: 'card-title', text: '1 日ごとの合計（食事）' }));
  if (!days.length) {
    section.append(h('p', { class: 'empty', text: 'まだ食事の記録がありません。' }));
    return section;
  }
  const avg = Math.round(days.reduce((a, d) => a + d.total, 0) / days.length);
  section.append(h('p', { class: 'meal-avg' },
    h('span', { text: `直近 ${days.length} 日の 1 日平均` }), h('strong', { text: `${fmtInt(avg)} kcal` }),
    target ? h('span', { class: 'meal-avg-target', text: `目安 ${fmtInt(target)} kcal` }) : null));
  const short = { breakfast: '朝', lunch: '昼', dinner: '夕', snack: '間' };
  section.append(h('ul', { class: 'meal-days' }, days.map((d) => {
    const over = target && d.total > target;
    const pct = target ? Math.min(100, Math.round((d.total / target) * 100)) : 0;
    return h('li', {}, h('button', {
      type: 'button', class: `meal-day${over ? ' over' : ''}`,
      'aria-label': `${fmtDateShort(d.date)} 合計 ${fmtInt(d.total)} kcal${over ? '（目安を超えています）' : ''}。その日の記録を開く`,
      onclick: () => app.navigate('calendar', { date: d.date }),
    },
    h('span', { class: 'md-date', text: fmtDateShort(d.date) }),
    h('strong', { class: 'md-total', text: `${fmtInt(d.total)} kcal` }),
    h('span', { class: 'md-slots', text: MEAL_SLOTS.map(([k]) => `${short[k]} ${d.bySlot[k] ? fmtInt(d.bySlot[k]) : '-'}`).join('　') }),
    target ? h('span', { class: 'md-bar', 'aria-hidden': 'true' }, h('span', { style: `width:${pct}%` })) : null));
  })));
  if (!target) section.append(h('p', { class: 'card-note', text: '設定で身長・年齢・性別を入れると、1 日の目安と比べた棒を表示します。' }));
  return section;
}

/* ---------- ダンス・その他（v2.11.0） ---------- */

function activityForm(app, editing) {
  const names = app.data.settings.activityNames || [];
  const listId = 'activity-names';
  const name = h('input', {
    type: 'text', name: 'name', required: true, maxlength: '20', list: listId,
    value: editing?.name || state.lastActivity || names[0] || '', placeholder: '例: ダンス',
  });
  const minutes = numberInput('minutes', editing?.minutes, { step: '5', min: '1', placeholder: '例: 60（任意）', inputmode: 'numeric' });
  const form = h('form', { class: 'form', novalidate: true },
    field('日付', dateInput(editing?.date)),
    field('種目', name, '候補から選ぶか、自由に入力（候補は設定で変えられます）'),
    h('datalist', { id: listId }, names.map((n) => h('option', { value: n }))),
    field('時間（分）', minutes),
    field('メモ', memoInput(editing?.memo)),
    formActions(app, editing, 'activity'),
  );
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const f = new FormData(form);
    const date = f.get('date');
    const n = String(f.get('name') || '').trim().slice(0, 20);
    const m = f.get('minutes') === '' ? null : Number(f.get('minutes'));
    if (!date) return toast('日付を入力してください');
    if (date > todayStr()) return toast('未来の日付は入力できません');
    if (!n) return toast('種目を入力してください（例: ダンス）');
    if (m != null && !(m > 0 && m <= 600)) return toast('時間は 1〜600 分で入力してください');
    state.lastActivity = n;
    commit(app, 'activity', { id: editing?.id || newId(), date, name: n, minutes: m == null ? null : Math.round(m), memo: String(f.get('memo') || '').trim() }, editing);
  });
  return form;
}

/* ---------- 英語（v2.21.0。docs/design-english.md） ---------- */

function englishForm(app, editing) {
  const materials = (app.data.settings.english || {}).materials || [];
  const listId = 'study-materials';
  const kind = h('select', { name: 'kind' }, STUDY_KINDS.map(([v, l]) => h('option', { value: v, text: l, selected: (editing?.kind || state.lastStudyKind || 'vocab') === v })));
  const minutes = numberInput('minutes', editing?.minutes, { step: '5', min: '1', placeholder: '例: 30', inputmode: 'numeric', required: true });
  const material = h('input', { type: 'text', name: 'material', maxlength: '40', list: listId, value: editing?.material ?? state.lastMaterial ?? '', placeholder: '任意（例: 中学英語の問題集）' });
  const form = h('form', { class: 'form', novalidate: true },
    field('日付', dateInput(editing?.date)),
    h('div', { class: 'row-2' }, field('勉強の種類', kind), field('時間（分）', minutes)),
    field('教材', material, '候補から選ぶか、自由に入力（候補は設定で変えられます）'),
    h('datalist', { id: listId }, materials.map((n) => h('option', { value: n }))),
    field('メモ', memoInput(editing?.memo)),
    formActions(app, editing, 'english'),
  );
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const f = new FormData(form);
    const date = f.get('date');
    const m = Number(f.get('minutes'));
    if (!date) return toast('日付を入力してください');
    if (date > todayStr()) return toast('未来の日付は入力できません');
    if (!(m >= 1 && m <= 600)) return toast('時間は 1〜600 分で入力してください');
    const k = String(f.get('kind'));
    const mat = String(f.get('material') || '').trim().slice(0, 40);
    state.lastStudyKind = k;
    state.lastMaterial = mat;
    commit(app, 'english', { id: editing?.id || newId(), date, kind: k in STUDY_KIND_LABEL ? k : 'other', minutes: Math.round(m), material: mat, memo: String(f.get('memo') || '').trim().slice(0, 200) }, editing);
  });
  return form;
}

/** 保存の共通処理: 追加 or 更新して、後処理（自己ベスト判定など）を呼ぶ */
function commit(app, kind, rec, editing) {
  const key = LIST_KEY[kind];
  state.editingId = null;
  app.update((d) => {
    if (editing) d[key] = d[key].map((x) => (x.id === rec.id ? rec : x));
    else d[key].push(rec);
  });
  const handled = afterSave(app, kind, rec, Boolean(editing));
  if (!handled) toast(editing ? '更新しました' : '保存しました');
}

/* ---------- 体重 ---------- */

function weightForm(app, editing) {
  const { heightCm } = app.data.settings;
  const bmiOut = h('output', { class: 'live' });
  const weight = numberInput('weightKg', editing?.weightKg, { placeholder: '例: 70.5', required: true, min: '20' });
  const updateBmi = () => {
    const v = bmi(Number(weight.value), heightCm);
    bmiOut.textContent = !heightCm ? '設定で身長を入れると、BMI を自動で計算します'
      : v ? `BMI ${v}（身長 ${heightCm}cm で計算）` : `BMI は身長 ${heightCm}cm で自動計算します`;
  };
  weight.addEventListener('input', updateBmi);
  updateBmi();

  const form = h('form', { class: 'form', novalidate: true },
    field('日付', dateInput(editing?.date)),
    field('体重 (kg)', weight),
    bmiOut,
    field('体脂肪率 (%)', numberInput('bodyFatPct', editing?.bodyFatPct, { placeholder: '任意', max: '80' })),
    field('メモ', memoInput(editing?.memo)),
    formActions(app, editing, 'weight'),
  );

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = new FormData(form);
    const date = f.get('date');
    const weightKg = Number(f.get('weightKg'));
    const bf = f.get('bodyFatPct') === '' ? null : Number(f.get('bodyFatPct'));
    if (!date) return toast('日付を入力してください');
    if (date > todayStr()) return toast('未来の日付は入力できません');
    if (!(weightKg >= 20 && weightKg <= 300)) return toast('体重は 20〜300kg の範囲で入力してください');
    if (bf != null && !(bf > 0 && bf < 80)) return toast('体脂肪率は 0〜80% の範囲で入力してください');

    // 1 日 1 件: 同じ日付の別の記録があれば上書きを確認する
    const dup = app.data.weights.find((x) => x.date === date && x.id !== editing?.id);
    if (dup) {
      const ok = await confirmDialog(`${fmtDateShort(date)} の体重はすでに記録されています（${fmtNum(dup.weightKg)}kg）。\n上書きしますか？`, { okText: '上書きする' });
      if (!ok) return;
      app.data.weights = app.data.weights.filter((x) => x.id !== dup.id);
    }
    const rec = { id: editing?.id || newId(), date, weightKg, bodyFatPct: bf, memo: String(f.get('memo') || '').trim() };
    commit(app, 'weight', rec, editing);
  });
  return form;
}

/* ---------- 筋トレ ---------- */

export const GYM = 'ジム'; // 種目のいちばん上。選ぶと重量・回数・セット数は入れない（ジムに行った記録だけ。v2.11.2）

function strengthForm(app, editing) {
  const exercises = [GYM, ...app.data.exercises.filter((x) => x !== GYM)];
  const selected = editing?.exercise || state.lastExercise || GYM;
  const options = exercises.includes(selected) ? exercises : [...exercises, selected];
  const select = h('select', { name: 'exercise', required: true },
    options.map((ex) => h('option', { value: ex, text: ex, selected: ex === selected })),
  );
  const weight = numberInput('weightKg', editing?.weightKg, { step: '0.5', placeholder: '空欄＝自重' });
  const reps = numberInput('reps', editing?.reps, { step: '1', min: '1', placeholder: '例: 10', required: true, inputmode: 'numeric' });
  const sets = numberInput('sets', editing?.sets ?? 3, { step: '1', min: '1', placeholder: '例: 3', required: true, inputmode: 'numeric' });
  const ormOut = h('output', { class: 'live' });
  const updateOrm = () => {
    const v = epley1RM(Number(weight.value), Number(reps.value));
    ormOut.textContent = v ? `推定 1RM ${fmtNum(v)}kg（Epley 式）` : '重量は空欄でも保存できます（自重の種目）。入れると推定 1RM を計算します';
  };
  weight.addEventListener('input', updateOrm);
  reps.addEventListener('input', updateOrm);
  updateOrm();
  // 「ジム」を選んだときは、重量・回数・セット数を入れられないようにする
  const gymNote = h('p', { class: 'notice gym-note', text: '「ジム」は、ジムに行ったことだけを記録します（重量・回数・セット数は入れません）。運動した日に数えます。' });
  const applyGym = () => {
    const gym = select.value === GYM;
    for (const el of [weight, reps, sets]) {
      el.disabled = gym;
      if (gym) el.value = '';
    }
    if (!gym && !sets.value) sets.value = '3';
    ormOut.style.display = gym ? 'none' : ''; // .live は display を指定しているので hidden では消えない
    gymNote.hidden = !gym;
  };
  select.addEventListener('change', applyGym);

  const form = h('form', { class: 'form', novalidate: true },
    field('日付', dateInput(editing?.date)),
    exercises.length ? field('種目', select) : h('p', { class: 'notice', text: '種目がありません。設定画面で種目を追加してください。' }),
    h('div', { class: 'row-3' },
      field('重量 (kg)', weight),
      field('回数', reps),
      field('セット数', sets),
    ),
    ormOut,
    gymNote,
    field('メモ', memoInput(editing?.memo)),
    formActions(app, editing, 'strength'),
  );
  applyGym();

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const f = new FormData(form);
    if (select.value === GYM) {
      const date = f.get('date');
      if (!date) return toast('日付を入力してください');
      if (date > todayStr()) return toast('未来の日付は入力できません');
      state.lastExercise = GYM;
      return commit(app, 'strength', { id: editing?.id || newId(), date, exercise: GYM, weightKg: null, reps: null, sets: null, memo: String(f.get('memo') || '').trim() }, editing);
    }
    const rec = {
      id: editing?.id || newId(),
      date: f.get('date'),
      exercise: String(f.get('exercise') || '').trim(),
      weightKg: f.get('weightKg') === '' ? null : Number(f.get('weightKg')),
      reps: Math.round(Number(f.get('reps'))),
      sets: Math.round(Number(f.get('sets'))),
      memo: String(f.get('memo') || '').trim(),
    };
    if (!rec.date) return toast('日付を入力してください');
    if (rec.date > todayStr()) return toast('未来の日付は入力できません');
    if (!rec.exercise) return toast('種目を選んでください');
    if (rec.weightKg != null && !(rec.weightKg > 0 && rec.weightKg <= 500)) return toast('重量は 0〜500kg の範囲で入力するか、空欄にしてください');
    if (!(rec.reps >= 1 && rec.reps <= 100)) return toast('回数は 1〜100 で入力してください');
    if (!(rec.sets >= 1 && rec.sets <= 50)) return toast('セット数は 1〜50 で入力してください');
    state.lastExercise = rec.exercise;
    commit(app, 'strength', rec, editing);
  });
  return form;
}

/* ---------- ジョギング ---------- */

function jogForm(app, editing) {
  const dur = editing?.durationSec;
  const distance = numberInput('distanceKm', editing?.distanceKm, { step: '0.01', placeholder: '例: 5.0', required: true });
  const min = numberInput('min', dur != null ? Math.floor(dur / 60) : '', { step: '1', placeholder: '分', required: true, inputmode: 'numeric' });
  const sec = numberInput('sec', dur != null ? dur % 60 : '', { step: '1', max: '59', placeholder: '秒', inputmode: 'numeric' });
  const paceOut = h('output', { class: 'live' });
  const updatePace = () => {
    const total = Number(min.value || 0) * 60 + Number(sec.value || 0);
    const p = paceSecPerKm(total, Number(distance.value));
    paceOut.textContent = p ? `ペース ${formatPace(p)} /km` : 'ペースは距離と時間から自動計算します';
  };
  [distance, min, sec].forEach((el) => el.addEventListener('input', updatePace));
  updatePace();

  const form = h('form', { class: 'form', novalidate: true },
    field('日付', dateInput(editing?.date)),
    field('距離 (km)', distance),
    h('div', { class: 'field' },
      h('span', { class: 'field-label', text: '時間' }),
      h('div', { class: 'time-inputs' },
        min, h('span', { class: 'unit', text: '分' }), sec, h('span', { class: 'unit', text: '秒' }),
      ),
    ),
    paceOut,
    field('メモ', memoInput(editing?.memo)),
    formActions(app, editing, 'jog'),
  );

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const f = new FormData(form);
    const m = Number(f.get('min') || 0);
    const s = Number(f.get('sec') || 0);
    const rec = {
      id: editing?.id || newId(),
      date: f.get('date'),
      distanceKm: Number(f.get('distanceKm')),
      durationSec: Math.round(m * 60 + s),
      memo: String(f.get('memo') || '').trim(),
    };
    if (!rec.date) return toast('日付を入力してください');
    if (rec.date > todayStr()) return toast('未来の日付は入力できません');
    if (!(rec.distanceKm > 0 && rec.distanceKm <= 300)) return toast('距離は 0〜300km の範囲で入力してください');
    if (!(s >= 0 && s < 60)) return toast('秒は 0〜59 で入力してください');
    if (!(rec.durationSec > 0)) return toast('時間を入力してください');
    commit(app, 'jog', rec, editing);
  });
  return form;
}

/* ---------- 食事・歩数 ---------- */

function dailyForm(app, editing) {
  const s = app.data.settings;
  const latest = latestWeight(app.data.weights);
  const plan = latest ? energyPlan({ ...s, weightKg: latest.weightKg, today: todayStr() }) : null;
  const kcal = numberInput('intakeKcal', editing?.intakeKcal, { step: '1', min: '0', placeholder: '例: 1800', inputmode: 'numeric' });
  const steps = numberInput('steps', editing?.steps, { step: '1', min: '0', placeholder: '例: 8000', inputmode: 'numeric' });
  const out = h('output', { class: 'live' });
  const update = () => {
    const parts = [];
    const target = plan?.intakeTarget ?? plan?.tdee;
    if (target) {
      const k = Number(kcal.value);
      parts.push(k > 0 ? `摂取 ${fmtInt(k)} / 目安 ${fmtInt(target)}kcal（${k <= target ? `あと ${fmtInt(target - k)}` : `${fmtInt(k - target)} 超過`}）` : `摂取の目安 ${fmtInt(target)}kcal`);
    } else {
      parts.push('設定で性別を入れると、摂取の目安を表示します');
    }
    const st = Number(steps.value);
    if (st > 0) parts.push(`歩数 目標 ${fmtInt(s.stepGoal)} 歩の ${Math.round((st / s.stepGoal) * 100)}%`);
    out.textContent = parts.join('　');
  };
  kcal.addEventListener('input', update);
  steps.addEventListener('input', update);
  update();

  const form = h('form', { class: 'form', novalidate: true },
    field('日付', dateInput(editing?.date)),
    h('div', { class: 'row-2' },
      field('摂取カロリー (kcal)', kcal, '1 日の合計'),
      field('歩数', steps),
    ),
    out,
    field('メモ', memoInput(editing?.memo)),
    formActions(app, editing, 'daily'),
  );

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = new FormData(form);
    const date = f.get('date');
    const k = f.get('intakeKcal') === '' ? null : Math.round(Number(f.get('intakeKcal')));
    const st = f.get('steps') === '' ? null : Math.round(Number(f.get('steps')));
    if (!date) return toast('日付を入力してください');
    if (date > todayStr()) return toast('未来の日付は入力できません');
    if (k == null && st == null) return toast('摂取カロリーか歩数のどちらかを入力してください');
    if (k != null && !(k > 0 && k <= 10000)) return toast('摂取カロリーは 1〜10,000kcal で入力してください');
    if (st != null && !(st >= 0 && st <= 100000)) return toast('歩数は 0〜100,000 歩で入力してください');

    const dup = app.data.daily.find((x) => x.date === date && x.id !== editing?.id);
    if (dup) {
      const ok = await confirmDialog(`${fmtDateShort(date)} の食事・歩数はすでに記録されています。
上書きしますか？`, { okText: '上書きする' });
      if (!ok) return;
      app.data.daily = app.data.daily.filter((x) => x.id !== dup.id);
    }
    const rec = { id: editing?.id || newId(), date, intakeKcal: k, steps: st, memo: String(f.get('memo') || '').trim() };
    commit(app, 'daily', rec, editing);
  });
  return form;
}

/* ---------- 一覧 ---------- */

function listSection(app, list) {
  const sorted = sortByDate(list).reverse();
  const section = h('section', { class: 'card' },
    h('h2', { class: 'card-title', text: `${labelOf(state.type)}の記録一覧（${list.length}件）` }),
  );
  if (!sorted.length) {
    section.append(h('p', { class: 'empty', text: 'まだ記録がありません。' }));
    return section;
  }
  const ul = h('ul', { class: 'record-list' });
  for (const rec of sorted.slice(0, state.shown)) {
    ul.append(h('li', {},
      h('button', {
        type: 'button', class: 'record-item' + (rec.id === state.editingId ? ' active' : ''),
        'aria-label': `${fmtDateShort(rec.date)} の記録を編集`,
        onclick: () => {
          state.editingId = rec.id;
          app.render();
          window.scrollTo({ top: 0, behavior: 'smooth' });
        },
      },
      h('span', { class: 'record-date', text: fmtDateShort(rec.date) }),
      h('span', { class: 'record-main' }, ...describe(app, rec)),
      ),
    ));
  }
  section.append(ul);
  if (sorted.length > state.shown) {
    section.append(h('button', {
      type: 'button', class: 'btn btn-block', text: `さらに表示（残り ${sorted.length - state.shown} 件）`,
      onclick: () => { state.shown += PAGE; app.render(); },
    }));
  }
  return section;
}

function describe(app, rec) {
  const memo = rec.memo ? h('span', { class: 'record-memo', text: rec.memo }) : null;
  if (state.type === 'weight') {
    const b = bmi(rec.weightKg, app.data.settings.heightCm);
    return [
      h('strong', { text: `${fmtNum(rec.weightKg)}kg` }),
      h('span', { class: 'record-sub', text: [rec.bodyFatPct != null ? `体脂肪 ${fmtNum(rec.bodyFatPct)}%` : null, b ? `BMI ${b}` : null].filter(Boolean).join('　') }),
      memo,
    ];
  }
  if (state.type === 'strength') {
    return [
      h('strong', { text: rec.exercise }),
      h('span', { class: 'record-sub', text: strengthText(rec) }),
      memo,
    ];
  }
  if (state.type === 'meal') {
    return [
      h('strong', { text: `${SLOT_LABEL[rec.slot]}${rec.kcal != null ? `　${fmtInt(rec.kcal)} kcal` : ''}` }),
      h('span', { class: 'record-sub', text: rec.text }),
    ];
  }
  if (state.type === 'activity') {
    return [
      h('strong', { text: rec.name }),
      h('span', { class: 'record-sub', text: rec.minutes ? `${rec.minutes} 分` : '' }),
      memo,
    ];
  }
  if (state.type === 'english') {
    return [
      h('strong', { text: `${STUDY_KIND_LABEL[rec.kind]}　${rec.minutes} 分` }),
      h('span', { class: 'record-sub', text: rec.material || '' }),
      memo,
    ];
  }
  if (state.type === 'daily') {
    return [
      h('strong', { text: [rec.intakeKcal != null ? `${fmtInt(rec.intakeKcal)}kcal` : null, rec.steps != null ? `${fmtInt(rec.steps)}歩` : null].filter(Boolean).join('　') }),
      memo,
    ];
  }
  return [
    h('strong', { text: `${fmtNum(rec.distanceKm, 2)}km` }),
    h('span', { class: 'record-sub', text: `${formatDuration(rec.durationSec)}　${formatPace(paceSecPerKm(rec.durationSec, rec.distanceKm))}/km` }),
    memo,
  ];
}
