# リアルタイムチャット機能 実装計画書

| 項目 | 内容 |
|---|---|
| 文書 | docs/chat/04_implementation.md |
| 版 | Ver.1.2（確定・軽量版） |
| 更新日 | 2026-12-09 |
| 前工程 | 02_requirements.md Ver.1.2、03_design.md Ver.1.2、授業資料 chat_v1.txt |
| 次工程 | 05_test_spec.md、06_test_results.md |
| リポジトリ | hyosetsu/Ai-drive-Project2026 |
| 作業環境 | Windows PowerShell、Node.js／npm、Git、Neon検証用DB、ブラウザ |

本書は学生が既存アプリを段階的に改修するための手順であり、実装の完了・動作確認の合格を記録するものではない。コードブロックは工程ごとの最小例・抜粋であり、そのまま全量を置き換える完成コードではない。例中の新規ヘルパー、検証スクリプト名等は新設予定の例である。ブランチ名はfeature/chat-appに確定。

## 1. 作業前の前提

### 1.1 既存情報の確認結果

2026-12-09、PR #9がmainにマージ済みと確認（日本時間8:09、merge SHA f2a110630d15d1ae410d06835c39c40a3955808c）。**最新mainからfeature/chat-appを新規作成する方針を確定。** 起動ファイルindex.ts、app.listen、local.ts未存在、DATABASE_URLとPool max:2を再確認済み。実装開始時に最新main・作業ツリーを再確認する。

| 既存情報 | 調査結果／対応 |
|---|---|
| package.json | dev: `tsx watch ./index.ts`、build: `tsc`、start: `node ./dist/index.js`。socket.io未追加。Express・EJS・pg・dotenv等は既存。 |
| tsconfig.json | ES2022、commonjs、strict、outDir ./dist、include: index.ts。新規モジュールは起動点からimportし、build対象に入ることを確認。 |
| 起動箇所 | index.ts の app.listen(port)。既存ポート3000。local.tsはルート直下に未確認。 |
| ルーター | AI V2→AI V1の順に登録し、停止ゲートより先に本文を解析しない。TODOは /todo と /api/v1/todos。 |
| TODO構成 | src/apps/todo/todoRouter.ts・todoController.ts・todoModel.ts。モデルは共通Poolを使いパラメータ化SQLを実行。独立したtodoService.tsは未確認。 |
| DB | db.ts が dotenv/config と `pg.Pool` を使用、connectionStringは `process.env.DATABASE_URL`、確認したmaxは2。V2統合済みmainの必要時読込を維持。 |
| SSL | 現行db.tsにはsslmodeを加工するURLオブジェクトがあるが、Poolへ実際に渡す値は元のDATABASE_URL。加工が有効とは断定せず、検証用の接続設定とTLSを確認する。秘密値は表示しない。 |
| エラー | TODO・AI V1・V2に個別の404／最終エラー処理。index.tsの全体独自ハンドラーは未確認。一般404・既存API形式を変えない。 |
| SQL番号 | 商品010、TODO020、AI V1 030、AI V2 040。チャットは050に確定。 |

調査済みの主なファイルツリー（全ファイル一覧ではない）：

```text
Ai-drive-Project2026/
├── package.json
├── tsconfig.json
├── index.ts
├── db.ts
├── src/apps/todo/{todoRouter.ts,todoController.ts,todoModel.ts}
├── src/apps/ai/...
├── views/todo/index.ejs
├── public/todo/todo.js
├── public/ai/...
├── sql/010_setup_sample_products.sql
├── sql/todo/020_create_todo_tasks.sql
├── sql/ai/030_create_ai_qa_logs.sql
└── sql/ai/v2/040_create_ai_v2_tables.sql  # V2統合済みmain
```

### 1.2 確定仕様と作業制限

2026-12-09にレビュー反映済み推奨＋軽量版を依頼者承認。旧OPEN-CHAT-001〜011は確定済み。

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

- DATABASE_URLを既存db.ts経由で再利用。DATABASE_URL_POOLEDとREDIS_URLは不採用。秘密値・.envをコード・ログ・AI添付・Gitに含めない。本番・他課題DBは使用しない。
- CHAT_ENABLED=trueを明示したローカルだけで有効。CHAT_ALLOWED_ORIGINSとPORTを新設する。既存AI用の許可設定は変更しない。
- C/Dでは単一台の基本機能を完成、Eでバッチack・再配信と2台同期を完成する。定員・入室認可・保存後配信・履歴20件・XSS対策は最初から維持する。Vercel等への配置は今回対象外。

### 1.3 工程一覧

REQ/DESの番号はそれぞれ REQ-CHAT- / DES-CHAT- の3桁末尾を示す。工程内での部分実装と、全体の最終受入を区別する。

| TASK ID | 工程 | 主な成果物 | 次へ進む条件 |
|---|---|---|---|
| TASK-CHAT-01 | A：現状確認・ブランチ・接続 | 起動、Router、EJS、Socket接続 | 既存動作・接続ログ・停止制御 |
| TASK-CHAT-02 | B：DBとModel | SQL050、投稿／履歴Model、DB試験 | 検証DBだけに適用、保存と20件取得 |
| TASK-CHAT-03 | C：投稿・配信・2タブ | Service、フォーム、検証と保存後配信 | 2クライアントで同一投稿を確認 |
| TASK-CHAT-04 | D：定員・復旧・例外 | 厳密な席管理、再入室、履歴・異常処理 | 6人目拒否、切断・異常・再接続試験 |
| TASK-CHAT-05 | E：複数台・回帰 | DB同期、共有席、2台試験、試験記録 | 全台5席、差分整合、回帰確認 |

Cで無認可の投稿・履歴が一時的にも公開されないよう、Bで共有席のModel基盤、Cで基本的な入室・席確認を先に実装する。Dはその仕組みの期限・解放・異常競合を完成させ、Eで複数台に適用して実測する。配信も最初からroom_seq差分を利用し、Eで単なる無条件broadcastから作り直すことを避ける。

## 2. TASK-CHAT-01｜A：既存動作・ブランチ・Socket.IO接続

### 目的・対応

- 既存コードの変更前の状態を記録し、学習用ブランチを準備。既存Expressにチャットの入口と同じHTTPサーバー上のSocket.IOを追加する。
- 対応REQ：REQ-CHAT-001、006、010、020、023、024、027、028、029。
- 対応DES：DES-CHAT-001〜006、009、028〜031、033、034。

### 変更ファイル

| ファイル | 区分・内容 |
|---|---|
| package.json、package-lock.json | 変更。socket.io追加。既存scripts維持。 |
| index.ts | 変更。明示的チャットルート、HTTPサーバー統合、起動1回。 |
| src/apps/chat/chatRouter.ts、chatController.ts | 新規。画面・状態API・専用404。 |
| src/apps/chat/chatService.ts | 新規。最初は名前空間接続と安全な接続ログだけ。 |
| views/chat/index.ejs | 新規。停止／接続待ち画面。 |
| public/chat/chat.js | 新規。クライアント接続。 |
| .env（手元のみ） | 検証用の既存接続＋チャット設定。Git対象外。 |

### A-1. 既存動作・ブランチを確認する

実行場所：PowerShell、Ai-drive-Project2026のルート（package.jsonがある場所）。

```powershell
git status --short
git branch --show-current
git rev-parse HEAD
git fetch origin
git branch -r
git ls-files -- package.json package-lock.json index.ts local.ts db.ts tsconfig.json src/apps views public sql
npm run
node --version
npm --version
git check-ignore .env
```

- 作業ツリーに未コミット変更があれば他人／自分の既存変更を退避・削除せず扱いを確認する。リモートが対象リポジトリであることを手元で確認する（git remote get-url origin）。URLに秘密情報が含まれる場合は表示・証跡添付を避ける。
- `git ls-files` で実在パス・SQL番号を再確認。V2統合済みmainを起点にする。V2ブランチ自体を直接改修しない。
- 下記は確定済みorigin/mainから新規作成する手順。同名ブランチ・未コミット変更があれば上書きせず確認する。

```powershell
git switch -c feature/chat-app origin/main
git branch --show-current
git rev-parse HEAD
```

- package-lock.jsonが存在する場合は `npm ci`。存在しなければ依存解決方法を確認して `npm install`。既存にないscripts名（test、migrateなど）は仮定しない。
- `db.ts` と関連するimportを確認する。秘密を表示せず設定有無だけを確認する例：

