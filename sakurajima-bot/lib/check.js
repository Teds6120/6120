// 気象庁フィードを見て、桜島の新しい噴火・爆発があれば記録し、通知する
import { FEED_URL, SAKURAJIMA_CODE, fetchText, parseFeed, filterSakurajimaEruptions, parseEruptionReport } from './jma.js';
import { markSeen, unmarkSeen, addEruption } from './store.js';
import { broadcast, uuidFrom } from './line.js';
import { eruptionNotice } from './messages.js';

const env = (k, d) => process.env[k] ?? d;

// 通知する種類（カンマ区切り）。例: "爆発" / "爆発,噴火"
const notifyKinds = () => env('NOTIFY_KINDS', '爆発').split(',').map((s) => s.trim()).filter(Boolean);
// この高さ（火口上m）未満の噴煙は通知しない。0 ならすべて
const minPlume = () => Number(env('MIN_PLUME_HEIGHT', '0'));
// これより古い噴火は通知しない（初回起動時に過去分を送らないため）
const maxAgeMin = () => Number(env('MAX_AGE_MINUTES', '30'));

export function shouldNotify(ev, now = new Date()) {
  if (ev.title === '噴火速報') return true; // 重大な噴火は高さに関係なく通知
  if (!notifyKinds().includes(ev.kind)) return false;
  if (minPlume() > 0 && (ev.plumeHeight ?? 0) < minPlume()) return false;
  return now - new Date(ev.eventTime) <= maxAgeMin() * 60000;
}

export async function runCheck({ fetcher = fetchText, send = broadcast, now = new Date(), dryRun = env('DRY_RUN', '') === '1' } = {}) {
  const feed = parseFeed(await fetcher(FEED_URL));
  const targets = filterSakurajimaEruptions(feed);
  const results = [];

  for (const entry of targets) {
    if (!(await markSeen(entry.id))) continue; // 処理済み
    try {
      results.push(await handleEntry(entry, { fetcher, send, now, dryRun }));
    } catch (err) {
      await unmarkSeen(entry.id); // 次の回にやり直す（LINEの Retry-Key で二重送信は防ぐ）
      results.push({ id: entry.id, error: String(err.message || err) });
    }
  }
  return { checked: targets.length, results };
}

async function handleEntry(entry, { fetcher, send, now, dryRun }) {
  const ev = { id: entry.id, ...parseEruptionReport(await fetcher(entry.url)) };
  if (ev.volcanoCode !== SAKURAJIMA_CODE || ev.infoType === '取消') {
    return { id: ev.id, skipped: 'not-sakurajima-or-cancelled' };
  }
  await addEruption({
    id: ev.id, title: ev.title, kind: ev.kind, eventTime: ev.eventTime, crater: ev.crater,
    plumeHeight: ev.plumeHeight, plumeDirection: ev.plumeDirection,
  });
  const notify = shouldNotify(ev, now);
  if (notify) {
    const text = eruptionNotice(ev);
    if (dryRun) console.log('[DRY_RUN] broadcast:\n' + text);
    else await send([{ type: 'text', text }], uuidFrom(ev.id));
  }
  return { id: ev.id, kind: ev.kind, eventTime: ev.eventTime, plumeHeight: ev.plumeHeight, notified: notify && !dryRun };
}
