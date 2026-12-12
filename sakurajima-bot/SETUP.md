# 桜島爆発速報所 LINEボット

公式LINEで、次の2つを行います。

1. **爆発の通知**：気象庁の防災情報XMLを1分ごとに確認し、桜島の「噴火に関する火山観測報」（爆発）が出たら、友だち全員に知らせます。
2. **隼人との会話**：薩摩剣士隼人が鹿児島弁で答えます（Claude API）。「最後の爆発は？」「今日は何回？」には、記録した観測報をもとに答えます。

## しくみ

```
気象庁XMLフィード ──(1分ごと)──> /api/check ──> Redisに記録 ──> LINEで一斉通知
LINEのトーク ──> /api/webhook ──> Claude（隼人）──> LINEで返信
```

| ファイル | 役割 |
|---|---|
| `api/check.js` | 爆発の確認（外部の定期実行サービスから呼ぶ） |
| `api/webhook.js` | LINEのWebhook（友だち追加・メッセージ） |
| `lib/jma.js` | 気象庁XMLの読み取り |
| `lib/check.js` | 新しい爆発の判定と通知（同じ電文は1回だけ） |
| `lib/hayato.js` | 隼人のキャラクター設定とClaudeとの会話 |
| `lib/messages.js` | 通知文・あいさつ・状況のまとめ |
| `lib/store.js` | 記録の保存（Upstash Redis） |

## 安全面の決めごと

- 通知の事実（時刻・噴煙の高さ・向き）は、気象庁の電文の内容だけを使います。AIには作らせません。
- 隼人のひと言は、決まった文から選びます（`lib/messages.js` の `HAYATO_LINES`）。
- 会話のAIは、避難などの判断をせず、気象庁・鹿児島市の情報を確かめるよう案内します。
- 起動直後に過去の噴火をまとめて送らないよう、30分より古い噴火は通知しません。
- 1人1日30回までに会話を制限しています（費用の上限対策）。

## 公開までの手順

### 1. LINE公式アカウント
1. LINE Official Account Manager で Messaging API を有効にする。
2. LINE Developers コンソールで、**チャネルシークレット**と**チャネルアクセストークン（長期）**を控える。
3. LINE Official Account Manager の応答設定で、「応答メッセージ」をオフ、「Webhook」をオンにする。

### 2. Vercel に公開
1. Vercel で **New Project**、このリポジトリを選び、**Root Directory を `sakurajima-bot`** にする（今のサイトとは別のプロジェクトにする）。
2. **Storage** から **Upstash for Redis** を追加する（`KV_REST_API_URL` と `KV_REST_API_TOKEN` が自動で入る）。
3. **Settings → Environment Variables** に `.env.example` の値を入れる。
4. 公開後、LINE Developers の Webhook URL に `https://<公開したURL>/api/webhook` を入れて「検証」を押す。

### 3. 1分ごとの確認
VercelのCronは無料プランだと1日1回までなので、外部の定期実行サービス（例：cron-job.org、無料）を使います。

- URL：`https://<公開したURL>/api/check`
- ヘッダー：`Authorization: Bearer <CRON_SECRET>`（ヘッダーを付けられない場合は `?key=<CRON_SECRET>`）
- 間隔：1分ごと

最初は `DRY_RUN=1` で動かし、Vercel のログに通知文が出ることを確かめてから外します。

## LINEの通数について

一斉通知は「通知の回数 × 友だちの数」で数えます。無料のコミュニケーションプランは月200通までです。友だちが増えたら、次のどちらかで調整します。

- 有料プランにする
- `MIN_PLUME_HEIGHT=3000` のように、噴煙が高い爆発だけ通知する

## 開発

```bash
npm install
npm test            # テスト
npm run check:live  # 本物の気象庁フィードで確認（LINEには送らない）
```

`test/fixtures/vfvo56_sample.xml` は、気象庁XMLの構造をまねて作ったサンプルです。本物の「噴火に関する火山観測報」が出たら、そのXMLで差し替えてテストします。