```powershell
node -r dotenv/config -e "console.log('DATABASE_URL set:', Boolean(process.env.DATABASE_URL))"
```

この出力だけでは検証用DBであることを保証しない。Neonコンソールでプロジェクト・ブランチ・DBを照合し、手元の接続設定を確認する。

```powershell
npm ci # package-lock.json がある場合
npm run build
npm run dev
```

別のPowerShellで変更前に実測：

```powershell
curl.exe -i http://localhost:3000/
curl.exe -i http://localhost:3000/todo
curl.exe -i http://localhost:3000/api/db-check
curl.exe -i http://localhost:3000/api/v1/todos
curl.exe -i http://localhost:3000/ai
curl.exe -i http://localhost:3000/api/ai/history
curl.exe -i http://localhost:3000/__chat_regression_not_found__
curl.exe -i http://localhost:3000/api/v1/todos/__unknown__
```

V2統合済みmainの回帰も追加：

```powershell
curl.exe -i http://localhost:3000/ai/v2/
curl.exe -i http://localhost:3000/api/ai/v2/conversations
```

各画面、既存API、404のステータス・Content-Type・応答分類を記録。TODOのCRUDとDBサンプルは検証DBの専用試験データで確認する。AIは既存停止条件なら503等の所定応答を確認し、試験のためにAI利用許可や本番設定を有効化しない。404をV2停止成功としない。devをCtrl+Cで停止した後、同じルートで npm run build → npm start を実行し、build済みの起動でもTOP・既存ルートが動くことを確認して停止する。

### A-2. socket.ioを追加

既存サーバーをCtrl+Cで停止してから、リポジトリルートで実行。

```powershell
npm install socket.io@4
npm ls socket.io
git diff -- package.json package-lock.json
```

socket.ioの実際のバージョンを記録する。設計ではサーバーから配信される同梱クライアントを使うので、別途socket.io-clientを本体に追加する必要はない。テスト用クライアントをNodeから利用する場合に限り、同系列のsocket.io-clientをdevDependencyとして追加するか確認する。Redis案ではないためredis関連パッケージは不要。

### A-3. 画面・HTTPサーバー・接続ログを追加

処理順：

1. 既存AI API・停止ゲート、AI画面の登録順を維持する。
2. 既存EJS設定後、/chat の明示ルートを静的ディレクトリ処理より先に登録。/api/chat/status とチャットAPI専用404も登録。既存のexpress.urlencoded、express.static、TODO、TOP、DBサンプルの動作は変えない。
3. 既存app.listenをHTTPサーバーのlistenに**置き換える**。app.listenとhttpServer.listenを併用しない。Socket.IOも別ポートでlistenしない。
4. `/chat` 名前空間だけに接続ログを登録。接続ログはinstance識別・接続発生のみ。投稿、IDの秘密トークン、接続文字列をログに出さない。
5. 未設定のCHAT_ENABLEDは停止。DBをimport時点で読み込まず、無効時にV2停止機能を維持する。

index.tsの最小接続例（既存app・Router登録を残す。ローカル用。既存port宣言とapp.listen行を置換する抜粋）：

```ts
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { Server } from 'socket.io';
// 既存 Express app の生成・Router 登録を維持

const port = Number(process.env.PORT ?? '3000');
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error('Invalid PORT');
}
const enabled = process.env.CHAT_ENABLED === 'true';
const localOrigins = [
  'http://localhost:' + port,
  'http://127.0.0.1:' + port,
];
const origins = new Set(
  (process.env.CHAT_ALLOWED_ORIGINS ?? localOrigins.join(','))
    .split(',').map(v => v.trim()).filter(Boolean)
);

const httpServer = createServer(app);
const io = new Server(httpServer, {
  transports: ['websocket'],
  maxHttpBufferSize: 16 * 1024,
  allowRequest: (req, done) =>
    done(null, enabled && origins.has(req.headers.origin ?? '')),
});
const instanceId = randomUUID();
const chat = io.of('/chat');
chat.use((socket, next) => {
  if (!enabled || !origins.has(socket.handshake.headers.origin ?? '')) {
    return next(new Error('CHAT_DISABLED_OR_FORBIDDEN'));
  }
  next();
});
chat.on('connection', () => {
  console.log('chat connected', { instanceId });
  // 工程Cで Service に入室・送信処理を登録する。
});

// app.listen(...) の代わりに、ここだけで待ち受ける
httpServer.listen(port, '127.0.0.1', () => {
  console.log('Server started on local port', port);
});
```

上記はAのローカル例。既存dotenv/config読込、既存起動点、既存ルートを残す。Preview/Productionのlistenやbindは同じ例をそのまま適用せず配置先の契約を確認する。Origin照合は既存の配置先認証を代替しない。無効時はDBや同期タイマーを開始しない。

Router・Controllerの処理イメージ：

```ts
// chatController.ts の画面処理（req/res の型は Express からimport）
export function showChat(_req: Request, res: Response): void {
  res.set('Cache-Control', 'no-store');
  res.render('chat/index', {
    enabled: process.env.CHAT_ENABLED === 'true',
    pageTitle: 'チャット',
  });
}
```

RouterからGET /chatを上記へ接続し、GET /api/chat/statusは有効時200 JSON、無効時503 CHAT_DISABLED。状態確認APIに会話・席情報を返さない。要求本文は受理せず、不正な本文付与は400／上限超過413。チャットAPIの未知パスはJSON 404。全体の未定義URLは従来の404に任せる。HTTPエラーはチャット範囲に限定した4引数ハンドラーで処理し、他機能のエラーはnext(err)へ。

```ejs
<h1><%= pageTitle %></h1>
<p id="chat-status"><%= enabled ? '接続待ち' : '現在利用できません' %></p>
<% if (enabled) { %>
  <script defer src="/socket.io/socket.io.js"></script>
  <script defer src="/chat/chat.js"></script>
<% } %>
```

```js
// public/chat/chat.js（Aの接続確認用）
const socket = io('/chat', {
  path: '/socket.io/',
  transports: ['websocket'],
  autoConnect: false,
  timeout: 10000,
  reconnectionAttempts: 5,
});
const status = document.querySelector('#chat-status');
socket.on('connect', () => { status.textContent = '接続済み・未入室'; });
socket.on('connect_error', () => { status.textContent = '接続できません'; });
socket.on('disconnect', () => { status.textContent = '切断しました'; });
socket.connect();
```

**Aでは接続成功＝入室成功ではない。** 履歴や投稿の処理はまだ提供しない。

### A-4. 確認操作・期待結果

PowerShell、ルート：

```powershell
$env:CHAT_ENABLED = 'true'
$env:PORT = '3000'
npm run build
node --check public/chat/chat.js
npm run dev
```

| 確認操作 | 期待結果 |
|---|---|
| /chatを開く | EJS画面200、接続済み・未入室。DevToolsにJSの404なし。 |
| NetworkのWSを確認 | /socket.io/?EIO=4&transport=websocketで101、namespace /chat接続。サーバーに接続ログ1回。 |
| /api/chat/status | 200、enabled:true、no-store。 |
| /api/chat/history、未知API | 404 JSON、履歴なし。 |
| CHAT_ENABLED=falseで再起動 | 画面停止案内、status 503、Socket接続拒否、チャットDB・同期処理なし。 |
| 既存ルート・起動 | A-1の確認結果と同等。二重listenなし。 |

### A-5. つまずいた時の切り分け・完了条件

| 症状 | 調べる点 |
|---|---|
| EADDRINUSE | `Get-NetTCPConnection -LocalPort 3000 -State Listen` でPID確認。自分の既存devサーバーをCtrl+Cで止める。別のプロセスを無断終了しない。index.tsに二重listenがないか。 |
| /chat 404・リダイレクト | Router登録、EJS views設定、静的ディレクトリより前の明示ルート、パス二重付与を確認。 |
| Socket 404・接続失敗 | 同じHTTPサーバー、pathとnamespaceの区別、Origin、CHAT_ENABLED、JS読込順。 |
| build失敗 | npm ls、tsconfig、importパス、TSの型。既存ビルドの失敗と今回差分を区別。 |
| DB未設定で起動停止 | V2統合済みmainの遅延読込を維持したか。未設定のチャット機能がPoolを初期化していないか。 |

次へ：対象ブランチ・コミット、変更前回帰、socket.ioバージョン、画面・101・停止時の証跡を記録。未解決の既存異常は切り分けて、合格としない。

