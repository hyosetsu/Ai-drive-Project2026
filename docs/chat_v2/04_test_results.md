# リアルタイムチャットV2 試験記録

実施日：2026年12月11日（JST）。対象：TASK-01。実装済み、完了ゲートは実DB回帰待ち。

## 基準動作・ブランチ

- 着手時main：`3116dab984dc5c65915066a6bdd39e43166222f6`。直前のアプリ基準は `5c379eb8d02b016733d36ac97d8f100a959ffef2`（PR #11）、差はV2設計関係の文書コミット。
- 作業ブランチ：`feature/chat-v2`。記録対象はこの基準からの作業差分（未コミット）。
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
| 035 | 01/09 | ローカル入口のみ合格 | 保護Preview、未認証拒否、一連の業務操作、300秒再接続は未実施 |
| 036 | 01/08/09 | V1通信層回帰合格 | 実DBのV1履歴・保存・定員、V2の5部屋との非混入は未実施 |
| 037 | 01/10 | DB不要HTTP・AI自動試験合格 | 隔離DBでTODO CRUD、DB確認・商品操作、V1実DB試験の再実行が必要 |
| 038 | 01/07 | 設計§2の責務・参照図・4処理経路を確認。入口3ファイルとSocketモジュールを実装 | Service/Model・残るブラウザモジュールは後続TASK |
| 045 | 01/09 | ローカル・環境拒否試験合格 | Preview保護・プラン・利用量の実環境確認は未実施 |

TASK-02以降のDB作成・SQL適用・デプロイは実施していない。既存本番設定・接続先・有料契約に変更なし。実DB回帰の前提がないためTASK-01の完了判定は保留し、後工程へ進まない。
