// Code.gs を Node で動かして確かめる（GASのサービスは偽物に置き換える）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import crypto from 'node:crypto';

const here = (p) => new URL(p, import.meta.url);
const code = fs.readFileSync(here('../Code.gs'), 'utf8');
const fx = (f) => fs.readFileSync(here(`./fixtures/${f}`), 'utf8');

function jstFormat(date, pattern) {
  const d = new Date(date.getTime() + 9 * 3600 * 1000);
  const p = (n) => String(n).padStart(2, '0');
  if (pattern === 'H') return String(d.getUTCHours());
  return pattern
    .replace('yyyy', d.getUTCFullYear()).replace('MM', p(d.getUTCMonth() + 1)).replace('dd', p(d.getUTCDate()))
    .replace('M', d.getUTCMonth() + 1).replace('d', d.getUTCDate())
    .replace('HH', p(d.getUTCHours())).replace('mm', p(d.getUTCMinutes())).replace('ss', p(d.getUTCSeconds()));
}

// LINEの配信数（既定：上限200通・使用0・友だち10人）
function quotaRoutes({ limit = 200, used = 0, reach = 10 } = {}) {
  return {
    'https://api.line.me/v2/bot/message/quota/consumption': () => ({ body: JSON.stringify({ totalUsage: used }) }),
    'https://api.line.me/v2/bot/message/quota': () => ({ body: JSON.stringify({ type: 'limited', value: limit }) }),
    'https://api.line.me/v2/bot/insight/followers': () => ({ body: JSON.stringify({ status: 'ready', followers: reach, targetedReaches: reach }) }),
  };
}

function makeGas({ props = {}, routes = {} } = {}) {
  const calls = [];
  const cache = new Map();
  const makeSheet = (data) => ({
    appendRow: (r) => data.push(r),
    setFrozenRows: () => {},
    getDataRange: () => ({ getValues: () => data.map((r) => r.slice()) }),
    getRange: (row, col = 1) => ({
      setValues: (v) => { v[0].forEach((x, i) => { data[row - 1][col - 1 + i] = x; }); },
      getValue: () => data[row - 1][col - 1] ?? '',
      setValue: (x) => { data[row - 1][col - 1] = x; },
    }),
    deleteRow: (row) => data.splice(row - 1, 1),
  });
  const rows = [];
  const users = [];
  const photos = [];
  const files = [];
  const trashed = [];
  const shared = [];
  const folder = { getId: () => 'folder1', createFile: (blob) => (files.push(blob.name), ((id) => ({ getId: () => id, setSharing: () => shared.push(id) }))('file' + files.length)) };
  const sheets = new Map();
  const dataFor = { '噴火記録': rows, 'ユーザー設定': users, '噴煙ログ': photos };
  const ctx = {
    console: { log() {}, warn() {}, error() {} },
    PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => props[k] ?? null, setProperty: (k, v) => { props[k] = v; } }) },
    Utilities: {
      formatDate: (date, _tz, pattern) => jstFormat(date, pattern),
      base64Encode: (bytes) => Buffer.from(bytes).toString('base64'),
      newBlob: (bytes, type, name) => ({ name, bytes }),
      computeDigest: (_a, text) => [...crypto.createHash('sha256').update(text).digest()].map((b) => (b > 127 ? b - 256 : b)),
      DigestAlgorithm: { SHA_256: 'sha256' },
      Charset: { UTF_8: 'utf8' },
    },
    UrlFetchApp: {
      fetch: (url, opt = {}) => {
        const payload = typeof opt.payload === 'string' ? JSON.parse(opt.payload) : opt.payload ?? null;
        calls.push({ url, payload, headers: opt.headers || {} });
        const all = { ...quotaRoutes(), ...routes };
        const route = Object.keys(all).sort((a, b) => b.length - a.length).find((k) => url.startsWith(k));
        const r = route ? all[route](url, payload) : { code: 200, body: '{}' };
        const blob = { name: '', getContentType: () => 'image/jpeg', getBytes: () => [1, 2, 3], setName(n) { this.name = n; } };
        return { getResponseCode: () => r.code ?? 200, getContentText: () => r.body, getBlob: () => blob };
      },
    },
    DriveApp: { createFolder: () => folder, getFolderById: () => folder, getFileById: (id) => ({ setTrashed: () => trashed.push(id), getBlob: () => ({ getContentType: () => 'image/jpeg', getBytes: () => [-1, -40, -1, -31, 0, 4, 9, 9, -1, -38, 5] }) }), Access: { ANYONE_WITH_LINK: 1 }, Permission: { VIEW: 1 } },
    SpreadsheetApp: {
      getActiveSpreadsheet: () => ({
        getSheetByName: (n) => sheets.get(n) ?? null,
        insertSheet: (n) => (sheets.set(n, makeSheet(dataFor[n])), sheets.get(n)),
      }),
    },
    CacheService: { getScriptCache: () => ({ get: (k) => cache.get(k) ?? null, put: (k, v) => cache.set(k, v) }) },
    LockService: { getScriptLock: () => ({ tryLock: () => true, waitLock: () => {}, releaseLock: () => {} }) },
    ContentService: { createTextOutput: (t) => t },
  };
  vm.createContext(ctx);
  vm.runInContext(code, ctx);
  // 既定で「未設定の友だち」が1人いる
  const addUser = (id, area = '', meter = '') => ctx.userSheet_() && users.push([id, area, meter, '']);
  addUser('Udefault');
  return { ctx, calls, rows, users, addUser, photos, files, trashed, shared, props };
}

