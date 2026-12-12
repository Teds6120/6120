// Upstash Redis（Vercel Marketplace の Redis）に REST で保存する
// 環境変数が無いときはメモリに保存する（ローカルの確認用。再起動で消える）

const URL_ = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
const TOKEN = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;

const mem = new Map();

async function redis(...cmd) {
  if (!URL_ || !TOKEN) return memRedis(cmd);
  const res = await fetch(URL_, {
    method: 'POST',
    headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(cmd),
  });
  const data = await res.json();
  if (data.error) throw new Error(`redis ${cmd[0]}: ${data.error}`);
  return data.result;
}

function memRedis([op, key, ...args]) {
  const list = () => (mem.has(key) ? mem.get(key) : (mem.set(key, []), mem.get(key)));
  switch (op) {
    case 'SET':
      if (args.includes('NX') && mem.has(key)) return null;
      mem.set(key, args[0]);
      return 'OK';
    case 'GET':
      return mem.get(key) ?? null;
    case 'INCR': {
      const v = Number(mem.get(key) ?? 0) + 1;
      mem.set(key, String(v));
      return v;
    }
    case 'EXPIRE':
      return 1;
    case 'LPUSH':
      list().unshift(...args.reverse());
      return list().length;
    case 'RPUSH':
      list().push(...args);
      return list().length;
    case 'LTRIM': {
      const [s, e] = args.map(Number);
      const l = list();
      mem.set(key, l.slice(s, e < 0 ? l.length + e + 1 : e + 1));
      return 'OK';
    }
    case 'LRANGE': {
      const [s, e] = args.map(Number);
      const l = list();
      return l.slice(s, e < 0 ? l.length + e + 1 : e + 1);
    }
    case 'DEL':
      return mem.delete(key) ? 1 : 0;
    default:
      throw new Error(`memRedis: ${op} not supported`);
  }
}

export const usingMemory = !URL_ || !TOKEN;

// 処理済みの電文か。初めてなら true を返して記録する
export async function markSeen(id) {
  return (await redis('SET', `seen:${id}`, '1', 'NX', 'EX', 60 * 60 * 24 * 14)) === 'OK';
}

export async function unmarkSeen(id) {
  await redis('DEL', `seen:${id}`);
}

// 噴火の記録（新しい順に最大500件）
export async function addEruption(ev) {
  await redis('LPUSH', 'eruptions', JSON.stringify(ev));
  await redis('LTRIM', 'eruptions', 0, 499);
}

export async function recentEruptions(n = 500) {
  const rows = (await redis('LRANGE', 'eruptions', 0, n - 1)) || [];
  return rows.map((r) => JSON.parse(r));
}

// 会話の履歴（1人あたり直近10件、24時間で消える）
export async function getHistory(userId) {
  const rows = (await redis('LRANGE', `hist:${userId}`, 0, -1)) || [];
  return rows.map((r) => JSON.parse(r));
}

export async function pushHistory(userId, ...msgs) {
  const key = `hist:${userId}`;
  await redis('RPUSH', key, ...msgs.map((m) => JSON.stringify(m)));
  await redis('LTRIM', key, -10, -1);
  await redis('EXPIRE', key, 60 * 60 * 24);
}

// 1人1日あたりの会話回数（使いすぎ防止）
export async function countToday(userId, dateKey) {
  const key = `count:${dateKey}:${userId}`;
  const n = await redis('INCR', key);
  if (n === 1) await redis('EXPIRE', key, 60 * 60 * 26);
  return n;
}
