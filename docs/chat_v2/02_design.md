# リアルタイムチャット V2 設計書

| 項目 | 内容 |
|---|---|
| 版 | Ver.1.1 |
| 作成日 | 2026年12月11日 |
| 保存先 | docs/chat_v2/02_design.md |
| 入力 | docs/chat_v2/01_requirements.md Ver.1.2（文書整備版、全45 REQ・12判断事項） |
| 基準 | main 5c379eb8d02b016733d36ac97d8f100a959ffef2（PR #11） |
| 状態 | レビュー反映版・実装前。性能・クラウド適合性は未実証 |

## 1. 基本設計

V1の全体チャットを維持し、V2はパスワード付き期限付きルームを独立追加する。アカウントや参加者名入力は追加しない。表示上の送信者はルーム内の匿名席番号（例：参加者1）とする。席番号の再利用は同一人物を意味しない。追加サービス・有料契約は前提としない。

| ID | 採用方式 | 理由 |
|---|---|---|
| DES-V2-01 | Express/EJS・Socket.IO、独立HTTPルートと通信パス | V1互換、PR #11の起動構成維持 |
| DES-V2-02 | Neon PostgreSQLを開催・席・履歴の正本にする | 複数インスタンス間の状態共有 |
| DES-V2-03 | DBトランザクション・固定順序の排他ロック | 5部屋・5席・同名・試行制限の競合防止 |
| DES-V2-04 | scryptとランダムなタブ資格、接続世代番号 | パスワード保護・切断時の席保持・旧接続拒否 |
| DES-V2-05 | DBから差分同期（初期2秒間隔） | Redis等の追加契約不要、保存済みイベントのみ配信 |
| DES-V2-06 | DB時刻で期限判定、管理者用オフラインCLI | 論理終了を即時判定し非公開管理 |
| DES-V2-07 | 明示的状態遷移・応答形式・自動再投稿禁止 | 障害時の誤表示・二重投稿防止 |
| DES-V2-08 | 独立ゲート・隔離DB・秘密情報管理 | Production停止、既存機能維持 |
| DES-V2-09 | 実測・回帰・要件追跡 | 5秒目標、300秒接続、無料枠の検証 |

共有アダプターやLISTEN/NOTIFYは初版では採用しない（追加基盤や常時接続への依存を避ける）。5秒目標を達成できなければ計測に基づいて同期方式を再検討する。

## 2. 全体構成と責務

```mermaid
flowchart TD
    UI["EJS / ブラウザJS"] --> HTTP["V2 Router"]
    UI --> WS["V2 Socket"]
    HTTP --> S["V2 Service"]
    WS --> S
    WS --> SY["V2 Sync"]
    SY --> S
    S --> M["V2 Model"]
    M --> DB["Neon V2専用テーブル"]
    A["非公開管理CLI"] --> S
```

| ファイル（新規） | 責務 |
|---|---|
| src/apps/chat/v2/chatV2Router.ts | HTTP画面・一覧・作成、HTTP応答 |
| src/apps/chat/v2/chatV2Socket.ts | Socket登録、ACK、接続状態・イベント認可入口 |
| src/apps/chat/v2/chatV2Service.ts | 作成・入室・復帰・退出・投稿・終了・同期の業務判断 |
| src/apps/chat/v2/chatV2Model.ts | SQL、トランザクション、ロック、DB時刻とDTO取得 |
| src/apps/chat/v2/chatV2Sync.ts | インスタンス単位周期処理、接続別カーソル、配信 |
| src/apps/chat/v2/chatV2Validation.ts | 型・文字数・形式・バイト検証 |
| src/apps/chat/v2/chatV2Security.ts | ハッシュ、資格、送信元、定時間照合 |
| src/apps/chat/v2/chatV2Config.ts | 環境ゲート・設定値、遅延DB初期化 |
| src/apps/chat/v2/chatV2Types.ts | DTO・エラーコード・状態型 |
| views/chat/v2/index.ejs | 一覧・作成・入室・会話を1画面内で切替 |
| assets/chat/v2/chatV2.js | 組み立て役。操作イベントを受け、通信結果に応じ状態更新・描画を指示 |
| assets/chat/v2/chatV2View.js | DOM操作、フォーム入力取得、画面・メッセージ描画、操作イベント通知 |
| assets/chat/v2/chatV2Http.js | status・一覧・作成のfetch、HTTP応答の正規化、タイムアウト |
| assets/chat/v2/chatV2Socket.mjs | Socket接続、イベント送受信、ACK、再接続と中断制御 |
| assets/chat/v2/chatV2State.js | 画面状態・ルーム/世代/カーソル・資格保存、重複排除・順序判定 |
| assets/chat/v2/chatV2.css | V2専用スタイル |
| sql/chat/v2/060_create_chat_v2_tables.sql | V2スキーマ・制約・初期ガード |
| scripts/chat-v2-admin.ts | 検証管理者の終了・削除操作 |
| tests/chat/v2/ | 単体・DB統合・Socket・複数プロセス・回帰試験 |