const claudeReply = (text) => () => ({
  body: JSON.stringify({ stop_reason: 'end_turn', content: [{ type: 'text', text }] }),
});

const DETAIL = 'https://www.data.jma.go.jp/developer/xml/data/sample_VFVO56.xml';
const FEED = `<feed><entry><title>噴火に関する火山観測報</title><id>${DETAIL}</id><updated>2026-12-12T01:12:00Z</updated>
  <link type="application/xml" href="${DETAIL}"/><content type="text">【火山名　桜島　噴火に関する火山観測報】</content></entry></feed>`;

// サンプルの爆発時刻を「いま」に合わせる（30分より古いと通知しないため）
const freshDetail = () => fx('vfvo56_sample.xml').replace(/2026-12-12T10:05:00\+09:00/g, new Date().toISOString());

test('友だち追加：隼人が「あいがとさげもす」とあいさつ', () => {
  const { ctx, calls } = makeGas({ props: { HAYATO_ICON_URL: 'https://example.com/hayato.png' } });
  ctx.doPost({ postData: { contents: JSON.stringify({ events: [{ type: 'follow', replyToken: 'r0', source: { type: 'user', userId: 'U1' } }] }) } });
  const msg = calls[0].payload.messages[0];
  assert.ok(msg.text.startsWith('あいがとさげもす！'));
  assert.deepEqual(msg.sender, { name: '薩摩剣士隼人', iconUrl: 'https://example.com/hayato.png' });
});

test('トーク：つんつんがClaudeで答え、状況を渡している', () => {
  const { ctx, calls } = makeGas({ routes: { 'https://api.anthropic.com': claudeReply('まだ記録がなかど！') } });
  ctx.doPost({ postData: { contents: JSON.stringify({ events: [{ type: 'message', replyToken: 'r1', source: { type: 'user', userId: 'U1' }, message: { type: 'text', text: '最後の爆発は？' } }] }) } });
  const ai = calls.find((c) => c.url.includes('anthropic'));
  assert.equal(ai.payload.model, 'claude-opus-5-5');
  assert.match(ai.payload.system[1].text, /最後の噴火：記録なし/);
  const rep = calls.find((c) => c.url.endsWith('/message/reply'));
  assert.equal(rep.payload.messages[0].text, 'まだ記録がなかど！');
  assert.equal(rep.payload.messages[0].sender.name, '薩摩犬つんつん');
});

