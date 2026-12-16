# リアルタイムチャット V2 実装手順書

| 項目 | 内容 |
|---|---|
| 版 | Ver.1.2 |
| 作成日 | 2026年12月11日 |
| 保存先 | docs/chat_v2/03_implementation_plan.md |
| 入力 | 要件定義書 Ver.1.2（文書整備版）、設計書 Ver.1.1 |
| 状態 | TASK-01〜09実施済み。TASK-09の合格範囲と一時認証の制約は04_test_results.md参照。TASK-10は未着手 |

## 1. 方針

V1完成済みmain（PR #11）から作業ブランチ feature/chat-v2 を作る。機能単位で実装・確認・コミットし、各TASKの完了条件を満たしてから次へ進む。既存本番DB・Productionの設定を変えない。V2独立の隔離検証DBを用い、DB変更・デプロイ・PR作成は実際の作業時に行う。

REQ番号は REQ-CHAT-V2-、DES番号は DES-V2- の末尾。試験は各REQの受入条件を正本とし、結果は docs/chat_v2/04_test_results.md に記録する。失敗・未確認も記録し、未実施を合格にしない。

試験コードは設計書どおり `tests/chat/v2/` に配置する。既存V1の `npx tsx tests/chat/model.check.ts` 等と同じtsx・Node.js標準assertを採用し、V2用のmodel.check.ts、local.check.ts、recovery.check.ts、multi.check.ts、regression.check.cjsを用意する方針。追加テストFWは必須としない。既存のV1/AI試験は改変せず実行する。

## 2. 工程一覧

| TASK | 実装・確認内容 | DES | REQ |
|---|---|---|---|
| 01 | 基準動作・ブランチ・独立通信入口 | 01,08,09 | 035–038,045 |
| 02 | 隔離DB・スキーマ・Model基盤 | 02,03,06 | 005–009,014–017,031,032,039,040,043 |
| 03 | 一覧・作成API | 02,03,07 | 001–006,009,039,040,044 |
| 04 | パスワード・入室・退出・復帰 | 03,04,07 | 010–017,026,027,029,039,041,042 |
| 05 | 履歴・投稿・DB差分同期 | 02,04,05,07 | 013,018–024,028,033,039,042,044 |
| 06 | 期限・管理操作・失効 | 03,04,06 | 007–009,017,029–031,034,043 |
| 07 | ブラウザ5モジュール・画面 | 01,07 | 001–004,010–011,017–030,038,039 |
| 08 | ローカル統合・複数プロセス試験 | 03–07,09 | 001–045（ローカルで可能な範囲） |
| 09 | 保護Preview・実環境検証 | 01,05,08,09 | 032–037,039,041,042,044,045 |
| 10 | 回帰・試験結果・PR準備 | 09 | 001–045 |

## 3. TASK詳細

### TASK-01 基準動作と入口分離

- mainのcommitを記録し、作業ブランチを作成。npm ci、npm run build、既存テストとTOP/TODO/AI V1・V2/DB確認・サンプル/404/チャットV1を確認。
- index.ts、chatV2Config.ts、chatV2Router.ts、chatV2Socket.ts、.env.exampleを対象に、V2の停止応答・独立path・namespaceを先行実装する。V1のRouterより前、staticより前でV2を制御。
- V1通信登録の最小変更候補は src/apps/chat/chatService.ts のServer設定（destroyUpgrade:false）。必要な場合だけV1/V2双方で設定し、変更理由と差分を記録する。変更直後にV1の接続101・入退室・投稿・履歴・停止時・既存回帰試験を実行し、不合格なら後続作業を停止する。
- V1のEJSは /socket.io/socket.io.js をdeferで読み込むことを確認済み。V2は独立Serverの同一オリジンESMバンドル /socket.io/chat-v2/socket.io.esm.min.js（候補）をchatV2Socket.jsからimportする方式を第一候補とする。実際に取得200・JavaScript MIME・import成功・CSP適合を検証し、V1のクライアント配信に依存しない。V2停止時はバンドルの直接取得も拒否すること。成立しなければバージョン固定の同一オリジン静的配信（V2ゲート内）を検討し、外部CDNやunsafe-inlineを安易に許可しない。
- V1/V2の有効/無効4組合せ、Origin拒否、未知パス、停止時DB未接続、停止時のHTTPサーバー終了を試験。V1 pathとV2 pathのUpgrade処理が競合しないことを確認。
- 完了条件：既存機能を変えず独立入口が利用でき、停止時は画面/API/資産/通信を拒否。失敗なら入口設計を再検討し後工程に進まない。