変更：index.ts（V2 RouterをV1より先・汎用staticより先、HTTPサーバーにV2通信を登録、終了処理統合）、package.json（必要な試験・管理実行コマンドのみ）、.env.example（機密値なし）。V1の通信登録に必要な最小設定を追加する場合以外、V1 Service/Model/SQL・既存機能を変更しない。ServiceはExpressやSocketに依存せずModelを呼ぶ。Modelは画面や通信に依存しない。同期処理もService経由。SQLをRouter/Socketへ書かない。

### 2.1 分割理由・参照関係

- Router/SocketはHTTPとイベントの違いを吸収し、共通業務ルールはServiceに集約する。ModelにSQLとトランザクション操作を閉じ込めることで、競合制御の検証を入口に依存させない。
- Syncは周期処理・接続別配信を分離し、Security/Validation/Config/Typesは認証・入力・公開条件・型の重複を防ぐ。
- ブラウザはES Modulesで5ファイルに分割する。画面描画と通信を独立して変更・試験できるようにし、HTTPと長寿命Socketの障害・再接続の違いを分離する。Stateに資格・状態遷移を集約してDOMや通信の状態不整合を防ぎ、組み立て役だけが各モジュールを呼ぶ。View・Http・Socket・State間の直接importは行わない。
- Socketは接続の再試行のみを管理し、再入室の可否とresume実行は組み立て役がStateの資格・期限に従って判断する。投稿の再送は行わない。

```mermaid
flowchart TD
    E["EJS (module entry)"] --> C["chatV2.js"]
    C --> V["chatV2View.js"]
    C --> H["chatV2Http.js"]
    C --> W["chatV2Socket.js"]
    C --> ST["chatV2State.js"]
    H --> R["V2 Router"]
    W --> S["V2 Socket"]
```

矢印は呼び出し・参照方向。View/通信モジュールからの結果・イベントは登録済みコールバックまたは戻り値で組み立て役へ返す。StateはDOM・ネットワークに依存しない（sessionStorageアクセスのみ許容）。

### 2.2 主要4処理の呼び出し経路

| 処理 | ブラウザ側 | サーバー側 | DB・結果 |
|---|---|---|---|
| 作成 | View → 組み立て役 → Http (POST /api/chat/v2/rooms) | Router → Service → Model | guardロック、名前・枠・期限判定、room INSERT。成功後一覧再取得 |
| 入室 | View → 組み立て役 → State (資格保存) → Socket (join) | Socket → Service → Model | 試行制限・照合・席確保・履歴取得。ACK後にState更新・View描画 |
| 投稿 | View → 組み立て役 → Socket (send) | Socket → Service → Model | 開催・席・世代を照合し採番/INSERT。COMMIT後のACK/SyncでState更新・View描画 |
| 退出 | View → 組み立て役 → Socket (leave) | Socket → Service → Model | 世代照合・released_at更新。成功ACKでState資格削除・View一覧復帰 |

各経路の成功応答は逆方向に戻る。失敗時は§7のエラーと§3の状態へ遷移し、成功と誤表示しない。

## 3. 画面・クライアント状態（DES-V2-07）

| 状態 | 表示・操作 |
|---|---|
| 一覧 | 開催中の名前・終了時刻・使用席数、更新、作成フォーム、入室選択 |
| 作成中 | 名前・パスワード・維持分、送信中はボタン無効。成功後一覧更新、自動入室なし。結果不明時は一覧を再取得し自動再作成しない |
| 入室中 | 選択ルーム名・パスワード、待機表示。成功時のみ会話へ |
| 会話中 | ルーム名・残り時間・履歴/新着、投稿欄・退出ボタン |
| 切断/復帰中 | 接続状況、送信・会話取得停止。資格を保持し復帰を試す |
| 結果不明 | 成功と表示せず再確認案内、処理中フラグ解除。自動再送なし |
| 終了/資格失効 | 会話を非表示にして投稿不可、終了案内・一覧への導線 |
| 停止/障害 | 停止とDB障害を区別、未認可操作不可。障害を空一覧と扱わない |

一覧は表示中のみ2秒ごと（前回完了後に次回、重複要求なし）に取得。画面非表示時は停止し復帰時に即更新。会話中は一覧ポーリング停止。残り時間はDBから返す serverNow と endsAt を基準に表示用単調時計で補正し、期限到達時に会話をロック。DB判定を上書きしない。

