// 本物の気象庁フィードで確認する（LINEには送らない）
// 使い方: npm run check:live
import { runCheck } from '../lib/check.js';

const out = await runCheck({ dryRun: true, send: async () => {} });
console.log(JSON.stringify(out, null, 2));