test('爆発：つんつんがAIの文でお知らせし、事実は気象庁のまま。2回目は送らない', () => {
  const { ctx, calls, rows } = makeGas({
    routes: {
      'https://www.data.jma.go.jp/developer/xml/feed/': () => ({ body: FEED }),
      'https://www.data.jma.go.jp/developer/xml/data/': () => ({ body: freshDetail() }),
      'https://api.anthropic.com': claudeReply('桜島がドーンといったワン！南東の人は洗濯物に気をつけてほしいワン。'),
    },
  });
  ctx.checkEruptions();
  ctx.checkEruptions();
  const sent = calls.filter((c) => c.url.endsWith('/message/multicast'));
  assert.equal(sent.length, 1);
  const msg = sent[0].payload.messages[0];
  assert.equal(msg.sender.name, '薩摩犬つんつん');
  assert.match(msg.text, /^桜島がドーンといったワン！/);
  assert.match(msg.text, /噴煙：火口上 3,200m（南東へ）/);
  assert.match(msg.text, /出典：気象庁/);
  assert.match(sent[0].headers['X-Line-Retry-Key'], /^[0-9a-f]{8}-[0-9a-f]{4}-4/);
  assert.equal(rows.length, 2); // 見出し＋1件
  assert.equal(rows[1][2], '爆発');
});

test('AIの文に数字が入ったら定型文に切り替える', () => {
  const { ctx, calls } = makeGas({
    routes: {
      'https://www.data.jma.go.jp/developer/xml/feed/': () => ({ body: FEED }),
      'https://www.data.jma.go.jp/developer/xml/data/': () => ({ body: freshDetail() }),
      'https://api.anthropic.com': claudeReply('噴煙が5000mだワン！'),
    },
  });
  ctx.checkEruptions();
  const text = calls.find((c) => c.url.endsWith('/message/multicast')).payload.messages[0].text;
  assert.doesNotMatch(text, /5000m/);
  assert.match(text, /ワン！/);
});

test('DRY_RUN：友だち全員ではなく自分にだけ送る', () => {
  const { ctx, calls, rows } = makeGas({
    props: { DRY_RUN: '1', ADMIN_USER_ID: 'Uadmin' },
    routes: {
      'https://www.data.jma.go.jp/developer/xml/feed/': () => ({ body: FEED }),
      'https://www.data.jma.go.jp/developer/xml/data/': () => ({ body: freshDetail() }),
      'https://api.anthropic.com': claudeReply('桜島が爆発したワン！'),
    },
  });
  ctx.checkEruptions();
  assert.equal(calls.filter((c) => c.url.endsWith('/message/broadcast')).length, 0);
  assert.equal(calls.find((c) => c.url.endsWith('/message/push')).payload.to, 'Uadmin');
  assert.equal(rows[1][6], 'テスト送信（通知・対象1人）');
});

test('古い噴火（起動前のもの）は記録だけで通知しない', () => {
  const { ctx, calls, rows } = makeGas({
    routes: {
      'https://www.data.jma.go.jp/developer/xml/feed/': () => ({ body: FEED }),
      'https://www.data.jma.go.jp/developer/xml/data/': () => ({ body: fx('vfvo56_sample.xml').replace(/2026-12-12T10:05:00\+09:00/g, '2020-01-01T00:00:00+09:00') }),
    },
  });
  ctx.checkEruptions();
  assert.equal(calls.filter((c) => c.url.includes('/message/')).length, 0);
  assert.equal(rows[1][6], '記録のみ（古い）');
});