sessionStorageに256ビット乱数のタブ資格（base64url、43文字）と対象roomId・処理状態のみ保存。パスワード・履歴は永続化しない。入室開始前に資格を保存し、ACK喪失時は同じ資格で復帰確認する。終了/退出確認後に資格を破棄し、次回新規入室で新しく生成。複製された資格は同一席とみなす。別々の秘密を故意に生成する利用者を人単位で識別する機能は対象外（1タブ制約は正規クライアントと同一資格単位の保証）。

## 4. DB設計（DES-V2-02〜04、06）

隔離検証DB候補 chat_v2_development を使用。V1の chat_development と既存本番DBを変更しない。時刻は timestamptz、IDは bigint identity（JSONでは10進文字列）、文字列はUTF-8。全列NOT NULLを原則とし、下記 ? のみNULL可。

| テーブル | 列・型・制約 |
|---|---|
| chat_v2_guard | id smallint PK CHECK(id=1)。初期1行 |
| chat_v2_rooms | id bigint PK、name text COLLATE "C"（1〜50文字）、password_hash text、created_at timestamptz、ends_at timestamptz、ended_at timestamptz?、end_reason text?（expired/admin）、next_message_seq bigint DEFAULT 0 CHECK >=0。ends_at > created_at、維持時間1〜60分、ended_atとreasonは同時NULL/非NULL |
| chat_v2_seats | id bigint PK、room_id bigint FK→rooms、slot smallint CHECK 1〜5、token_hash bytea UNIQUE（32バイト）、generation bigint CHECK >=1、joined_at timestamptz、released_at timestamptz?。UNIQUE(room_id,id)、部分UNIQUE(room_id,slot) WHERE released_at IS NULL |
| chat_v2_messages | id bigint PK、room_id bigint FK→rooms、seat_id bigint、seq bigint CHECK >0、body text（1〜2000文字）、created_at timestamptz、FK(room_id,seat_id)→seats(room_id,id)、UNIQUE(room_id,seq) |
| chat_v2_password_attempts | id bigint PK、room_id bigint FK→rooms、source_hash bytea（32バイト）、failed_at timestamptz |

索引：rooms(ends_at) WHERE ended_at IS NULL、rooms(name) WHERE ended_at IS NULL（非一意）、seats(room_id) WHERE released_at IS NULL、messages(room_id,created_at DESC,id DESC)、attempts(room_id,source_hash,failed_at)。seq一意索引を差分取得に利用。FKは明示削除順でRESTRICT（暗黙連鎖削除なし）。DB CHECKは長さ・範囲・参照整合性の最後の防御。Unicode空白・形式・動的上限はServiceでも検証する。

```mermaid
erDiagram
    CHAT_V2_ROOMS ||--o{ CHAT_V2_SEATS : contains
    CHAT_V2_ROOMS ||--o{ CHAT_V2_MESSAGES : stores
    CHAT_V2_SEATS ||--o{ CHAT_V2_MESSAGES : posts
    CHAT_V2_ROOMS ||--o{ CHAT_V2_PASSWORD_ATTEMPTS : tracks
```

### 4.1 開催・席の判定

開催中 = ended_at IS NULL AND ends_at > DB現在時刻。席使用中 = 開催中 AND released_at IS NULL。期限到達だけで論理的に解放し、物理更新の遅れを数に含めない。再開催・期限延長なし。終了時に ended_at（満了はends_at、管理はDB判定時刻）・理由を記録し、残席released_atを更新。期限満了の整理は一覧/作成・同期・管理処理から必要時に実行し、常時稼働ジョブを必須にしない。

### 4.2 排他と時刻

READ COMMITTED。書込・認可・履歴スナップショットは短い同一トランザクション内で実施。全体制限が関係する操作は guard を SELECT FOR UPDATE → room（複数ならID昇順）→ seat の順。新規入室・明示退出・資格復帰・管理終了・期限整理も同順（規模が小さいため全体の競合を簡素化）。投稿・同期・履歴はroom→seatのみ、後からguardを取得しない。パスワードKDF実行中はDBロックを保持せず、照合後に再ロックしてルーム・制限・席・資格・時刻を再判定する。

ロック待ち後に clock_timestamp() を取得し、許可/投稿の最終SQLでも期限条件を評価。期限以降に開始する更新は0件として拒否。期限直前に正当に確定したDB操作はコミット/通信遅延があり得る（厳密な物理コミット時刻保証ではなく、DB内の最終条件付き更新を成立判定点とする）。処理結果が未確定なら成功を返さない。トランザクションの途中失敗はROLLBACK、ロック待ち/SQLタイムアウトは初期2秒/3秒、全体処理上限は初期8秒。接続をfinallyで返却、同じclientでBEGIN〜COMMIT。DB障害は内部情報を伏せて返す。

