# リアルタイムチャット機能 設計書

| 項目 | 内容 |
|---|---|
| 文書 | docs/chat/03_design.md |
| 版 | Ver.1.2（確定・軽量版） |
| 更新日 | 2026-12-09 |
| 前工程 | 01_request.md、02_requirements.md Ver.1.2、授業資料 chat_v1.txt |
| 次工程 | docs/chat/04_implementation.md |
| 対象 | Express / TypeScript / EJS / Neon PostgreSQL / Socket.IO |

要件定義書のREQ-CHAT-001〜029をDES-CHAT-001〜034へ対応付ける。2026-12-09依頼者承認により旧OPEN-CHAT-001〜011を確定。C/Dは単一台基本版、EでDB同期・バッチackと再配信を完成する軽量な段階構成とする。完成コード・DDL実行・Git変更は本書の対象外。

## 1. 基本構成

### DES-CHAT-001｜採用方式
**対応：REQ-CHAT-001、REQ-CHAT-002、REQ-CHAT-003、REQ-CHAT-004、REQ-CHAT-011、REQ-CHAT-012、REQ-CHAT-017、REQ-CHAT-018、REQ-CHAT-027**

| 項目 | 設計 |
|---|---|
| ルーム | 固定の共通ルーム1つ（ID: general）。ブラウザから任意のルームを選択させない。 |
| 人数 | 有効な入室許可を得たSocket接続1本を1席とし、1ルーム最大5席。同名・別タブは別席。接続だけ、満席拒否・待機は席に数えない。 |
| HTTP | EJS画面と静的ファイル、状態確認APIのみ。利用者のメッセージや履歴をHTTPで返さない。 |
| Socket | 接続、入室、履歴取得、投稿、新着、退室を扱う。Socket.IOの接続成功と入室許可は別。 |
| 配信 | DB同期方式（Redis不採用）。確定保存済みデータを各Node.jsインスタンスで取得し、そのインスタンスの対象ルーム内の有効な参加者へSocket.IOで配信。ローカルでも同じ処理を使う。 |
| 定員 | 単一台・複数台ともNeonの共有席テーブルを唯一の正とする。メモリは接続・画面同期状態の管理に限る。 |
| 認証・公開 | アプリ内新規ログインは追加しない。表示名は本人確認ではない。開発用・許可された環境のみ。 |
| 実行環境 | ローカル1プロセス、同じ検証DBに接続するローカル2プロセス。Vercel等への配置は今回対象外。 |

```mermaid
flowchart TD
    A["ブラウザA"] <-->|HTTP / Socket.IO| S1["Express A"]
    B["ブラウザB"] <-->|HTTP / Socket.IO| S2["Express B"]
    S1 <-->|保存・取得・席管理| D["Neon PostgreSQL"]
    S2 <-->|保存・取得・席管理| D
```

DBはメッセージ履歴と席の共有元。クライアント間の直接通信や、インスタンスごとの独立した参加人数判定は行わない。

### DES-CHAT-002｜既存構成・影響範囲
**対応：REQ-CHAT-024、REQ-CHAT-027、REQ-CHAT-028、REQ-CHAT-029**

2026-12-09にPR #9のmainへのマージを確認（f2a110630d15d1ae410d06835c39c40a3955808c、日本時間8:09）。最新mainを起点にfeature/chat-appを作成。起動点index.ts、local.tsなし、app.listenを確認済み。

- 起動：package.json の dev = tsx watch ./index.ts、build = tsc、start = node ./dist/index.js。起動点は index.ts（既存ポート3000）。local.ts は前工程で存在未確認。
- TODO：Router / Controller / Model。独立したtodoService.tsは未確認。チャットでは入室・通信・投稿の業務処理が増えるためServiceを設ける。
- DB：db.ts のpg.Poolを再利用。現状はDATABASE_URLを使用し、V2ブランチは必要時読込。チャットでも遅延取得し、チャット無効・DB未設定時にV2停止応答を壊さない。
- エラー：TODO専用404・エラー処理、AI V1/V2専用404・最終エラー処理が既存。独自の全体共通ハンドラーは前工程で確認できていないため、存在する前提で改修しない。
- SQL：商品010、TODO020、AI V1 030、AI V2 040。チャットは050に分離。

## 2. ファイル・ルーティング・サーバー起動

### DES-CHAT-003｜ファイル配置と責務
**対応：REQ-CHAT-001、REQ-CHAT-002、REQ-CHAT-008、REQ-CHAT-011、REQ-CHAT-023、REQ-CHAT-024、REQ-CHAT-025、REQ-CHAT-026、REQ-CHAT-027**

| 区分 | ファイル | 責務 |
|---|---|---|
| 起動 | index.ts（変更） | Expressの設定、Router登録、同一HTTPサーバーへのSocket.IO接続、起動・終了。 |
| 依存 | package.json、package-lock.json（変更） | socket.io追加。対応するクライアント配信を使用。DB同期のためredis関連は追加しない。 |
| Router | src/apps/chat/chatRouter.ts | GET /chat、GET /api/chat/status、チャットAPI専用404・エラー処理、適用範囲の明示。 |
| Controller | src/apps/chat/chatController.ts | EJS表示・HTTP状態確認・入力やエラーのHTTP変換、Service呼出し。投稿・履歴をHTTPには公開しない。 |
| Service | src/apps/chat/chatService.ts | chat namespaceのイベント登録、入退室、認可、入力検証、保存、同期・通知、席の更新／失効・例外捕捉。 |
| Model | src/apps/chat/chatModel.ts | 共通Poolの遅延取得、トランザクション、席の確保・検証・解放、投稿と履歴・差分照会。HTTPやSocketを参照しない。 |
| 型・検証 | src/apps/chat/chatTypes.ts、chatValidation.ts（追加） | payload・応答・DB変換型、検証関数と制約値の集中管理。 |
| エラー | src/apps/chat/chatError.ts（追加） | 共通ドメインエラー分類、HTTP変換、Socket失敗ack、秘密情報を除いたログ形式。 |
| 画面 | views/chat/index.ejs | 画面枠、状態表示、入力欄、履歴リスト。初期HTMLに会話データを埋め込まない。 |
| ブラウザ | public/chat/chat.js | イベント登録、状態遷移、送信、ack・タイムアウト、ID統合、文字列描画。 |
| DB | sql/chat/050_create_chat_messages.sql | ルーム、席、投稿の3テーブル、制約、索引、固定ルーム初期登録（手動適用）。 |
| 共通DB | db.ts（原則再利用） | dotenvとPool。CHAT専用Poolを別に濫造しない。 |

処理依存：Router → Controller → Service → Model → db.ts。SocketイベントはServiceへ直接入り、Controllerを経由しない。Modelの例外はServiceやControllerで分類し、外部に内部エラーを直接返さない。

### DES-CHAT-004｜HTTP・静的配信の実URLと登録順
**対応：REQ-CHAT-001、REQ-CHAT-006、REQ-CHAT-023、REQ-CHAT-027、REQ-CHAT-028**

