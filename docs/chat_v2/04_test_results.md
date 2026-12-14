# リアルタイムチャットV2 試験記録

実施日：2026年12月11日（JST）。対象：TASK-01。TASK-01の完了条件に合格。

## 基準動作・ブランチ

- 着手時main：`3116dab984dc5c65915066a6bdd39e43166222f6`。直前のアプリ基準は `5c379eb8d02b016733d36ac97d8f100a959ffef2`（PR #11）、差はV2設計関係の文書コミット。
- 作業ブランチ：`feature/chat-v2`。最終検証対象は e2f4c1d。
- 変更前：`npm ci`、`npm run build` 成功。既存AI試験372件中365成功・7スキップ・失敗0。
- `node tests/chat/regression.check.cjs` の前半は成功（V1未設定/OFFの画面・503・WebSocket拒否・DB/SDK import 0）。後半は隔離DBの明示設定がなく開始不可。アプリ動作の不合格と区別する。
- ローカル `.env` の接続先はV1試験の許可DB名パターンに該当せず、`CHAT_TEST_HOST` / `CHAT_TEST_DATABASE` も未設定。接続文字列は記載せず、実DBへの接続・変更を行っていない。

## 指定確認1：chatService.ts

`src/apps/chat/chatService.ts` は実在。`attachChat()` の `new Server(httpServer, options)` が設定箇所。手順書のパスは正しい。V1変更は `destroyUpgrade:false` の1行のみ。V1 Model・SQLは変更なし。

## 指定確認2：停止時のSocket.IO入口

無効時はV2 Serverを生成しないことをコンストラクタ計数で確認。有効時は `serveClient:false` とし、バンドルをV2 Router内で明示配信。ExpressだけでEngine.IOを止める構成にしていない。V1のEngine.IOは `/socket.io/` を前方一致するため、共有HTTPサーバーにHTTP/Upgradeの振り分けを実装した。

## TASK-01 ローカル試験

コマンド：`npm run build` → `node tests/chat/v2/regression.check.cjs`。

試験はNode標準assert・HTTP・WebSocketと実Chromeを使用。アプリのDB/SDK importを禁止し、V1業務操作はメモリ上のModel代替を利用する。SQL・実DBの定員・保存永続性を証明する試験ではない。

| 条件 | 操作・観察結果 | 判定 |
|---|---|---|
| V1/V2 OFF/OFF、OFF/ON、ON/OFF、ON/ON | 各独立path・namespaceでONのみ接続成功（101）。1.3秒後も接続継続、相互のnamespaceは接続拒否 | 合格 |
| V2停止 | 画面・status・JS・バンドル直接取得は503、Upgrade拒否、V2 Server生成数0 | 合格 |
| V2有効・V1停止 | V2バンドル200・JavaScript MIME。ChromeでESM import、CSP下でV2接続成功 | 合格 |
| Origin | 未許可・欠落・末尾スラッシュ付きをV1/V2双方で拒否 | 合格 |
| Host | 未許可Hostでstatusとバンドルを503（HTTP requestで直接指定） | 合格 |
| 環境設定 | フラグ空・大文字・1、Origin未設定・非localhost、非Vercel production、Vercel production・未許可Preview・不明環境で停止 | 合格 |
| Preview設定単体 | 明示host=VERCEL_URL、HTTPS Originが揃う場合のみ許可。Host不一致拒否 | 合格（クラウド保護の実証ではない） |
| パス・transport | 大小文字・エンコード・重複スラッシュでもゲート適用。未知V2は専用404（停止時503）、未知Upgrade拒否、polling拒否 | 合格 |
| DB未設定 | 全組合せでDB/SDK import数0。V2のstatus・接続だけではDB不要 | 合格 |
| 終了 | 全停止組合せとV1/V2接続中のSIGTERMで、ソケット・共有HTTPサーバー終了、子プロセスexit 0 | 合格 |
| V1通信回帰 | Model代替で入室→履歴→投稿→保存後新着→退出→再入室・履歴確認 | 合格（通信層のみ） |
| 既存HTTP | TOP、AI V1/V2画面、商品登録画面、V1画面200。通常404とV1 API専用404・V1 status応答を維持 | 合格（DB不要範囲） |