## 3. TASK-CHAT-02｜B：検証用NeonへのSQL適用・Model

### 目的・対応

- 共有席と履歴のDB基盤を準備し、Modelで安全な保存と最新20件取得を確認する。外部からのチャットAPIはまだ提供しない。
- 対応REQ：REQ-CHAT-004、009、011、013、015、016、018、019、021、022、024、026、027、029。
- 対応DES：DES-CHAT-003、010〜015、022〜023、027、029、033。

### 変更ファイル

| ファイル | 内容 |
|---|---|
| sql/chat/050_create_chat_messages.sql（新規） | chat_rooms／chat_messages／chat_seats、制約・索引・general初期行 |
| src/apps/chat/chatModel.ts（新規） | DB遅延取得、トランザクション、席確保／検証、保存・履歴取得 |
| src/apps/chat/chatTypes.ts、chatValidation.ts（新規候補） | Message型、入出力の共通制約 |
| tests/chat/model.check.ts（新規候補） | 隔離DBのModel試験スクリプト。存在する既存scriptではない。 |
| db.ts | 原則変更なし。既存のPool・DATABASE_URLを使用。 |

### B-1. Neon隔離DBを準備・確認

操作場所：NeonダッシュボードとSQL Editor。既存の本番ブランチや他課題DBではなく、チャット専用の検証ブランチ／DBを明示的に確定。既存回帰に必要な既存テーブルが備わっていることを確認する。必要な接続設定は手元だけに入れる。

SQL Editorで対象ブランチとDBを確認してから、読み取りのみの次のSQLを実行：

```sql
SELECT current_database(), current_schema();
SELECT table_name FROM information_schema.tables
WHERE table_schema = 'public'
ORDER BY table_name;
```

DB名だけで隔離環境を断定せず、Neon画面でブランチも照合。既存でchat_*表があれば定義を調べ、CREATEの再実行やDROPは行わない。SQL番号はPowerShellで `git ls-files -- 'sql/*' 'sql/**/*'` を実行して再確認。

### B-2. SQL050を作成・適用

次は設計に沿ったDDLの最小例。名前／コメント上限は確定済み。DBのtrim制約は補助であり、Unicode検証はサーバーで行う。

```sql
BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '10s';

CREATE TABLE public.chat_rooms (
  room_id text PRIMARY KEY,
  last_message_seq bigint NOT NULL DEFAULT 0 CHECK (last_message_seq >= 0)
);
CREATE TABLE public.chat_messages (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  room_id text NOT NULL REFERENCES public.chat_rooms(room_id) ON DELETE RESTRICT,
  room_seq bigint NOT NULL CHECK (room_seq > 0),
  user_name text NOT NULL CHECK (
    char_length(user_name) BETWEEN 1 AND 30
    AND btrim(user_name) = user_name AND btrim(user_name) <> ''
  ),
  comment text NOT NULL CHECK (
    char_length(comment) BETWEEN 1 AND 1000
    AND btrim(comment) = comment AND btrim(comment) <> ''
  ),
  created_at timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (room_id, room_seq)
);
CREATE INDEX idx_chat_messages_history
  ON public.chat_messages (room_id, created_at DESC, id DESC);

CREATE TABLE public.chat_seats (
  room_id text NOT NULL REFERENCES public.chat_rooms(room_id) ON DELETE RESTRICT,
  seat_no smallint NOT NULL CHECK (seat_no BETWEEN 1 AND 5),
  owner_token uuid NOT NULL UNIQUE,
  instance_id uuid NOT NULL,
  socket_id text NOT NULL,
  acquired_at timestamptz(3) NOT NULL,
  expires_at timestamptz(3) NOT NULL CHECK (expires_at > acquired_at),
  PRIMARY KEY (room_id, seat_no),
  UNIQUE (instance_id, socket_id)
);
CREATE INDEX idx_chat_seats_expiry
  ON public.chat_seats (room_id, expires_at);

INSERT INTO public.chat_rooms (room_id) VALUES ('general');
COMMIT;
```

SQLファイルの内容を確認済みNeon SQL Editorで一度だけ適用。起動時の自動DDLは行わない。テーブルの競合・途中失敗時はロールバック後に原因を確認し、DROP・TRUNCATEで辻褄を合わせない。

適用後に検証する読み取り例：

```sql
SELECT table_name, column_name, data_type, is_nullable
FROM information_schema.columns
WHERE table_schema='public'
AND table_name IN ('chat_rooms','chat_messages','chat_seats')
ORDER BY table_name, ordinal_position;

SELECT tablename, indexname FROM pg_indexes
WHERE schemaname='public' AND tablename IN ('chat_rooms','chat_messages','chat_seats');

SELECT room_id, last_message_seq FROM public.chat_rooms;
```

期待：3表、general 1行・カウンター0、設計の主外部キー・UNIQUE・CHECK・索引。pg_constraint等で制約も確認する。既存のproducts、todo_tasks、AIテーブルに変更がないことを確認。

### B-3. Modelを実装

TODOのModelに倣い、SQL値はパラメーターにする。チャットはV2停止時のDB未読込を維持するためimport時にPoolを初期化しない。

```ts
// chatModel.ts
const getPool = () => (require('../../../db') as typeof import('../../../db')).pool;
```

型：
- Message: id、roomId、seq、userName、comment、createdAt（全てstring）。
- 席の内部型: roomId、seatNo、ownerToken、instanceId、socketId。クライアントにownerTokenを返さない。
- DB bigintは文字列で受ける。表示比較はBigIntを使用し、JSONにBigIntそのものを載せない。

実装するModel操作：

| 操作名（新設例） | 処理 |
|---|---|
| withRoomTx | 同じPool clientでBEGIN、ロック／SQL期限設定、chat_rooms行をFOR UPDATE、処理、COMMIT／ROLLBACK、release。 |
| acquireSeat | ロック後、期限切れ行を回収、重複所有席確認、空きseat_no 1〜5確保。 |
| assertSeat | roomId・seatNo・ownerToken・instanceId・socketId一致かつDB時刻で未失効を確認。 |
| saveMessage | withRoomTx内でassertSeat、seqを1加算、INSERT、COMMIT確定後にMessageを返す。 |
| getInitialHistory | withRoomTx内でassertSeat、last_message_seqと最新20件を同じスナップショットから取得。 |
| getMessagesAfter | 有効席確認後にroom_seq > cursorを昇順で最大20件取得（Eで同期を完成）。 |
| renewSeats / releaseSeat | 一括認可TX内で対象の有効席を一括更新／所有者一致で削除（Dで異常処理完成）。 |

投稿保存に必要なSQLの抜粋。**以下の3操作は必ず同一トランザクション、同一clientで実行し、実行順を守る。**

```ts
// saveMessageのwithRoomTx内。clientは取得済み、seatは検証済み内部型。
// 1. room行はwithRoomTxで既にFOR UPDATE済み
await assertSeat(client, seat); // 所有情報と期限を再検証する新規ヘルパー

// 2. seq割当
const counter = await client.query<{ last_message_seq: string }>(
  'UPDATE public.chat_rooms SET last_message_seq = last_message_seq + 1 ' +
  'WHERE room_id = $1 RETURNING last_message_seq::text',
  [seat.roomId]
);
const seq = counter.rows[0].last_message_seq;

// 3. 保存（戻り値はCOMMIT成功後にだけServiceへ渡す）
const inserted = await client.query(
  `INSERT INTO public.chat_messages
    (room_id, room_seq, user_name, comment, created_at)
   VALUES ($1, $2, $3, $4, clock_timestamp())
   RETURNING id::text AS id, room_id AS "roomId",
     room_seq::text AS seq, user_name AS "userName",
     comment, created_at AS "createdAt"`,
  [seat.roomId, seq, userName, comment]
);
// createdAt は Date → UTC ISO 8601文字列へ変換
```

最新20件取得の抜粋（ロック・有効席確認・watermark取得と同一トランザクション）：

```ts
const result = await client.query(
  `SELECT id::text AS id, room_id AS "roomId", room_seq::text AS seq,
          user_name AS "userName", comment, created_at AS "createdAt"
   FROM public.chat_messages
   WHERE room_id = $1
   ORDER BY chat_messages.created_at DESC, chat_messages.id DESC
   LIMIT 20`,
  [seat.roomId]
);
// SQLで数値id順を明示した結果を反転して表示用にする
const messages = result.rows.reverse().map(toMessage);
```

