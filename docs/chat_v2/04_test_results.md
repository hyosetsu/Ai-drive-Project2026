# リアルタイムチャットV2 試験記録

実施日（JST）はTASK-01が2026年12月11日、TASK-02が2026年12月15日。両工程の完了条件に合格。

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

TASK-01の入口・既存回帰・停止時拒否は合格。V2専用DBの作成とSQL適用は後述のTASK-02で実施した。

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

## TASK-02 隔離DB・スキーマ・Model基盤

2026年12月15日（JST）に合格。対象は `feature/chat-v2` の `8e3c51b` 上のTASK-02差分。[SQL060](../../sql/chat/v2/060_create_chat_v2_tables.sql) の適用時SHA-256は `12863d8ee647fe575062246651e041769f7aa744fceac1750d18d98b30a8e08b`。

- Neonプロジェクト `webapp-class` の非本番ブランチ `chat-validation` に空の `chat_v2_development` を作成。直接接続でDB名、PostgreSQL 18.7、UTF-8、`public` スキーマのDDL権限を照合した。Node側のTLSソケットで TLS 1.3 とサーバー証明書の検証成功を確認してから適用した。
- ローカルのGit除外済み `.env` に `CHAT_V2_DATABASE_URL` と生成した `CHAT_V2_SOURCE_KEY` を設定した。Configで64桁の16進数を検証し、32バイトへ復号できることを確認した。共有鍵を使う送信元照合処理はTASK-04の対象。TASK-02でのクラウド操作は隔離DBへのDDL適用と検証。

| 試験 | 実測・確認結果 | 判定 |
|---|---|---|
| テーブル・索引 | V2専用5テーブル、4つの `bigint GENERATED ALWAYS AS IDENTITY`、PK 5・FK 4（全て削除RESTRICT）・CHECK 13・UNIQUE制約3。開催候補2索引、空席検索索引、使用中席の部分UNIQUE、履歴降順索引、試行検索索引、投稿連番の一意索引を確認 | 合格 |
| 不正登録・更新・削除 | 29件をSAVEPOINTで試験。必須・名前長・0/61/1.5分・終了情報・座席1～5・世代・ハッシュ長・一意性・外部キー・同室参照・投稿長・参照中の削除を検証。拒否のSQLSTATEは `23502`、`23503`、`23505`、`23514`、`23001` | 合格 |
| 正常境界・論理期限 | 1分と60分、同名、50コードポイントの名前、2000コードポイントの投稿を受理。解放したスロットを再利用でき、DB時刻で期限経過した部屋と管理終了した部屋は開催中から除外 | 合格 |
| 接続・トランザクション | 遅延Poolは最大1、接続待ち上限3秒、アイドル10秒。READ COMMITTED、ロック2秒（`55P03`）、SQL3秒（`57014`）、全体期限の実測8,010 ms。期限超過した接続を破棄して新しい接続でクエリ成功。ROLLBACK後はguard 1件、試験用の他4表は0件 | 合格 |
| V1・既存機能 | V1の `chat_development` を読み取り確認し、V2表0、V1ルーム1・席0・投稿0。通信・Chrome・停止時の回帰に合格し、V1/V2の有効・無効4構成でDB/SDK import 0。既存AI試験は365成功、7スキップ、失敗0 | 合格（今回の適用範囲） |

[DB試験スクリプト](../../tests/chat/v2/model.check.cjs) を実行する場合は、Neonで `chat-validation/chat_v2_development` の直接接続ホストを照合し、そのホストを `CHAT_V2_TEST_HOST` に設定する。`npm run build` の後、Git除外済みの `.env` を使用して `node --use-system-ca --env-file=.env tests/chat/v2/model.check.cjs` を実行する。`--apply` は空の隔離DBに初回適用するときに使用する。部屋の同時作成・定員の業務処理、HTTP、実Previewでの利用は後続工程で検証する。

## TASK-03 一覧・作成API

TASK-02のコミット `28f3278` をGitHubの `feature/chat-v2` に反映してから着手した。隔離DBに接続する2つのHTTPサーバーで、起動時に空の一覧を確認し、作業終了時に試験用ルームを削除した。