変更後の既存AI試験：`node --test tests/ai/*.test.cjs tests/ai/v2/*.test.cjs`。372件中365成功・7スキップ・失敗0（変更前と同じ）。実DB/外部API opt-inの試験はスキップされており成功扱いにしない。`git diff --check` 成功。

## REQの判定と残作業

| REQ | TASK | 判定・証拠 | 残作業 |
|---|---|---|---|
| 035 | 01/09 | ローカル・保護Previewの入口と未認証拒否に合格 | V2業務操作と300秒経過後の復帰はTASK-09 |
| 036 | 01/08/09 | V1実DB回帰に合格 | V2の5部屋との非混入は後続試験 |
| 037 | 01/10 | 隔離DBで既存HTTPとV1の回帰に合格。AI自動試験365件成功 | TASK-10で総合回帰 |
| 038 | 01/07 | 設計§2の責務・参照図・4処理経路を確認。入口3ファイルとSocketモジュールを実装 | Service/Model・残るブラウザモジュールは後続TASK |
| 045 | 01/09 | ローカル・保護Previewの許可と停止を確認 | 利用量の実測はTASK-09 |

TASK-02以降のDB作成・SQL適用・デプロイは実施していない。既存本番設定・接続先・有料契約に変更なし。TASK-01の入口・既存回帰・停止時拒否は合格。

## 実DB回帰

Neon の `chat-validation/chat_development` で既存の `model.check.ts`、`local.check.ts`、`recovery.check.ts`、`multi.check.ts`、`regression.check.cjs` が通過した。V1/V2を同時に有効にした2プロセス試験の新着反映は4,754 msと4,811 ms。実DBで5席制限、履歴、保存後配信、再接続、DB障害時の停止、TODO CRUD、商品登録・削除、DB状態と404を確認。初回のプール接続に残った自身のテスト用セッションロックを解放し、以降の試験は直接接続・証明書検証付きで実行した。試験後はチャット投稿・席・連番・試験ロックが各0、TODO 0件、商品3件に復帰した。

## 保護Preview

検証対象は [e2f4c1d の Preview](https://vercel.com/hyosetsus-projects/ai-drive-project2026/8REc72s2T7CEJkTE3EsQ1bpkC15D)。Hobbyプロジェクトの Vercel Authentication を維持し、対象ブランチに限って許可Origin・HostとV1検証DBを設定した。

| 試験 | 結果 |
|---|---|
| 許可済みブランチURL | 認証付きでV2画面・status・モジュール・同梱バンドル200。ChromeでESM import成功。V1とV2の各パスで同時に101と名前空間接続を確認 |
| Preview上のV1実DB回帰 | 入口実装の51be934で入室・履歴・投稿・新着・退出と再入室後の履歴復元に成功。試験投稿1件をDBで照合し削除 |
| 未認証 | statusとUpgradeはVercel Authenticationへの302 |
| 明示許可外の一意デプロイURL | V2画面・status・配信用モジュール・バンドルは503。Engine.IO入口のHTTP要求も503 |
| 現行Production | V2画面とstatusは404、V2バンドルとUpgradeは400。V1 statusは503 CHAT_DISABLED。Production環境を指定した新コードの停止はローカル試験で確認 |

Previewで `public/` のCDN配信がExpressを通らないことを確認し、V2資産を `assets/chat/v2/` に移した。Vercelの変換でブラウザ向けJavaScriptがCommonJS化されたため、格納時の拡張子を `.mjs` に変更し、配信URLを維持した。最終PreviewでESMの実行と101を再確認した。CSPはVercelの任意フィードバックスクリプトを拒否し、アプリの同一オリジンのモジュール実行は成功した。