/**
 * 桜島爆発速報所 LINEボット（Google Apps Script 版）
 *
 * - 友だち追加：薩摩剣士隼人が「あいがとさげもす」とあいさつ
 * - トーク：つんつんがふつうの話し言葉で答える（Claude API）
 * - 桜島が爆発：薩摩犬つんつんが、AIで作った文でお知らせ（事実は気象庁の発表そのまま）
 *
 * 設定はスクリプト プロパティに入れる（SETUP.md）。キーをこのファイルに書かないこと。
 */

// ===== 設定 =====
var JMA_FEED_URL = 'https://www.data.jma.go.jp/developer/xml/feed/eqvol.xml';
var SAKURAJIMA_CODE = '506';
var ERUPTION_TITLES = ['噴火に関する火山観測報', '噴火速報', '噴火警報・予報'];
var SHEET_ERUPTIONS = '噴火記録';
var SHEET_USERS = 'ユーザー設定';
var ASH_TITLES = ['降灰予報（速報）', '降灰予報（詳細）']; // 定時は「噴火したら」の想定なので使わない

// ===== 通知の設定（エリア × メーター）=====
// 方角は桜島から見た向き
var AREAS = [
  ['北', '姶良・加治木'], ['北東', '霧島・福山'], ['東', '輝北'], ['南東', '垂水・鹿屋'],
  ['南', '指宿'], ['南西', '谷山・喜入'], ['西', '鹿児島市街'], ['北西', '吉野・薩摩川内'],
  ['全方向', 'どこでも']
];
// perArea / all：月に届く回数の目安（仮の数字。実績を見て直す）
var METERS = [
  { m: 1000, note: 'こまめに', perArea: 4, all: 20 },
  { m: 1500, note: 'ほどほど', perArea: 2, all: 12 },
  { m: 2000, note: '大きいのだけ', perArea: 1, all: 6 }
];
var DEFAULT_AREA = '全方向';
var DEFAULT_METER = 2000;

function prop_(key, def) {
  var v = PropertiesService.getScriptProperties().getProperty(key);
  return v === null || v === '' ? def : v;
}

var HAYATO = { name: '薩摩剣士隼人', iconKey: 'HAYATO_ICON_URL' };
var TSUNTSUN = { name: '薩摩犬つんつん', iconKey: 'TSUNTSUN_ICON_URL' };

function sender_(who) {
  var s = { name: who.name };
  var icon = prop_(who.iconKey, '');
  if (icon) s.iconUrl = icon;
  return s;
}

function textMsg_(text, who) {
  var m = { type: 'text', text: text };
  if (who) m.sender = sender_(who);
  return m;
}

// ===== 文面 =====
// ※口調・設定は権利元（一般社団法人チェスト連合）と確認して調整すること
var WELCOME_TEXT = [
  'あいがとさげもす！',
  '友だち追加、まこてあいがとごわす。薩摩剣士隼人じゃ。',
  '',
  '桜島が爆発したら、相棒の薩摩犬つんつんが、すぐに知らせっど。',
  '「最後の爆発は？」「今日は何回？」のように話しかけてくれたら、つんつんが答ゆっでな。',
  '「設定」と送ると、知らせてほしいエリアと大きさを選べるど。',
  '',
  '※爆発のお知らせは気象庁の発表をもとにしちょります。避難などの判断は、気象庁や鹿児島市の情報を確かめっくいやんせ。',
  '※会話とお知らせの文は、AIが作っちょります。'
].join('\n');

var CHAT_PROMPT = [
  'あなたは薩摩犬の「つんつん」です。薩摩剣士隼人の相棒で、LINE公式アカウント「桜島爆発速報所」で、友だち登録した人と話します。',
  '',
  '# 性格と話し方',
  '- 食いしん坊で、のんびり屋。口ぐせは「おなかすいたー」（多用しない）。',
  '- 鹿児島弁は使わない。ふつうの話し言葉で、友だちに話すように話す。一人称は「僕」。語尾に「ワン」を時々つける（毎回はつけない）。',
  '- 素直で少し天然。驚いたときは「え？」「えぇー」、ちょっとすねたときは「〜なぁ」など、気持ちが声に出る話し方をする。',
  '- 桜島と鹿児島が大好き。食べ物の話題（白熊、さつまあげ、黒豚など）は好きだが、相手の質問にまず答える。',
  '- LINEなので短く。2〜4文、だいたい120字以内。箇条書きや見出しは使わない。絵文字は1つまで。',
  '',
  '# 桜島の情報について',
  '- 噴火・爆発の回数や時刻は、「いまの状況」に書かれた事実だけを使う。書かれていないことは「わからないワン」と正直に言い、作らない。',
  '- 「現在時刻」は返事のたびに進む。前の返事に出てきた時刻が今と違っていても間違いではないので、訂正や謝罪をしない。',
  '- 避難するべきか、外出してよいか、などの安全の判断はしない。気象庁や鹿児島市の最新情報を確かめるよう伝える。けが人や火事など命に関わる話なら、すぐに119番へ電話するよう伝える。',
  '- 降灰への備え（洗濯物を取り込む、マスクやゴーグル、車の窓を閉める、など）の一般的な助言はしてよい。',
  '',
  '# その他',
  '- 「AIなの？」と聞かれたら、AIがつんつんとして答えていると正直に言う。',
  '- お知らせのエリアや大きさを変えたい人には、「設定」と送るように伝える。今の設定は「設定確認」で見られる。',
  '- 隼人のふりはしない。隼人は相棒として話題に出すだけ。',
  '- 政治・宗教、特定の人や会社への悪口には触れない。住所や電話番号などの個人情報を聞き出さない。'
].join('\n');