| 対応REQ | 結果 |
|---|---|
| 001、002、004 | 作成は201、1分・60分ともDB時刻を基準に期限が一致。別のHTTPサーバーから参加者ゼロのルームをID順で取得できた |
| 003、039 | 型・長さ・空白・NUL・単独サロゲート・未知キー・不正JSONを拒否。非JSON、未許可Origin、32KiB超過も拒否。応答はno-storeで、パスワード・ハッシュを含まない。DBでscrypt形式を確認 |
| 005、006、009、040 | 4部屋から同時2件は201と409で合計5部屋。前後空白を除いた同名の競合も201と409。期限切れの行は一覧と上限計算から外れ、同名で枠を再利用できた |
| 044 | 同時作成リクエストの開始から別サーバーで反映を確認するまで1,714 msと2,376 ms。画面の更新間隔とPreviewでの実測は後続工程で確認する |

DB接続設定を欠く一覧は503 `DB_UNAVAILABLE`。再実行はTASK-02と同じホストを照合し、ビルド後に空の隔離DBへ `node --use-system-ca --env-file=.env tests/chat/v2/rooms.check.cjs` を使用する。

## TASK-04 パスワード・入室・退出・復帰

TASK-03のコミット `176c0be` を `feature/chat-v2` へプッシュしてから着手した。サーバー側で `chat:v2:join`、`chat:v2:resume`、`chat:v2:leave` を扱う。入室・復帰ACKの履歴とカーソル、投稿、接続ごとの新着停止通知はTASK-05、ブラウザの資格保持・自動復帰はTASK-07で検証する。

検証用の送信元はローカル接続のアドレスを正規化してHMAC化する。Previewでは転送ヘッダーの信頼境界を確認するTASK-09まで、送信元を共通の `unknown` として扱う。

| 対応REQ | 2プロセスでの隔離DB試験結果 |
|---|---|
| 010–013 | 正しいパスワードで入室し資格のSHA-256保存を照合。未入力・空白・長さ違反は失敗回数を増やさず拒否。前後の空白を除いた別パスワードは不一致。未入室の履歴・投稿を拒否 |
| 014–017、026、027 | 4席からの同時入室は1件成功・1件満席。切断後も席を保持し、満席でも同じ席に復帰。重複・別部屋の入室と資格の使い回しを拒否。明示退出後に枠を再利用し、未解放の席番号は1〜5 |
| 029、042 | 別部屋・解放済み・終了済みの復帰を拒否。別プロセスでの復帰により同じ席の世代が増え、旧世代からの退出は `STALE_CONNECTION` で拒否して席を保持 |
| 039 | 共通guardを別接続でロックした状態の退出は `DB_UNAVAILABLE`。ロック解除後も席は保持され、満席のまま |
| 041 | 2プロセスにまたがる不一致5回で制限。正しいパスワードを拒否する間も既存席への復帰は可能。DB上で失敗時刻を61秒前に移してから正しいパスワードで入室成功 |

再実行はTASK-02と同じ直接接続ホストを照合して `CHAT_V2_TEST_HOST` に設定し、ビルド後に空の隔離DBで `node --use-system-ca --env-file=.env tests/chat/v2/seats.check.cjs` を実行する。スクリプトは2つのNodeプロセスを起動し、終了時に試験用の行を削除する。

## TASK-05 履歴・投稿・DB差分同期

TASK-04のコミット `e97825f` を `feature/chat-v2` にプッシュしてから着手した。Neonの `chat-validation/chat_v2_development` に接続する2つのNodeプロセスで、WebSocket経由のACKとDB差分を確認した。

| 対応REQ | 隔離DBでの実測 |
|---|---|
| 013、018、028 | 未入室の履歴・投稿を拒否。入室・復帰ACKに履歴とカーソルを含め、復帰時の最新20件を古い順で取得。同時刻の投稿もID順が安定 |
| 019–023、033 | 2000コードポイントの投稿を保存し2001を拒否。送信元の部屋を接続状態で決定し、別部屋への指定・配信を拒否。入室と一括保存が重なった場合に、ACKのカーソル以降だけを差分配信。105件の連続差分を複数ページ・32KiB以下のフレームで順序どおり配信 |
| 024、039 | 投稿ACKを利用しない状態で復帰し、履歴に保存済みの1件を確認。連番衝突を注入すると `DB_UNAVAILABLE` が返り、投稿件数・連番更新ともロールバック。原因解消後に次の連番で保存できた |
| 042、044 | 別プロセスの復帰で旧世代への配信を停止。別プロセスの新着反映は1,929 msと3,503 ms。画面上の結果不明表示はTASK-07、実Previewの計測はTASK-09 |

初回の試験では、全105件を長いエスケープ文字列にした一括保存と入室が重なり、入室ACKが `RESULT_UNKNOWN` となった。通常長の投稿と長文を混在させた再試験では、100件超のページ境界と32KiBのフレーム境界を引き続き通過し、入室ACKと差分の連続性を確認した。