### 4.3 投稿順序

同一roomロックでseqを加算し、同じトランザクションで1件保存。created_atはDB時刻を使い、時計逆行に備え直前保存時刻以上にする（同時刻はID昇順）。seqはコミット済み投稿の順と一致、ロールバック時は増加しない。全ルーム共通identityの最大値を差分カーソルにしない。最新20件は created_at DESC, id DESC LIMIT 20 を逆順にする。ID/seqは文字列として受け取り比較はBigIntまたは桁数＋辞書順。

## 5. HTTP設計（DES-V2-01、07、08）

JSON共通：成功 {success:true,data:...}、失敗 {success:false,error:{code,message}}。すべてCache-Control:no-store、作成はapplication/jsonのみ。未知V2パスはV2専用404、既存の未定義URLは維持。

| メソッド・パス | 入力 | 成功 |
|---|---|---|
| GET /chat/v2/（/chat/v2も可） | なし | 200 HTML |
| GET /api/chat/v2/status | なし | 200 {enabled:true}（DB照会なし） |
| GET /api/chat/v2/rooms | なし | 200 {rooms:[{id,name,endsAt,usedSeats}],serverNow}（ID順） |
| POST /api/chat/v2/rooms | {name,password,durationMinutes} | 201 {room:{id,name,endsAt,usedSeats:0},serverNow} |

作成時はOrigin完全一致を要求。GETは許可環境・同一オリジン利用、CORSで外部公開しない。パスワードやハッシュ・資格は一覧/作成応答に含めない。V2画面・API・アセットを汎用staticより前でゲートし、大小文字・末尾スラッシュ・エンコード等の迂回を回帰試験する。無効時は画面/アセット503（非機密の停止表示）、API503 CHAT_V2_DISABLED、通信Upgrade拒否。

## 6. Socket.IO設計（DES-V2-01、04、05、07）

V2 Engine.IO path /socket.io/chat-v2/、namespace /chat/v2、websocket transportのみ。V1 /socket.io/ と /chat は維持。独立Serverを同じHTTPサーバーに登録し、双方で他方のUpgradeを破棄しない設定（destroyUpgrade:false）とする。独立pathのHTTP/Upgrade処理と停止時の二重close回避は初期結合・Preview試験の必須ゲート。成立しなければ同一Engineの入口設計から再検討しV1を壊さない。Socket.IO既定の接続状態復元・自動イベント再送を使用しない。

TASK-01実装確認（2026年12月11日）：`src/apps/chat/chatService.ts` は実在し、`attachChat()` がV1 Server設定の所在。Engine.IO 6系はpathを前方一致するため、`destroyUpgrade:false` だけではV1がV2のUpgradeも処理する。`attachChatV2()` で登録済みリスナーを取得し、共有HTTPサーバー上でV1/V2のHTTP・Upgradeを一度だけ振り分ける。V2のEngine入口は生のpath完全一致、V2画面・資産はデコード・正規化してV2 Routerに送る。未知Upgradeは404、V2停止時は503で拒否する。

V2無効時はServerを生成しない。有効時も `serveClient:false` とし、同梱ESMバンドルを同じ `/socket.io/chat-v2/socket.io.esm.min.js` からV2 Routerの環境・Hostゲート内で配信する（外部CDN・V1クライアント配信への依存なし）。ブラウザの `chatV2Socket.js` がこれをimportする。Server組込みの資産配信はExpressゲートを迂回するため採用しない。終了時はV2の接続とEngineを閉じ、共有HTTPサーバーのcloseは既存V1の `io.close()` 一回に集約する。ChromeでESM import・CSP・接続をローカル確認済み。実DB回帰と保護Previewの結果は試験記録に記載。

保護Preview検証での補正：Vercelは `public/` をExpressより前にCDN配信するため、V2ブラウザ資産は `assets/chat/v2/` へ移す。公開URLは `/chat/v2/` のまま、すべてRouterから配信する。許可ホストは `VERCEL_URL` または `VERCEL_BRANCH_URL` のどちらかに一致し、かつ明示allowlistとHTTPS Originが一致するものに限定する。ブランチURLを明示許可しただけでは一意デプロイURLや他のPreviewを許可しない。保護の確認・実DB試験・最終結果は `04_test_results.md` に記録する。

