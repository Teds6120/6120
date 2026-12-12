// LINE Messaging API
import crypto from 'node:crypto';

const API = 'https://api.line.me/v2/bot';
const token = () => process.env.LINE_CHANNEL_ACCESS_TOKEN;

// Webhook の署名を確かめる
export function verifySignature(rawBody, signature, secret = process.env.LINE_CHANNEL_SECRET) {
  if (!signature || !secret) return false;
  const expected = crypto.createHmac('sha256', secret).update(rawBody).digest('base64');
  const a = Buffer.from(expected);
  const b = Buffer.from(signature);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

async function call(path, body, extraHeaders = {}) {
  const res = await fetch(`${API}${path}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token()}`,
      'Content-Type': 'application/json',
      ...extraHeaders,
    },
    body: JSON.stringify(body),
  });
  // 409 は同じ Retry-Key で送信済み（二重送信を防げた）
  if (!res.ok && res.status !== 409) {
    throw new Error(`LINE ${path} -> ${res.status} ${await res.text()}`);
  }
  return res.status;
}

export const reply = (replyToken, messages) => call('/message/reply', { replyToken, messages });

// 友だち全員に送る。retryKey を同じにすると二重送信されない
export const broadcast = (messages, retryKey) =>
  call('/message/broadcast', { messages }, retryKey ? { 'X-Line-Retry-Key': retryKey } : {});

// 「入力中…」の表示（1対1のトークのみ）
export const showLoading = (chatId, seconds = 20) =>
  call('/chat/loading/start', { chatId, loadingSeconds: seconds }).catch(() => {});

// 文字列から決まった UUID を作る（Retry-Key 用）
export function uuidFrom(text) {
  const h = crypto.createHash('sha256').update(text).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}
