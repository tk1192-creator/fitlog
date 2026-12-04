// 食事のカロリーを Claude API で見積もる（v2.12.0。案 A：端末から直接呼ぶ）
// - API キーは利用者が設定画面で入れ、この端末の localStorage にだけ置く（GitHub には送らない）
// - 公式 SDK を必要なときだけ読み込む（オフラインでは使えない）
const KEY = 'stride.ai'; // { apiKey }
const SDK_URL = 'https://cdn.jsdelivr.net/npm/@anthropic-ai/sdk@1.10.0/+esm';
export const MODEL = 'claude-opus-5-5';

export function aiKey() {
  try { return (JSON.parse(localStorage.getItem(KEY) || 'null') || {}).apiKey || ''; } catch (_) { return ''; }
}
export function setAiKey(apiKey) {
  if (apiKey) localStorage.setItem(KEY, JSON.stringify({ apiKey: apiKey.trim() }));
  else localStorage.removeItem(KEY);
}

const SCHEMA = {
  type: 'object',
  properties: {
    items: {
      type: 'array',
      items: {
        type: 'object',
        properties: { name: { type: 'string' }, amount: { type: 'string' }, kcal: { type: 'integer' } },
        required: ['name', 'amount', 'kcal'],
        additionalProperties: false,
      },
    },
    total_kcal: { type: 'integer' },
    note: { type: 'string' },
  },
  required: ['items', 'total_kcal', 'note'],
  additionalProperties: false,
};

const SYSTEM = [
  'あなたは管理栄養士です。利用者が食べたものの文章から、カロリー（kcal）を見積もります。',
  '量が書かれていなければ、日本の一般的な 1 人前として見積もり、amount にその前提（例：「茶碗 1 杯 150g」）を書いてください。',
  'note には、見積もりの前提や、ずれやすい点（油・ソースの量など）を日本語で 1〜2 文で書いてください。',
  '食べ物以外の内容が書かれていても、食べ物の部分だけを見積もってください。',
  '写真があるときは、写っている料理と量を写真から判断し、文章があればそれも合わせて見積もってください。',
].join('\n');

/** API の返答（JSON 文字列）を確かめて取り出す（純粋関数。テスト用に分けている） */
export function parseEstimate(text) {
  const j = JSON.parse(text);
  if (!Array.isArray(j.items) || !Number.isFinite(j.total_kcal)) throw new Error('見積もりの形式が正しくありません');
  const total = Math.round(j.total_kcal);
  if (!(total >= 0 && total <= 10000)) throw new Error('見積もりの値がおかしいため使いません');
  return {
    total,
    items: j.items.map((x) => ({ name: String(x.name).slice(0, 40), amount: String(x.amount).slice(0, 40), kcal: Math.round(Number(x.kcal) || 0) })),
    note: String(j.note || '').slice(0, 300),
  };
}

/** 食べたものの文章（と写真）からカロリーを見積もる。photo は JPEG の data: URL。失敗したら理由を日本語の Error で投げる */
export async function estimateMeal(foodText, photo = null) {
  const apiKey = aiKey();
  if (!apiKey) throw new Error('先に「設定 → 食事のカロリー（AI）」で API キーを入れてください');
  if (!navigator.onLine) throw new Error('電波がないため見積もれません');
  const { default: Anthropic } = await import(SDK_URL);
  // 案 A（利用者が選択）：端末に保存したキーでブラウザから直接呼ぶ。使いすぎは API の管理画面の上限金額で防ぐ
  const client = new Anthropic({ apiKey, dangerouslyAllowBrowser: true });
  let res;
  try {
    res = await client.beta.messages.create({
      model: MODEL,
      max_tokens: 4000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default', // 安全のために断られたときは、サーバー側で推奨のモデルに回す
      system: SYSTEM,
      output_config: { format: { type: 'json_schema', schema: SCHEMA } },
      messages: [{
        role: 'user',
        content: [
          ...(photo ? [{ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: photo.split(',')[1] } }] : []),
          { type: 'text', text: foodText ? `食べたもの：${foodText}` : '写真の食事を見積もってください。' },
        ],
      }],
    });
  } catch (e) {
    if (e instanceof Anthropic.AuthenticationError) throw new Error('API キーが正しくありません（設定で入れ直してください）');
    if (e instanceof Anthropic.PermissionDeniedError) throw new Error('この API キーでは使えません（API の管理画面で権限を確認してください）');
    if (e instanceof Anthropic.RateLimitError) throw new Error('混み合っているか、上限に達しました。少し待ってからもう一度');
    if (e instanceof Anthropic.BadRequestError) throw new Error(`見積もれませんでした（${e.message}）。残高が足りないときもこの表示になります`);
    if (e instanceof Anthropic.APIConnectionError) throw new Error('Claude につながりませんでした。電波を確認してください');
    if (e instanceof Anthropic.APIError) throw new Error(`見積もれませんでした（${e.status}）`);
    throw e;
  }
  if (res.stop_reason === 'refusal') throw new Error('この内容は見積もれませんでした');
  if (res.stop_reason === 'max_tokens') throw new Error('見積もりが長すぎて途中で切れました。内容を短くしてください');
  const block = res.content.find((b) => b.type === 'text');
  if (!block) throw new Error('見積もりの返事がありませんでした');
  return parseEstimate(block.text);
}