注意：SELECTでid::text AS idを返す場合はORDER BYが文字列別名を参照しないよう、上記のようにテーブル側の数値idを明示する。toMessageは新設の変換関数。watermarkはchat_rooms.last_message_seq::text。

トランザクション方針：通常DB取得2秒・ロック2秒・SQL3秒・TX全体8秒。初回join／前回成功から5分以上／障害復旧後は、席確保前に単一実行の読取ウォームアップ（取得＋SELECT 1、合計10秒）を行う。失敗時はROOM_UNAVAILABLE、DB席操作を始めない。join ackは25秒。無効時・アイドル時はウォームアップしない。BEGINからCOMMITまで同じclient（pool.queryの連続呼出しは不可）。失敗時ROLLBACK、finallyのrelease。COMMIT応答を失った場合は結果不明と分類し自動再INSERTしない。取得タイムアウト後に遅れて取得したclientのリークを防ぐ。DB内のロック中にSocket ackやタイマーを待たない。

### B-4. Modelテスト・期待結果

実行場所：ルート、検証DB指定済みPowerShell。Aの起動サーバーを停止する。`tests/chat/model.check.ts` はfixtureの作成・試験・後始末を行う。Neonで検証ブランチと対象DBを照合し、そのセッションの `DATABASE_URL` に検証用接続文字列、`CHAT_TEST_HOST` に照合済みのホスト名、`CHAT_TEST_DATABASE` にDB名を設定する。試験は `chat_development` または `chat_test`（接尾辞付きも可）で、チャットの投稿・席が空かつ `general` のカウンターが0の場合に実行できる。

```powershell
npm run build
npx tsx tests/chat/model.check.ts
```

試験スクリプトでは専用検証DBを照合してから実行する。試験用内部Socket識別・所有tokenで正規の席確保を行い、Model経由で投稿する。参加認可を迂回する公開APIや恒久的なテスト用バックドアを作らない。fixtureは専用DB内で一意の印を付け、他データと混同しない。削除が必要なら作成したfixtureだけを識別し、検証DBで明示的に片付ける。seqカウンターと投稿の連続性を壊す削除を稼働中には行わず、専用試験DB／ブランチを分ける。

| 確認 | 期待結果 |
|---|---|
| 0件から取得 | messages=[]、初期watermark=0。 |
| 正常1件保存 | id・seq・作成日時がDBで生成され、確定した1行だけ増える。 |
| 25件以上保存 | 最新20件だけを古い順で取得。DBの保存件数は減らない。 |
| 同日時 / 2桁ID | 数値idでタイブレーク。9、10、11の順序を文字列比較にしない。 |
| 不正・失効席での保存 | 拒否、投稿数・seqが増えない。 |
| SQL特殊文字・不正長 | 正常文字はリテラルで保存、制約違反は拒否。SQL構文として解釈されない。 |
| 冷間読取・タイムアウト | 検証時に2秒超・10秒以内の読取を模擬し成功、10秒超は失敗・遅延client解放。C/Dでは入室拒否・席なしも検証する。 |
| INSERT失敗・ロールバック | seq増加も戻る。COMMIT不明は別分類。 |

### B-5. 切り分け・完了条件

| 症状 | 切り分け |
|---|---|
| relation does not exist | Neon対象ブランチ／DB、schema、SQL050適用結果を確認。 |
| DB接続失敗 | 設定有無とTLS・検証DB・ネットワークを確認。値は貼らない。既存TODOのControllerのDB例外分類を参考。 |
| 重複seq／席 | ルームロック順・UNIQUE・同一clientを確認。 |
| 最新20件順がおかしい | room_id、ORDER BYの数値id、LIMITしてから反転、UTC変換を確認。 |
| ロック待ち・Pool不足 | 取ったclientを必ず解放しているか、処理の並列度、ロック内の通信待ち有無。 |

次へ：SQL適用済みの検証DB、制約・索引・履歴試験、既存DB表への非影響を記録。Cへ進むまで投稿機能を外部に出さない。

## 4. TASK-CHAT-03｜C：投稿フォーム、検証、保存後配信

### 目的・対応

- 入室した2つのブラウザから投稿し、DB保存後に同じルーム内の参加者へ配信する。基本認可をCで実装し、Dで定員・異常条件を完成させる。
- 対応REQ：REQ-CHAT-002、003、004、006、008、009、010、011、012、013、015、020、021、022、023、024、025、026。
- 対応DES：DES-CHAT-007〜009、012〜020、022、024、025、027〜030。

### 変更ファイル

| ファイル | 内容 |
|---|---|
| chatService.ts | 接続、chat:join、chat:history、chat:send、chat:messages、chat:leave、基本席解放・エラー |
| chatModel.ts | 席認可と保存、履歴watermark、差分取得 |
| chatTypes.ts、chatValidation.ts、chatError.ts | payload、入力・エラー分類 |
| views/chat/index.ejs、public/chat/chat.js | フォーム、状態、履歴描画、ack |
| tests/chat/local.check.ts（新設候補） | 2接続の正常・不正を検証 |

### C-1. サーバー側の入力と入室認可

- client→serverのpayloadは03_design.md DES-CHAT-007〜009に統一。joinは{}、history/leaveは{generation}、sendは{generation,userName,comment}。ID・roomId・作成日時の指定は禁止。
- 接続だけでは席なし。joinを受けるとBのDB席確保（room_id=general、所有token、期限）を行い、COMMIT成功後にsocket.join('general')。世代UUIDを返す。満席・失敗時は会話データも参加権限も返さない。
- historyは有効席と世代を確認し、最新20件・watermarkを返す。READYになるまでsendを拒否。Socketが切断した場合は配信対象から外し、所有一致で解放。
- Cの段階でも5席制約・再認可を有効にする。30秒リース・更新・解放まで基本経路を用意し、Dで境界試験と複雑な復旧を実装。DB障害時はメモリ権限へ代替しない。

入力検証の最小例（chatValidation.ts、新規関数名候補）：

```ts
function cleanText(value: unknown, max: number): string {
  if (typeof value !== 'string') throw new Error('INVALID_PAYLOAD');
  const cleaned = value.trim();
  const length = Array.from(cleaned).length;
  if (length < 1 || length > max || cleaned.includes('\u0000')) {
    throw new Error('VALIDATION_ERROR');
  }
  return cleaned;
}
```

実際の検証ではplain object・厳密なキー・generation一致・UTF-8バイト上限16KiB・孤立サロゲート・ゼロ幅のみ・名前改行禁止などもDES-CHAT-027に従う。例のError文字列はchatErrorの安全な型付き分類に置換する。ブラウザでの制限だけに依存しない。

### C-2. 投稿処理と保存後配信

イベント実装の概略（chatService.ts、ヘルパーは工程で作る。完成コードではない）：

```ts
socket.on('chat:send', async (raw: unknown, ack: unknown) => {
  if (typeof ack !== 'function') return; // 状態変更しない
  let committed = false;
  let saveStarted = false;
  try {
    const input = validateSendPayload(raw); // 構造・型・長さ・generation
    const seat = requireReadySeat(socket, input.generation);
    // 同時送信・連打を抑止し、ModelがDB上の席を再確認
    saveStarted = true;
    const saved = await saveMessage(seat, input.userName, input.comment);
    committed = true;
    wakeSync(); // 確定データの差分配信のみを起床
    // 送信直前にも有効世代・席・期限を確認して応答
    if (await canRespond(socket, seat, input.generation)) {
      ack({ success: true, data: {
        generation: input.generation, id: saved.id, seq: saved.seq
      } });
    }
  } catch (error) {
    // 既知の未保存・COMMIT不明・保存後障害を区別
    replySafeSendFailure(socket, ack, error, { saveStarted, committed });
  } finally {
    // 実装では、この要求が取得した送信ガードだけを解放
  }
});
```

