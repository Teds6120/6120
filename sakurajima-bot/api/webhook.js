// LINE の Webhook（友だち追加・メッセージ）
import { waitUntil } from '@vercel/functions';
import { verifySignature, reply, showLoading } from '../lib/line.js';
import { chat, FALLBACK_REPLY } from '../lib/hayato.js';
import { getHistory, pushHistory, recentEruptions, countToday } from '../lib/store.js';
import { statusSummary, jstDateKey, WELCOME } from '../lib/messages.js';

const DAILY_LIMIT = Number(process.env.DAILY_CHAT_LIMIT || '30');

export async function POST(request) {
  const raw = await request.text();
  if (!verifySignature(raw, request.headers.get('x-line-signature'))) {
    return new Response('bad signature', { status: 401 });
  }
  const { events = [] } = JSON.parse(raw);
  // LINE にはすぐ 200 を返し、返信は裏で続ける
  waitUntil(Promise.all(events.map((ev) => handleEvent(ev).catch((e) => console.error('event error', e)))));
  return new Response('ok');
}

export async function handleEvent(ev) {
  if (ev.type === 'follow') {
    return reply(ev.replyToken, [{ type: 'text', text: WELCOME }]);
  }
  if (ev.type !== 'message' || ev.message?.type !== 'text') return;
  if (ev.source?.type !== 'user') return; // グループでは話さない

  const userId = ev.source.userId;
  if ((await countToday(userId, jstDateKey())) > DAILY_LIMIT) {
    return reply(ev.replyToken, [{ type: 'text', text: '今日はたくさん話したで、また明日話そうや！爆発の通知は届くで安心しっくいやんせ。' }]);
  }

  await showLoading(userId);
  const userText = ev.message.text.slice(0, 500);
  const [history, eruptions] = await Promise.all([getHistory(userId), recentEruptions()]);

  let text = null;
  try {
    text = await chat({ history, userText, status: statusSummary(eruptions) });
  } catch (e) {
    console.error('claude error', e);
  }
  if (text) await pushHistory(userId, { role: 'user', content: userText }, { role: 'assistant', content: text });
  return reply(ev.replyToken, [{ type: 'text', text: text || FALLBACK_REPLY }]);
}
