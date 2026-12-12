import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import crypto from 'node:crypto';
import { parseFeed, filterSakurajimaEruptions, parseEruptionReport, FEED_URL } from '../lib/jma.js';
import { eruptionNotice, statusSummary, formatJst } from '../lib/messages.js';
import { verifySignature, uuidFrom } from '../lib/line.js';
import { runCheck, shouldNotify } from '../lib/check.js';

const fx = (f) => fs.readFileSync(new URL(`./fixtures/${f}`, import.meta.url), 'utf8');

test('実際のフィードを読める（桜島の解説情報は通知対象にしない）', () => {
  const entries = parseFeed(fx('feed_real.xml'));
  assert.equal(entries.length, 2);
  assert.ok(entries.some((e) => e.title === '火山の状況に関する解説情報' && e.content.includes('桜島')));
  assert.equal(filterSakurajimaEruptions(entries).length, 0);
});

test('実際の解説情報XMLから桜島のコードを読める', () => {
  const r = parseEruptionReport(fx('vfvo51_sakurajima.xml'));
  assert.equal(r.volcanoName, '桜島');
  assert.equal(r.volcanoCode, '506');
  assert.equal(r.infoType, '発表');
});

test('噴火に関する火山観測報（サンプル）を読める', () => {
  const r = parseEruptionReport(fx('vfvo56_sample.xml'));
  assert.equal(r.title, '噴火に関する火山観測報');
  assert.equal(r.kind, '爆発');
  assert.equal(r.volcanoCode, '506');
  assert.equal(r.crater, '南岳山頂火口');
  assert.equal(r.eventTime, '2026-12-12T10:05:00+09:00');
  assert.equal(r.plumeHeight, 3200);
  assert.equal(r.plumeDirection, '南東');
});

test('通知文に時刻・噴煙・出典が入る', () => {
  const text = eruptionNotice({ id: 'x', ...parseEruptionReport(fx('vfvo56_sample.xml')) });
  assert.match(text, /桜島 爆発/);
  assert.match(text, /12月12日 10:05 南岳山頂火口/);
  assert.match(text, /火口上 3,200m（南東へ）/);
  assert.match(text, /出典：気象庁/);
});

test('状況のまとめ（経過時間と回数）', () => {
  const now = new Date('2026-12-12T03:00:00Z'); // 日本時間 12:00
  const s = statusSummary(
    [
      { kind: '爆発', eventTime: '2026-12-12T10:05:00+09:00', plumeHeight: 3200, plumeDirection: '南東' },
      { kind: '噴火', eventTime: '2026-12-12T08:00:00+09:00' },
      { kind: '爆発', eventTime: '2026-12-10T09:00:00+09:00' },
    ],
    now
  );
  assert.match(s, /最後の爆発：12月12日 10:05（1時間55分前）/);
  assert.match(s, /今日の爆発回数：1回/);
  assert.match(s, /直近7日の爆発回数：2回/);
  assert.equal(formatJst('2026-12-31T15:30:00Z'), '1月1日 00:30');
});

test('LINEの署名チェック', () => {
  const body = '{"events":[]}';
  const sig = crypto.createHmac('sha256', 'secret').update(body).digest('base64');
  assert.ok(verifySignature(body, sig, 'secret'));
  assert.ok(!verifySignature(body, sig, 'other'));
  assert.ok(!verifySignature(body, undefined, 'secret'));
  assert.match(uuidFrom('a'), /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-a[0-9a-f]{3}-[0-9a-f]{12}$/);
});

test('通知するかどうか（種類・古さ）', () => {
  const now = new Date('2026-12-12T01:10:00Z');
  const ev = { title: '噴火に関する火山観測報', kind: '爆発', eventTime: '2026-12-12T10:05:00+09:00', plumeHeight: 3200 };
  assert.ok(shouldNotify(ev, now));
  assert.ok(!shouldNotify({ ...ev, kind: '噴火' }, now));
  assert.ok(!shouldNotify(ev, new Date('2026-12-12T03:00:00Z'))); // 2時間前は送らない
});

test('一連の流れ：新しい爆発は1回だけ通知する', async () => {
  const detailUrl = 'https://www.data.jma.go.jp/developer/xml/data/sample_VFVO56.xml';
  const feed = `<feed><entry><title>噴火に関する火山観測報</title><id>${detailUrl}</id><updated>2026-12-12T01:12:00Z</updated>
    <author><name>福岡管区気象台</name></author><link type="application/xml" href="${detailUrl}"/>
    <content type="text">【火山名　桜島　噴火に関する火山観測報】</content></entry></feed>`;
  const fetcher = async (u) => (u === FEED_URL ? feed : fx('vfvo56_sample.xml'));
  const sent = [];
  const send = async (msgs, key) => sent.push({ msgs, key });
  const now = new Date('2026-12-12T01:10:00Z');

  const r1 = await runCheck({ fetcher, send, now, dryRun: false });
  assert.equal(r1.results[0].notified, true);
  const r2 = await runCheck({ fetcher, send, now, dryRun: false });
  assert.equal(r2.results.length, 0);
  assert.equal(sent.length, 1);
  assert.match(sent[0].msgs[0].text, /桜島 爆発/);
});