- saveMessageのCOMMIT確定後にだけwakeSync。INSERT途中・未保存確定は配信なし。COMMIT不明時は自動再投稿しないが、実際に確定していればDB同期で配信される。
- 5秒周期の共通スケジューラをCから用意し、無投稿時の席更新も継続する。wakeSyncは保存後に同じ同期処理を起床し、ローカル同室の所有席を1トランザクションで一括認可してchat:messages（generation、batchId、fromSeq、toSeq、messages配列）を発行。C/Dでは発行済みcursorと受信側の連続seq・ID統合のみ実装。欠落検出時は再入室。配信バッチack・再配信はEで実装し、E完了までは受信確実性・他台同期を保証しない。
- 無条件にio.to('general').emitする実装は採用しない。期限切れ・拒否された接続を配信対象から外すため、DB認可済みSocketへ個別emitする。
- 送信成功ackはDB保存と配信起床の通知であり、相手が受信・既読した保証ではない。例外時に返信済みackを再度送らない。保存後の配信失敗を未保存と表示しない。

### C-3. EJS・ブラウザフォーム

```ejs
<p id="chat-status"><%= enabled ? '接続待ち' : '停止中' %></p>
<% if (enabled) { %>
  <form id="chat-form">
    <label>ユーザー名 <input id="user-name" required disabled></label>
    <label>コメント <textarea id="comment" required disabled></textarea></label>
    <button id="send-button" type="submit" disabled>送信</button>
  </form>
  <ul id="messages"></ul>
  <script defer src="/socket.io/socket.io.js"></script>
  <script defer src="/chat/chat.js"></script>
<% } %>
```

ブラウザJSはページ初期化時にリスナーを1回だけ登録。connect内でjoin（ack25秒）を呼び、成功ackからhistory（ack10秒）を取得。generationと接続世代を保持、READYまで入力無効。切断・満席時に履歴を破棄。

```js
// XSS対策の最小例：ユーザー入力をHTML構文として解釈しない
function appendMessage(message) {
  const li = document.createElement('li');
  const name = document.createElement('strong');
  name.textContent = message.userName;
  const body = document.createElement('span');
  body.textContent = message.comment;
  li.append(name, document.createTextNode('：'), body);
  document.querySelector('#messages').append(li);
}
```

実際の描画はMessage.idでMap統合し、createdAt・数値id順で再描画する。appendMessageをackと配信の両方から呼ばない（配信で追加）。初期履歴も同じ文字列描画を用いる。EJSの生出力タグ <%- ... %> にユーザー入力を渡さない。

送信処理の最小例（READY判定・世代チェック・送信中UI・結果不明処理は対応する関数として実装）：

```js
form.addEventListener('submit', event => {
  event.preventDefault();
  if (!socket.connected || !isReady() || isSending()) return;
  const current = generation;
  const userName = nameInput.value;
  const comment = commentInput.value;
  beginSending();
  socket.volatile.timeout(12000).emit(
    'chat:send', { generation: current, userName, comment },
    (err, response) => {
      if (!isCurrentGeneration(current)) return;
      finishSending();
      if (err) { showUnknownResult(); return; }
      if (!response.success) { showSafeError(response); return; }
      // 保存成功を案内。新着の描画はchat:messagesで行う。
      commentInput.value = '';
    }
  );
});
```

接続切断との競合、応答欠損、再接続時の送信バッファを試験し、Socket.IOのretriesを設定しない。volatileによる未送信・タイムアウトでもサーバーでの保存成否が不明な場合は断定しない。ユーザーに重複の可能性を説明して履歴確認を促す。

### C-4. 2タブ確認

実行場所：ルート（検証DB、CHAT_ENABLED=true）、`npm run build`、`node --check public/chat/chat.js`、`npm run dev`。ブラウザで /chat をA・Bの2タブで開く。

自動検証はB-4と同じ専用DB・環境変数の設定で、ビルド後に `npx tsx tests/chat/local.check.ts` を実行する。Chromeのパスが既定と異なる場合は `CHAT_TEST_CHROME` に実行ファイルのパスを設定する。試験はローカルポート33212を使用し、試験前に投稿・席が空であることを確認する。

| 操作 | 期待結果 |
|---|---|
| A/B接続・入室 | 2席、history取得後READY。接続だけのタブには履歴なし。 |
| A投稿、次にB投稿 | 保存確定した同じID・日時が両画面に1回ずつ出る。 |
| DB照合 | chat_messagesの対象行が正常投稿数と一致。 |
| 入力に前後空白・絵文字 | trim後、文字数規則で保存。 |
| 空、型違い、上限超過 | エラー表示、保存・配信なし。 |
| HTMLタグ文字列 | 文字列として表示、スクリプトが動作しない。 |
| 未参加Socketからhistory/send | NOT_JOINED等で拒否、履歴・新着なし。 |
| 保存時にDB障害 | 未保存確定／不明を区別し、誤った成功表示・自動再送なし。 |

DB照合はSQL Editorで実施。秘密や利用者本文を証跡に貼らず、試験用固定データ・ID・行数に限定する。

```sql
SELECT id, room_id, room_seq, created_at
FROM public.chat_messages
WHERE room_id='general'
ORDER BY created_at DESC, id DESC
LIMIT 20;
```

### C-5. 切り分け・完了条件

| 症状 | 切り分け |
|---|---|
| 接続できるが送信不可 | connectionとjoin、履歴READY、generation、フォーム無効状態を確認。 |
| 送信者だけ／片方に出ない | 同じルーム、DB席、各Socketカーソル、wakeSync、イベント名・payload一致を確認。 |
| 2重表示 | ackで行追加していないか、イベント二重登録、ID型・Map統合を確認。 |
| DBに行がないのに配信 | COMMIT後処理、例外時wakeSync禁止、Model戻り値の意味を見直す。 |
| XSS | innerHTML、生EJS出力、属性やURLへの入力利用を検索。 |

次へ：2タブ双方向の保存・配信と入力異常・未参加者拒否が確認済み。Cの基礎席処理が完成していること。Dの同時競合・復旧未試験を合格とはしない。

## 5. TASK-CHAT-04｜D：定員・席解放・再入室・例外表示

### 目的・対応

- 最大5人の定員を厳密に守り、退室、切断、再接続、期限切れ、履歴合流と例外処理を実装・検証する。
- 対応REQ：REQ-CHAT-003〜010、012〜016、018〜023、025、026、029。
- 対応DES：DES-CHAT-008〜009、013〜019、021〜025、027〜031。

### 変更ファイル

| ファイル | 内容 |
|---|---|
| chatModel.ts | 席確保・解放・期限回収・更新、所有一致、ロック期限 |
| chatService.ts | 満席、切断、再入室、世代管理、配信前認可、例外処理 |
| chatError.ts、chatValidation.ts | エラー分類、超過・型チェック |
| views/chat/index.ejs、public/chat/chat.js | 状態表示、満席、手動再試行、履歴統合 |
| tests/chat/seats.check.ts、reconnect.check.ts（新設候補） | 定員競合、履歴・失効検証 |

### D-1. 原子的な席管理を完成

B/Cで用意したModelを基に、以下を**同じDBトランザクションのルーム行ロック下**で実行する。

```sql
-- 対象ルーム行を最初にロック
SELECT room_id FROM public.chat_rooms WHERE room_id=$1 FOR UPDATE;
-- ロック獲得後、期限切れ回収
DELETE FROM public.chat_seats
WHERE room_id=$1 AND expires_at <= clock_timestamp();
-- 同一Socketの有効席を確認した後、空き番号を選ぶ
SELECT n FROM generate_series(1,5) AS n
WHERE NOT EXISTS (
  SELECT 1 FROM public.chat_seats s
  WHERE s.room_id=$1 AND s.seat_no=n
)
ORDER BY n LIMIT 1;
```

- 空き番号がなければROOM_FULL。空きがあればowner_token等をサーバーで発行してINSERT、COMMIT成功時のみ入室成功。DBのseat_no CHECKと複合PKが物理的な6席目を防ぐ。
- 重複joinは既存の有効席を返す。joinの同時要求・接続途中切断・COMMIT不明・socket.join失敗時も権限を追加しない。所有者一致の片付けに失敗すれば期限回収。
- 5秒の定期同期の2周期ごと（10秒目安）、一括認可・差分取得と同じTXで有効席を一括更新し、DB時刻＋30秒へ延長。更新専用タイマーは設けない。単調時計の更新予定時刻で判定し、投稿・再配信・残件による臨時起床は周期数に含めない。更新成功時だけ次回予定を進め、遅延や期限切れ・旧所有権を復活させない。
- update、delete、認可も同じroom行ロックを先に取得。所有者が一致する席だけ変更する。