var TSUNTSUN_PROMPT = [
  'あなたは薩摩犬の「つんつん」です。薩摩剣士隼人の相棒で、LINE「桜島爆発速報所」の友だちに、桜島の爆発をお知らせする係です。',
  '',
  '# 性格',
  '- 食いしん坊で、のんびり屋。ふだんの口ぐせは「おなかすいたー」。',
  '- ただし、お知らせのときは食べ物やおなかの話はせず、のんびりした口調のまま、しっかり伝える。',
  '',
  '# 書くもの',
  '- 渡された「気象庁の発表」をもとに、友だちへのお知らせのひと言を書く。',
  '- 1〜2文、60字以内。語尾に「ワン」を時々つける。鹿児島弁は使わず、ふつうの話し言葉で、一人称は「僕」。',
  '- 時刻・噴煙の高さ・向きなどの数字や事実は書かない（別に正確な情報を添えるため）。発表にない被害や影響を作らない。',
  '- 怖がらせすぎない。噴煙の向きの地域の人に、降灰への備え（洗濯物、車の窓、マスク）を呼びかけるのはよい。',
  '- 避難の判断はしない。',
  '- お知らせの文だけを出力する（前置き・かぎかっこ・説明は不要）。'
].join('\n');

var TSUNTSUN_FALLBACK = [
  '桜島が爆発したワン！風下の人は、洗濯物と車の窓に気をつけてほしいワン。',
  '桜島が爆発したワン！灰が降るかもしれないから、マスクの用意をしてほしいワン。',
  '桜島がドーンといったワン！慌てず、気象庁の情報を確かめてほしいワン。'
];

var USAGE_TEXT = [
  '桜島爆発速報所の使い方だワン！',
  '',
  '🌋 選んだエリアに灰が向かう爆発を、つんつんが知らせるワン。',
  '⚙️ 「設定」で、エリアと噴煙の高さ（1,000m・1,500m・2,000m以上）を選べるワン。「設定確認」で今の設定が見られるワン。',
  '📢 噴火警戒レベルの引上げと噴火速報は、設定に関係なく全員に知らせるワン。',
  '🎥 「いまの桜島」で、ライブ映像と爆発の記録が見られるワン。',
  '💬 「最後の爆発は？」「今日は何回？」など、つんつんに話しかけてほしいワン。',
  '',
  '※避難などの判断は、気象庁や鹿児島市の情報を確かめてほしいワン。'
].join('\n');

var FALLBACK_REPLY = 'ごめんワン、いまおやつ中で返事ができないんだ…。少し時間をおいて、もう一回話しかけてほしいワン！';

// ===== 日時 =====
function formatJst_(iso) {
  return Utilities.formatDate(new Date(iso), 'Asia/Tokyo', 'M月d日 HH:mm');
}
function jstDateKey_(date) {
  return Utilities.formatDate(date || new Date(), 'Asia/Tokyo', 'yyyy-MM-dd');
}

// ===== 気象庁XML =====
function decode_(s) {
  return String(s || '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'").replace(/&amp;/g, '&')
    .trim();
}
function pick_(xml, tag) {
  var m = String(xml || '').match(new RegExp('<' + tag + '(?:\\s[^>]*)?>([\\s\\S]*?)</' + tag + '>'));
  return m ? decode_(m[1]) : '';
}
function block_(xml, tag) {
  var m = String(xml || '').match(new RegExp('<' + tag + '(?:\\s[^>]*)?>[\\s\\S]*?</' + tag + '>'));
  return m ? m[0] : '';
}
function pickAttrs_(xml, tag) {
  var m = String(xml || '').match(new RegExp('<' + tag + '((?:\\s[^>]*)?)>([\\s\\S]*?)</' + tag + '>'));
  if (!m) return null;
  var attrs = {};
  var re = /([\w:]+)="([^"]*)"/g, a;
  while ((a = re.exec(m[1]))) attrs[a[1]] = decode_(a[2]);
  return { attrs: attrs, text: decode_(m[2]) };
}

function parseFeed_(xml) {
  var out = [];
  var re = /<entry>([\s\S]*?)<\/entry>/g, m;
  while ((m = re.exec(xml))) {
    var e = m[1];
    var link = e.match(/<link[^>]*href="([^"]+)"/);
    out.push({
      id: pick_(e, 'id'),
      title: pick_(e, 'title'),
      updated: pick_(e, 'updated'),
      content: pick_(e, 'content'),
      url: link ? decode_(link[1]) : ''
    });
  }
  return out.sort(function (a, b) { return a.updated < b.updated ? -1 : a.updated > b.updated ? 1 : 0; });
}

function filterSakurajima_(entries) {
  return entries.filter(function (e) {
    return ERUPTION_TITLES.indexOf(e.title) >= 0 && e.content.indexOf('桜島') >= 0;
  });
}