| イベント（client→server） | payload | ACK data |
|---|---|---|
| chat:v2:join | {roomId,password,token} | {roomId,seatId,generation,endsAt,serverNow,messages,cursor} |
| chat:v2:resume | {roomId,token} | 同上（同じ席、世代更新） |
| chat:v2:history | {} | {messages,cursor,serverNow}（現接続のルームのみ） |
| chat:v2:send | {body} | {message}（保存成功時のみ） |
| chat:v2:leave | {} | {released:true} |
| chat:v2:messages（server→client） | {roomId,generation,messages,cursor,serverNow} | ACK不要 |
| chat:v2:ended（server→client） | {roomId,generation,reason} | ACK不要 |
| chat:v2:error（server→client） | {code,message} | ACK不要 |

message DTO = {id,seq,body,senderSlot,createdAt}。部屋IDや送信者はサーバー側接続状態から決定し、send等で余分なフィールドを拒否。ACKはHTTP同様のsuccess/data/error形式。未認可接続はjoin/resume以外不可。ACK時間上限は初期10秒。クライアントは接続中かつ会話許可中に限りvolatile emit等で送信し、切断時のSocket.IOバッファへ投稿を積まない。通信不明時ACKを再送しない。

### 6.1 入室・復帰

1. join: 入力と環境を検証し、room/送信元制限を確認。パスワード照合後、guard/roomをロックし現在時刻・制限を再確認。不一致なら失敗記録をコミットして拒否。正しければtoken_hashの既存席・5席を確認、空いている最小slotを割当。
2. resume: token_hashとroomIdの一致、開催中・未解放を確認。定員再判定やパスワード照合は不要。同じ席のgenerationを増加（後から許可した接続が有効）。
3. 同一接続でjoin重複/別ルームjoinはALREADY_JOINED。復帰は未認可接続のみ。joinの既存tokenは重複作成せずALREADY_JOINED、結果不明ならresumeへ。
4. roomロック中に最新20件と最大seq（0可）を同時取得しコミット。接続状態にroomId/seatId/generation/cursorを設定。ACKによる履歴送出も§6.2の最終認可を適用する。ACK前に同期を走らせない。ACK送出後から同期対象とし、それまでに保存された差分をseqで追跡。
5. Socket.IO roomはインスタンス内の管理用グループ（v2:room:<id>）。認可済み個別ソケットへの配信のみ。グループ一斉emitで旧接続に配信しない。

### 6.2 投稿・履歴・新着

```mermaid
sequenceDiagram
    participant A as 送信タブ
    participant S as 接続側Service
    participant D as Neon
    participant B as 別接続側Sync
    participant C as 受信タブ
    A->>S: send(body)
    S->>D: 認可・採番・保存
    D-->>S: COMMIT
    S-->>A: 保存済ACK
    B->>D: 認可・seq差分取得
    D-->>B: 保存済新着
    B-->>C: 認可済み新着（送信側も同方式）
```

各インスタンスは認可済み接続がある場合だけ2秒周期で同期し、同時実行しない。room単位に現在時刻・世代・有効席をまとめて取得し、接続ごとのカーソル以降をseq昇順で最大100件ずつ取得。全接続の最小カーソルを利用して取得をまとめ、各接続の対象範囲だけ送出。ページ残ありは次ページを続け、空なら次周期へ。大きなレスポンスはバイト上限以内に分割。cursorは送出済み連続seqまで進める。クライアントはIDで重複排除し、ACKのmessageも同じ表示処理に通すがACKだけではカーソルを進めない。順序は保存時刻＋ID。最新20件制限は入室・復帰・明示履歴再取得のみ。正常通信中の新着は件数で切り捨てない。

履歴/同期はroomロックでgenerationと期限を検証し、結果を送出する直前にも接続状態・DB認可を再確認。旧世代変更、終了、退出と送出認可を同じロック規則で直列化し、認可済みフレームのみ非同期待ちを挟まず送出キューに入れる（DBロックをネットワーク配送完了まで保持しない）。既に送出済みのフレームの回収は不能。クライアントは現在のroomId/generationと期限を照合し、遅延フレームを破棄。DB確認不能の場合は新着・履歴を送らず会話停止、接続を閉じて再認可する。通常の切断では席を変更しない。タブ閉鎖で資格を失った席も終了まで残り、接続者ゼロでも満席となり得る。これは仕様であり、自動解放しない。

履歴イベントは結果不明時等の明示再取得に使い、同期と接続単位で直列化してスナップショットに切り替え、カーソル更新後に差分を再開。履歴に投稿がないだけで未保存とは断定しない。

### 6.3 退出・終了