test('本物の解説情報（爆発ではない）は対象外', () => {
  const { ctx } = makeGas();
  const entries = ctx.parseFeed_(fx('feed_real.xml'));
  assert.equal(ctx.filterSakurajima_(entries).length, 0);
  assert.equal(ctx.parseReport_(fx('vfvo51_sakurajima.xml')).volcanoCode, '506');
});

const jmaRoutes = (detail) => ({
  'https://www.data.jma.go.jp/developer/xml/feed/': () => ({ body: FEED }),
  'https://www.data.jma.go.jp/developer/xml/data/': () => ({ body: detail }),
  'https://api.anthropic.com': claudeReply('桜島が爆発したワン！'),
});
const withPlume = (m) => freshDetail().replace(/>3200</, `>${m}<`);
const broadcasts = (calls) => calls.filter((c) => c.url.endsWith('/message/broadcast'));
const multicasts = (calls) => calls.filter((c) => c.url.endsWith('/message/multicast'));

test('噴煙1000m未満の爆発は記録だけ', () => {
  const { ctx, calls, rows } = makeGas({ routes: jmaRoutes(withPlume(800)) });
  ctx.checkEruptions();
  assert.equal(multicasts(calls).length, 0);
  assert.equal(rows[1][6], '記録のみ（噴煙1000m未満）');
});

test('しきい値は MIN_PLUME_HEIGHT で変えられる', () => {
  const { ctx, calls, rows } = makeGas({ props: { MIN_PLUME_HEIGHT: '3000' }, routes: jmaRoutes(withPlume(2500)) });
  ctx.checkEruptions();
  assert.equal(multicasts(calls).length, 0);
  assert.equal(rows[1][6], '記録のみ（噴煙3000m未満）');
});

test('前の通知から3時間以内は、前より高い噴煙のときだけ通知', () => {
  const { ctx, calls, rows } = makeGas({ routes: jmaRoutes(withPlume(3200)) });
  ctx.sheet_(); // 見出し行を作る
  rows.push(['old', new Date(Date.now() - 60 * 60000).toISOString(), '爆発', '', 4000, '', '通知（対象1人）', '']);
  ctx.checkEruptions();
  assert.equal(multicasts(calls).length, 0);
  assert.match(rows[2][6], /^見送り（前の通知から180分以内）/);
});

test('夜間（QUIET_HOURS）は通知しない', () => {
  const h = Number(new Intl.DateTimeFormat('en', { hour: 'numeric', hour12: false, timeZone: 'Asia/Tokyo' }).format(new Date())) % 24;
  const { ctx, calls, rows } = makeGas({ props: { QUIET_HOURS: `${h}-${(h + 1) % 24}` }, routes: jmaRoutes(withPlume(3200)) });
  ctx.checkEruptions();
  assert.equal(multicasts(calls).length, 0);
  assert.equal(rows[1][6], '見送り（夜間）');
});

test('配信数が足りないときは送らない（重大な通知のぶんを残す）', () => {
  // 上限200・使用190・友だち10人 → 残り10通。対象1人＋重大通知の予備10人分で11通必要なので見送り
  const { ctx, calls, rows } = makeGas({ routes: { ...quotaRoutes({ used: 190, reach: 10 }), ...jmaRoutes(withPlume(3200)) } });
  ctx.checkEruptions();
  assert.equal(multicasts(calls).length, 0);
  assert.equal(rows[1][6], '見送り（配信数が足りない・対象1人）');
});