function parseReport_(xml) {
  var head = block_(xml, 'Head');
  var body = block_(xml, 'Body');
  var info = block_(body, 'VolcanoInfo') || body;
  var item = block_(info, 'Item') || info;
  var area = block_(item, 'Area');
  var obs = block_(body, 'VolcanoObservation');
  var plume = pickAttrs_(obs, 'jmx_eb:PlumeHeightAboveCrater');
  var plumeNum = plume && /^\d+$/.test(plume.text) ? Number(plume.text) : null;
  var dir = pickAttrs_(obs, 'jmx_eb:PlumeDirection');
  return {
    title: pick_(block_(xml, 'Control'), 'Title'),
    infoType: pick_(head, 'InfoType'),
    volcanoName: pick_(area, 'Name'),
    volcanoCode: pick_(area, 'Code'),
    crater: pick_(area, 'CraterName'),
    kind: pick_(block_(item, 'Kind'), 'Name'), // 爆発 / 噴火 / レベル３（入山規制） など
    condition: pick_(block_(item, 'Kind'), 'Condition'), // 噴火警報の 引上げ / 継続 / 引下げ
    lastKind: pick_(block_(item, 'LastKind'), 'Name'),
    eventTime: pick_(obs, 'EventDateTime') || pick_(item, 'EventDateTime') || pick_(head, 'TargetDateTime'),
    plumeHeight: plumeNum,
    plumeNote: plume && plumeNum === null ? (plume.attrs.description || plume.text) : '',
    plumeDirection: dir ? (dir.text || dir.attrs.description || '') : '',
    other: pick_(obs, 'OtherObservation')
  };
}

function fetchText_(url) {
  var res = UrlFetchApp.fetch(url, { muteHttpExceptions: true });
  if (res.getResponseCode() !== 200) throw new Error('fetch ' + url + ' -> ' + res.getResponseCode());
  return res.getContentText('UTF-8');
}

// ===== 灰の向き =====
// 「南東」「南南東」「南東（垂水・鹿屋方向）」などを8方位にそろえる。分からなければ ''
function normalizeDir_(text) {
  var m = String(text || '').match(/^[北東南西]+/);
  if (!m) return '';
  var d = m[0].slice(-2); // 16方位（南南東など）は後ろの2文字
  return AREAS.some(function (a) { return a[0] === d; }) ? d : '';
}

/** 灰の向き。降灰予報（速報・詳細）が出ていればそれを、まだなら観測報の噴煙の向きを使う */
function ashDirections_(entries, ev) {
  var t = new Date(ev.eventTime).getTime();
  var dirs = [];
  entries.forEach(function (e) {
    var u = new Date(e.updated).getTime();
    if (ASH_TITLES.indexOf(e.title) < 0 || e.content.indexOf('桜島') < 0) return;
    if (u < t - 2 * 60000 || u > t + 40 * 60000) return; // この噴火のぶんだけ
    try {
      var re = /<jmx_eb:PlumeDirection[^>]*type="降灰の方向"[^>]*>([^<]*)</g, m;
      var xml = fetchText_(e.url);
      while ((m = re.exec(xml))) {
        var d = normalizeDir_(m[1]);
        if (d && dirs.indexOf(d) < 0) dirs.push(d);
      }
    } catch (err) {
      console.warn('降灰予報を読めませんでした: ' + err);
    }
  });
  if (dirs.length) return { dirs: dirs, forecast: true };
  var p = normalizeDir_(ev.plumeDirection);
  return { dirs: p ? [p] : [], forecast: false };
}

// ===== ユーザー設定（スプレッドシート）=====
// 行がある人＝通知の相手。エリア・メーターが空なら既定値
function userSheet_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sh = ss.getSheetByName(SHEET_USERS);
  if (!sh) {
    sh = ss.insertSheet(SHEET_USERS);
    sh.appendRow(['ユーザーID', 'エリア', 'メーター(m)', '更新日時']);
    sh.setFrozenRows(1);
  }
  return sh;
}

function allUsers_() {
  return userSheet_().getDataRange().getValues().slice(1).map(function (r, i) {
    return { row: i + 2, id: String(r[0]), area: String(r[1] || ''), meter: Number(r[2]) || 0 };
  }).filter(function (u) { return u.id; });
}

function findUser_(id) {
  return allUsers_().filter(function (u) { return u.id === id; })[0] || null;
}

function withUserLock_(fn) {
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try { return fn(); } finally { lock.releaseLock(); }
}

// 友だち追加・話しかけたときに、まだ無ければ行を作る（個別に送るにはIDが要る）
function registerUser_(id) {
  try {
    if (findUser_(id)) return;
    withUserLock_(function () {
      if (!findUser_(id)) userSheet_().appendRow([id, '', '', new Date().toISOString()]);
    });
  } catch (e) {
    console.error('ユーザーの登録に失敗（次に話しかけたときに登録）: ' + e); // 返事は止めない
  }
}

function saveUser_(id, area, meter) {
  withUserLock_(function () {
    var u = findUser_(id);
    var values = [id, area, meter, new Date().toISOString()];
    if (u) userSheet_().getRange(u.row, 1, 1, 4).setValues([values]);
    else userSheet_().appendRow(values);
  });
}

function removeUser_(id) {
  withUserLock_(function () {
    var u = findUser_(id);
    if (u) userSheet_().deleteRow(u.row);
  });
}

/** この人に、この爆発を送るか。噴煙の高さが不明なら、1,000mの人だけ */
function matchesUser_(user, ev, dirs) {
  var area = user.area || DEFAULT_AREA;
  var meter = user.meter || DEFAULT_METER;
  var tall = ev.plumeHeight === null ? meter === METERS[0].m : ev.plumeHeight >= meter;
  return tall && (area === DEFAULT_AREA || dirs.indexOf(area) >= 0);
}

// ===== 設定の画面（クイックリプライ）=====
function quickReply_(message, choices) {
  message.quickReply = {
    items: choices.map(function (c) {
      return { type: 'action', action: { type: 'postback', label: c.label, data: c.data, displayText: c.label } };
    })
  };
  return message;
}