leaveは現在世代と席を照合しreleased_atを確定後、接続の認可を解除、グループから離脱。成功ACKで画面を消去。結果不明は資格保持して再確認、勝手に新規入室しない。復帰でSEAT_INVALIDが確定したら元資格を破棄（解放理由を推測しない）。ブラウザの戻る・閉じる・disconnect・サーバー停止では席解放を行わない。

同期が期限・管理終了・旧世代を発見したら配信停止、ended/error通知・接続解除。終了通知の到着には遅延があり得るが、新規認可・投稿・配信のDB判定に猶予を設けない。終了済みルームの履歴は一般利用者に返さない。世代失効時は同じ資格での無限奪い合いを防ぐため自動復帰停止し、旧画面を消去する。通常のネットワーク切断のみ指数バックオフ（1〜10秒、ジッター）で復帰を試行し、終了時刻または明示停止で終了。

## 7. 入力・認証・エラー（DES-V2-04、07、08）

| 項目 | サーバー検証 |
|---|---|
| name | string、trim後1〜50 Unicodeコードポイント、完全一致・大小区別、正規化なし |
| password | string、8〜64コードポイント、trimで空白のみ拒否、照合時は元文字列 |
| durationMinutes | JSON number、整数1〜60 |
| body | string、trim後1〜2000コードポイント、本文改行可 |
| roomId/token | 正のbigint範囲の10進文字列／正規base64url 32バイト |
| 共通 | 不正サロゲート・NUL拒否（PostgreSQL UTF-8 text不可）、未知キー/配列/型違い拒否。HTTP JSON・WS受信32KiB（JSONエスケープされた2000文字も収容）、圧縮なし |

外部入力はArray.from等でコードポイント計数、バイト数はUTF-8で測定。32KiBを超える入力はパーサ/トランスポートで拒否。パスワードはnode:cryptoの非同期scrypt（N=32768,r=8,p=3、maxmem=64MiB、salt=16バイト、鍵32バイト、形式/パラメータを保存）、timingSafeEqualで照合。KDFの並列数をインスタンス最大2に制限し、過負荷時は一時エラー。実測して必要ならより強い同等方式へ見直す。tokenはWeb Cryptoの暗号学的乱数、DBにはSHA-256ダイジェストのみ。tokenをURLやSocket queryに載せない。

送信元はローカルではsocket.remoteAddress、Vercelではプラットフォームによって上書き保証された接続元ヘッダー（x-vercel-forwarded-forを候補、実設定で信頼境界・偽装不可を検証）。未検証/欠落/不正値は単一のunknownに集約して制限を迂回させない。IPv4/IPv6を正規化し、共有秘密 CHAT_V2_SOURCE_KEY でHMAC-SHA256、IP平文を保存しない。送信元の任意ヘッダー指定を信用しない。

形式不正（未入力、空白のみ、7文字・65文字等）はINVALID_INPUTとし、パスワード照合を行わず不一致回数に含めない。形式が有効で照合不一致になった場合のみ記録する。

同一room/sourceに対し failed_at > DB現在時刻-60秒 の件数が5以上なら新規join拒否。roomロック内で照合結果を再判定し不一致を記録（5回目は不一致、6回目から制限）。成功で過去の失敗を消さない。事前検査は負荷低減用で最終判定が正本。期限経過した試行記録は必要時削除。既存席resumeは制限対象外。共有回線とunknownでは他利用者にも制限が及ぶ旨を案内。

| エラーコード | HTTP相当 | 案内・動作 |
|---|---:|---|
| CHAT_V2_DISABLED | 503 | 利用停止 |
| INVALID_INPUT / PAYLOAD_TOO_LARGE | 400 / 413 | 入力修正（WS上限超過は切断可） |
| ORIGIN_DENIED / NOT_JOINED | 403 | 接続拒否・未入室 |
| ROOM_NOT_FOUND / ROOM_ENDED | 404 / 410 | 選択不可・終了 |
| ROOM_LIMIT / ROOM_NAME_EXISTS / ROOM_FULL | 409 | 上限・同名・満席 |
| PASSWORD_MISMATCH / RATE_LIMITED | 403 / 429 | パスワード不一致・待機 |
| ALREADY_JOINED / SEAT_INVALID / STALE_CONNECTION | 409 / 403 / 409 | 重複・資格無効・旧接続停止 |
| DB_UNAVAILABLE / BUSY | 503 | 障害・一時混雑、再確認 |
| RESULT_UNKNOWN | 503（ACK欠落時は画面内部状態） | 結果不明、再取得、自動再送禁止 |
| INTERNAL_ERROR / NOT_FOUND | 500 / 404 | 一般化された案内 |