実装記録（2026年12月11日）：`chatService.ts` の実在・Server設定を確認済み。V2無効時はServer未生成、有効時もバンドルはV2 Routerでゲートして配信する。Engine.IOの前方一致に対してHTTP/Upgradeの明示振り分けを追加した。作業ブランチは `feature/chat-v2`、着手mainは `3116dab984dc5c65915066a6bdd39e43166222f6`（文書追加コミット、基準 `5c379eb` の直後）。TASK-01の実装範囲は準備中画面・status・クライアントモジュール・独立通信入口まで。業務APIと会話画面は後続TASK。実DB回帰と保護Previewの入口検証が通過し、TASK-01の完了条件を満たした。

### TASK-02 隔離DB・Model

- Neonの非本番ブランチ `chat-validation` に、V1の `chat_development` と別の `chat_v2_development` を作成する。直接接続のDB名・DDL権限・TLS証明書を照合してからSQLを適用する。
- ローカル用のCHAT_V2_DATABASE_URLはNeonの隔離DBを選んだ接続文字列を環境変数またはGit除外済みローカル.envに設定する。CHAT_V2_SOURCE_KEYは `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"` で一度生成した64桁hexを設定する（Config側で32バイトへ復号・検証）。値は文書・ログ・コミットに載せない。
- sql/chat/v2/060_create_chat_v2_tables.sql、chatV2Model.ts、chatV2Types.ts、Configの遅延Poolを実装。5テーブル、PK/FK/CHECK/索引、guard初期行、トランザクションとタイムアウトを整える。
- DB時刻、期限論理判定、部分UNIQUE、直接SQLの不正値・ロールバック、接続返却を検証。
- 完了条件：全制約、隔離、DB障害時の安全試験合格。既存テーブル不変。

