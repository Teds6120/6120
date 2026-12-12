// 爆発の確認。外部の定期実行サービスから1分ごとに呼ぶ
// 呼び方: GET /api/check  （ヘッダー Authorization: Bearer <CRON_SECRET>、または ?key=<CRON_SECRET>）
import { runCheck } from '../lib/check.js';

export async function GET(request) {
  const secret = process.env.CRON_SECRET;
  const url = new URL(request.url);
  const given = request.headers.get('authorization')?.replace(/^Bearer\s+/i, '') || url.searchParams.get('key');
  if (!secret || given !== secret) return new Response('unauthorized', { status: 401 });

  try {
    return Response.json(await runCheck());
  } catch (e) {
    console.error('check error', e);
    return Response.json({ error: String(e.message || e) }, { status: 500 });
  }
}
