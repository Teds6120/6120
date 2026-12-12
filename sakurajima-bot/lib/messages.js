// 通知文・状況のまとめ

const jst = (iso) => new Date(new Date(iso).getTime() + 9 * 3600 * 1000);

export function formatJst(iso) {
  const d = jst(iso);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getUTCMonth() + 1}月${d.getUTCDate()}日 ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`;
}

export const jstDateKey = (iso = new Date().toISOString()) => jst(iso).toISOString().slice(0, 10);

// 隼人のひと言（決まった文から選ぶ。防災の事実はAIに作らせない）
// ※口調は権利元（チェスト連合）と確認して調整すること
export const HAYATO_LINES = [
  '風下ん人は、洗濯物を中に入れっくいやんせ！',
  '灰が降っかもしれん。車ん窓は閉めちょけよ！',
  '火口に近づっとは厳禁じゃっど。',
  '慌てんでよか。気象庁ん情報をしっかい確かめっくいやい。',
  '今日も桜島は元気じゃっど。灰にはチェストー！で立ち向かおう！',
];

export function pickLine(seed) {
  let h = 0;
  for (const c of seed) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return HAYATO_LINES[h % HAYATO_LINES.length];
}

// 友だちに送る通知文
export function eruptionNotice(ev) {
  const lines = [`🌋【桜島 ${ev.kind || '噴火'}】`, `${formatJst(ev.eventTime)}${ev.crater ? ' ' + ev.crater : ''}`];
  if (ev.plumeHeight != null) {
    lines.push(`噴煙：火口上 ${ev.plumeHeight.toLocaleString('ja-JP')}m${ev.plumeDirection ? `（${ev.plumeDirection}へ）` : ''}`);
  } else if (ev.plumeNote) {
    lines.push(`噴煙：${ev.plumeNote}`);
  }
  if (ev.other) lines.push(ev.other);
  lines.push('', `隼人「${pickLine(ev.id || ev.eventTime)}」`, '', '出典：気象庁「噴火に関する火山観測報」');
  return lines.join('\n');
}

// AIに渡す「いまの状況」。事実はここに書いたものだけを使わせる
export function statusSummary(eruptions, now = new Date()) {
  const today = jstDateKey(now.toISOString());
  const weekAgo = now.getTime() - 7 * 24 * 3600 * 1000;
  const explosions = eruptions.filter((e) => e.kind === '爆発');
  const last = eruptions[0];
  const out = [`現在時刻：${formatJst(now.toISOString())}（日本時間）`];
  if (last) {
    const mins = Math.max(0, Math.floor((now - new Date(last.eventTime)) / 60000));
    const ago = mins >= 1440 ? `${Math.floor(mins / 1440)}日${Math.floor((mins % 1440) / 60)}時間` : `${Math.floor(mins / 60)}時間${mins % 60}分`;
    out.push(
      `最後の${last.kind || '噴火'}：${formatJst(last.eventTime)}（${ago}前）` +
        (last.plumeHeight != null ? `、噴煙は火口上${last.plumeHeight}m` : '') +
        (last.plumeDirection ? `、${last.plumeDirection}へ` : '')
    );
  } else {
    out.push('最後の噴火：記録なし（このボットが動き始めてから、まだ観測報が出ていない）');
  }
  out.push(`今日の爆発回数：${explosions.filter((e) => jstDateKey(e.eventTime) === today).length}回`);
  out.push(`直近7日の爆発回数：${explosions.filter((e) => new Date(e.eventTime).getTime() >= weekAgo).length}回`);
  return out.join('\n');
}

export const WELCOME = [
  '友だち追加、ありがとごわす！',
  '薩摩剣士隼人じゃ。桜島が爆発したら、すぐに知らせっど。',
  '',
  '「最後の爆発は？」「今日は何回？」のように話しかけてくれたら答えるでな。',
  '',
  '※通知は気象庁の発表をもとにしちょります。避難などの判断は、気象庁や鹿児島市の情報を確かめっくいやんせ。',
  '※会話はAIが答えちょります。',
].join('\n');