test('噴火警戒レベルの引上げは、残りがあれば必ずつんつんが知らせる（AIは使わない）', () => {
  const level = fx('vfvo51_sakurajima.xml')
    .replace(/火山の状況に関する解説情報/g, '噴火警報・予報')
    .replace(/<Name>レベル３（入山規制）<\/Name>\s*<Code>13<\/Code>\s*<Condition>継続<\/Condition>/g, '<Name>レベル４（高齢者等避難）</Name><Code>14</Code><Condition>引上げ</Condition>')
    .replace(/2026-12-11T16:00:00\+09:00/g, new Date().toISOString());
  const feed = FEED.replace(/噴火に関する火山観測報<\/title>/, '噴火警報・予報</title>');
  const { ctx, calls, rows } = makeGas({
    routes: {
      ...quotaRoutes({ used: 185, reach: 10 }),
      'https://www.data.jma.go.jp/developer/xml/feed/': () => ({ body: feed }),
      'https://www.data.jma.go.jp/developer/xml/data/': () => ({ body: level }),
    },
  });
  ctx.checkEruptions();
  const b = broadcasts(calls);
  assert.equal(b.length, 1);
  assert.equal(b[0].payload.messages[0].sender.name, '薩摩犬つんつん');
  assert.match(b[0].payload.messages[0].text, /レベル３（入山規制） → レベル４（高齢者等避難）/);
  assert.equal(calls.filter((c) => c.url.includes('anthropic')).length, 0);
  assert.equal(rows[1][6], '通知（レベル引上げ）');
});