認可不能・DB障害は空一覧/満席/パスワード不一致に置換しない。SQL値はパラメータ化、EJSはエスケープ出力、JSはtextContent（innerHTML禁止）。CSPを既存と干渉しないV2範囲で設定。秘密・Cookie・本文・SQL詳細のログ出力禁止。診断ログは時刻、操作名、エラーコード、匿名インスタンスID、処理時間のみ。資格の複製対策は同一token単位の世代制御であり、盗まれた資格から本人を識別する機能ではない。

## 8. 管理・運用・公開（DES-V2-06、08、09）

| 設定 | 型・用途 |
|---|---|
| CHAT_V2_ENABLED | Config、明示trueのみ |
| CHAT_V2_ALLOWED_ORIGINS | Config、完全一致のHTTP Origin列（本番不可） |
| CHAT_V2_ALLOWED_PREVIEW_HOSTS | Config、許可済みPreviewの正確なhost列 |
| CHAT_V2_DATABASE_URL | Secret、隔離DB接続文字列 |
| CHAT_V2_SOURCE_KEY | Secret、全インスタンス共通の32バイト以上ランダム秘密 |

Production（VERCEL_ENV=production または NODE_ENV=productionの非Vercel起動は許可しない）と未判別Vercel環境はフラグに関わらず停止。VercelではVERCEL_ENV=preview・明示許可host・明示Origin・Vercel Authenticationの保護確認済みデプロイに限定。保護の実状態はアプリ内のOriginだけで証明できないため、管理者がDeployment Protectionを確認し、未認証ブラウザからの拒否を試験するまで有効化しない。保護解除時はV2フラグを停止して再デプロイ。ローカルは非Vercel、開発/試験モード、loopback bind、明示許可localhostのみ。V2ゲート不成立ならDBを初期化しない。Preview/Production間で秘密を共有しない。HTTPS/WSSを使用。

管理手段はローカル端末のみの非公開CLI。専用の検証DB管理資格を使用し、終了は対象roomIdを指定してServiceの終了トランザクションを呼ぶ。削除は終了済みroomIdを明示し、DB名と対象を表示・確認後に同一トランザクションでattempts→messages→seats→roomsを削除。開催中は拒否。管理CLIをHTTP/Socketに登録しない。検証期間終了時に管理者が手動削除。DB接続先が許可DBと一致するか確認し、管理用資格はVercelへ設定しない。

実装では管理接続を `CHAT_V2_ADMIN_DATABASE_URL`、照合した直接接続ホストを `CHAT_V2_ADMIN_DB_HOST` で指定する。一覧・作成時または同期が期限を検知したときに、guard→room→seatの順で残席を整理する。同期による配信可否の判定はroomロックで完結し、期限整理用のguardはそのトランザクション終了後に取得する。

V2専用遅延pg Pool（初期max=1、接続タイムアウト3秒、idle 10秒、TLS証明書検証を有効化し実接続で確認）。V1 Pool max2は維持。DBロックやKDFの待ち時間を計測し、接続数を増やす前に使用量を評価。Hobby・Fluid Compute Enabled・300秒の実設定を基準とする。WebSocket切断は予期される動作として扱い、300秒以上の会話を再接続で継続する。常時接続の上限・無料枠・リージョン間遅延は未実測。インスタンスIDを起動時ランダム生成し、検証ログだけで別インスタンスを識別。

初期同期2秒、一覧2秒、最大25席。25接続分を個別に毎回照会せずroom単位でまとめる。デプロイ単位の実行時間・CPU/メモリ・DB接続数・クエリ数・転送量を観測し、無料枠超過予測時は停止して設計見直し。接続がなくなったインスタンスでは同期タイマー停止。初期設定値は性能試験で調整し、期限判定は変更しない。

## 9. 要件・設計対応表

REQ-CHAT-V2- の末尾番号とDES-V2-の末尾番号を示す。受入条件は要件定義書Ver.1.2を変更せず適用する。

