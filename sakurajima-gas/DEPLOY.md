# GASへのデプロイ手順（パソコンの Claude Code 用）

このファイルを Claude Code に読ませて、次のように頼んでください。

> `sakurajima-gas/DEPLOY.md` の手順で、桜島爆発速報所のLINEボットをGASにデプロイして。

---

## Claude Code へ：やること

`sakurajima-gas/` の `Code.gs` と `appsscript.json` を、clasp でスプレッドシート「桜島爆発速報所」に紐づくApps Scriptとして反映し、ウェブアプリとしてデプロイする。

### 前提
- スプレッドシート（作成済み）
  - 名前：桜島爆発速報所
  - ID：`1ByW8j3zLAB8X27MwpFNwgrAWExkfkjdOEoBw5hb9UyM`
- 反映するファイルは `Code.gs` と `appsscript.json` だけ。`test/`、`*.md`、`package.json` は `.claspignore` で除外済み。
- **APIキーやトークンを扱わないこと。** スクリプト プロパティは、ユーザーが自分でエディタに入力する（手順6）。キーの値をチャットに貼ってもらったり、ファイルに書いたりしない。

### 手順
1. リポジトリを最新にする：`git pull`
2. clasp を用意する：`npx @google/clasp --version` で動くか確認する。動かなければ `npm install -g @google/clasp` でインストールする。
3. Apps Script API を有効にする。**ユーザーの操作が必要**なので、次のページで「Google Apps Script API」をオンにしてもらう。
   https://script.google.com/home/usersettings
4. clasp でログインする：`clasp login`。ブラウザでの許可はユーザーが行う。前回ログイン済みなら不要。
5. スプレッドシートに紐づくスクリプトを作り、ファイルを反映する。
   ```bash
   cd sakurajima-gas
   # まだ .clasp.json が無いときだけ。スプレッドシートに紐づけて作る
   clasp create --type sheets --title "桜島爆発速報所" --parentId "1ByW8j3zLAB8X27MwpFNwgrAWExkfkjdOEoBw5hb9UyM" --rootDir .
   clasp push -f
   ```
   - `clasp create` が `appsscript.json` を上書きした場合は、`git checkout appsscript.json` で戻してから `clasp push -f` する。リポジトリの設定（タイムゾーン Asia/Tokyo、ウェブアプリの公開範囲）を使うため。
   - 新しいバージョンの clasp でコマンド名が違うときは、`clasp --help` で確認する。たとえば `create` が `create-script` になっている場合がある。
6. **ユーザーの操作：** `clasp open` でエディタを開いてもらう。そのあと、次の2つをしてもらう。
   - **プロジェクトの設定 → スクリプト プロパティ** に次の値を入れる。

     | プロパティ | 値 |
     |---|---|
     | `LINE_CHANNEL_ACCESS_TOKEN` | LINE Developers → Messaging API設定 → チャネルアクセストークン（長期） |
     | `ANTHROPIC_API_KEY` | platform.claude.com で作ったAPIキー |
     | `HAYATO_ICON_URL` | `https://tedsart.vercel.app/img/line/hayato.png` |
     | `TSUNTSUN_ICON_URL` | `https://tedsart.vercel.app/img/line/tsuntsun.png` |
     | `DRY_RUN` | `1` |

   - エディタ上部で関数 **`setup`** を選んで実行し、権限を許可する。これで「噴火記録」シートと、1分ごとのトリガーができる。
   - 続けて関数 **`setupRichMenu`** を実行する。リッチメニュー（`https://tedsart.vercel.app/img/line/richmenu.jpg`）がLINEに登録される。画像が見つからないエラーが出たら、プルリクエスト #2 がまだ `main` にマージされていない。
7. ウェブアプリとしてデプロイする。
   ```bash
   clasp deploy --description "桜島爆発速報所 LINEボット"
   ```
   - 表示されたデプロイID（`AKfycb...`）から、Webhook用のURLを作る：`https://script.google.com/macros/s/<デプロイID>/exec`
   - デプロイIDは `sakurajima-gas/.deployment-id` に1行で保存しておく（git管理外）。コードを直したあとは `clasp push -f && clasp deploy -i <デプロイID>` で更新する。こうするとURLが変わらない。
8. **ユーザーの操作：** LINE側の設定をしてもらう。
   - LINE Developers → Messaging API設定 → **Webhook URL** に手順7のURLを入れ、「検証」を押す。そのあと「Webhookの利用」をオンにする。
   - LINE Official Account Manager → 応答設定で、**応答メッセージをオフ**、**あいさつメッセージをオフ**、**Webhookをオン** にする。
   - 「検証」で失敗しても、GASのウェブアプリはリダイレクトするため、表示上エラーになることがある。そのまま手順9で、実際に届くかを確認する。

### 確認（ユーザーにスマホで試してもらう）
9. 次の4つを順に試してもらう。
   1. 公式LINEを一度ブロックして解除する → 隼人の「あいがとさげもす！」が届くか。
   2. 「最後の爆発は？」と送る → つんつんが鹿児島弁で答えるか。
   3. 「ID教えて」と送る → 返ってきたIDを、スクリプト プロパティ `ADMIN_USER_ID` に入れてもらう。
   4. エディタで関数 **`testTsuntsun`** を実行する → 自分にだけ、つんつんのテストお知らせが届くか。
10. 届かないときは、エディタの **実行数** 画面でエラーを確認する。キーの入力ミス（前後の空白など）が多い。

### 本番への切り替え（ユーザーが決める）
- 確認がすべて済んだら、スクリプト プロパティの `DRY_RUN` を削除する。噴煙3,000m以上の爆発で、友だち全員に通知が届くようになる。
- 関数 `showBudget` を実行すると、LINEの今月の残り通数がログに出る。

### 終わったら
- `.clasp.json` と `.deployment-id` はコミットしない（`.gitignore` 済み）。
- 結果（デプロイID、Webhook URL、確認1〜4の結果）をユーザーに報告する。
