// ホーム画面の「今日の食事」カード（v2.12.0）：朝・昼・夕・間食の記録と合計 kcal
import { fmtInt, todayStr } from '../calc.js';
import { MEAL_SLOTS } from '../storage.js';
import { h } from '../ui.js';
import { getPhoto } from '../photos.js';

export function mealsCard(app) {
  const today = todayStr();
  const meals = (app.data.meals || []).filter((m) => m.date === today);
  const total = meals.reduce((a, m) => a + (m.kcal || 0), 0);
  return h('section', { class: 'card' },
    h('h2', { class: 'card-title', text: '今日の食事' }),
    h('ul', { class: 'meal-grid' }, MEAL_SLOTS.map(([slot, label]) => {
      const list = meals.filter((m) => m.slot === slot);
      const kc = list.reduce((a, m) => a + (m.kcal || 0), 0);
      const thumb = h('img', { class: 'meal-thumb', alt: '', hidden: true });
      if (list.length) getPhoto(list[list.length - 1].id).then((u) => { if (u) { thumb.src = u; thumb.hidden = false; } });
      return h('li', {}, h('button', {
        type: 'button', class: `meal-row${list.length ? '' : ' empty'}`,
        'aria-label': list.length ? `${label}：${list.map((m) => m.text).join('、')}（記録を追加）` : `${label}：まだ記録がありません。記録する`,
        onclick: () => app.navigate('records', { type: 'meal', slot }),
      },
      h('span', { class: 'slot' }, label, thumb),
      h('span', { class: 'what', text: list.length ? list.map((m) => m.text).join('、') : '＋ 記録する' }),
      h('span', { class: 'kc', text: list.some((m) => m.kcal != null) ? `${fmtInt(kc)} kcal` : '' })));
    })),
    h('p', { class: 'meal-total' }, h('span', { text: '合計' }), h('span', {}, h('strong', { text: fmtInt(total) }), ' kcal')),
  );
}