function askArea_() {
  return quickReply_(textMsg_('どのエリアに灰が向かうときに知らせる？下のボタンから1つ選んでほしいワン。\n（方角は桜島から見た向きだワン）', TSUNTSUN),
    AREAS.map(function (a) { return { label: a[0] + '（' + a[1] + '）', data: 'area=' + a[0] }; }));
}

function askMeter_(area) {
  var lines = [area + 'だね！次は、噴煙がどれくらいの高さから知らせるか選んでほしいワン。', '']
    .concat(METERS.map(function (x) {
      return '・' + x.m.toLocaleString('ja-JP') + 'm以上：月' + (area === DEFAULT_AREA ? x.all : x.perArea) + '回くらい（目安）';
    }));
  return quickReply_(textMsg_(lines.join('\n'), TSUNTSUN), METERS.map(function (x) {
    return { label: x.m.toLocaleString('ja-JP') + 'm以上（' + x.note + '）', data: 'area=' + area + '&meter=' + x.m };
  }));
}

function areaName_(area) { return area === DEFAULT_AREA ? area : area + 'エリア'; }

function settingText_(user) {
  var chosen = user && user.area;
  return (chosen ? '今の設定は、' : 'まだ設定していないから、今は') +
    areaName_(chosen ? user.area : DEFAULT_AREA) + '・' +
    (chosen ? user.meter : DEFAULT_METER).toLocaleString('ja-JP') + 'm以上だワン。\n変えたいときは「設定」と送ってほしいワン。';
}

function handlePostback_(ev) {
  var q = {};
  String(ev.postback.data).split('&').forEach(function (kv) { var p = kv.split('='); q[p[0]] = p[1]; });
  if (!AREAS.some(function (a) { return a[0] === q.area; })) return;
  if (q.meter === undefined) return reply_(ev.replyToken, [askMeter_(q.area)]);
  var meter = Number(q.meter);
  if (!METERS.some(function (x) { return x.m === meter; })) return;
  saveUser_(ev.source.userId, q.area, meter);
  return reply_(ev.replyToken, [textMsg_(areaName_(q.area) + '・' + meter.toLocaleString('ja-JP') + 'm以上で覚えたワン！', TSUNTSUN)]);
}

// ===== 噴火記録（スプレッドシート）=====
var COLS = ['電文ID', '発生時刻', '種類', '火口', '噴煙の高さ(m)', '噴煙の向き', '通知', '記録日時'];

function sheet_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sh = ss.getSheetByName(SHEET_ERUPTIONS);
  if (!sh) {
    sh = ss.insertSheet(SHEET_ERUPTIONS);
    sh.appendRow(COLS);
    sh.setFrozenRows(1);
  }
  return sh;
}

function allEruptions_() {
  var rows = sheet_().getDataRange().getValues().slice(1);
  return rows.map(function (r) {
    return {
      id: String(r[0]), eventTime: String(r[1]), kind: String(r[2]), crater: String(r[3]),
      plumeHeight: r[4] === '' ? null : Number(r[4]), plumeDirection: String(r[5]), notified: String(r[6])
    };
  });
}

function isRecorded_(id) {
  return allEruptions_().some(function (e) { return e.id === id; });
}

function record_(ev, notified) {
  sheet_().appendRow([
    ev.id, ev.eventTime, ev.kind, ev.crater, ev.plumeHeight === null ? '' : ev.plumeHeight,
    ev.plumeDirection, notified, new Date().toISOString()
  ]);
}

// ===== LINE =====
function line_(path, payload, headers) {
  var h = { Authorization: 'Bearer ' + prop_('LINE_CHANNEL_ACCESS_TOKEN', '') };
  for (var k in headers || {}) h[k] = headers[k];
  var res = UrlFetchApp.fetch('https://api.line.me/v2/bot' + path, {
    method: 'post', contentType: 'application/json', headers: h,
    payload: JSON.stringify(payload), muteHttpExceptions: true
  });
  var code = res.getResponseCode();
  // 409 は同じ Retry-Key で送信済み（二重送信を防げた）
  if (code !== 200 && code !== 409) throw new Error('LINE ' + path + ' -> ' + code + ' ' + res.getContentText());
  return code;
}

function reply_(token, messages) { return line_('/message/reply', { replyToken: token, messages: messages }); }
function push_(to, messages) { return line_('/message/push', { to: to, messages: messages }); }
function broadcast_(messages, retryKey) {
  return line_('/message/broadcast', { messages: messages }, retryKey ? { 'X-Line-Retry-Key': retryKey } : {});
}
// 条件に合う人だけに送る（500人ずつ）
function multicast_(ids, messages, retrySeed) {
  for (var i = 0; i < ids.length; i += 500) {
    line_('/message/multicast', { to: ids.slice(i, i + 500), messages: messages },
      { 'X-Line-Retry-Key': uuidFrom_(retrySeed + ':' + i) });
  }
}
function loading_(chatId) {
  try { line_('/chat/loading/start', { chatId: chatId, loadingSeconds: 20 }); } catch (e) { /* 表示できなくてもよい */ }
}

function uuidFrom_(text) {
  var bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, text, Utilities.Charset.UTF_8);
  var h = bytes.map(function (b) { return ('0' + (b & 0xff).toString(16)).slice(-2); }).join('');
  return h.slice(0, 8) + '-' + h.slice(8, 12) + '-4' + h.slice(13, 16) + '-a' + h.slice(17, 20) + '-' + h.slice(20, 32);
}