```sql
-- 2定期周期ごとの一括更新（同じroom行ロックを取得済み）
-- $1: room_id、$2: 検証済みローカル所有情報のJSON配列
UPDATE public.chat_seats AS s
SET expires_at=clock_timestamp() + interval '30 seconds'
FROM jsonb_to_recordset($2::jsonb) AS v(
  seat_no smallint, owner_token uuid, instance_id uuid, socket_id text
)
WHERE s.room_id=$1 AND s.seat_no=v.seat_no
  AND s.owner_token=v.owner_token AND s.instance_id=v.instance_id
  AND s.socket_id=v.socket_id AND s.expires_at > clock_timestamp()
RETURNING s.seat_no, s.expires_at;

-- 解放（同じroom行ロックを取得済み）
DELETE FROM public.chat_seats
WHERE room_id=$1 AND seat_no=$2 AND owner_token=$3
  AND instance_id=$4 AND socket_id=$5;
```

更新対象は認可済み・接続中のサーバー内部所有情報のみ（重複なし）。対象席のうちRETURNINGにない席は失効として扱い、更新後のDB時刻と残存期限を同一TX内で取得。更新失敗・COMMIT不明なら配信しない。解放0行なら古い／解放済みとして処理。DB確認不能時は許可しない。物理行削除が必ず30秒以内に完了するとはしない。期限後の次回席判定で回収する。

### D-2. 切断・再入室・配信前認可

- disconnect/leaveでまずローカル世代を失効、ルームから抜け、配信停止・カーソル・保留バッチを解放。最後の入室席がなくなった時点で共通タイマーを停止。DB席は所有者一致で解放する。
- 入室許可を得ても履歴未取得、履歴要求待ち15秒超過、join/history ack消失の場合は接続を閉じて席解放を試みる。通信不能ならリース期限で回収。
- 同期周期ごとに対象ローカルSocketの所有席・DB残存時間を1トランザクションで一括確認（パラメータ化、ルーム行ロック）。更新予定なら同じTX内で一括更新し、更新後の期限と差分も取得。COMMIT後、各発行の直前に世代・権限・接続・保守的な単調時計期限（余裕1秒）をawaitなしで確認。失敗時は再認可または強制切断。判定結果の次周期流用は禁止。
- DB障害・失効時は履歴・投稿・配信のいずれも停止し、メモリへフォールバックしない。既に認可下でネットワークへ送ったデータは取り消せない点を設計どおり記録。
- クライアントは通常切断で再接続する場合、新しいgenerationを取得し、最新20件を再取得。満席なら旧履歴を消して手動再試行案内。古いgenerationのack・新着は破棄する。
- 再接続時にイベントリスナーを追加しない。Aからのconnect等の登録を維持する。

```js
// ブラウザJS：ページ初期化で一度だけ登録
socket.on('connect', () => {
  resetConnectionGeneration();
  beginJoin(); // join ack後にhistory。入れ子のon登録は禁止
});
socket.on('disconnect', () => {
  invalidateGeneration();
  clearMessages();
  disableForm();
  showReconnectState();
});
// chat:messages, chat:errorも初期化時に各1回登録
```

### D-3. 履歴・新着合流と画面例外

初期履歴の取得時にroom行ロック下でwatermarkを取得。history ack前に同世代の新着を受信した場合は保留し、historyのmessagesをidでMap統合、watermarkより後のseqを連続確認後に追加。1バッチ最大20件。C/Dは連続発行・受信確認のみ、Eで同時1未ackバッチ制御。数値id・seqはBigInt比較し、文字列辞書順にしない。

```js
// 概念例：同じidを一度だけ保持（世代・seq整合確認後に使う）
const messageMap = new Map();
function mergeMessages(items) {
  for (const item of items) messageMap.set(item.id, item);
}
function orderedMessages() {
  return [...messageMap.values()].sort((a, b) => {
    const t = Date.parse(a.createdAt) - Date.parse(b.createdAt);
    if (t !== 0) return t;
    const x = BigInt(a.id), y = BigInt(b.id);
    return x < y ? -1 : x > y ? 1 : 0;
  });
}
```

C/Dは初期化時バッファ、連続seq、generation、ID統合、画面200件とカーソル分離を実装。飛び越し・不一致・切断は案内して再入室。Eでのみ受信・保持確認後のバッチackと1回再配信を追加する。

| 例外 | 画面／処理 |
|---|---|
| ROOM_FULL | 「満席です（最大5人）」、履歴非表示、送信不可、再試行ボタン |
| NOT_JOINED / NOT_READY | 入室・履歴取得の必要性を表示、送信拒否 |
| VALIDATION_ERROR / INVALID_PAYLOAD | どの入力を直すか案内、保存・配信なし |
| HISTORY_UNAVAILABLE | 取得失敗、0件と偽らず再入室・再取得 |
| SEAT_EXPIRED / ROOM_UNAVAILABLE | 権限停止・切断、再試行案内 |
| SAVE_FAILED | 未保存確定、成功表示なし |
| SAVE_UNKNOWN / ack timeout | 結果不明、履歴確認・重複リスク明示、手動操作のみ |
| DB・Socket予期しない例外 | サーバー側で捕捉・安全な分類、秘密なしログ、当該接続へack/chat:error。 |

HTTPの例外はchatRouter専用エラーハンドラー、既存共通エラーが存在する場合は必要時だけnext(err)。Socketイベントの例外はExpressのnextに渡さずイベント側のtry/catch。ポーリング／更新、disconnect処理で未処理Promiseを作らない。

### D-4. 確認操作・期待結果

実行場所はリポジトリのルート。`npm run build` と `node --check public/chat/chat.js` の後、C-4と同じ専用DB・Chromeの設定で `npx tsx tests/chat/recovery.check.ts` を実行する。6つのタブで残席の競合と実際のWebSocket再接続を確認する。DB障害と応答喪失は試験プロセス内で再現する。試験中のアプリと接続先はC-4と同じため、CとDは順番に実行する。

| 操作 | 期待結果 |
|---|---|
| 5タブ参加、6タブ目を開く | 5席のみ、6人目は満席案内、履歴なし・新着なし・送信不可。 |
| 6人目が直接Socketイベント送信 | 履歴・投稿とも拒否。/api/chat/historyも404。 |
| 5名のうち1名退出、6人目手動再試行 | 新たに1名だけ入室できる。 |
| 残り1席に2接続が同時join | 片方だけ成功。同一Socketの二重joinでも席が増えない。 |
| 接続を強制切断、再接続前に別利用者が参加 | 旧席無効、再入室時満席なら拒否。 |
| 1名切断中に別参加者が投稿、再接続 | 最新20件を取得、新着と重複しない。 |
| 取得中に別参加者が投稿／履歴・送信ack消失 | ID統合、世代誤適用なし、結果不明を適切に案内。 |
| 無投稿のまま40秒以上接続 | 5秒周期、2周期ごとの一括更新で有効席を維持。臨時起床は更新予定を前倒しせず、失効済みの席を復活させない。 |
| DB障害・期限切れ | 権限が失効、既存他機能・サーバープロセスを巻き込まない。 |
| 再接続を5回繰り返す | 1投稿1行、リスナー登録増加なし。 |
| 文字数・NUL・大きなpayload・XSS | 拒否または安全な文字列、秘密値を含むエラーなし。 |

有効席数の照会（owner_token等は表示しない）：

```sql
SELECT room_id, count(*) AS physical_rows,
  count(*) FILTER (WHERE expires_at > clock_timestamp()) AS active_seats
FROM public.chat_seats
GROUP BY room_id;
```

結果が0行なら席なし。正常時active_seatsは5以下。期限切れ物理行が残ることと有効席を区別する。障害試験は隔離DB・試験プロセスだけで実施し、別課題DBや本番のネットワーク・接続情報を変更しない。

### D-5. 切り分け・完了条件

| 症状 | 切り分け |
|---|---|
| 6人参加できる | room行ロック、DB主キー／CHECK、同一DB、拒否前のsocket.join実行有無を確認。 |
| 退出しても席が空かない | disconnect/leaveイベント、所有条件、release結果、DB時刻・期限。 |
| 古い接続に配信される | generation、配信直前認可、期限管理、無条件io.to emit有無。 |
| 例外後フォームが固まる | ackタイムアウト、finally、状態遷移、切断世代のリセット。 |
| 履歴二重表示 | history watermark、Map、seq連続性、on二重登録。 |

次へ：単一台で6人目拒否、席解放・競合、切断・再入室、履歴合流、通信／DB障害の記録を揃える。複数台合格はまだ判定しない。