再実行はTASK-02と同じ直接接続ホストを `CHAT_V2_TEST_HOST` に設定し、ビルド後に空の隔離DBで `node --use-system-ca --env-file=.env tests/chat/v2/messages.check.cjs` を実行する。スクリプトは部屋、席、投稿の試験データを終了時に削除する。

## TASK-06 期限・管理操作・失効

TASK-05のコミット `6dc1a4d` を `feature/chat-v2` にプッシュしてから着手した。隔離DB `chat-validation/chat_v2_development` と2つのNodeプロセスを使用した。

| 対応REQ | 確認内容 |
|---|---|
| 007、017、029–031 | DB時刻で期限を過ぎた部屋の新規入室・復帰・履歴・投稿を拒否。同期で `expired` を通知し、終了時刻に残席を解放 |
| 008、034、043 | CLIで終了し、別プロセスの接続に `admin` を通知。再度の終了で終了時刻を維持。許可外ホスト・Preview実行・開催中削除・確認文字列不一致を拒否。成功時は対象の試行・投稿・席・部屋だけを削除 |
| 009 | 終了済みルームは一覧から外れ、解放された枠と同じ名前を新しいIDで再利用 |

再実行はTASK-02と同じ直接接続ホストを `CHAT_V2_TEST_HOST` に設定し、ビルド後に空の隔離DBで `node --use-system-ca --env-file=.env tests/chat/v2/endings.check.cjs` を実行する。試験では既存の隔離DBの検証資格を子CLIに一時的に渡し、生成した試験用ルームのみを変更した。

席の回帰試験では、旧接続が退出を送る前に同期で切断される順序も発生した。旧世代の失効は、退出ACKの `STALE_CONNECTION` または同期の同コード通知で判定し、いずれの場合も新世代の席が解放されていないことを照合する。

## TASK-07 ブラウザ5モジュール・画面

ChromeをローカルのチャットV2へ接続し、`chat-validation/chat_v2_development` に作成した試験ルームで確認した。

| 試験 | 結果 |
|---|---|
| 一覧・作成・入室 | 作成後は一覧に反映し、選択と正しいパスワードで入室。誤パスワードを拒否し、失敗後に資格が残らないことを確認 |
| 会話・履歴・復帰 | 投稿を表示し、再読み込み後に同じ資格で復帰。履歴再取得が成功。sessionStorageにルームID・資格・退出確認状態だけがあることを確認 |
| 退出・期限・新着の分離 | 退出と期限満了の両方で資格と会話を消去し、投稿を停止。Stateが別ルーム・旧世代のイベントを拒否することを確認 |
| XSS・CSP・停止 | ルーム名と投稿のHTMLを文字として表示。同一オリジンのESMとWebSocket接続を確認。無効時のCSS・5モジュール・クライアントバンドルの取得拒否を回帰試験で確認 |

ビルドと `node tests/chat/v2/regression.check.cjs` は合格。隔離DBを使うChrome試験は、TASK-02と同じ直接接続ホストを `CHAT_V2_TEST_HOST` に設定し、`node --use-system-ca --env-file=.env tests/chat/v2/browser.check.cjs` で再実行できる。ブラウザ試験の復帰は再読み込みで確認した。通信途絶・ACK欠落の注入と実Previewの操作はTASK-08・09で扱う。

## TASK-08 ローカル統合・複数プロセス試験

TASK-07のコミット `545b244` を `feature/chat-v2` にプッシュしてから検証した。各Node子プロセスは異なるループバックポートと匿名instanceIdを持ち、同じ隔離DBと同じ送信元ハッシュ鍵を親から継承した。例えば座席試験の2プロセスは `48f1ebd6-0083-4415-8b0c-a570d3ff195f` と `2c235dda-2e49-4cf1-8ce8-58040a3409b6`。

ChromeではWebSocketの受信側で実際の投稿ACKと退出ACKを遮断した。投稿の結果不明表示と下書き保持を確認し、再接続を経てもDBに同じ投稿が1件だけ残った。退出は確認前に資格を保持し、復帰照会で解放済みと確認してから資格を消去した。V1は別の隔離DB `chat_development` で確認した。