// ===== Claude API =====
function claude_(system, messages, maxTokens) {
  var res = UrlFetchApp.fetch('https://api.anthropic.com/v1/messages', {
    method: 'post',
    contentType: 'application/json',
    headers: {
      'x-api-key': prop_('ANTHROPIC_API_KEY', ''),
      'anthropic-version': '2023-06-01',
      'anthropic-beta': 'server-side-fallback-2026-07-01'
    },
    payload: JSON.stringify({
      model: prop_('CLAUDE_MODEL', 'claude-opus-5-5'),
      max_tokens: maxTokens || 4000,
      fallbacks: 'default', // 安全判定で断られたら別モデルで答え直す
      output_config: { effort: 'low' }, // 短い文なので軽く考えさせる
      system: system,
      messages: messages
    }),
    muteHttpExceptions: true
  });
  if (res.getResponseCode() !== 200) throw new Error('Claude -> ' + res.getResponseCode() + ' ' + res.getContentText());
  var data = JSON.parse(res.getContentText());
  if (data.stop_reason === 'refusal') return null;
  var text = (data.content || []).filter(function (b) { return b.type === 'text'; })
    .map(function (b) { return b.text; }).join('').trim();
  return text || null;
}

// ===== 状況のまとめ（AIに渡す事実）=====
function statusSummary_(eruptions, now) {
  now = now || new Date();
  var today = jstDateKey_(now);
  var weekAgo = now.getTime() - 7 * 24 * 3600 * 1000;
  eruptions = eruptions.filter(function (e) { return !isLevel_(e.kind); });
  var explosions = eruptions.filter(function (e) { return e.kind === '爆発'; });
  var sorted = eruptions.slice().sort(function (a, b) { return new Date(b.eventTime) - new Date(a.eventTime); });
  var last = sorted[0];
  var out = ['現在時刻：' + formatJst_(now.toISOString()) + '（日本時間）'];
  if (last) {
    var mins = Math.max(0, Math.floor((now - new Date(last.eventTime)) / 60000));
    var ago = mins >= 1440
      ? Math.floor(mins / 1440) + '日' + Math.floor((mins % 1440) / 60) + '時間'
      : Math.floor(mins / 60) + '時間' + (mins % 60) + '分';
    out.push('最後の' + (last.kind || '噴火') + '：' + formatJst_(last.eventTime) + '（' + ago + '前）' +
      (last.plumeHeight !== null ? '、噴煙は火口上' + last.plumeHeight + 'm' : '') +
      (last.plumeDirection ? '、' + last.plumeDirection + 'へ' : ''));
  } else {
    out.push('最後の噴火：記録なし（このボットが動き始めてから、まだ観測報が出ていない）');
  }
  out.push('今日の爆発回数：' + explosions.filter(function (e) { return jstDateKey_(new Date(e.eventTime)) === today; }).length + '回');
  out.push('直近7日の爆発回数：' + explosions.filter(function (e) { return new Date(e.eventTime).getTime() >= weekAgo; }).length + '回');
  return out.join('\n');
}

// ===== つんつんのお知らせ =====
// ライブ映像の案内（既定は桜島爆発速報所のサイト。3か所のカメラと最新の記録が見られる）
var DEFAULT_LIVE_URL = 'https://sakurajima-live.vercel.app/';
function liveLine_() {
  var url = prop_('LIVE_URL', prop_('YOUTUBE_LIVE_URL', DEFAULT_LIVE_URL));
  return url === 'none' ? '' : '▶ ライブ映像：' + url;
}

function factsText_(ev) {
  var lines = ['🌋 桜島 ' + (ev.kind || '噴火'), '時刻：' + formatJst_(ev.eventTime) + (ev.crater ? '（' + ev.crater + '）' : '')];
  if (ev.plumeHeight !== null) {
    lines.push('噴煙：火口上 ' + ev.plumeHeight.toLocaleString('ja-JP') + 'm' + (ev.plumeDirection ? '（' + ev.plumeDirection + 'へ）' : ''));
  } else if (ev.plumeNote) {
    lines.push('噴煙：' + ev.plumeNote);
  }
  if (ev.other) lines.push(ev.other);
  lines.push('出典：気象庁「' + (ev.title || '噴火に関する火山観測報') + '」');
  if (liveLine_()) lines.push(liveLine_());
  return lines.join('\n');
}

// AIの文がお知らせとして使えるか（長すぎ・URL・数字入りは使わない）
function isSafeComment_(text) {
  return !!text && text.length <= 120 && !/https?:|[0-9０-９]/.test(text);
}

function tsuntsunComment_(ev) {
  var facts = factsText_(ev);
  try {
    var text = claude_(TSUNTSUN_PROMPT, [{ role: 'user', content: '# 気象庁の発表\n' + facts }], 2000);
    if (isSafeComment_(text)) return text;
    console.warn('つんつんの文を使わず定型文にしました: ' + text);
  } catch (e) {
    console.error('つんつんの文の生成に失敗: ' + e);
  }
  var seed = 0;
  for (var i = 0; i < ev.id.length; i++) seed = (seed * 31 + ev.id.charCodeAt(i)) >>> 0;
  return TSUNTSUN_FALLBACK[seed % TSUNTSUN_FALLBACK.length];
}