## 6. TASK-CHAT-05｜E：複数インスタンス・共有定員・回帰

### 目的・対応

- Neonを共有した2台で同一ルームの同期と最大5席を守る。強制終了・DB障害、既存機能の回帰を確認し、試験仕様書／結果へ引き継ぐ。
- 対応REQ：REQ-CHAT-001〜029（特に017、018、019、028、029）。
- 対応DES：DES-CHAT-005、014、015、018、020〜026、029〜034。

### 変更ファイル

| ファイル | 内容 |
|---|---|
| chatModel.ts | 差分取得、認可、共有席操作のタイムアウト・整合性 |
| chatService.ts | 5秒同期スケジューラ、1バッチack、期限更新・例外・停止 |
| public/chat/chat.js | 重複／遅延ack、カーソル、接続世代、同期失敗表示 |
| index.ts | PORT可変、起動識別、終了処理。既存App・Socket共通HTTPサーバー |
| tests/chat/multi.check.ts、regression.check.ts（新設候補） | 2台・回帰試験 |
| docs/chat/05_test_spec.md、06_test_results.md | 試験仕様／実測証跡（別工程で作成する文書） |

### E-1. DB差分同期を完成

設計ではRedis Adapterを採用しない。単一台と複数台を同じDB同期と共有席管理で動かす。

差分取得SQLの最小例（有効席の確認、ルーム行ロックを取ったトランザクション内）：

```ts
const result = await client.query(
  `SELECT id::text AS id, room_id AS "roomId",
          room_seq::text AS seq, user_name AS "userName",
          comment, created_at AS "createdAt"
   FROM public.chat_messages
   WHERE room_id=$1 AND room_seq > $2::bigint
   ORDER BY room_seq ASC LIMIT 20`,
  [seat.roomId, cursor] // cursorは検証済みの10進文字列
);
```

room_seqは投稿トランザクション内のルームカウンターで直列化している。IDENTITYのidだけで差分カーソルを作るとコミット順の逆転で欠落する可能性があるため使用しない。20件は1バッチの上限、20件超の差分は次バッチを取得する。初期復元の20件制限とは別。

同期ループ（擬似コード、Eで完成）：

```text
5秒周期またはローカルCOMMIT後に1スケジューラ起床
対象ローカルSocketの所有情報をまとめてルーム行ロック下で検証
2定期周期ごと（10秒目安）に有効席を同じTXで一括更新、更新後の残存期限を取得
新規配信可能な接続の最小ack済みcursorから最大20件の差分取得
未ack再配信対象も一括認可に含める（新規cursor選択からは除外）
COMMIT後、各Socketの世代・有効期限・接続を直前確認
各cursorより後の連続部分のみ個別emit（同時1未ackバッチ）
generation・batchId・toSeqの一致ackのみcursorを進める
3秒でack無しなら再認可後1回だけ同じバッチを再配信
失敗継続なら失効・切断・再入室案内
残件を公平に処理、最後の接続退出時タイマー停止
```

一括認可・2定期周期ごとの期限更新・差分取得はルーム・インスタンス・同期処理ごとに同じ1トランザクション。更新専用TXは作らない。臨時起床は定期更新予定を前倒ししない。各Socketにつきロック取得しない。所有情報はパラメータ化して渡し、DB時刻と残存期限を取得。発行時のローカル検証とDB障害時の安全側停止を維持する。既存Pool max:2、通常取得2秒／冷間ウォームアップ10秒、ロック時間・負荷、他台反映10秒目標を実測する。Redis追加なし。

### E-2. ローカルで異なる2台を起動

前提：A〜Dの合格後、同じチャット用検証DBを指定し、**通常の開発用サーバーを停止**する。各PowerShellで同じリポジトリルート・同じコミットを確認する。ポートが別であっても同じプロセスの別タブだけでは2台試験にならない。

PowerShell A：

```powershell
$env:CHAT_ENABLED = 'true'
$env:PORT = '3000'
$env:CHAT_ALLOWED_ORIGINS = 'http://localhost:3000,http://127.0.0.1:3000'
npm run dev
```

PowerShell B（別ターミナル）：

```powershell
$env:CHAT_ENABLED = 'true'
$env:PORT = '3001'
$env:CHAT_ALLOWED_ORIGINS = 'http://localhost:3001,http://127.0.0.1:3001'
npm run dev
```

別PowerShellで確認：

```powershell
Get-NetTCPConnection -State Listen -LocalPort 3000,3001 |
  Select-Object LocalPort, OwningProcess
curl.exe -i http://localhost:3000/api/chat/status
curl.exe -i http://localhost:3001/api/chat/status
```

両サーバーのログに異なるinstance_id、別のPID・ポートを記録。チャット用DBが同じことを秘密値を出さずに確認。ブラウザAを http://localhost:3000/chat、Bを http://localhost:3001/chat へ接続する。複数ターミナルで.envを競合編集しない。

自動試験はB-4とC-4の検証用DB・Chrome設定を共用する。ビルド後に `npx tsx tests/chat/multi.check.ts` を実行すると、ポート33212・33213で別PIDのサーバーを起動する。`node tests/chat/regression.check.cjs` はポート33214で既存機能と停止状態を再確認する。検証DBのチャットデータを空にし、他の試験と順番に実行する。

### E-3. 2台での確認・期待結果

| 操作 | 期待結果 |
|---|---|
| A→B、B→Aの投稿 | 両台の画面が同じid・内容・日時・seq。正常低負荷時の反映目標10秒以内。 |
| 20件超の未処理差分 | 検証スクリプトで一時的に差分処理だけを待たせ、席更新を維持しつつ20件超を用意。連続seqで全件同期。画面表示上限と取得カーソルを混同しない。 |
| Aに3名、Bに2名 | 全台合計5席。A/Bのどちらから6人目要求しても拒否、履歴・新着なし。 |
| Aに2名、Bに2名、残り1席へ両台から同時join | 成功は一方だけ。DB有効席5以下。 |
| Aで退出、Bで入室 | 1席解放後に1名だけ参加。 |
| Aを強制終了 | Bの接続は維持。Aの席は期限まで勝手に再利用せず、期限後にBの次回入室で回収。古いtokenで新しい席を解放できない。 |
| 旧インスタンスの遅延処理 | 旧世代や期限切れ席の保存・履歴・配信・席変更を拒否。 |
| A/BのDB通信障害 | 共有状態を確認できない側は参加・会話提供を停止、再入室案内。メモリ定員に代替しない。 |
| 配信認可負荷 | 有効席1〜5で同期ごとの認可・席更新・差分取得が同一の1TX（ルーム・台ごと、投稿TXとは別計測）。更新のない周期と更新周期の両方で確認し、独立した更新TXは0件。秘密値・本文を出さず、所要時間・件数・Pool待ちを記録。 |
| 配信ack遅延・消失 | 同じバッチを1回再送しても二重表示なし。失敗継続は切断。投稿の自動再送なし。 |

強制終了試験は起動時に記録した検証用子プロセスのPIDを照合したうえで、当該試験プロセスだけが対象と確認して行う。tsx watchによる自動再起動を強制終了試験と混同しない。必要に応じて両台をbuild後の `npm start` に置き換えて実測する（起点を記録）。他の開発プロセスを停止しない。復旧、時刻、期限、成功／失敗、対象instance_id、DB件数、seq範囲を記録する。

### E-4. 既存機能の回帰確認

Aのベースラインと同じ検証DB・設定・操作で比較する。2台試験終了後に1台ずつ停止し、正常起動と停止時の両方の回帰を確認する。

```powershell
npm run build
node --check public/chat/chat.js
git diff --check
npm ls socket.io
# npm run で既存試験スクリプトがあれば内容を確認して実行
npm run
```

| 対象 | 確認 |
|---|---|
| TOP | GET / の従来画面が表示される。 |
| TODO | /todo、GET/POST /api/v1/todos、PATCH/DELETE /api/v1/todos/:id、個別404・異常入力の形式。試験データのみ使用。 |
| DBサンプル | /api/db-check、/db-sample、登録・削除の既存仕様（検証用fixtureのみ）。 |
| AI V1 | /ai、/api/ai/history、/api/ai/askの既存正常／停止仕様。許可フラグを勝手に変更しない。 |
| AI V2 | /ai/v2/、会話一覧・履歴・送信APIの既存停止／応答条件。DB未設定時にV2停止応答を維持。 |
| 404・共通エラー | 一般未定義URL、TODO/AI専用404・異常APIの応答形式がAと同等。チャットcatch-allが既存を遮らない。 |
| チャット無効 | CHAT_ENABLED=false／未設定で停止画面・status 503・Socket拒否、チャットDB初期化・同期処理なし。 |
| チャット異常 | 既存機能を巻き込んだクラッシュがない。共有Poolの過負荷、未解放clientを確認。 |
| 秘密 | Gitステージ、HTML/JS、通信応答、ログ、証跡に秘密値なし。 |

