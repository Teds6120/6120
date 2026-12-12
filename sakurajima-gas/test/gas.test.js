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
    .replace('HH', p(d.getUTCHours())).replace('mm', p(d.getUTCMinutes()));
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
  const rows = [];
  const cache = new Map();
  const sheet = {
    appendRow: (r) => rows.push(r),
    setFrozenRows: () => {},
    getDataRange: () => ({ getValues: () => rows.map((r) => r.slice()) }),
  };
  let sheetMade = false;
  const ctx = {
    console: { log() {}, warn() {}, error() {} },
    PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => props[k] ?? null, setProperty: (k, v) => { props[k] = v; } }) },
    Utilities: {
      formatDate: (date, _tz, pattern) => jstFormat(date, pattern),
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
        return { getResponseCode: () => r.code ?? 200, getContentText: () => r.body };
      },
    },
    SpreadsheetApp: {
      getActiveSpreadsheet: () => ({
        getSheetByName: () => (sheetMade ? sheet : null),
        insertSheet: () => ((sheetMade = true), sheet),
      }),
    },
    CacheService: { getScriptCache: () => ({ get: (k) => cache.get(k) ?? null, put: (k, v) => cache.set(k, v) }) },
    LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock: () => {} }) },
    ContentService: { createTextOutput: (t) => t },
  };
  vm.createContext(ctx);
  vm.runInContext(code, ctx);
  return { ctx, calls, rows };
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
  const sent = calls.filter((c) => c.url.endsWith('/message/broadcast'));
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
  const text = calls.find((c) => c.url.endsWith('/message/broadcast')).payload.messages[0].text;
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
  assert.equal(rows[1][6], 'テスト送信（通知）');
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

test('噴煙3000m未満の爆発は記録だけ', () => {
  const { ctx, calls, rows } = makeGas({ routes: jmaRoutes(withPlume(1800)) });
  ctx.checkEruptions();
  assert.equal(broadcasts(calls).length, 0);
  assert.equal(rows[1][6], '記録のみ（噴煙3000m未満）');
});

test('しきい値は MIN_PLUME_HEIGHT で変えられる', () => {
  const { ctx, calls } = makeGas({ props: { MIN_PLUME_HEIGHT: '1500' }, routes: jmaRoutes(withPlume(1800)) });
  ctx.checkEruptions();
  assert.equal(broadcasts(calls).length, 1);
});

test('前の通知から3時間以内は、前より高い噴煙のときだけ通知', () => {
  const { ctx, calls, rows } = makeGas({ routes: jmaRoutes(withPlume(3200)) });
  ctx.sheet_(); // 見出し行を作る
  rows.push(['old', new Date(Date.now() - 60 * 60000).toISOString(), '爆発', '', 4000, '', '通知', '']);
  ctx.checkEruptions();
  assert.equal(broadcasts(calls).length, 0);
  assert.match(rows[2][6], /^見送り（前の通知から180分以内）/);
});

test('夜間（QUIET_HOURS）は通知しない', () => {
  const h = Number(new Intl.DateTimeFormat('en', { hour: 'numeric', hour12: false, timeZone: 'Asia/Tokyo' }).format(new Date())) % 24;
  const { ctx, calls, rows } = makeGas({ props: { QUIET_HOURS: `${h}-${(h + 1) % 24}` }, routes: jmaRoutes(withPlume(3200)) });
  ctx.checkEruptions();
  assert.equal(broadcasts(calls).length, 0);
  assert.equal(rows[1][6], '見送り（夜間）');
});

test('配信数が足りないときは送らない（重大な通知のぶんを残す）', () => {
  // 上限200・使用185・友だち10人 → 残り15通。ふつうの爆発は 10×2=20通 必要なので見送り
  const { ctx, calls, rows } = makeGas({ routes: { ...quotaRoutes({ used: 185, reach: 10 }), ...jmaRoutes(withPlume(3200)) } });
  ctx.checkEruptions();
  assert.equal(broadcasts(calls).length, 0);
  assert.equal(rows[1][6], '見送り（配信数が足りない）');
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
  assert.match(broadcasts(calls)[0].payload.messages[0].text, /▶ ライブ映像：https:\/\/boom\.nail-college\.site\//);
});

test('YouTubeのライブ映像のURLに変えられる', () => {
  const { ctx, calls } = makeGas({ props: { LIVE_URL: 'https://www.youtube.com/watch?v=xxxx' }, routes: jmaRoutes(withPlume(3200)) });
  ctx.checkEruptions();
  assert.match(broadcasts(calls)[0].payload.messages[0].text, /▶ ライブ映像：https:\/\/www\.youtube\.com\/watch\?v=xxxx/);
});

test('リッチメニューの「使い方」は決まった文で答える（AIを使わない）', () => {
  const { ctx, calls } = makeGas();
  ctx.doPost({ postData: { contents: JSON.stringify({ events: [{ type: 'message', replyToken: 'r', source: { type: 'user', userId: 'U1' }, message: { type: 'text', text: '使い方' } }] }) } });
  assert.equal(calls.filter((c) => c.url.includes('anthropic')).length, 0);
  assert.match(calls.find((c) => c.url.endsWith('/message/reply')).payload.messages[0].text, /使い方だワン/);
  assert.equal(calls.find((c) => c.url.endsWith("/message/reply")).payload.messages[0].sender.name, "薩摩犬つんつん");
});

test('リッチメニューの登録：5つのボタンと画像を送り、既定にする', () => {
  const { ctx, calls } = makeGas({
    routes: {
      'https://api.line.me/v2/bot/richmenu/list': () => ({ body: JSON.stringify({ richmenus: [{ name: '桜島爆発速報所', richMenuId: 'old' }] }) }),
      'https://api.line.me/v2/bot/richmenu': () => ({ body: JSON.stringify({ richMenuId: 'new1' }) }),
      'https://tedsart.vercel.app/': () => ({ body: '' }),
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
  assert.equal(create.payload.areas.length, 5);
  assert.equal(create.payload.areas[0].action.uri, 'https://boom.nail-college.site/');
  assert.ok(calls.some((c) => c.url === 'https://api.line.me/v2/bot/richmenu/old'));
  assert.ok(calls.some((c) => c.url === 'https://api.line.me/v2/bot/user/all/richmenu/new1'));
});