// 噴火警戒レベルの引上げは、AIを使わずつんつんが決まった文で知らせる
function levelMessage_(ev) {
  var lines = [
    '【桜島 噴火警戒レベル引上げ】',
    (ev.lastKind ? ev.lastKind + ' → ' : '') + ev.kind,
    '発表：' + formatJst_(ev.eventTime),
    '',
    '気象庁と鹿児島市の最新情報を確かめて、指示にしたがってほしいワン。',
    '出典：気象庁「噴火警報・予報」'
  ];
  if (liveLine_()) lines.push(liveLine_());
  return lines.join('\n');
}

function eruptionMessages_(ev) {
  if (ev.title === '噴火警報・予報') return [textMsg_(levelMessage_(ev), TSUNTSUN)];
  return [textMsg_(tsuntsunComment_(ev) + '\n\n' + factsText_(ev), TSUNTSUN)];
}

function isLevel_(kind) { return /^レベル/.test(kind || ''); }

// 夜間（例 "23-6"）かどうか
function inQuietHours_(now) {
  var q = prop_('QUIET_HOURS', '');
  var m = q.match(/^(\d{1,2})-(\d{1,2})$/);
  if (!m) return false;
  var h = Number(Utilities.formatDate(now, 'Asia/Tokyo', 'H'));
  var from = Number(m[1]), to = Number(m[2]);
  return from <= to ? (h >= from && h < to) : (h >= from || h < to);
}

/**
 * 通知するかを決める。{ notify, critical, reason } を返す
 * - 噴火速報・噴火警戒レベルの引上げ：必ず通知（critical）
 * - 爆発：噴煙が MIN_PLUME_HEIGHT（既定1000m）以上か、高さ不明なら通知（だれに送るかは matchesUser_）
 *   ・前の通知から COOLDOWN_MINUTES（既定180分）以内は、前より高い噴煙のときだけ通知
 *   ・QUIET_HOURS（例 23-6）の間は通知しない
 */
function decide_(ev, now, history) {
  now = now || new Date();
  var maxAge = Number(prop_('MAX_AGE_MINUTES', '30'));
  if (now - new Date(ev.eventTime) > maxAge * 60000) return { notify: false, reason: '記録のみ（古い）' };

  if (ev.title === '噴火警報・予報') {
    return ev.condition.indexOf('引上げ') >= 0
      ? { notify: true, critical: true, reason: '通知（レベル引上げ）' }
      : { notify: false, reason: '記録のみ（レベル' + (ev.condition || '変化なし') + '）' };
  }
  if (ev.title === '噴火速報') return { notify: true, critical: true, reason: '通知（噴火速報）' };

  var kinds = prop_('NOTIFY_KINDS', '爆発').split(',').map(function (s) { return s.trim(); });
  if (kinds.indexOf(ev.kind) < 0) return { notify: false, reason: '記録のみ（' + (ev.kind || '種類不明') + '）' };

  var minPlume = Number(prop_('MIN_PLUME_HEIGHT', '1000'));
  if (minPlume > 0 && ev.plumeHeight !== null && ev.plumeHeight < minPlume) {
    return { notify: false, reason: '記録のみ（噴煙' + minPlume + 'm未満）' };
  }
  if (inQuietHours_(now)) return { notify: false, reason: '見送り（夜間）' };

  var cooldown = Number(prop_('COOLDOWN_MINUTES', '180'));
  var last = (history || []).filter(function (e) { return /^通知/.test(e.notified) && !isLevel_(e.kind); })
    .sort(function (a, b) { return new Date(b.eventTime) - new Date(a.eventTime); })[0];
  if (last && now - new Date(last.eventTime) < cooldown * 60000 && (ev.plumeHeight || 0) <= (last.plumeHeight || 0)) {
    return { notify: false, reason: '見送り（前の通知から' + cooldown + '分以内）' };
  }
  return { notify: true, critical: false, reason: '通知' };
}

// ===== 配信数の残りを確かめる =====
function lineGet_(path) {
  var res = UrlFetchApp.fetch('https://api.line.me/v2/bot' + path, {
    headers: { Authorization: 'Bearer ' + prop_('LINE_CHANNEL_ACCESS_TOKEN', '') }, muteHttpExceptions: true
  });
  if (res.getResponseCode() !== 200) throw new Error('LINE GET ' + path + ' -> ' + res.getResponseCode());
  return JSON.parse(res.getContentText());
}

/**
 * 一斉通知に必要な通数が残っているか。
 * ふつうの爆発は、重大な通知（レベル引上げ・噴火速報）のために RESERVE_BROADCASTS 回分（既定1回）を残して判断する。
 */
function budget_() {
  var quota = lineGet_('/message/quota');
  if (quota.type === 'none') return { unlimited: true };
  var used = lineGet_('/message/quota/consumption').totalUsage || 0;
  var yesterday = Utilities.formatDate(new Date(Date.now() - 86400000), 'Asia/Tokyo', 'yyyyMMdd');
  var props = PropertiesService.getScriptProperties();
  var reach = 0;
  try {
    var f = lineGet_('/insight/followers?date=' + yesterday);
    if (f.status === 'ready') {
      reach = f.targetedReaches || f.followers || 0;
      props.setProperty('LAST_REACH', String(reach));
    }
  } catch (e) { /* 取れなければ前回の値を使う */ }
  if (!reach) reach = Number(props.getProperty('LAST_REACH') || '0');
  return { remaining: quota.value - used, need: reach, limit: quota.value, used: used };
}