実装記録（2026年12月15日 JST）。`chat-validation/chat_v2_development` にSQL060を適用し、5テーブル・制約・索引と不正操作29件の拒否を確認した。ローカルのGit除外済み `.env` に隔離DB接続先と生成済みの共通鍵を設定した。Model基盤でDB時刻による開催判定、ロールバック、期限超過後の接続破棄と復旧を確認した。HTTPの部屋一覧・作成はTASK-03で接続する。[試験・再実行手順](04_test_results.md#task-02-隔離dbスキーマmodel基盤)

### TASK-03 一覧・作成API

- Router、Service、Model、Validation、Securityを追加・更新。status、GET rooms、POST rooms。入力型・Unicode境界、32KiB、Origin、ハッシュ保存。
- guardで4→5部屋同時作成、同名競合、終了済み同名再作成を判定。参加者ゼロでも開催中一覧に表示。作成で席を確保しない。
- 完了条件：REQ 001–006,009,040の期待結果に合致。DB障害を空一覧として扱わず、パスワード等が応答・ログに出ない。

実装記録。HTTPの一覧・作成を追加した。作成は共通guardをロックしてからDB時刻で同名と上限を判定する。時間満了による論理除外と枠の再利用を隔離DBで確認した。物理整理はTASK-06、画面の一覧更新はTASK-07で実施する。

### TASK-04 入室・退室・復帰

- Security、Service、Model、Socketにjoin/resume/leaveを実装。scrypt、資格SHA-256、送信元HMAC、60秒試行制限、5席、接続世代を利用。
- 5席から6タブ目、4席から同時2タブ、正しい資格で満席復帰、重複join、別room join、明示退出、旧資格を試験。
- 形式不正（未入力・空白・7/65文字）はINVALID_INPUT、照合・失敗記録なし。不一致のみ計数し5件で制限、6回目の正解も拒否。別プロセスでも同じ件数、60秒内の失敗が5件未満で解除。resumeは別判定。
- 完了条件：5席超過なし、切断で席を解放せず、旧世代・無資格は会話を許可しない。履歴付きACKの最終確認はTASK-05。

実装記録。2つのNodeプロセスと同じ隔離DBで、席の競合、切断保持、世代切替、試行制限、退出のロック障害を確認した。

### TASK-05 履歴・投稿・同期

- Service、Model、Socket、Syncでhistory/send/messagesと入室時スナップショットを実装。seqを同一roomロックで採番、確定済みデータのみ配信。
- 最新20件と差分カーソルを整合させ、入室と同時投稿の重複・欠落を防止。接続単位世代の最終認可、同期2秒、同時実行なし、ページ分割・バイト上限。送出済みフレーム・通信遅延の限界は設計書に従う。
- 別roomの履歴・配信・投稿拒否、2000文字境界、保存ロールバック、ACK喪失、DB障害、順序、連続100件超の差分を試験。
- 完了条件：同じroomのみ保存・配信し、正常時新着欠落なし。結果不明で自動再送せず、成功と断定しない。

実装記録。入室・復帰ACKと明示履歴で、同じroomロック内の最新20件とカーソルを返す。投稿はroomロック内で採番・保存し、COMMIT後の再認可を通過してACKする。同期は2秒周期でroom単位に読み出し、最終認可済みの各接続へ32KiB以内に分割して送る。

### TASK-06 期限・管理

- Service、Model、Sync、Socket、scripts/chat-v2-admin.tsでDB時刻による終了・残席論理解放・物理整理、管理CLI終了/削除（対象を明示）を実装。
- 期限前後のjoin/send/resume/history、期限満了、管理終了、別プロセス終了反映、枠再利用。開催中削除やHTTPからの管理操作拒否。
- 完了条件：終了後は認可・投稿・履歴不可。終了したroomのみ管理者が削除でき、V1・開催中データ不変。

管理CLIはローカル専用。管理用ロールの接続文字列を `CHAT_V2_ADMIN_DATABASE_URL`、Neonで照合した直接接続ホストを `CHAT_V2_ADMIN_DB_HOST` に設定する。ビルド後に `node --use-system-ca dist/scripts/chat-v2-admin.js end <roomId>` で終了する。削除は同じコマンドの `delete <roomId>` を使用し、表示されたDB名・ルームID・名前を見て `delete chat_v2_development/<roomId>` と入力する。管理用設定はローカルで扱う。

### TASK-07 画面・5モジュール

| ファイル | 操作 |
|---|---|
| views/chat/v2/index.ejs, assets/chat/v2/chatV2.css | 一覧・作成・入室・会話・失敗案内 |
| chatV2View.js | DOM操作、textContentで描画、UIイベント |
| chatV2Http.js | status/一覧/作成、タイムアウト・失敗応答 |
| chatV2Socket.js | 接続・ACK・再接続・中断、送信バッファ抑制 |
| chatV2State.js | sessionStorage、room/世代/seq、重複排除・状態 |
| chatV2.js | 各モジュール統合、遷移・再認可、UI更新 |

- TASK-01で確認した同一オリジンESMクライアントをchatV2Socket.jsで読み込み、EJSには外部module entryを配置する。CSPのscript-src/connect-srcおよびWS接続先を実ブラウザで確認する。
- V2のブラウザ資産はすべて `assets/chat/v2/` に置き、URL `/chat/v2/` からRouterのゲート内で配信する。`public/` に置くとVercel CDNがExpressより先に配信し停止ゲートを迂回するため、V2資産を `public/` に追加しない。
- 一覧2秒更新、残り時間、作成後明示入室、切断中送信停止、再入室後最新20件、終了案内・会話消去。
- パスワードを永続保存しない。退出未確定なら資格保持して状態確認。onbeforeunload等で退出を実行しない。
- 完了条件：主要4処理の呼び出し経路が設計と一致、Viewと通信が分離、旧世代タブや遅延イベントによる混入なし、 XSS試験合格。

ブラウザ向け5モジュールは `assets/chat/v2/` に `.mjs` として格納し、公開URLは設計どおり `.js` とした。Chromeと隔離DBを使った操作試験と、V2ゲートの回帰結果は試験記録に記載した。

### TASK-08 ローカル統合・複数プロセス

- 同一のCHAT_V2_DATABASE_URL・CHAT_V2_SOURCE_KEY（同じ生成値、再生成しない）を設定して同じ隔離DBにつなぐ2 Nodeプロセスを異なるPORTで起動。Origin・接続先を各環境に合わせ、匿名instanceIdが異なるログを記録。
- 4部屋→2件同時作成、4席→2件同時入室、旧接続 fencing、別プロセス復帰、試行制限共有、複数room新着・管理終了。
- 5タブを閉じて接続者ゼロにしても6タブ目は満席、期限満了後に枠が解放されることを確認。
- DB障害注入は隔離環境だけで行う。通信切断、結果不明、復旧、匿名ログに秘密がないことを確認。
- 完了条件：全ローカル適用REQ合格、未実施のクラウド要件を区別。結果を記録。

### TASK-09 保護Preview・実環境

- Vercel Hobby、Fluid Compute Enabled、300秒、Deployment Protectionの実設定と利用量を確認。許可host/Originは正確に設定。CHAT_V2_ENABLED, CHAT_V2_ALLOWED_ORIGINS, CHAT_V2_ALLOWED_PREVIEW_HOSTS はConfig、CHAT_V2_DATABASE_URL, CHAT_V2_SOURCE_KEY はSecret。ProductionにはV2秘密を設定しない。V1設定の変更なし。
- 保護Previewへ作業ブランチをデプロイし、認証済みブラウザの101とjoin/send/leave、未認証アクセスの拒否を確認。Production・未許可Previewの画面/API/資産/Upgrade拒否を確認。300秒以上の会話を維持し、実際の接続切断・再接続・同じ席・履歴を記録。
- 異なるinstanceIdをログで証明してTASK-08の競合・新着・終了・復帰・試行制限を再試験。別インスタンスを実証できなければ未確認。ヘッダーの信頼性、TLS、秘密非公開を検証。
- 通常条件で一覧作成・終了、新着、終了案内の反映時間を各複数回計測。最大25席、KDF/DB接続数・タイムアウト、Vercel/Neon利用量を記録する。5秒は目標、超過時は原因を記録・分析、期限のDB認可は猶予なし。無料枠超過見込みでは停止・設計再検討。
- 完了条件：保護Previewで一連操作成立、Production停止。別インスタンス・300秒・性能・利用量は実証された範囲を記録し、未実証を成功扱いしない。

### TASK-10 回帰・提出

- npm run build、既存全テスト、新規単体/統合、git diff --check、既存画面/APIと停止時/404の応答を比較。
- docs/chat_v2/04_test_results.md に各REQの条件、実測値、対象commit、デプロイID、証拠、判定、未解決事項を記録。機密値やCookieは掲載しない。
- Git差分をレビューし、実装ファイルと文書のみコミット対象とする。PR作成・マージは承認された作業として実施する。
- 完了条件：45REQの行が揃い、全必須受入条件は合格または理由と残作業を明記。未確認・不合格の必須項目があれば完成判定を保留する。

## 4. 試験記録テンプレート

| REQ | TASK | 環境・前提 | 操作・期待値 | 実測・証拠 | 判定 |
|---|---|---|---|---|---|
| 006 | 03/08/09 | 開催中4部屋・異名2件 | 同時作成、成功1/総数5 | 未実施 | 未確認 |
| 015 | 04/08/09 | 4席・正しいPW・別2タブ | 同時join、成功1/総数5 | 未実施 | 未確認 |
| 044 | 08/09 | 正常通信・DB稼働 | 4種の反映時間を測定 | 未実施 | 未確認 |

全45件の個別試験を第4章の受入条件に沿って記録する。失敗時は該当TASKに戻り、変更対象・原因・再試験結果を記録する。文書の更新のみで試験結果を合格にしない。

## 5. 次の作業

TASK-01から順に開始する。設計書Ver.1.1のレビューで確定した内容を基準にし、実装中に設計矛盾や環境制約が判明した場合は該当設計を見直してから進む。

## 6. 改訂履歴

| 版 | 日付 | 内容 |
|---|---|---|
| 1.0 | 2026年12月11日 | 初版 |
| 1.1 | 2026年12月11日 | V1最小変更・即時回帰、クライアント配信、ローカル秘密設定、試験配置・ツールを追記 |
| 1.2 | 2026年12月15日 | TASK-02の隔離DB・SQL適用・制約とModel基盤の試験結果を反映 |