| REQ | DES | 設計箇所・主な確認 |
|---|---|---|
| 001 | 02,05 | §3–5 開催中一覧 |
| 002 | 02,03 | §4–5 作成のみ |
| 003 | 04,07 | §7 入力境界 |
| 004 | 06,07 | §4,7 整数1〜60 |
| 005 | 03 | §4 guard・5部屋 |
| 006 | 03 | §4 同時作成 |
| 007 | 06 | §4,6 期限終了 |
| 008 | 06,08 | §8 管理CLI |
| 009 | 03,06 | §4 論理枠再利用 |
| 010 | 03,04 | §6.1 正常入室 |
| 011 | 04,07 | §6.1,7 不一致・境界 |
| 012 | 04,08 | §7 秘密保護 |
| 013 | 04,07 | §6 認可 |
| 014 | 03 | §4,6 5席 |
| 015 | 03 | §4 同時入室 |
| 016 | 03,04 | §3,6 資格一意 |
| 017 | 04,07 | §6.3 明示退出 |
| 018 | 02,05 | §4.3 最新20 |
| 019 | 03,04 | §6.2 保存先 |
| 020 | 05 | §6.2 配信分離 |
| 021 | 05 | §6.1–2 スナップショット・seq |
| 022 | 04,07 | §6.3 移動・遅延破棄 |
| 023 | 07 | §7 投稿境界 |
| 024 | 07 | §3,6 結果不明 |
| 025 | 07 | §3,6 切断投稿停止 |
| 026 | 02,04 | §4,6 席保持 |
| 027 | 04 | §6.1 同じ席復帰 |
| 028 | 05 | §6.1–2 最新履歴 |
| 029 | 04 | §6.1 無効資格 |
| 030 | 06,07 | §4,6.3 終了制御 |
| 031 | 03,06 | §4.2 期限競合 |
| 032 | 02,03,09 | §4,10 複数インスタンス競合 |
| 033 | 05,09 | §6,10 複数インスタンス新着 |
| 034 | 04,06,09 | §6,10 復帰・終了 |
| 035 | 01,08,09 | §5,6,8,10 Preview・本番停止 |
| 036 | 01,08 | §2,5,6 V1分離 |
| 037 | 01,09 | §2,10 既存回帰 |
| 038 | 01,07 | §2–2.2 サーバー・ブラウザ責務分割、分割理由、参照図、4処理経路 |
| 039 | 07,08 | §4,6,7 DB障害 |
| 040 | 03,07 | §4,7 同名競合 |
| 041 | 03,04 | §7 共有試行制限 |
| 042 | 04,05 | §6 世代・配信認可 |
| 043 | 06,08 | §8 終了データ削除 |
| 044 | 05,06,09 | §3,6,8,10 5秒目標 |
| 045 | 08,09 | §8,10 公開・費用 |

## 10. 実装手順書への引継ぎ・検証ゲート

| 順番 | 検証観点 | 合格条件 |
|---|---|---|
| 1 | 基準動作・隔離DB・通信入口 | V1とV2の独立path、両方ON/OFF組合せ、Origin拒否、停止時DB不要、V1回帰 |
| 2 | DB制約・Service | 入力境界、同名/4→5部屋/4→5席競合、試行制限、終了時刻前後、管理終了 |
| 3 | 画面・Socket | 履歴20、重複なし、別部屋非混入、切断/再読み込み/複製/退出結果不明、5席のタブ閉鎖後も満席 |
| 4 | ローカル2プロセス | 同一DB・異なるIDで競合、新着、別インスタンス復帰、終了、旧接続拒否 |
| 5 | 保護Preview | 認証済101、未認証拒否、300秒経過・再接続、V2一連操作、Production・未許可Preview拒否 |
| 6 | 性能・費用・障害 | 作成/終了一覧・新着・終了案内の時間を複数回計測（5秒以内目標、超過記録）、25席・KDF負荷・使用量、DB障害と回復 |
| 7 | 回帰・提出 | npm run build、TOP/TODO/AI V1/V2/DB確認・サンプル/404、チャットV1、全45REQ試験記録 |

特にVercelで別インスタンスに割り当たった証拠がなければ032〜034のクラウド試験を成功扱いにしない。V1のPR #11はV2の成功証拠ではない。初版の設計判断は実装時の検証対象であり、要件の変更や有料サービス導入を黙って行わない。厳密な物理コミット時刻・送出済みネットワークフレームの回収は保証範囲外で、DB認可成立点とクライアント停止の試験を設ける。次工程は実装手順書（実装計画書と同義、docs/chat_v2/03_implementation_plan.md）を作成する。

## 11. 参照

- 要件定義書 Ver.1.2（docs/chat_v2/01_requirements.md）
- [PR #11](https://github.com/hyosetsu/Ai-drive-Project2026/pull/11)
- [Socket.IO Server options](https://socket.io/docs/v4/server-options/)
- [Vercel Functions limits](https://vercel.com/docs/functions/limitations)
- [PostgreSQL 18 Explicit Locking](https://www.postgresql.org/docs/18/explicit-locking.html)

## 12. 改訂履歴

| 版 | 日付 | 内容 |
|---|---|---|
| 1.0 | 2026年12月11日 | 初版 |
| 1.1 | 2026年12月11日 | WISH-009/REQ-038のブラウザJS分割・理由・参照・4処理経路、席保持の注意、形式不正の試行回数、次工程名称を明確化 |