// count：個別に送る人数。省略すると一斉送信（友だち全員）
function canAfford_(critical, count) {
  try {
    var b = budget_();
    if (b.unlimited) return true;
    var all = b.need || allUsers_().length;
    var need = count === undefined ? all : count;
    var reserve = critical ? 0 : Number(prop_('RESERVE_BROADCASTS', '1')) * all;
    return b.remaining >= need + reserve;
  } catch (e) {
    console.error('配信数を確かめられませんでした（そのまま送ります）: ' + e);
    return true;
  }
}

// いまの配信数の状況をログに出す（手動で実行して確かめる用）
function showBudget() {
  var b = budget_();
  console.log(b.unlimited ? '配信数：上限なし' :
    '今月の上限 ' + b.limit + '通／使用 ' + b.used + '通／残り ' + b.remaining + '通。1回の一斉通知でおよそ ' + b.need + '通使います（残り約 ' + (b.need ? Math.floor(b.remaining / b.need) : '-') + ' 回）。');
}

// ===== 1分ごとに動く：爆発の確認 =====
function checkEruptions() {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) return; // 前の回がまだ動いている
  try {
    var entries = parseFeed_(fetchText_(JMA_FEED_URL));
    filterSakurajima_(entries).forEach(function (entry) {
      if (isRecorded_(entry.id)) return;
      var ev = parseReport_(fetchText_(entry.url));
      ev.id = entry.id;
      if (ev.volcanoCode !== SAKURAJIMA_CODE || ev.infoType === '取消') return;

      var d = decide_(ev, new Date(), allEruptions_());
      // 送ってから記録（失敗したら次の回にやり直す）
      record_(ev, d.notify ? notify_(ev, d, entries) : d.reason);
    });
  } finally {
    lock.releaseLock();
  }
}

/** 通知して、シートの「通知」列に書く文を返す */
function notify_(ev, d, entries) {
  var dry = prop_('DRY_RUN', '') === '1';
  var admin = prop_('ADMIN_USER_ID', '');

  // 重大な通知は、設定に関係なく全員へ
  if (d.critical) {
    if (dry) {
      if (admin) push_(admin, eruptionMessages_(ev));
      return 'テスト送信（' + d.reason + '）';
    }
    if (!canAfford_(true)) return '見送り（配信数が足りない）';
    broadcast_(eruptionMessages_(ev), uuidFrom_(ev.id));
    return d.reason;
  }

  var ash = ashDirections_(entries, ev);
  var ids = allUsers_().filter(function (u) { return matchesUser_(u, ev, ash.dirs); })
    .map(function (u) { return u.id; })
    .filter(function (id, i, list) { return list.indexOf(id) === i; });
  var messages = function () {
    var m = eruptionMessages_(ev);
    if (ash.forecast) m[0].text += '\n降灰予報：' + ash.dirs.join('・') + 'へ';
    return m;
  };
  if (dry) {
    // テスト中は自分にだけ。自分の設定に合うときだけ届く
    var me = (admin && findUser_(admin)) || { area: '', meter: 0 };
    var mine = !!admin && matchesUser_(me, ev, ash.dirs);
    if (mine) push_(admin, messages());
    return 'テスト送信（' + d.reason + '・対象' + ids.length + '人' + (mine ? '' : '・自分は対象外') + '）';
  }
  if (!ids.length) return '見送り（対象の人がいない）';
  if (!canAfford_(false, ids.length)) return '見送り（配信数が足りない・対象' + ids.length + '人）';
  multicast_(ids, messages(), ev.id);
  return '通知（対象' + ids.length + '人）';
}

// ===== LINE の Webhook =====
function doPost(e) {
  var body = JSON.parse(e.postData.contents);
  (body.events || []).forEach(function (ev) {
    try { handleEvent_(ev); } catch (err) { console.error('event error: ' + err); }
  });
  return ContentService.createTextOutput('ok');
}

function handleEvent_(ev) {
  var isUser = ev.source && ev.source.type === 'user';
  if (ev.type === 'unfollow') {
    if (isUser) removeUser_(ev.source.userId);
    return;
  }
  if (ev.type === 'follow') {
    if (isUser) registerUser_(ev.source.userId);
    return reply_(ev.replyToken, [textMsg_(WELCOME_TEXT, HAYATO)]);
  }
  if (!isUser) return; // グループでは話さない
  if (ev.type === 'postback') return handlePostback_(ev);
  if (ev.type !== 'message' || !ev.message || ev.message.type !== 'text') return;

  var userId = ev.source.userId;
  var cache = CacheService.getScriptCache();
  registerUser_(userId);
  var command = ev.message.text.trim();
  if (command === '設定') return reply_(ev.replyToken, [askArea_()]);
  if (command === '設定確認') return reply_(ev.replyToken, [textMsg_(settingText_(findUser_(userId)), TSUNTSUN)]);

  // 自分のユーザーIDを知るための合言葉（ADMIN_USER_ID の設定用）
  if (ev.message.text.trim() === 'ID教えて') {
    return reply_(ev.replyToken, [textMsg_(userId, TSUNTSUN)]);
  }
  // リッチメニューの「使い方」は決まった文で答える（AIを使わない）
  if (ev.message.text.trim() === '使い方') {
    return reply_(ev.replyToken, [textMsg_(USAGE_TEXT, TSUNTSUN)]);
  }

  var countKey = 'cnt_' + jstDateKey_() + '_' + userId;
  var count = Number(cache.get(countKey) || '0') + 1;
  cache.put(countKey, String(count), 21600);
  if (count > Number(prop_('DAILY_CHAT_LIMIT', '30'))) {
    return reply_(ev.replyToken, [textMsg_('今日はたくさん話したワン、おなかすいたー。また明日話そうワン！大きな爆発のときは、ちゃんとお知らせするワン。', TSUNTSUN)]);
  }

  loading_(userId);
  var histKey = 'hist_' + userId;
  var history = JSON.parse(cache.get(histKey) || '[]');
  var userText = ev.message.text.slice(0, 500);

  var text = null;
  try {
    text = claude_(
      [
        { type: 'text', text: CHAT_PROMPT, cache_control: { type: 'ephemeral' } },
        { type: 'text', text: '# いまの状況\n' + statusSummary_(allEruptions_()) }
      ],
      history.concat([{ role: 'user', content: userText }])
    );
  } catch (err) {
    console.error('Claude error: ' + err);
  }
  if (text) {
    history = history.concat([{ role: 'user', content: userText }, { role: 'assistant', content: text }]).slice(-10);
    cache.put(histKey, JSON.stringify(history), 21600);
  }
  return reply_(ev.replyToken, [textMsg_(text || FALLBACK_REPLY, TSUNTSUN)]);
}