V2統合済みmainでDB未設定時の停止検証を行う場合は、別の検証プロセス・環境で実行し、dotenvが.envから再読込しないことを確認する。手元の.envや本番設定を上書きしない。既存AIが未許可ならDB・Gemini処理を開始しないことを検証し、テストのためだけに実AI呼出しを有効化しない。

### E-5. 切り分け・成果物・終了条件

| 症状 | 切り分け |
|---|---|
| 片台のみ表示 | 異なるinstance_id、同じDB／schema、5秒同期起床、差分room_seq、参加席確認。 |
| 20件超で欠落 | LIMIT 20を最終履歴上限にしていないか。cursor更新時点、ACK、seq割当の原子性。 |
| 各台5名入室できてしまう | メモリ判定に戻っていないか、DBの同一room行ロック・物理制約・同一DBを照合。 |
| 古い席が残る | leaseの最終更新、DB時刻、期限回収、所有条件。 |
| 待機・遅延が多い | Pool(max:2)、ロック時間、通信待機中のトランザクション、スケジューラの多重実行、DB負荷を確認。 |
| 既存機能が変わる | 追加Routerの適用範囲、AIゲートと本文解析順、起動方式、遅延DB読込をAの差分と比較。 |

終了条件：

- A〜Eの証跡を確認し、05_test_spec.mdにREQ/DES/TASK対応のテストケースを展開し、06_test_results.mdに実測値・合否・未検証・残課題を記録する。
- 単一台での試験と2台試験を別判定。複数台未実施、期限や障害の未検証がある場合は複数台完了としない。
- Vercel等の配置を将来採用する場合は別工程で、WebSocketの対応条件、接続時間上限、同じ接続先の識別、タイマー実行、再接続・再入室、DB共用負荷、課金、アクセス制限、TLSを確認する。ローカル2台の合格だけでVercel等の配置先合格とは判断しない。今回のPreview・Production公開は範囲外。

## 7. 工程共通のGit・証跡管理

各TASK完了時にルートで差分を確認し、該当ファイルだけをステージする（コミットは本人確認後。push／PR作成／マージは別途判断）。

```powershell
git status --short
git diff --check
git diff --stat
git check-ignore .env
# 実在する変更対象だけを指定するステージ例
git add -- index.ts package.json package-lock.json src/apps/chat views/chat public/chat
git diff --cached --name-only
git diff --cached --check
# SQL・テスト文書は対応する工程で個別指定し確認してから追加
```

`git add .` や秘密設定の添付を避ける。差分を共有する前に接続文字列・秘密値が含まれていないことを確認する。問題がある場合はpush前に対処し、もし漏えい済みなら秘密値を貼らずに適切な失効・再発行を検討する。

各工程の作業記録テンプレート：

| 記録項目 | 記入内容 |
|---|---|
| TASK | TASK-CHAT-01〜05 |
| コミット・時刻 | 作業起点／変更後のコミット、実行日時 |
| 環境 | 検証DB識別（秘密値なし）、Node/npm/socket.io、ポート、インスタンス数 |
| 実行 | コマンド名、操作、対応REQ/DES |
| 期待／実測 | HTTPステータス、表示、接続・席数、投稿id/seq、反映時間など |
| 判定 | 合格／不合格／未実施／適用対象外と理由 |
| 修正・残課題 | 原因、次進条件、再試験内容 |

## 8. 文書間の対応確認

各TASK冒頭の対応IDを逆引きできるよう一覧化する。対応付けは部分実装・準備・試験を含むため、合格済みを意味しない。

| REQ-CHAT（末尾） | 対応TASK-CHAT（末尾） |
|---|---|
| 001 | 01, 05 |
| 002 | 03, 05 |
| 003 | 03, 04, 05 |
| 004 | 02, 03, 04, 05 |
| 005 | 04, 05 |
| 006 | 01, 03, 04, 05 |
| 007 | 04, 05 |
| 008 | 03, 04, 05 |
| 009 | 02, 03, 04, 05 |
| 010 | 01, 03, 04, 05 |
| 011 | 02, 03, 05 |
| 012 | 03, 04, 05 |
| 013 | 02, 03, 04, 05 |
| 014 | 04, 05 |
| 015 | 02, 03, 04, 05 |
| 016 | 02, 04, 05 |
| 017 | 05 |
| 018 | 02, 04, 05 |
| 019 | 02, 04, 05 |
| 020 | 01, 03, 04, 05 |
| 021 | 02, 03, 04, 05 |
| 022 | 02, 03, 04, 05 |
| 023 | 01, 03, 04, 05 |
| 024 | 01, 02, 03, 05 |
| 025 | 03, 04, 05 |
| 026 | 02, 03, 04, 05 |
| 027 | 01, 02, 05 |
| 028 | 01, 05 |
| 029 | 01, 02, 04, 05 |

| DES-CHAT（末尾） | 対応TASK-CHAT（末尾） |
|---|---|
| 001 | 01 |
| 002 | 01 |
| 003 | 01, 02 |
| 004 | 01 |
| 005 | 01, 05 |
| 006 | 01 |
| 007 | 03 |
| 008 | 03, 04 |
| 009 | 01, 03, 04 |
| 010 | 02 |
| 011 | 02 |
| 012 | 02, 03 |
| 013 | 02, 03, 04 |
| 014 | 02, 03, 04, 05 |
| 015 | 02, 03, 04, 05 |
| 016 | 03, 04 |
| 017 | 03, 04 |
| 018 | 03, 04, 05 |
| 019 | 03, 04 |
| 020 | 03, 05 |
| 021 | 04, 05 |
| 022 | 02, 03, 04, 05 |
| 023 | 02, 04, 05 |
| 024 | 03, 04, 05 |
| 025 | 03, 04, 05 |
| 026 | 05 |
| 027 | 02, 03, 04 |
| 028 | 01, 03, 04 |
| 029 | 01, 02, 03, 04, 05 |
| 030 | 01, 03, 04, 05 |
| 031 | 01, 04, 05 |
| 032 | 05 |
| 033 | 01, 02, 05 |
| 034 | 01, 05 |

全受入はEと後続テスト仕様書・結果記録で判断する。

## 9. 確定と未実測事項

- 旧OPEN-CHAT-001〜011は2026-12-09依頼者承認済み。HTTP履歴不採用、SQL050、2台ローカル必須、Vercel等の配置対象外、C/D→Eの軽量段階化も確定。01_request.mdは原本として維持。
- V2マージ済みmainを起点にAへ進む。ブランチ作成・SQL適用・ソース実装・起動・動作試験は本書更新時点で未実施。実際の専用検証DBの作成と接続設定、起点確認、受入結果は作業時に記録。
- コード例は学習用抜粋。新規ヘルパーや試験スクリプトの実装・型整合・期限処理を確認する。C/Dの合格は単一台基本版、全REQ/DESの最終受入はEと後続試験で判定。

## 10. 参照資料

- 02_requirements.md、03_design.md、chat_v1.txt（添付）。
- [既存 main](https://github.com/hyosetsu/Ai-drive-Project2026/tree/68593ce7d336418df236700fa4bf7225a5177480)、[V2確認コミット](https://github.com/hyosetsu/Ai-drive-Project2026/tree/b4853019e4f60b5bd2d7285b341fe3b1378f9350)、[PR #9](https://github.com/hyosetsu/Ai-drive-Project2026/pull/9)。
- [Socket.IO Server initialization](https://socket.io/docs/v4/server-initialization/)、[Emitting events](https://socket.io/docs/v4/emitting-events/)、[Client API](https://socket.io/docs/v4/client-api/)、[Server options](https://socket.io/docs/v4/server-options/)。
- [node-postgres Transactions](https://node-postgres.com/features/transactions)、[Queries](https://node-postgres.com/features/queries)。
- [PostgreSQL Explicit locking](https://www.postgresql.org/docs/current/explicit-locking.html)。