test('ライブ映像は、既定で桜島爆発速報所のサイトを案内する', () => {
  const { ctx, calls } = makeGas({ routes: jmaRoutes(withPlume(3200)) });
  ctx.checkEruptions();
  assert.match(multicasts(calls)[0].payload.messages[0].text, /▶ ライブ映像：https:\/\/sakurajima-live\.vercel\.app\//);
});

test('YouTubeのライブ映像のURLに変えられる', () => {
  const { ctx, calls } = makeGas({ props: { LIVE_URL: 'https://www.youtube.com/watch?v=xxxx' }, routes: jmaRoutes(withPlume(3200)) });
  ctx.checkEruptions();
  assert.match(multicasts(calls)[0].payload.messages[0].text, /▶ ライブ映像：https:\/\/www\.youtube\.com\/watch\?v=xxxx/);
});

test('リッチメニューの「使い方」は決まった文で答える（AIを使わない）', () => {
  const { ctx, calls } = makeGas();
  ctx.doPost({ postData: { contents: JSON.stringify({ events: [{ type: 'message', replyToken: 'r', source: { type: 'user', userId: 'U1' }, message: { type: 'text', text: '使い方' } }] }) } });
  assert.equal(calls.filter((c) => c.url.includes('anthropic')).length, 0);
  assert.match(calls.find((c) => c.url.endsWith('/message/reply')).payload.messages[0].text, /使い方だワン/);
  assert.equal(calls.find((c) => c.url.endsWith("/message/reply")).payload.messages[0].sender.name, "薩摩犬つんつん");
});

test('リッチメニューの登録：7つのボタンと画像を送り、既定にする', () => {
  const { ctx, calls } = makeGas({
    routes: {
      'https://api.line.me/v2/bot/richmenu/list': () => ({ body: JSON.stringify({ richmenus: [{ name: '桜島爆発速報所', richMenuId: 'old' }] }) }),
      'https://api.line.me/v2/bot/richmenu': () => ({ body: JSON.stringify({ richMenuId: 'new1' }) }),
      'https://sakurajima-live.vercel.app/richmenu.jpg': () => ({ body: '' }),
    },
  });
  // 画像の取得は getBlob を使うので偽物を足す
  const orig = ctx.UrlFetchApp.fetch;
  ctx.UrlFetchApp.fetch = (url, opt) => {
    const r = orig(url, opt);
    r.getBlob = () => ({ getBytes: () => [1, 2, 3] });
    return r;
  };
  ctx.setupRichMenu();
  const create = calls.find((c) => c.url === 'https://api.line.me/v2/bot/richmenu');
  assert.equal(create.payload.areas.length, 7);
  assert.deepEqual(create.payload.areas.slice(5).map((a) => a.action.text), ['設定', '設定確認']);
  assert.equal(create.payload.areas[0].action.uri, 'https://sakurajima-live.vercel.app/');
  assert.ok(calls.some((c) => c.url === 'https://api.line.me/v2/bot/richmenu/old'));
  assert.ok(calls.some((c) => c.url === 'https://api.line.me/v2/bot/user/all/richmenu/new1'));
});

// ===== エリア × メーター =====
const post = (ctx, event) => ctx.doPost({ postData: { contents: JSON.stringify({ events: [{ replyToken: 'r', source: { type: 'user', userId: 'U1' }, ...event }] }) } });
const say = (ctx, text) => post(ctx, { type: 'message', message: { type: 'text', text } });
const replies = (calls) => calls.filter((c) => c.url.endsWith('/message/reply')).map((c) => c.payload.messages[0]);

test('「設定」→エリア→メーターで保存し、設定確認できる。ブロックで削除', () => {
  const { ctx, calls, users } = makeGas();
  say(ctx, '設定');
  assert.equal(replies(calls)[0].quickReply.items.length, 9);
  assert.ok(replies(calls)[0].quickReply.items.every((i) => i.action.label.length <= 20));
  post(ctx, { type: 'postback', postback: { data: 'area=北' } });
  assert.equal(replies(calls)[1].quickReply.items.length, 3);
  assert.ok(replies(calls)[1].quickReply.items.every((i) => i.action.label.length <= 20));
  post(ctx, { type: 'postback', postback: { data: 'area=北&meter=1500' } });
  assert.match(replies(calls)[2].text, /^北エリア・1,500m以上で覚えたワン！/);
  assert.equal(users.length, 3); // 見出し＋Udefault＋U1
  assert.deepEqual([...users[2].slice(0, 3)], ['U1', '北', 1500]);
  say(ctx, '設定確認');
  assert.match(replies(calls)[3].text, /北エリア・1,500m以上/);
  assert.equal(calls.filter((c) => c.url.includes('anthropic')).length, 0);
  post(ctx, { type: 'unfollow' });
  assert.equal(users.length, 2);
});

test('1,200m・南東向き：南東×1000だけに届く', () => {
  const gas = makeGas({ routes: jmaRoutes(withPlume(1200)) });
  gas.addUser('Use1000', '南東', 1000);
  gas.addUser('Use1500', '南東', 1500);
  gas.addUser('Un1000', '北', 1000);
  gas.ctx.checkEruptions();
  assert.deepEqual(multicasts(gas.calls)[0].payload.to, ['Use1000']);
  assert.equal(gas.rows[1][6], '通知（対象1人）');
  gas.ctx.checkEruptions();
  assert.equal(multicasts(gas.calls).length, 1);
});

test('未設定の人は「全方向×2000m」', () => {
  for (const [height, count] of [[1900, 0], [2000, 1]]) {
    const { ctx, calls } = makeGas({ routes: jmaRoutes(withPlume(height)) });
    ctx.checkEruptions();
    assert.equal(multicasts(calls).length, count);
  }
});

test('噴煙の高さが不明な爆発は、1000mの人だけ', () => {
  const unknown = freshDetail().replace(/<jmx_eb:PlumeHeightAboveCrater[^>]*>3200</, '<jmx_eb:PlumeHeightAboveCrater description="不明">不明<');
  const gas = makeGas({ routes: jmaRoutes(unknown) });
  gas.addUser('Ua', '全方向', 1000);
  gas.ctx.checkEruptions();
  assert.deepEqual(multicasts(gas.calls)[0].payload.to, ['Ua']);
});

test('降灰予報（速報）が出ていれば、その向きで判定する', () => {
  const ASH = 'https://www.data.jma.go.jp/developer/xml/data/ash.xml';
  const feed = FEED.replace('</feed>', `<entry><title>降灰予報（速報）</title><id>${ASH}</id><updated>${new Date().toISOString()}</updated><link href="${ASH}"/><content type="text">桜島</content></entry></feed>`);
  const gas = makeGas({
    routes: {
      ...jmaRoutes(withPlume(3200)),
      'https://www.data.jma.go.jp/developer/xml/feed/': () => ({ body: feed }),
      [ASH]: () => ({ body: '<jmx_eb:PlumeDirection type="降灰の方向" unit="漢字" description="北（姶良方向）">北</jmx_eb:PlumeDirection>' }),
    },
  });
  gas.addUser('Un', '北', 2000);
  gas.addUser('Use', '南東', 2000);
  gas.ctx.checkEruptions();
  assert.deepEqual(multicasts(gas.calls)[0].payload.to, ['Udefault', 'Un']);
  assert.match(multicasts(gas.calls)[0].payload.messages[0].text, /降灰予報：北へ/);
});

test('500人を超えるときは分けて送る', () => {
  const gas = makeGas({ routes: { ...jmaRoutes(withPlume(3200)), ...quotaRoutes({ limit: 5000 }) } });
  for (let i = 0; i < 600; i++) gas.addUser('U' + i);
  gas.ctx.checkEruptions();
  assert.deepEqual(multicasts(gas.calls).map((c) => c.payload.to.length), [500, 101]);
});

// ===== 噴煙ログ =====
const sendPhoto = (ctx, id = 'm1', userId = 'U1') => ctx.doPost({ postData: { contents: JSON.stringify({ events: [
  { type: 'message', replyToken: 'rp', source: { type: 'user', userId }, message: { type: 'image', id } }] }) } });
const sayText = (ctx, text, userId = 'U1') => ctx.doPost({ postData: { contents: JSON.stringify({ events: [
  { type: 'message', replyToken: 'rt', source: { type: 'user', userId }, message: { type: 'text', text } }] }) } });
const lastReply = (calls) => calls.filter((c) => c.url.endsWith('/message/reply')).at(-1).payload.messages;
const judged = (result, comment = '', eruption = false) => ({ 'https://api.anthropic.com': claudeReply(JSON.stringify({ result, comment, eruption })) });

test('写真：記録して感想を返し、お願いは初回だけ', () => {
  const { ctx, calls, photos, files } = makeGas({ routes: judged('ok', '噴煙がもくもくだね！', true) });
  sendPhoto(ctx);
  const msgs = lastReply(calls);
  assert.equal(msgs.length, 2);
  assert.match(msgs[0].text, /噴煙がもくもくだね！\n今日の噴煙ログに記録したよ/);
  assert.match(msgs[1].text, /ほかの人には見せない/);
  assert.match(files[0], /^\d{8}-\d{6}_U1\.jpg$/);
  assert.deepEqual([photos[1][1], photos[1][2], photos[1][5], photos[1][6]], ['U1', 'file1', '記録', 'あり']);
  sendPhoto(ctx, 'm2');
  assert.equal(lastReply(calls).length, 1);
});

test('写真：桜島なし・不適切は除外', () => {
  for (const result of ['not_sakurajima', 'inappropriate']) {
    const { ctx, calls, photos } = makeGas({ routes: judged(result) });
    sendPhoto(ctx);
    assert.doesNotMatch(lastReply(calls)[0].text, /記録したよ/);
    assert.equal(photos[1][5], '除外');
  }
});

test('写真：上限と受け取り失敗', () => {
  const a = makeGas({ props: { PHOTO_DAILY_LIMIT: '2' }, routes: judged('ok', 'きれいだね') });
  ['a', 'b', 'c'].forEach((id) => sendPhoto(a.ctx, id));
  assert.equal(a.files.length, 2);
  assert.match(lastReply(a.calls)[0].text, /また明日/);
  const b = makeGas({ routes: { 'https://api-data.line.me': () => ({ code: 404, body: '' }) } });
  sendPhoto(b.ctx);
  assert.match(lastReply(b.calls)[0].text, /もう一回送って/);
  assert.equal(b.files.length, 0);
});

test('噴煙ログ：件数だけを返し、本人は写真を消せる', () => {
  const { ctx, calls, photos, trashed } = makeGas({ routes: judged('ok', 'きれいだね', true) });
  sendPhoto(ctx, 'a', 'U1');
  sendPhoto(ctx, 'b', 'U2');
  sayText(ctx, '噴煙ログ');
  assert.match(lastReply(calls)[0].text, /届いた写真2枚（噴煙あり2枚）\nあなたの記録：今月1枚/);
  sayText(ctx, '写真を削除');
  assert.deepEqual(trashed, ['file1']);
  assert.equal(photos[1][5], '除外');
  assert.equal(photos[2][5], '記録');
});

test('動画：保存せず、写真で送るように返事する', () => {
  const { ctx, calls, files } = makeGas();
  ctx.doPost({ postData: { contents: JSON.stringify({ events: [{ type: 'message', replyToken: 'rv', source: { type: 'user', userId: 'U1' }, message: { type: 'video', id: 'v1' } }] }) } });
  assert.match(lastReply(calls)[0].text, /写真だけ/);
  assert.equal(files.length, 0);
});

test('見張り：5回続けて失敗したら管理者に1回知らせ、戻ったら知らせる', () => {
  let broken = true;
  const { ctx, calls, props } = makeGas({ props: { ADMIN_USER_ID: 'Uadmin' }, routes: {
    'https://www.data.jma.go.jp/developer/xml/feed/': () => (broken ? { code: 500, body: '' } : { body: '<feed></feed>' }) } });
  for (let i = 0; i < 7; i++) assert.throws(() => ctx.checkEruptions());
  const pushes = () => calls.filter((c) => c.url.endsWith('/message/push'));
  assert.equal(pushes().length, 1);
  assert.equal(ctx.doGet(), 'NG');
  broken = false;
  ctx.checkEruptions();
  assert.equal(pushes().length, 2);
  assert.equal(props.FAIL_COUNT, '0');
  assert.equal(ctx.doGet(), 'OK');
});

test('爆発：発表から送信までの秒数を記録する', () => {
  const { ctx, rows } = makeGas({ routes: {
    'https://www.data.jma.go.jp/developer/xml/feed/': () => ({ body: FEED }),
    'https://www.data.jma.go.jp/developer/xml/data/': () => ({ body: freshDetail() }),
    'https://api.anthropic.com': claudeReply('爆発したよ') } });
  ctx.checkEruptions();
  assert.equal(rows[1][8], '2026-12-12T10:12:00+09:00');
  assert.equal(typeof rows[1][9], 'number');
});

test('公式の回数：年ごとに合計して会話に渡す。取れなくても返事はする', () => {
  const csv = '\uFEFF2026/12/14,現在,,,x\nYYYY-MM,噴火回数(All),昭和,爆発回数(All),昭和\n1955/10,-,-,6,-\n2025/11,30,0,20,0\n2025/12,31,0,10,0\n2026/01,5,0,1,0\n';
  const ask = (ctx) => ctx.doPost({ postData: { contents: JSON.stringify({ events: [{ type: 'message', replyToken: 'r', source: { type: 'user', userId: 'U1' }, message: { type: 'text', text: '去年は何回？' } }] }) } });
  const a = makeGas({ routes: { 'https://www.jma-net.go.jp': () => ({ body: csv }), 'https://api.anthropic.com': claudeReply('ok') } });
  ask(a.ctx);
  const sys = a.calls.find((c) => c.url.includes('anthropic')).payload.system[1].text;
  assert.match(sys, /2026\/12\/14現在/);
  assert.match(sys, /1955: 6\/-、2025: 30\/61、2026: 1\/5/);
  const b = makeGas({ routes: { 'https://www.jma-net.go.jp': () => ({ code: 500, body: '' }), 'https://api.anthropic.com': claudeReply('ok') } });
  ask(b.ctx);
  assert.equal(lastReply(b.calls)[0].text, 'ok');
});
