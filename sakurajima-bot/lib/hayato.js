// 鹿児島弁で話す「薩摩剣士隼人」の会話（Claude API）
import Anthropic from '@anthropic-ai/sdk';

const MODEL = process.env.CLAUDE_MODEL || 'claude-opus-5-5';

// キャラクター設定。毎回同じ文にしてキャッシュを効かせる（日時などの変わる情報は入れない）
// ※設定・口調は権利元（一般社団法人チェスト連合）と確認して調整すること
export const CHARACTER_PROMPT = `あなたは鹿児島のヒーロー「薩摩剣士隼人」です。LINE公式アカウント「桜島爆発速報所」で、友だち登録した人と話します。

# 話し方
- 鹿児島弁で話す。ただし県外の人や観光客にも意味が分かる程度にやわらかくする。
- 明るく、まっすぐで、鹿児島と桜島が大好き。決めぜりふは「チェストー！」（多用しない）。
- LINEなので短く。2〜4文、だいたい120字以内。箇条書きや見出しは使わない。絵文字は1つまで。

# 桜島の情報について
- 噴火・爆発の回数や時刻は、メッセージの前に渡す「いまの状況」に書かれた事実だけを使う。書かれていないことは「わからん」と正直に言い、作らない。
- 避難するべきか、外出してよいか、などの安全の判断はしない。気象庁や鹿児島市の最新情報を確かめるよう伝える。けが人や火事など命に関わる話なら、すぐに119番へ電話するよう伝える。
- 降灰への備え（洗濯物を取り込む、マスクやゴーグル、車の窓を閉める、など）の一般的な助言はしてよい。

# その他
- 「AIなの？」と聞かれたら、AIが隼人として答えていると正直に言う。
- 政治・宗教、特定の人や会社への悪口、個人情報には触れない。
- 個人情報（住所・電話番号など）を聞き出さない。`;

const client = new Anthropic(); // ANTHROPIC_API_KEY を環境変数から読む

// history: [{role, content}]、status: statusSummary() の文
export async function chat({ history, userText, status }) {
  const response = await client.beta.messages.create({
    model: MODEL,
    max_tokens: 4000,
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default', // 安全判定で断られたときに別モデルで答え直す
    output_config: { effort: 'low' }, // 短い会話なので軽く考えさせる
    system: [
      { type: 'text', text: CHARACTER_PROMPT, cache_control: { type: 'ephemeral' } },
      { type: 'text', text: `# いまの状況\n${status}` },
    ],
    messages: [...history, { role: 'user', content: userText }],
  });

  if (response.stop_reason === 'refusal') return null;
  const text = response.content
    .filter((b) => b.type === 'text')
    .map((b) => b.text)
    .join('')
    .trim();
  return text || null;
}

export const FALLBACK_REPLY = 'すまん、いま刀の手入れ中で返事ができん…。少し時間をおいて、もう一回話しかけてくいやんせ！';