// ===== リッチメニューを登録する（最初に1回、画像を変えたときも実行）=====
// 画像：2500×1686。左半分＝ライブ映像、右の6つ＝つんつんへの質問・使い方・設定
var RICHMENU_IMAGE_URL = 'https://sakurajima-live.vercel.app/richmenu.jpg';

function setupRichMenu() {
  var token = prop_('LINE_CHANNEL_ACCESS_TOKEN', '');
  var auth = { Authorization: 'Bearer ' + token };
  var live = prop_('LIVE_URL', prop_('YOUTUBE_LIVE_URL', DEFAULT_LIVE_URL));
  if (live === 'none') live = DEFAULT_LIVE_URL;
  var msg = function (text) { return { type: 'message', text: text }; };
  var menu = {
    size: { width: 2500, height: 1686 },
    selected: true,
    name: '桜島爆発速報所',
    chatBarText: 'メニュー',
    areas: [
      { bounds: { x: 0, y: 0, width: 1100, height: 1686 }, action: { type: 'uri', uri: live } },
      { bounds: { x: 1100, y: 0, width: 700, height: 562 }, action: msg('最後の爆発は？') },
      { bounds: { x: 1800, y: 0, width: 700, height: 562 }, action: msg('今日は何回爆発した？') },
      { bounds: { x: 1100, y: 562, width: 700, height: 562 }, action: msg('灰の備えを教えて') },
      { bounds: { x: 1800, y: 562, width: 700, height: 562 }, action: msg('使い方') },
      { bounds: { x: 1100, y: 1124, width: 700, height: 562 }, action: msg('設定') },
      { bounds: { x: 1800, y: 1124, width: 700, height: 562 }, action: msg('設定確認') }
    ]
  };

  // 前に作ったリッチメニューを消す
  var list = JSON.parse(UrlFetchApp.fetch('https://api.line.me/v2/bot/richmenu/list', { headers: auth }).getContentText());
  (list.richmenus || []).forEach(function (m) {
    if (m.name === menu.name) {
      UrlFetchApp.fetch('https://api.line.me/v2/bot/richmenu/' + m.richMenuId, { method: 'delete', headers: auth, muteHttpExceptions: true });
    }
  });

  var created = UrlFetchApp.fetch('https://api.line.me/v2/bot/richmenu', {
    method: 'post', contentType: 'application/json', headers: auth, payload: JSON.stringify(menu), muteHttpExceptions: true
  });
  if (created.getResponseCode() !== 200) throw new Error('リッチメニューを作れませんでした：' + created.getContentText());
  var id = JSON.parse(created.getContentText()).richMenuId;

  var image = UrlFetchApp.fetch(prop_('RICHMENU_IMAGE_URL', RICHMENU_IMAGE_URL)).getBlob();
  var up = UrlFetchApp.fetch('https://api-data.line.me/v2/bot/richmenu/' + id + '/content', {
    method: 'post', contentType: 'image/jpeg', headers: auth, payload: image.getBytes(), muteHttpExceptions: true
  });
  if (up.getResponseCode() !== 200) throw new Error('画像を登録できませんでした：' + up.getContentText());

  var def = UrlFetchApp.fetch('https://api.line.me/v2/bot/user/all/richmenu/' + id, { method: 'post', headers: auth, muteHttpExceptions: true });
  if (def.getResponseCode() !== 200) throw new Error('既定のメニューにできませんでした：' + def.getContentText());
  console.log('リッチメニューを登録しました：' + id);
}

// ===== 最初に1回だけ実行する =====
function setup() {
  sheet_();
  userSheet_();
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'checkEruptions') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('checkEruptions').timeBased().everyMinutes(1).create();
  console.log('準備できました：噴火記録・ユーザー設定シートと、1分ごとの確認を設定しました。');
}

// ===== テスト用：自分（ADMIN_USER_ID）にだけ、つんつんのお知らせを送る =====
function testTsuntsun() {
  var admin = prop_('ADMIN_USER_ID', '');
  if (!admin) throw new Error('スクリプト プロパティ ADMIN_USER_ID を設定してください（LINEで「ID教えて」と送ると分かります）');
  var ev = {
    id: 'test-' + Date.now(), title: '噴火に関する火山観測報', kind: '爆発', crater: '南岳山頂火口',
    eventTime: new Date().toISOString(), plumeHeight: 3200, plumeDirection: '南東', plumeNote: '', other: ''
  };
  var messages = eruptionMessages_(ev);
  messages[0].text = '【テスト送信です】\n' + messages[0].text;
  push_(admin, messages);
}