| REQ | ローカルでの確認 |
|---|---|
| 001–009、032、040、043 | 2プロセスからの作成競合、一覧と入力境界、同名制限、時間満了・管理終了、枠の再利用、隔離DBの終了済みデータの選択削除 |
| 010–017、025–031、034、041、042 | 2プロセスで5席を競合。すべてのクライアント接続を切断した後も6人目を満席で拒否。別プロセスで同じ席に復帰し旧世代を失効。失敗回数を共有し、DB時計で制限を解除。期限をまたぐロック待ち後の投稿を拒否 |
| 018–024、033、039 | 両ルームに実際に投稿し、移動の前後で対象の履歴と新着だけを取得。105件の差分を分割配信。強制切断とACK遮断後に履歴とDB件数を照合。連番衝突と座席ロックで障害を注入し、保存ロールバック・席保持を確認 |
| 036–038 | V2が5部屋の間もV1はChromeの2タブで実DBによる双方向通信と履歴を確認。V1の投稿がV2のDBに混入していないことを照合。TOP、TODO CRUD、商品登録・削除、AI停止応答、404、V2の5モジュールとCSPを回帰確認 |
| 044 | 別プロセスへの作成反映1,667 ms、新着反映2,730 ms、管理終了通知2,895 ms、管理終了の一覧反映3,358 ms。管理終了はCLI起動から測定した。実Previewでの繰り返し計測はTASK-09 |
| 035、045 | ローカルで停止・Origin・Hostのゲートを回帰確認。保護PreviewとProductionの実アクセス、Vercel/Neon利用量はTASK-09 |

再実行はビルド後に `CHAT_V2_TEST_HOST` を設定し、空の隔離DBに対して `browser`、`rooms`、`seats`、`messages`、`endings`、`model` の順に `node --use-system-ca --env-file=.env tests/chat/v2/<suite>.check.cjs` を実行する。各試験が生成した行を終了時に除去するため、同じDBに対して同時実行せずに照合した。

隔離DBの6スイートすべてと、V2の停止・通信回帰、V1のDB回帰とChrome通信試験が通過した。V2が5部屋の状態でV1を確認する場合は `rooms.check.cjs` に `--v1-live` を付ける。既存AI試験は365件成功、7件スキップ、失敗0件だった。子プロセスのログは、試験用パスワード・資格・投稿本文、DB接続文字列、共有鍵が含まれないことを照合した。

## TASK-09 保護Preview・実環境検証