| 実URL | 処理 |
|---|---|
| /chat（/chat/ も同様） | Router → Controller → views/chat/index.ejs |
| /api/chat/status | チャット用状態確認API |
| /api/chat/* の未定義パス | チャット固有のJSON 404（履歴・投稿APIも未定義） |
| /chat/chat.js | 既存 express.static(public) から配信 |
| /socket.io/socket.io.js | Socket.IOサーバーが配信するブラウザ用JS。public内のファイルではない。 |
| /socket.io/ | Socket.IO / Engine.IOの接続パス（WebSocket upgrade）。名前空間 /chat はHTTPの /chat と別概念。 |

登録順（V2統合後の想定。実装直前に差分確認）：

1. dotenv、Express初期化。V2の /api/ai/v2 をV1 /api/ai より先に登録し、AIゲート・本文解析順を変えない。
2. /ai/v2 と /ai の専用画面・no-store設定を既存どおり維持。
3. EJSのviews・view engine設定を維持し、チャットRouterをルートパスで登録。明示的な /chat と /api/chat/* だけを処理（app.use('/chat', router) で /chat を二重にしない）。チャットAPIの個別エラー処理は同Routerの末尾に置く。Routerの4引数エラーハンドラーも /chat と /api/chat/* に対応するエラーだけを処理し、他機能の例外は必ずnext(err)へ渡す。既存ルートを横断する無条件catch-allは置かない。
4. 既存のフォーム解析、express.static(public) およびTOP、DBサンプル、TODOの各処理・相対順を維持。チャットページは静的ディレクトリのリダイレクトより先に明示的に処理する。
5. 未定義一般URLは既存のExpress既定404へ。アプリ全体の404形式や共通ハンドラーを新規追加して既存応答を変更しない。
6. Expressを渡したNode.js HTTPサーバーを生成し、Socket.IOをその同一サーバーに取り付け、1回だけlistenする。app.listenとの二重起動は不可。
7. Socket.IOの namespace /chat にだけチャット処理を登録。既定namespaceにメッセージイベントを登録しない。

### DES-CHAT-005｜起動・停止・共有資源管理
**対応：REQ-CHAT-019、REQ-CHAT-023、REQ-CHAT-024、REQ-CHAT-027、REQ-CHAT-028、REQ-CHAT-029**

- ローカルはPORT未指定時3000、ループバックのみにbindする。2台試験用にPORTを変更可能にする。各プロセスの識別子はサーバー生成UUID（起動単位）。
- CHAT_ENABLED=true を明示した許可環境だけチャットを有効化する。未設定・不正値は無効。画面は停止を案内、状態APIは503、Socket接続は拒否。無効時はDB接続・同期タイマーを起動しない。既存AI用設定は流用・変更しない。
- 有効時もチャット用DB参照は必要時に行い、未設定・接続失敗で全体起動を停止させない。初回join（または前回成功から5分以上経過・障害復旧後）は読取専用ウォームアップを1プロセス内で単一実行し、接続取得＋SELECT 1を合計10秒以内。通常の取得2秒。ウォームアップ失敗はROOM_UNAVAILABLE、席確保・投稿を開始しない。join ackは一律25秒（冷間10秒＋TX8秒＋余裕）。無効時・アイドル時の定期DB接続は行わない。チャット初期化障害時はチャットだけ利用不可にする。db.tsの既存挙動は無断改修しない。
- Socket.IOはブラウザとサーバーともWebSocket transportに限定する。HTTP long-pollingを採用する場合はsticky sessionを別途設計・検証する。
- 同期・席更新は有効な入室席がある場合のみ同一スケジューラで実行。処理の重複起動を禁止。最後の入室席の失効・退出や終了時にタイマーを停止し、既存Poolを使用中の他機能に影響させない。
- 正常終了時は新規参加停止、接続失効・配信停止、所有席の条件付き解放、Socket.IOとHTTPサーバーの終了。強制終了時は第7章の期限回収に委ねる。

## 3. HTTP・Socketインターフェース

### DES-CHAT-006｜HTTP一覧
**対応：REQ-CHAT-001、REQ-CHAT-005、REQ-CHAT-006、REQ-CHAT-010、REQ-CHAT-020、REQ-CHAT-023、REQ-CHAT-027、REQ-CHAT-028**

| Method | Path | 認可 | 成功／通常応答 | エラー |
|---|---|---|---|---|
| GET | /chat | 既存環境のアクセス制御。席不要 | 200 HTML。接続待ち画面。停止中は200の停止案内のみ。 | 予期しない画面処理失敗500 HTML |
| GET | /api/chat/status | 同上、席不要 | 200 JSON {success:true,data:{enabled:true}}。稼働設定のみ。 | 無効503 CHAT_DISABLED、例外500 |
| GET | /chat/chat.js | 同上 | 200 JavaScript | 未定義の場合既存404 |
| GET | /socket.io/socket.io.js | 同上 | 200 JavaScript | Socket.IO側の処理 |
| GET | /socket.io/?EIO=4&transport=websocket | 同上＋許可Origin・チャット有効 | WebSocket upgrade 101（接続確立後にnamespaceの接続認可を実施） | 不正Origin、無効、通信失敗時は接続を拒否。実際のHTTP・Socketエラーは段階に応じて異なる。 |
| 任意 | /api/chat/*（未定義メソッド・パス） | 既存環境のアクセス制御 | なし | 404 JSON NOT_FOUND |

画面・状態APIはCache-Control: no-store。状態APIはDBへのping・人数照会を行わず、enabled=trueは設定上有効という情報のみであり、入室可・DB正常を保証しない。HTTPに履歴・投稿・入室APIは設けないため、/api/chat/history や /api/chat/messages を直接呼んでも会話データは得られない。/chat を開く行為だけで席を確保しない。満席はSocketの入室失敗ackで判定し、HTTP 200で取得した画面上に案内する。

状態APIは要求本文を受け付けない。非ゼロContent-LengthまたはTransfer-Encoding付き要求は本文を解析せず400（宣言サイズが上限超過なら413）で拒否し、接続を安全に終了する。チャット専用の本文制約として適用する。

エラーJSONの形式：{success:false,error:{code:string,message:string}}。HTTP未知ルートや異常は既存TODO・AIの形式を参考にするが、既存機能のレスポンス自体は変更しない。

### DES-CHAT-007｜通信データ共通仕様
**対応：REQ-CHAT-008、REQ-CHAT-009、REQ-CHAT-010、REQ-CHAT-011、REQ-CHAT-012、REQ-CHAT-013、REQ-CHAT-015、REQ-CHAT-022、REQ-CHAT-026**

以下をTypeScript型として一元定義する設計とする（完成コードではなく論理型）。

| 型・項目 | 型／意味 |
|---|---|
| Message.id | string。DB bigintの正の10進表記。Number変換禁止。 |
| Message.roomId | string。固定general。 |
| Message.seq | string。ルーム内の連続した確定保存順。bigintの10進表記。 |
| Message.userName | string。検証・前後空白除去済み。 |
| Message.comment | string。検証・前後空白除去済み。 |
| Message.createdAt | string。DBのUTC ISO 8601、ミリ秒精度。 |
| generation | string。入室ごとにサーバー生成する同期世代UUID。クライアントに通知するが認証情報ではない。 |
| batchId | string。配信単位の識別子。再配信は同じ値。 |
| cursor / watermark | string。ルーム内seq。初期値0、履歴の基準点／連続受信済み位置。 |
| Ack成功 | {success:true,data:イベント別データ} |
| Ack失敗 | {success:false,error:{code,message}, outcome?: 'not_saved' または 'unknown'}。outcomeは投稿失敗時に付ける。 |

入室世代・投稿IDなどの文字列への変換はサーバー側で統一し、全イベントで同じMessage型を使う。generationを知っているだけでは入室できない。認可は実際のSocketとサーバー内の席所有情報を照合する（DES-CHAT-022〜024）。

### DES-CHAT-008｜Socket.IO イベント一覧
**対応：REQ-CHAT-002、REQ-CHAT-003、REQ-CHAT-005、REQ-CHAT-006、REQ-CHAT-007、REQ-CHAT-011、REQ-CHAT-012、REQ-CHAT-013、REQ-CHAT-014、REQ-CHAT-015、REQ-CHAT-017、REQ-CHAT-019、REQ-CHAT-020、REQ-CHAT-021、REQ-CHAT-022、REQ-CHAT-023**

namespace = /chat、接続path = /socket.io/。C＝ブラウザ、S＝接続先Express/Socket.IO。コールバックackは要求元Socketへの応答であり、他の参加者には送らない。

| イベント | 送信元→受信先 | payload | ack／成功 | 失敗時 |
|---|---|---|---|---|
| connection（標準・サーバー） / connect（クライアント） | Socket.IO内部→S/C | transport確立・接続情報 | 接続成功のみ。未入室 | connect_error、または接続拒否。 |
| chat:join | C→S | {} | {roomId,generation} | ROOM_FULL、CHAT_DISABLED、ROOM_UNAVAILABLE、INVALID_PAYLOAD等。履歴・新着なし。 |
| chat:history | C→S | {generation} | {generation,messages:Message[],watermark}（最大20件、昇順） | NOT_JOINED、HISTORY_UNAVAILABLE等。空履歴として扱わない。再入室・再取得へ。 |
| chat:send | C→S | {generation,userName,comment} | {generation,id,seq}。DB保存確定と配信処理の開始通知。 | INVALID_PAYLOAD、VALIDATION_ERROR、NOT_READY、NOT_JOINED、RATE_LIMITED、SAVE_FAILED、SAVE_UNKNOWN等。 |
| chat:messages | S→C（同ルームかつ有効席の各Socket） | {generation,batchId,fromSeq,toSeq,messages:Message[]}（1〜20件、seq順） | C/D：ackなし（基本版）。E：C→Sのack {success:true,data:{generation,batchId,toSeq}}。連続した受信・保持確認。 | C/D：欠落検出時は再入室。E：ack無し・不一致はカーソルを進めず再配信1回、失敗なら切断・再入室。 |
| chat:leave | C→S | {generation} | {left:true}。席を解放し、配信停止。 | 既に退室なら成功相当。解放処理失敗は期限回収し、ローカル権限は失効。 |
| chat:error | S→C | {generation?,code,message}（秘密・投稿内容なし） | なし | 通信不能時はdisconnect・タイムアウトで案内。 |
| disconnect（標準） | Socket.IO内部→S/C | reason | なし | 配信・投稿を停止し、席解放、再接続管理。 |

- chat:join / history / send / leave はack必須。ackが無い、余分なキー・型不正・不正世代等では新たな状態変更を行わず、安全に拒否する。未定義イベントは処理しない。
- chat:messages はサーバーが配信用に割り当てたメッセージ列。クライアントから同名イベントを送っても受理しない。
- 「配信成功」と「DB保存成功」は別。chat:send成功ackは相手が受信済みという意味ではない。受信ackも既読を意味しない。
- 同じ接続でchat:joinを重複実行した場合は現在有効な席の結果を返し、席を新規確保しない。無効席は再確認を要求する。join処理中の並列要求は抑止する。
- 初期履歴完了後のchat:historyの任意連打は受け付けない（NOT_READY相当の状態エラー）。通常の継続同期はchat:messagesで行い、取りこぼしを最新20件で上書きしない。

### DES-CHAT-009｜接続認可・参加認可の分離
**対応：REQ-CHAT-003、REQ-CHAT-004、REQ-CHAT-005、REQ-CHAT-006、REQ-CHAT-007、REQ-CHAT-018、REQ-CHAT-019、REQ-CHAT-026**

| 段階 | サーバーでの判定 |
|---|---|
| 接続前 | チャット有効、既存の配置先保護、許可Origin。Socketのnamespace middlewareでも確認する。 |
| 接続済み・入室前 | 接続は確立しているがseat無し。履歴・投稿・配信不可。 |
| 入室時 | DBで空席を原子的に確保。成功後にサーバー側でgeneralにjoinし、Socketに席所有情報を紐付ける。 |
| 利用中 | 履歴、投稿、配信ごとに、第7章の有効席条件をサーバーで確認。 |
| 失効・切断 | ローカル状態を即時失効させ、ルームから除外し、配信や要求処理を停止する。 |

固定ルームIDはサーバーで決める。socket.idをクライアントから渡して権限を取得する仕組みは設けない。接続先のSocketオブジェクトとサーバー保有の所有トークンで認可するため、HTTP参加資格用トークンは不要。HTTP履歴APIを将来追加する場合は、別途失効・期限・同一利用者／Socketとの関連を検証できる参加資格を設計し、ユーザー名やroomIdだけでの取得は禁止する。

## 4. DB設計

### DES-CHAT-010｜テーブル構成
**対応：REQ-CHAT-004、REQ-CHAT-011、REQ-CHAT-013、REQ-CHAT-016、REQ-CHAT-017、REQ-CHAT-018、REQ-CHAT-019、REQ-CHAT-026**

publicスキーマ内のチャット専用3テーブル。既存products、todo_tasks、ai_qa_logs、ai_conversations、ai_conversation_turnsとは独立する。SQL050でトランザクションを用いて新規作成、general 1行を初期登録。既存表をDROP／上書きせず、対象DBと同名表の有無を確認して手動適用。

```mermaid
erDiagram
    CHAT_ROOMS ||--o{ CHAT_MESSAGES : "投稿"
    CHAT_ROOMS ||--o{ CHAT_SEATS : "最大5席"
```

| テーブル | 用途 |
|---|---|
| chat_rooms | 固定ルーム、排他制御用行、ルーム内の投稿順カウンター。 |
| chat_messages | 永続的な投稿履歴。 |
| chat_seats | 有効期限付きの一時参加席。席は入室ごとに確保する。 |

### DES-CHAT-011｜chat_rooms
**対応：REQ-CHAT-004、REQ-CHAT-011、REQ-CHAT-017、REQ-CHAT-018、REQ-CHAT-026**

| 列 | 型 | 制約・初期値 |
|---|---|---|
| room_id | text | PRIMARY KEY、固定ルームはgeneral |
| last_message_seq | bigint | NOT NULL、DEFAULT 0、CHECK >= 0 |

room_id行を SELECT ... FOR UPDATE で先にロックする。全ての席変更と投稿seq割当はこのロック順で処理する。ルーム行の削除・編集APIは設けない。

### DES-CHAT-012｜chat_messages
**対応：REQ-CHAT-009、REQ-CHAT-011、REQ-CHAT-012、REQ-CHAT-013、REQ-CHAT-015、REQ-CHAT-016、REQ-CHAT-017、REQ-CHAT-026**

| 列 | 型 | 制約・初期値 |
|---|---|---|
| id | bigint | GENERATED ALWAYS AS IDENTITY、PRIMARY KEY |
| room_id | text | NOT NULL、FK → chat_rooms.room_id、ON DELETE RESTRICT |
| room_seq | bigint | NOT NULL、CHECK > 0、UNIQUE(room_id,room_seq) |
| user_name | text | NOT NULL、CHECK(char_length BETWEEN 1 AND 30)、空白のみ禁止・前後空白なしを補助制約で検査 |
| comment | text | NOT NULL、CHECK(char_length BETWEEN 1 AND 1000)、空白のみ禁止・前後空白なしを補助制約で検査 |
| created_at | timestamptz(3) | NOT NULL、DEFAULT CURRENT_TIMESTAMP、DB時刻で確定（投稿INSERT時はclock_timestamp()を使用） |

索引：

| 索引 | 列 | 利用 |
|---|---|---|
| PK | id | 一意識別 |
| UNIQUE | room_id, room_seq | 新着差分取得・ルーム内連続順 |
| idx_chat_messages_history | room_id, created_at DESC, id DESC | 最新履歴20件選択 |

名前・コメントの文字数は確定値。SQL側はchar_lengthとbtrim等で補助的に検査し、Unicode空白・NUL・不正なサロゲート等の厳密な検証はアプリで実施する。SQLのbtrimとJS trimが同じ空白集合を扱うとは仮定しない。投稿の更新・削除は設けず、自動削除なし（学習期間内）。20件は取得上限であり保存上限ではない。

### DES-CHAT-013｜chat_seats
**対応：REQ-CHAT-003、REQ-CHAT-004、REQ-CHAT-006、REQ-CHAT-007、REQ-CHAT-018、REQ-CHAT-019、REQ-CHAT-026**

| 列 | 型 | 制約・初期値 |
|---|---|---|
| room_id | text | NOT NULL、FK → chat_rooms.room_id、ON DELETE RESTRICT |
| seat_no | smallint | NOT NULL、CHECK 1〜5 |
| owner_token | uuid | NOT NULL、UNIQUE、サーバー生成・非公開 |
| instance_id | uuid | NOT NULL、起動単位の識別子 |
| socket_id | text | NOT NULL、実接続のサーバー取得値 |
| acquired_at | timestamptz(3) | NOT NULL、DB時刻 |
| expires_at | timestamptz(3) | NOT NULL、CHECK(expires_at > acquired_at) |

PRIMARY KEY(room_id,seat_no) によりルーム当たり物理的に6行目を登録できない。UNIQUE(instance_id,socket_id) で同じSocketの重複席を防ぐ。索引(room_id,expires_at)は期限照会用。期限切れ行は残っていても有効席ではない。再確保時に回収する。所有トークンはユーザーへのレスポンス・画面・ログに出さない。

### DES-CHAT-014｜パラメータ化・トランザクション
**対応：REQ-CHAT-011、REQ-CHAT-018、REQ-CHAT-019、REQ-CHAT-021、REQ-CHAT-022、REQ-CHAT-026**

- node-postgresの値パラメータ（$1、$2等）を使用。ユーザー入力からSQL文、テーブル名、並び替え句を文字列連結しない。固定のクエリと型付き変数を使う。
- 複数文のトランザクションは同じPool clientを取得して実行し、必ず解放する。例外時はROLLBACK、COMMIT結果不明時は成功と断定しない。失敗した接続は再利用の可否をpool側で適切に処理する。
- DBロック待ち2秒、各SQL実行3秒、通常接続取得2秒（冷間ウォームアップはDES-CHAT-005の10秒）を確定値とする。トランザクション全体は8秒、COMMIT待ちも含む。タイムアウト後に遅れて取得したclientは安全に解放し、未確認のCOMMITを自動再実行しない。長い通信待ち、ブラウザack待ちやタイマー待ちの間はトランザクションを保持しない。
- 投稿データはDBで確定したid、room_seq、created_atを取得する。投稿の認可はルーム行ロック下での所有席照合とINSERTの時点を基準にする。先に解放・失効が確定した場合はINSERT不可。ロック内で認可された投稿のCOMMITまで新規席の確保は待機する。タイムアウトで保存結果が確定しない場合は自動再INSERTしない。

### DES-CHAT-015｜最新20件・差分取得の仕様
**対応：REQ-CHAT-012、REQ-CHAT-013、REQ-CHAT-014、REQ-CHAT-015、REQ-CHAT-016、REQ-CHAT-017**

| Model操作 | 条件・順序 |
|---|---|
| 最新履歴 | WHERE room_id = $1、ORDER BY created_at DESC, id DESC、LIMIT 20。選択済み20件を created_at ASC, id ASC に反転／再ソート。 |
| 初期watermark | 有効席を確認し、同一ルーム行ロックを保持した同一トランザクションでlast_message_seqと履歴を取得。履歴と基準seqは同じ確定状態から取得する。 |
| 差分取得 | WHERE room_id = $1 AND room_seq > $2、ORDER BY room_seq ASC、LIMIT 20。画面の20件制限と異なり未処理分を順次取得する。 |
| 投稿保存 | ルーム行ロック→有効席確認→last_message_seqを1加算→同じトランザクションでINSERT。COMMIT成功後に同期処理を起動する。 |

room_seqはルーム行のカウンター更新とINSERTが一体で確定するため、後から小さい番号の投稿がCOMMITされることによるカーソル飛び越しを防ぐ。ロールバック時カウンターも戻る。DBのIDENTITY idは重複排除用であり、コミット順の差分カーソルとして使わない。created_at同値の場合は数値としてのidで順序を確定する。画面ではUTCのISO値を時刻として比較し、同時刻のidはBigInt等で数値比較する。room_seqは配信と同期用で、画面表示順はcreated_at・idの要件を優先する。

## 5. 画面・クライアント設計

### DES-CHAT-016｜画面状態
**対応：REQ-CHAT-001、REQ-CHAT-002、REQ-CHAT-005、REQ-CHAT-006、REQ-CHAT-007、REQ-CHAT-013、REQ-CHAT-014、REQ-CHAT-020、REQ-CHAT-021、REQ-CHAT-022**

| 状態 | 表示／利用可否 |
|---|---|
| DISABLED | 停止中。接続せず、会話表示・送信なし。 |
| CONNECTING / JOINING | 接続中・入室確認中。入力不可、会話表示なし。 |
| LOADING | 入室許可・履歴読み込み。投稿不可。 |
| READY | ユーザー名、コメント、履歴、状態表示、送信・退室ボタン。 |
| SENDING | 送信中。名前・コメントを保持し、二重送信を抑止。 |
| FULL | 満席（最大5人）。履歴と入力欄を隠す／無効化。手動再試行。 |
| RECONNECTING | 接続切断、旧履歴を非表示・破棄。投稿不可。 |
| ERROR | 原因別の案内、再入室／履歴再取得。未取得を0件と表示しない。 |
| UNKNOWN（送信結果不明） | 入力を保持、成功・未保存を断定しない。復旧後履歴を確認し、重複の可能性を明示した手動送信のみ。 |

画面遷移：CONNECTING → JOINING → LOADING → READY。満席はFULLへ。切断はRECONNECTINGへ移行し、再接続後にJOININGからやり直す。退室は会話をクリアし手動再入室案内へ。入力成功時は送信したコメントだけクリア、名前は保持する。

### DES-CHAT-017｜クライアントのイベント登録・世代管理
**対応：REQ-CHAT-007、REQ-CHAT-014、REQ-CHAT-015、REQ-CHAT-020、REQ-CHAT-022**

- EJSからSocket.IOクライアントJS、その後 /chat/chat.js の順で読み込む。DOM準備後に1回だけ初期化。autoConnect=falseでリスナーを先に登録、次にconnect。
- connect、disconnect、connect_error、chat:messages、chat:error、フォームsubmitを初期化時に各1回だけ登録。connectハンドラー内で他のonを登録しない。再初期化が必要なら同じ関数参照でoffして解除する。
- Socket接続ごとにローカル接続世代を増やし、入室ackのgenerationと関連付ける。非同期ack・タイマー・配信は開始した世代と現状態が一致する場合だけ反映。切断、退室、満席、失効で古い世代・バッファ・カーソルを破棄する。
- 1画面でSocketインスタンスは1つ。イベント監視と同期タイマーを再接続ごとに積み増さない。pagehideで接続を閉じる（ブラウザ終了通知は保証できないため期限回収あり）。
- Socket.IOのconnection state recoveryは使用せず、再入室・初期履歴を必須とする。失敗した投稿をSocket.IOの再試行やオフライン送信バッファに溜めない。connected確認、volatile送信＋ackタイムアウト、retries未設定を基本とし、実ライブラリで切断境界の自動送信が無いことを試験する。
- 送信ackは画面の新着行を直接追加しない。chat:messagesだけが新着行を加える。成功ackは保存済み通知、配信遅延時は同期中と示す。

### DES-CHAT-018｜初期履歴と新着の統合
**対応：REQ-CHAT-013、REQ-CHAT-014、REQ-CHAT-015、REQ-CHAT-016、REQ-CHAT-017**

1. join成功ackでgenerationを取得し、LOADING状態でhistoryを要求する。
2. ServiceはDES-CHAT-015の同一スナップショットから最新20件とwatermarkを取得。成功後、その世代の差分カーソルをwatermarkに設定し、history ackを返す。配信対象は履歴基準点取得済みの接続だけとする。
3. ブラウザはhistory ack処理完了前に同世代の新着が到着した場合のみ一時バッファに保持。historyの全件をidでMapに登録し、watermarkより後の配信をseq順に統合する。
4. seqの連続性を確認し、重複idは1件にする。画面はcreatedAt昇順・id昇順。C/Dは受信・連続性確認とID統合のみ。Eでは連続受信・保持した後に差分ackを返し、履歴基準未確定中はackを保留する。
5. 新着が履歴にも含まれる場合はID重複排除とwatermarkにより1件。seq飛び・異世代・不正payloadはカーソルを進めず再同期。
6. 履歴成功が確認できたらREADY。失敗や履歴ackタイムアウトは入室失敗として権限を失効・席解放（通信不能なら期限回収）し、再入室から再取得。旧履歴をそのまま使用しない。
7. 継続時の履歴画面は最新200件を表示とし、古い行の表示のみを削除。継続同期のカーソルは画面行数と分離し、削除済みseqの再配信でもカーソルより前なら再追加しない。DBは削除しない。

履歴取得中バッファはC/Dも最大20件を基本とし、超過時は再入室を案内する。Eでは同一Socketに同時1未ackバッチのみ送信。初期化が完了しない場合は所定のタイムアウトで接続を閉じ、無制限に蓄積しない。

## 6. 処理フロー

### DES-CHAT-019｜接続から入室・履歴取得
**対応：REQ-CHAT-001、REQ-CHAT-003、REQ-CHAT-004、REQ-CHAT-005、REQ-CHAT-006、REQ-CHAT-007、REQ-CHAT-013、REQ-CHAT-014、REQ-CHAT-015、REQ-CHAT-021**

```mermaid
sequenceDiagram
    participant C as ブラウザ
    participant S as Service
    participant D as Neon
    C->>S: 接続後 chat:join
    S->>D: 席の原子的確保
    alt 空席あり
        D-->>S: 所有席確定
        S-->>C: 入室成功 ack
        C->>S: chat:history
        S->>D: 有効席と履歴・基準seq取得
        D-->>S: 最新20件とwatermark
        S-->>C: 履歴 ack
    else 満席または障害
        D-->>S: 確保不可
        S-->>C: 失敗 ack・案内
    end
```

COMMIT確定後にサーバー側でsocket.join('general')を実行し、成功してから入室ack。join失敗・途中切断・応答不能の時は所有席を解放する。入室ackが消失した場合、ブラウザはjoinを自動再送せず接続を一旦閉じ、手動再試行する。履歴要求を待たず接続しただけの利用者には何も配信しない。

### DES-CHAT-020｜投稿・DB保存・配信
**対応：REQ-CHAT-002、REQ-CHAT-006、REQ-CHAT-008、REQ-CHAT-009、REQ-CHAT-010、REQ-CHAT-011、REQ-CHAT-012、REQ-CHAT-017、REQ-CHAT-019、REQ-CHAT-021、REQ-CHAT-022、REQ-CHAT-026**

1. READYのブラウザが名前・コメントを送信イベントに載せ、処理中として送信ボタンを無効化。
2. Serviceはpayload構造とack、入室世代、接続状態、レート制限、入力を確認する。未参加はDB書込前に拒否。
3. Modelは同一ルーム行をロックし、所有席の有効期限・所有情報・現在の座席を再確認。DB時刻で有効か判定し、同一トランザクションでroom_seqを加算してINSERT。
4. COMMIT成功時だけ確定投稿として扱う。ローカルの差分同期を即時起床させ、他台は定期取得で検知する。chat:send成功ackは配信処理を起動した後に送る（相手側ackまでは待たない）。
5. 差分配信は有効な同一ルーム参加者（送信者を含む）だけに行う。各ブラウザはMessage.idで重複排除し、画面順を確定する。
6. INSERTやROLLBACKから未保存確定と判断できる障害では失敗ack、配信しない。COMMIT返答喪失・通信タイムアウトは結果不明。DBに保存されていれば後のDB同期でのみ配信される。
7. 保存確定後に送信元が失効した場合は、その接続に成功データを返さない。既に保存した投稿は取り消さず、他の有効参加者が同期できる。

```mermaid
sequenceDiagram
    participant A as 投稿者
    participant S as 接続サーバー
    participant D as Neon
    participant B as 別の接続サーバー
    A->>S: chat:send
    S->>D: 認可・seq割当・INSERT
    D-->>S: COMMIT成功
    S-->>A: 保存成功 ack
    S->>D: 差分取得
    S-->>A: chat:messages
    B->>D: 定期差分取得
    D-->>B: 保存済み投稿
    Note over B: Bの有効参加者へ同じ投稿を配信
```

### DES-CHAT-021｜切断・離席・再入室
**対応：REQ-CHAT-007、REQ-CHAT-014、REQ-CHAT-015、REQ-CHAT-019、REQ-CHAT-020、REQ-CHAT-022**

- disconnectまたはleaveで最初にローカル権限を失効、同期カーソル・配信バッチ・タイマーを終了し、Socket.IOルームを離脱する。次にDBの所有者一致条件で席を解放する。二重解放は無害。
- 投稿中に切断した場合は未保存と断定しない。処理中の投稿はロック内の有効席確認と保存確定の順で判断し、再接続時に結果不明として履歴確認を促す。
- 一時的通信断では自動接続を最大5回、1秒〜5秒のバックオフ。再接続後は改めて入室を要求。古いseatやgenerationを復活させない。
- 再接続時に満席ならFULLへ。自動入室連打を止める。手動再試行で空席を確認する。サーバーによる強制disconnect（権限失効等）は自動復帰に頼らず案内後手動操作。
- 初期・再入室は最新20件のみ復元する。切断中の21件以前の履歴復元や既読保証は対象外。

## 7. 席・複数インスタンス同期設計

### DES-CHAT-022｜参加人数の原子的な管理（単一台・複数台共通）
**対応：REQ-CHAT-003、REQ-CHAT-004、REQ-CHAT-005、REQ-CHAT-006、REQ-CHAT-007、REQ-CHAT-018、REQ-CHAT-019、REQ-CHAT-026**

単一台では接続MapでSocketを管理するが、定員の正はDBのchat_seatsとする。複数台でも同じModel・DBを用い、各台別のメモリ人数を認可に使わない。空席確認・回収・確保のトランザクション：

1. BEGIN（READ COMMITTED）。対象room_idのchat_rooms行をFOR UPDATEでロック。
2. ロック獲得後のDB時刻（clock_timestamp）を基準に期限切れ席を削除。トランザクション開始時刻は判定に使用しない。
3. 同じinstance_id・socket_idで有効な所有席があれば重複取得せず返す。ローカル状態が矛盾している場合は一旦失効・再入室を求める。
4. seat_no 1〜5の空きがなければROOM_FULL。あればサーバー生成owner_tokenとinstance_id・socket_id・期限をセットしてINSERT。
5. COMMIT成功した場合だけ席確保成功。COMMIT不明時は入室を許可せず、不明席は所有者一致で解放を試み、失敗なら期限切れ回収。
6. ロック解放後、実際に接続が継続していることを確認し、join・世代設定。途中失敗なら条件付き解放。

DB主キーとseat_no制約で最大5席。別サーバーで残り1席の同時要求があってもルーム行ロックで直列化し、成功は1件に限定する。席・投稿の変更と履歴取得、同期バッチの読取認可は同じルーム行のロックを先に取得し、順序を統一する。DBの行ロックは長時間保持しない。

### DES-CHAT-023｜席の有効期限・解放・失効
**対応：REQ-CHAT-006、REQ-CHAT-007、REQ-CHAT-018、REQ-CHAT-019、REQ-CHAT-021**

| 項目 | 設計 |
|---|---|
| リース | 確保時にDB時刻＋30秒。 |
| 更新 | C/D・E共通で5秒の定期同期2周期ごと（10秒目安）に、DES-CHAT-024の一括認可・差分取得と同じTXで有効席を一括更新。所有者一致かつ現在のexpires_atがDB時刻より未来の場合だけDB時刻＋30秒へ延長する。 |
| 解放 | ルーム行ロック後、room_id、seat_no、owner_token、instance_id、socket_id全一致の行のみ削除。 |
| 回収 | 入室判定時と接続稼働中の同期TX内の期限確認で期限切れを回収。常駐プロセスがない場合も次の入室時に回収し、新規利用を妨げない。 |
| 強制終了 | 最終更新成功から最大30秒で論理失効（DB基準）。DB正常時の次回入室処理で利用可能。物理削除が常に30秒以内に完了するとはしない。 |
| 旧接続 | 期限切れ・所有不一致・DB確認不能なら更新・履歴・投稿・配信を停止し、切断／再入室要求。新所有席を古い処理で削除・延長しない。 |

更新用の独立タイマー・Socketごとの更新TXは設けない。5秒の定期周期を基準に10秒の更新予定時刻を単調時計で管理し、ローカルCOMMIT・再配信・残件による臨時起床を周期数に含めない。更新期限が到来したら次の同期TXでまとめて更新し、成功時のみ次の更新予定を進める。無投稿時・履歴待ちでも有効な入室席があれば定期処理を継続し、遅延時も失効した席は復活させない。

DBの所有者・期限は入室判定だけでなく通信操作ごとに確認する。席の値はサーバー内のSocket状態のみから参照し、ブラウザ提供値を信用しない。所有者一致条件でも期限切れ行の復活更新は禁止。

### DES-CHAT-024｜一括配信認可と障害時の制御
**対応：REQ-CHAT-005、REQ-CHAT-006、REQ-CHAT-012、REQ-CHAT-018、REQ-CHAT-019、REQ-CHAT-021、REQ-CHAT-026**

- 投稿・入室・履歴要求は個別にルーム行ロック下で所有席を確認する。配信はインスタンス・ルーム・同期周期ごとに1トランザクションで対象ローカルSocketの所有情報（seat_no・owner_token・instance_id・socket_id）と期限をパラメータ化した一括クエリで照合し、差分も同じルーム行ロック下で取得。更新予定周期では同じTX内で認可済み席を一括UPDATEし、更新後の所有・期限・DB残存時間を取得してから差分を読む。更新行にない失効・不一致席は除外する。認可・更新・差分取得は同一client・同一COMMITで処理し、Socketごとに別トランザクションを作らない。更新失敗・COMMIT不明時は認可結果も使用せず発行しない。
- 一括判定結果はその同期処理だけで使用し、次周期へ権限をキャッシュしない。DB実時計の残存期限から照会開始時の単調時計に基づく保守的な期限を計算し、送信余裕1秒を確保。COMMIT後、各Socketへ発行する直前に接続・世代・ローカル権限・期限を同期的に確認（awaitなし）。退出・失効者は配信せず、余裕不足なら再認可する。再配信も新しい一括認可が必要。
- 他台が有効な所有席を奪うことは禁止し、同じ所有者の解放は先にローカル権限を失効させる。期限切れ／所有不一致／DB不明は権限停止・切断、再入室案内。無条件io.to emit、メモリ定員への代替は不可。
- 有効権限下で既にネットワークへ渡ったデータは取り消せない。保証は新規認可・発行・保存について。DB時刻異常時は安全側に停止する。

### DES-CHAT-025｜段階的DB同期・カーソル
**対応：REQ-CHAT-012、REQ-CHAT-015、REQ-CHAT-016、REQ-CHAT-017、REQ-CHAT-019、REQ-CHAT-020、REQ-CHAT-021**

| 段階 | 処理 |
|---|---|
| C/D：ローカル基本版 | 5秒の定期同期（無投稿時も席更新）、COMMIT後にも同期処理を起床。初期watermark以降の差分を連続seqで取得し、一括認可済みの同室ローカルSocketに送信。世代・ID統合と連続性検証を維持。サーバーは発行済みcursorを進め、配信バッチack・再配信は実装しない。欠落・切断を検出したら再入室（最新20件）。受信確実性・他台同期は未保証。 |
| E：完成版 | 同期周期5秒（ローカルCOMMITでも起床）。発行済みでなく最終ack済みcursorを使用。generation・batchId・toSeq一致のackでのみ進める。未ackは同一バッチを3秒待ち、再認可後1回だけ再配信。失敗継続・不整合は切断し再入室。 |

- どちらも5秒周期の1スケジューラ、重複実行なし。2定期周期ごとの席更新を同一TXに含める（DES-CHAT-023）。臨時起床は更新予定を前倒ししない。対象Socketを一括認可し、配信可能な接続の最小cursor以降をseq昇順で最大20件取得。各接続のcursorより後の連続部分だけ送信。Eでは未ack接続を新規バッチの最小cursor判定から除き、再配信は別に管理し同一周期の一括認可に含める。残件があれば順次処理し、低いcursorの接続だけで他接続を飢餓状態にしない。既存Pool max:2を圧迫しないよう同時DB処理を制限する。
- 目標は正常低負荷時に別台へ10秒以内。連続20件超の差分も取得し、初期履歴20件上限と混同しない。再入室復元の保証は最新20件。DB障害時はDES-CHAT-024の停止。C/Dの合格をEの受入合格にしない。

### DES-CHAT-026｜2台検証と配置先
**対応：REQ-CHAT-017、REQ-CHAT-018、REQ-CHAT-019、REQ-CHAT-027、REQ-CHAT-028、REQ-CHAT-029**

| 環境 | 検証方法 |
|---|---|
| ローカル1台 | PORT=3000で起動し別タブ・別ブラウザで接続。5席＋6人目、投稿、履歴20件、障害、同時要求を検証。 |
| ローカル2台 | 別プロセスA（3000）・B（3001）を同じ検証DB・同じschemaで起動し、異なるinstance_idをサーバーログで確認。ブラウザA/Bをそれぞれ別ポートの /chat に接続。 |
| 同期 | A→B、B→A双方で投稿し双方の表示・DB id/seq・日時・反映時間を記録。20件超の差分、COMMIT順・ID順の相違、配信再試行でも欠落・重複なしを確認。 |
| 定員 | A3人＋B2人、両側で6人目拒否、A2＋B2から同時入室競合、別台での再入室。物理DB行数と有効所有者を照合。 |
| 障害 | A強制終了後、期限前は席を勝手に再利用せず、期限後はBで利用可能。停止・復帰した旧処理による解放・配信・投稿を拒否。DBアクセスを遮断して新規・既存の認可停止を確認。 |
| DB負荷・冷間 | 有効席1〜5で認可・席更新・差分取得が周期ごとに同一の1TXであることをログで確認。無投稿時の更新、臨時起床で更新が前倒しされないこと、期限切れ・旧所有席の更新拒否も確認。冷間読取2秒超・10秒内の成功、10秒超の拒否とclient解放を確認。 |
| 配置先 | Vercel等の配置・公開は今回対象外。別工程で起動方式、WebSocket、接続時間、TLS、保護、費用を検証。 |

Vercelでは接続先インスタンスが変わり得ることを前提にする。接続時間上限で締め切られるため、永続データをプロセス内だけに持たない。タイマーや既存のapp.listen統合が配置先で成立するかは別途確認する。実装時に同じ環境を2台起動していない状態を複数台合格にしない。

## 8. 入力・セキュリティ・エラー

### DES-CHAT-027｜入力検証
**対応：REQ-CHAT-008、REQ-CHAT-009、REQ-CHAT-010、REQ-CHAT-022、REQ-CHAT-026**

| 項目 | サーバー側の検証・正規化案 |
|---|---|
| イベントpayload | plain object、許可されたキーのみ、必須フィールド欠損なし。配列/null/数値等を自動変換しない。 |
| generation | 文字列UUID、現在の入室世代と一致。 |
| 名前 | 文字列必須、trim後1〜30 Unicodeコードポイント、途中空白保持。名前の改行は禁止。 |
| コメント | 文字列必須、trim後1〜1,000 Unicodeコードポイント、途中空白・改行保持。 |
| 不正文字 | NUL・不正な孤立サロゲートを拒否。全角空白などtrim対象の空白のみを拒否。ゼロ幅スペースのみの値も拒否（内容中の使用は維持）。 |
| 文字数 | Array.from相当のUnicodeコードポイント数を使用、UTF-16 lengthではない。DBとブラウザ側検証も整合させる。 |
| 受信サイズ | Socket.IO maxHttpBufferSize=16KiB。payloadの直列化後UTF-8サイズも確認。通信レベル超過は切断され得るので画面側は接続エラーを案内。 |
| HTTP入力 | 状態APIは本文不要、入力値によるDB処理なし。チャット範囲で本文を許可するAPIを追加する場合のみ専用16KiB上限と型検証。既存機能に一括適用しない。 |
| 連続投稿 | 接続単位に同時1要求、正常時1件/秒。超過はRATE_LIMITED。join等の連打も抑止。 |
| 投稿識別 | DBのidで配信重複を防止。厳密な投稿冪等キーは初版対象外。結果不明時は手動再送前の重複可能性を案内。 |

ブラウザのrequiredやmaxlength相当の補助チェックだけでは不十分。上限超過行・不正入力はDBや他接続に渡さない。文字数・サイズ・頻度の確定値は第10章参照。

### DES-CHAT-028｜XSS・通信認可・情報露出対策
**対応：REQ-CHAT-006、REQ-CHAT-024、REQ-CHAT-025、REQ-CHAT-026**

- EJSでは利用者由来の文字列を出す必要がある場合はエスケープする <%= %> を使用し、<%- %> の利用者入力出力を禁止。初期HTMLに履歴や参加トークンを埋め込まない。
- ブラウザはcreateElementとtextContentで名前・コメント・日時を表示。innerHTML、insertAdjacentHTML、文字列連結でのHTML生成、入力に由来するイベント属性・URL実行は禁止する。改行はCSSのwhite-space: pre-wrap等で表示。
- 表示名による本人性・管理者性を保証しない。既存のアプリ/配置アクセス制御をHTTPとSocket handshake／namespaceの両方に適用する。Originの許可リストはクロスサイト接続防止の補助であり認証の代用ではない。未知Originや未許可の環境から接続を拒否する。
- 今回の実装・検証はlocalhostに限定する。公開相当ではHTTPS/WSS、DB TLS、保護設定を確認。参加用内部token・例外詳細・DB情報はブラウザへ返さない。
- chat:messagesの再配信等にも有効席検証を適用。満席者への会話データ漏えいを専用API直接アクセス・イベント送信試験で確認する。

### DES-CHAT-029｜環境変数
**対応：REQ-CHAT-019、REQ-CHAT-024、REQ-CHAT-027、REQ-CHAT-028、REQ-CHAT-029**

| 変数名 | 用途 | 取扱い |
|---|---|---|
| DATABASE_URL | 既存pg.Pool接続 | 秘密値・サーバーのみ、検証DBに設定 |
| DATABASE_URL_POOLED | 既存要望書の候補 | 現行db.tsの利用名ではないため今回参照しない。 |
| CHAT_ENABLED | チャットの許可 | true明示時のみ有効、既定false |
| CHAT_ALLOWED_ORIGINS | 許可するOrigin群 | サーバーのみ。未設定時は localhost / 127.0.0.1 の当該ポートのOriginのみ（ループバックbindと併用）。外部公開は明示設定まで拒否。 |
| PORT | ローカル実行ポート | 既定3000、2台試験時に変更。 |
| REDIS_URL | Redis用（不採用） | DB同期方式では不要・参照しない。 |

.env、接続文字列、APIキーをGit、ブラウザJS、HTML、AI添付、証跡へ含めない。dotenvでサーバー側だけから読む。既存AIやNeonの設定値は変更しない。ログ出力時は接続文字列やエラーオブジェクト全体の出力を避ける。

### DES-CHAT-030｜HTTPエラー処理・Socketエラー通知
**対応：REQ-CHAT-005、REQ-CHAT-008、REQ-CHAT-009、REQ-CHAT-010、REQ-CHAT-020、REQ-CHAT-021、REQ-CHAT-022、REQ-CHAT-023、REQ-CHAT-024、REQ-CHAT-028**

| コード | HTTP相当（採用HTTP APIのみ） | Socket側の扱い・画面 |
|---|---|---|
| CHAT_DISABLED | 503 | 停止案内／接続拒否 |
| INVALID_PAYLOAD | 400 | 形式不正。保存・配信なし |
| VALIDATION_ERROR | 422 | 入力を修正。保存・配信なし |
| REQUEST_TOO_LARGE | 413 | 大きすぎるデータ。通信層切断時は接続エラー |
| NOT_FOUND | 404 | 未定義HTTP API。Socket未定義イベントは処理なし |
| NOT_JOINED / NOT_READY | 403 / 409 | 入室・履歴状態を確認。履歴・投稿不可 |
| ROOM_FULL | 409相当 | 6人目以降に満席表示。HTTP画面は200のまま |
| ROOM_UNAVAILABLE / SEAT_EXPIRED | 503 / 403相当 | 共有状態不明／失効。配信を停止、再入室案内 |
| HISTORY_UNAVAILABLE | 503相当 | 履歴再取得案内、入室失敗として解放 |
| RATE_LIMITED / BUSY | 429 / 409相当 | 連打・並列送信を拒否 |
| SAVE_FAILED | 503相当 | 未保存確定。outcome=not_saved、配信なし |
| SAVE_UNKNOWN | 503相当 | outcome=unknown、履歴を確認・自動再送なし |
| INTERNAL_SERVER_ERROR | 500 | 一般的な処理失敗を通知。秘密情報なし |

HTTPで未採用の履歴・投稿・入室処理は実際に上記HTTPステータスを返すAPIを意味しない。Socket ackはHTTPステータスではなく上記codeで判定する。

- HTTP：Controllerの例外はnext(err)でchatRouter末尾の4引数エラーハンドラーへ渡す。既存TODO/AIの専用ハンドラーを他ルートへ転用せず、共通分類・ログ方針を参考にする。起点に既存共通処理があれば、応答未確定時に必要な例外だけ連携。二重レスポンスは禁止、headersSent時はnext(err)に任せる。未定義一般URLの既存404は維持する。
- Socket：イベント、非同期ポーリング、席更新・disconnect・終了処理の例外を各処理境界で捕捉。未処理Promise拒否やプロセスクラッシュにつながる例外を放置しない。HTTPのnext(err)には渡さずchatErrorで共通分類し、ackまたはchat:errorで当該接続へ通知。
- 通信失敗：join・履歴・送信ackにタイムアウトを設ける。履歴処理中に通信断した場合は切断処理と世代照合で後続の成功応答を抑止する。保存結果不明なら自動再投稿禁止。20件履歴に見つからないだけでは未保存と断定しない。
- ログ：時刻、処理名、相関ID（サーバー生成）、instance_id、room_id、分類コード、所要時間、結果だけを基本とする。入力本文・所有token・接続文字列・スタックを外部応答に含めない。エラー原因を安全な分類で記録。診断ログは検証環境に限定。

## 9. 検証・トレーサビリティ

### DES-CHAT-031｜回帰確認・受入試験への引継ぎ
**対応：REQ-CHAT-001〜029（横断）**

| 分類 | 検証事項（試験仕様書に展開） |
|---|---|
| 既存起動・画面 | npm run dev、build、start、TOP /、TODO /todo、AI /ai、V2 /ai/v2/。 |
| 既存API・DB | TODOの一覧・登録・完了更新・削除、DBチェック・商品一覧、AI V1/V2停止条件と既存仕様。チャットのために本番やPreview許可を変更しない。 |
| 既存異常 | 未定義一般URLの404、TODO・AI個別404、入力異常やDB障害・停止時応答が実装前と一致。V2停止時はDB未設定でも停止応答・画面が維持されること。 |
| チャット正常 | 画面表示、複数端末の投稿、送信者含む配信、保存DB照合、25件から最新20件、同日時ID順、前後空白除去。 |
| チャット異常 | 型不正、空・超過、XSS、SQL特殊文字、過大payload、DB断、Socket断、送信結果不明、自動再投稿なし。 |
| 参加制限 | 5人、6人目、直接HTTP・Socketでの閲覧／投稿拒否、別タブ、同時入室、退室後再試行、期限切れ・旧トークン・遅延処理。 |
| 履歴・配信 | 履歴取得中の新着、20件超の連続差分、重複ID、同時刻、ack遅延・消失、再接続後リスナー増加なし、旧世代破棄。 |
| 複数台 | DES-CHAT-026の2台試験。全台5席保証、双方向配信、強制終了、共有DB障害と復帰。 |
| 秘密管理 | Git差分、HTML/JS、通信応答、ログに秘密値が含まれない。 |
| 完了基準 | 実測証跡（コミット・環境、instance_id、DB件数・時間・結果）を05_test_spec.mdと06_test_results.mdに対応。単一台合格と全体合格を区別。 |

### DES-CHAT-032｜REQとDES対応表
**対応：REQ-CHAT-001〜029**

表の番号はREQ-CHAT- / DES-CHAT-の3桁末尾を表す。全要件を設計項目に対応付け、実装計画と試験仕様で同じIDを引き継ぐ。

| REQ-CHAT | 対応DES-CHAT |
|---|---|
| 001 | 001,003,004,006,016,019,031 |
| 002 | 001,003,008,016,020,031,033 |
| 003 | 001,008,009,013,019,022,031,033 |
| 004 | 001,009,010,011,013,019,022,031,033 |
| 005 | 006,008,009,016,019,022,024,030,031,033 |
| 006 | 004,006,008,009,013,016,019,020,022,023,024,028,031,033 |
| 007 | 008,009,013,016,017,019,021,022,023,031,033 |
| 008 | 003,007,020,027,030,031,033 |
| 009 | 007,012,020,027,030,031,033 |
| 010 | 006,007,020,027,030,031,033 |
| 011 | 001,003,007,008,010,011,012,014,020,031,033 |
| 012 | 001,007,008,012,015,020,024,025,031,033 |
| 013 | 007,008,010,012,015,016,018,019,031,033 |
| 014 | 008,015,016,017,018,019,021,031,033 |
| 015 | 007,008,012,015,017,018,019,021,025,031,033 |
| 016 | 010,012,015,018,025,031,033 |
| 017 | 001,008,010,011,012,015,018,020,025,026,031,033 |
| 018 | 001,009,010,011,013,014,022,023,024,026,031,033 |
| 019 | 005,008,009,010,013,014,020,021,022,023,024,025,026,029,031,033,034 |
| 020 | 006,008,016,017,021,025,030,031,033 |
| 021 | 008,014,016,019,020,023,024,025,030,031,033 |
| 022 | 007,008,014,016,017,020,021,027,030,031,033 |
| 023 | 003,004,005,006,008,030,031,033 |
| 024 | 002,003,005,028,029,030,031,033,034 |
| 025 | 003,028,031,033 |
| 026 | 003,007,009,010,011,012,013,014,020,022,024,027,028,031,033 |
| 027 | 001,002,003,004,005,006,026,029,031,033,034 |
| 028 | 002,004,005,006,026,029,030,031,033,034 |
| 029 | 002,005,026,029,031,033,034 |

## 10. 確定事項・実装前提

### DES-CHAT-033｜設計判断一覧
**対応：REQ-CHAT-002〜029（各事項に関連）**

依頼者承認：2026-12-09。旧OPEN-CHAT-001〜011は以下で確定。

| 旧OPEN ID | 確定内容（2026-12-09） |
|---|---|
| OPEN-CHAT-001 | 名前1〜30、コメント1〜1,000 Unicodeコードポイント、trim後。名前改行禁止、コメント内部の空白・改行保持、NUL・孤立サロゲート・ゼロ幅のみ拒否。 |
| OPEN-CHAT-002 | 入室許可済みSocket1本＝1席、別タブ・同名も別席。最大5席。 |
| OPEN-CHAT-003 | 固定general 1ルーム。作成・選択なし。 |
| OPEN-CHAT-004 | 満席は手動再試行。自動待機行列なし。 |
| OPEN-CHAT-005 | Neon DB差分同期・DB共有席、各インスタンスで有効席を一括認可。5秒周期、正常低負荷時10秒以内。Redis不採用。 |
| OPEN-CHAT-006 | ローカル1台・2台の検証を必須。WebSocket専用。Vercel等へのチャット配置・公開は今回対象外（別工程）。 |
| OPEN-CHAT-007 | 接続10秒、join ack25秒、history ack10秒、履歴要求待ち15秒、send ack12秒。DB通常取得2秒、冷間ウォームアップ10秒、ロック2秒、SQL3秒、TX全体8秒。席30秒・5秒周期の一括認可と2周期ごと（10秒目安）の一括更新を同一TXで実施・送信余裕1秒。再接続最大5回、1〜5秒バックオフ。Eで配信ack3秒・再配信1回。 |
| OPEN-CHAT-008 | 学習期間中DB自動削除なし。初期／再入室20件、継続表示200件。切断・満席時旧履歴クリア、履歴失敗は退室・再入室。 |
| OPEN-CHAT-009 | V2統合済みmainからfeature/chat-app、検証用Neon専用DB、SQL050。DATABASE_URLと既存Poolを再利用。 |
| OPEN-CHAT-010 | GET /chat・GET /api/chat/status、履歴/入室/投稿はSocketのみ。満席は画面200＋ROOM_FULL ack。チャット専用エラー処理。 |
| OPEN-CHAT-011 | 受信16KiB、同時1送信・1件/秒、投稿自動再送なし、厳密な投稿冪等キーは対象外。 |

C/Dでは入室・履歴・投稿ack、世代、watermark、有効席とID統合を維持し、配信バッチack・再配信だけEに延期する。HTTP履歴不採用とSQL050を要望書からの承認済み差分として記録。

### DES-CHAT-034｜実装開始前の確認・未実測
**対応：REQ-CHAT-019、REQ-CHAT-024、REQ-CHAT-027、REQ-CHAT-028、REQ-CHAT-029**

- mainのPR #9統合を確認済み。実装時に最新コミットと起動ファイル・SQL一覧を再確認する。Vercelの起動方式は今回対象外。将来の配置前に再設計する。
- 起動可能なチェックアウトとNeon専用検証DBは未提供。起動、DDL、実装、単一台・2台試験は未実施。対象DBの識別・TLS・タイムアウト・5秒周期・10秒目標・Pool負荷を実測する。値の変更が必要なら要件・設計・計画を同時更新する。
- 05_test_spec.mdでREQ/DESの受入を定義し、06_test_results.mdに実測を記録する。未実施は合格扱いにしない。

### 参照資料

- 01_request.md（添付）、02_requirements.md Ver.1.2（添付）、chat_v1.txt（添付）。
- [既存 main（前段確認コミット）](https://github.com/hyosetsu/Ai-drive-Project2026/tree/68593ce7d336418df236700fa4bf7225a5177480)、[AI V2開発ブランチ（前段確認コミット）](https://github.com/hyosetsu/Ai-drive-Project2026/tree/b4853019e4f60b5bd2d7285b341fe3b1378f9350)、[PR #9](https://github.com/hyosetsu/Ai-drive-Project2026/pull/9)。
- [Socket.IO配信保証](https://socket.io/docs/v4/delivery-guarantees/)、[Client API](https://socket.io/docs/v4/client-api/)、[Client options](https://socket.io/docs/v4/client-options/)、[Server options](https://socket.io/docs/v4/server-options/)。
- [PostgreSQL行ロック](https://www.postgresql.org/docs/current/explicit-locking.html)、[日時関数](https://www.postgresql.org/docs/current/functions-datetime.html)。
- [Vercel WebSocket一般提供](https://vercel.com/changelog/websocket-support-is-now-generally-available)、[接続条件](https://vercel.com/kb/guide/do-vercel-serverless-functions-support-websocket-connections)（参考・今回配置対象外）。