対象はVercel Hobbyの `ai-drive-project2026`。ダッシュボードでFluid Computeが有効、Node.js 24.x、Deployment ProtectionがVercel Authenticationであることを確認した。PreviewのV2環境変数は検証ブランチ単位で設定し、DB接続先と共有鍵はSensitiveに設定した。Productionの公開先はmainの `3116dab`。Vercel公式のHobby・Fluid Computeの実行上限は300秒で、ルーム期限とは別である。[Vercelの実行時間設定](https://vercel.com/docs/functions/configuring-functions/duration)

| Preview | デプロイと実行インスタンス |
|---|---|
| `feature/chat-v2` | `dpl_FTCrJzD74h6LA7yM9fm2te7yLzcG`、`iad1`、匿名ID `3ab35283-fd7d-451a-93be-89209ade2904` |
| `codex/chat09` | `dpl_FSHEgyHghUnDw2N8PvFNWEuuXtEy`、Neonと同じシンガポールの `sin1`、匿名ID `6c0a1768-7911-48f0-8576-b21c16729c07` |

2つのデプロイは同じ隔離DB `chat-validation/chat_v2_development` を使用。両方を開いた状態で `sin1` の投稿を `iad1` 側で受信し、その後 `iad1` のWebSocketを強制切断して `sin1` に復帰できた。復帰ACKは同じ席・世代2を返し、入室時の投稿を履歴に含んだ。DBの未解放席は1件。操作ログで別々の匿名IDと実行リージョンを確認した。

許可済みPreviewの未認証アクセスでは画面・status・一覧・資産・通信入口が302。認証済みChromeで同一オリジンのESMとWebSocket接続を確認した。許可していない一意デプロイURLでは、認証後も画面・status・一覧・資産・実WebSocket Upgradeが503。Production公開ドメインではTOPが200、V2画面・API・画面資産が404、Socket.IO資産と実Upgradeが400、V1のstatusが503だった。

`sin1` の検証後にも同じ停止試験を実施した。シンガポールの許可外一意URLは認証後も画面・status・一覧・画面資産・Upgradeが503。Productionは画面・status・一覧・画面資産が404、Upgradeが400だった。

最初の `iad1` 試験では120秒まで正常に投稿し、その後に `RESULT_UNKNOWN` が発生した。もう一方の定員試験では2つの作成要求が両方失敗し、合格件数に含めていない。比較用の `sin1` は専用ブランチで作成した。初回の作成と別リクエストでの一覧反映は `iad1` 4,804–4,885 ms、`sin1` 1,015 ms。操作ログ上の投稿ACK処理は `iad1` 2,173–4,603 ms、`sin1` 22–24 msだった。

`sin1` の再試験では4部屋・4席からの同時要求は各1件だけ成功。5回の不一致後は正しいパスワードでも新規入室を拒否し、既存席は復帰できた。guardロック中の退出は `DB_UNAVAILABLE` となり、席を保持したまま復帰できた。管理終了は通知1,218 ms・一覧からの除外1,397 msで、枠を解放した。5席使用中の検証DBへの接続は、同時試験と観測接続を含め3本だった。

診断を加えた `iad1` の再試験は、初回投稿以降の285秒まで投稿成功。初回投稿から292,864 msでWebSocketが1006で切れ、直後の5秒のUpgrade待機はタイムアウトした。この試験は300秒をまたぐ復帰としては未達。試験用の待機を12秒・最大3回にして、一時的なハンドシェイク失敗と確定した失敗を区別する。

`sin1` の初回長時間試験も285秒まで投稿成功し、初回投稿から299,339 msでWebSocketが1006で切断。直後の5秒待機はタイムアウトした。再試験では認証の有効性と再接続後の履歴を個別に確認する。

`sin1` の監視付き再試験では、元のWebSocketが接続から299,905 msで1006切断。従来の試験用一時認証でのUpgrade再試行は302だったため、そのPreviewの一時認証を更新した。同じ席と入室後の履歴を世代2で復元し、310秒を超えた時点の投稿、強制切断後の世代3への復帰、明示退出まで通過した。300秒を超える会話の継続を確認した。通常のブラウザ認証を更新せずに300秒境界をまたぐ自動復帰は今回の長時間試験で未確認。

`sin1` の認証済みChromeと隔離DBで、作成・誤パスワード拒否・入室・投稿・再読み込み後の復帰・履歴・退出・期限終了を確認した。投稿と退出のACKを遮断し、投稿は1件のみ保存、退出は確認後に資格が消去された。Productionの読み取り回帰ではTOP・TODO API・AI V1/V2画面・DB確認・サンプルが200、TODOのスラッシュなしURLは301、未定義URLは404だった。

診断後の `feature/chat-v2` Previewでは、V1の認証済みWebSocketでも入室・履歴取得・退出を確認した。V1の履歴本文は出力せず、応答の成立のみを確認した。

Previewの送信元は、信頼境界を確認できていない転送ヘッダーを参照せず、共通の `unknown` として試行制限した。DB接続はホスト名と証明書を検証するTLS設定を使用した。匿名実行ログには操作名・コード・所要時間・匿名IDを出力する。

契約はVercel Hobby、Neon Free（ダッシュボード上は月額$0）。Vercelの観測画面で試験途中に直近12時間のプロジェクト集計14呼び出しを確認した。Neonのブランチ利用量APIは有料プラン限定で、Vercelの請求明細APIは `subscription_costs_fetch_failed` を返した。クラウドの累積消費量はこの回の試験分だけに切り分けられないため、DB接続数・リクエストの実測と区別した。

25席試験後にVercelの観測画面をPreviewへ絞り込むと、直近12時間の集計表示は20呼び出しだった。シンガポールの静的リージョン指定は検証用ブランチ `codex/chat09` のみに置いた。Vercelプロジェクト全体のリージョン設定とProductionのデプロイ先は維持した。

25席試験では新規5部屋すべてで5席を同時に保持し、他ルームへの新着混入は観測されなかった。参加を揃えて各部屋の配信を観測するまで30,712 ms、観測用接続を含むDB接続は2本。各部屋の投稿開始から他4席への反映は1,313、2,067、2,076、2,070、2,050 msだった。

再実行用の `tests/chat/v2/preview.check.cjs` は認証用一時URLを `CHAT_V2_PREVIEW_SHARE_URL`、隔離DBの直接接続ホストを `CHAT_V2_TEST_HOST` から取得する。ビルド後に `node --use-system-ca --env-file=.env tests/chat/v2/preview.check.cjs` を実行し、上限・障害試験は `--limits`、25席試験は `--max-seats` を指定する。Chromeでの再試験は同じ設定で `browser.check.cjs` を使用する。試験データはスクリプトが終了時に削除する。
