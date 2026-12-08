# AI質問アプリV2 詳細設計書（B案：軽量版）

## 0. 文書情報

| 項目 | 内容 |
|---|---|
| 保存先 | `docs/ai/v2/design.md` |
| 作成日 | 2026年12月2日 |
| バージョン | 1.20 |
| 最終改訂日 | 2026年12月8日 |
| 対象 | Ai-drive-Project2026 |
| 根拠 | `docs/ai/v2/requirements.md` Ver.2.9、V1 `docs/ai/spec.md`、既存mainコード（前回確認） |
| 状態 | 設計レビュー前 |

要件・保証範囲はrequirements.md、実装工程・実行手順はtasks.mdを正とする。本書は設計・試験仕様を定義する。コード・DB・デプロイは変更しない。

既存コード確認結果（前回調査、今回の再取得なし）：

| 対象 | 確認結果 |
|---|---|
| index.ts、aiRouter.ts | V1 APIは本文解析・静的配信より先。停止→形式検査→JSON→API→404→例外 |
| aiMiddleware.ts | ローカル・Preview許可、リクエストID、no-store |
| aiService.ts | 単発Gemini・30秒・再試行なし |
| aiModel.ts | 共有pool、BIGINT文字列、最新20件、保存 |

参照：https://github.com/hyosetsu/Ai-drive-Project2026/tree/main 。Controller・Error・UI等の詳細は実装前に確認する。

## 1. 全体構成・ファイル設計

### DES-V2-01：システム全体構成

**対応REQ：REQ-V2-01、07～10、23、27、34、39**

ブラウザ `/ai/v2/` → Express → V2 Router → Controller → Service（Gemini）／Model（PostgreSQL）／Lock（排他）。Middlewareは停止・形式検査、Controllerは検証・処理順序・応答を担当する。ブラウザからAI・DBへ直接接続しない。

### DES-V2-02：V1との分離・ルーティング設計

**対応REQ：REQ-V2-27、34、35～39**

`index.ts` で `/api/ai/v2` のRouterを `/api/ai` より先に登録する。TASK-V2-12：DB設定のない既存Previewでも停止APIと画面を配信するため、V1・TODO Routerと共通DBの読み込みは該当リクエスト時に遅延する。V2の停止・静的配信でDB／SDKを読み込まない。DB設定済みの既存ルートの動作は回帰試験で維持する。V1の停止・404処理との競合を防ぐ。`/ai/v2/` の明示的な画面配信も静的配信より前に登録する。V1のRouter・データ・質問処理は維持する。

### DES-V2-03：ディレクトリ構成／DES-V2-04：ファイル別の責務

**DES-V2-03 対応REQ：REQ-V2-01、27、30、31、34、39**  
**DES-V2-04 対応REQ：REQ-V2-01～39**

V2の追加先・役割を以下に示す。既存ファイルはV1の構成を維持する。

| パス（リポジトリ基準） | 役割・変更区分 |
|---|---|
| `index.ts` | V2 API・画面ルート追記 |
| `db.ts` | 共有DBプール、原則変更なし |
| `public/ai/v2/index.html` | 新規：画面 |
| `public/ai/v2/app.js` | 新規：Fetch、描画・操作状態 |
| `public/ai/v2/style.css` | 新規：装飾 |
| `src/apps/ai/v2/aiV2Router.ts` | 新規：API分岐・JSON解析 |
| `src/apps/ai/v2/aiV2Controller.ts` | 新規：処理順序・応答 |
| `src/apps/ai/v2/aiV2Service.ts` | 新規：文脈・回答生成 |
| `src/apps/ai/v2/aiV2Model.ts` | 新規：DB取得・保存 |
| `src/apps/ai/v2/aiV2Middleware.ts` | 新規：停止・形式検査・no-store |
| `src/apps/ai/v2/aiV2Validation.ts` | 新規：ID・質問検証 |
| `src/apps/ai/v2/aiV2Lock.ts` | 新規：排他・期限・失効 |
| `src/apps/ai/v2/aiV2Error.ts` | 新規：固定エラー・安全なログ |
| `sql/ai/v2/040_create_ai_v2_tables.sql` | 新規：V2テーブル・制約 |
| `tests/ai/v2/` | 新規：validation、conversations、turns、context、concurrency、middleware、ui の各 `.test.cjs`（予定）および database.test.cjs（TASK-V2-02実装済み・実DBオプトイン） |
| `docs/ai/v2/` | request.md、requirements.md、design.md、tasks.md、04_test_results.md |

V1の `public/ai/index.html`、`app.js`、`src/apps/ai/` の既存Router・Controller・Service・Model・Middleware・Error、`sql/ai/030_create_ai_qa_logs.sql`、既存文書・テストは維持する。V2ファイル名は設計案。SQL番号の重複・V1未確認ファイルは第9章参照。V1の単発専用 `generateAiAnswer()` は変更せず設定を継承する。

## 2. 画面設計

### DES-V2-05：V2対話画面

**対応REQ：REQ-V2-01、02、03、06、30、35、36**

`/ai/v2/` に以下を配置する。PCは会話一覧と対話領域を左右、狭い画面は上下に配置する。

| 領域 | 内容 |
|---|---|
| ヘッダー | V2名称、TOP・V1リンク、共有・機密情報・AI送信の注意（DES-V2-41） |
| 会話一覧 | 新規開始、名称・ID・作成日時、選択・再取得 |
| 対話 | 選択名称、最新20往復（古い順）、質問・回答 |
| 入力 | 質問欄、正規化後の文字数、送信 |
| 状態 | 処理中・成功・異常・停止、履歴確認 |

標準課題は平文表示とし、Markdown変換を行わない。TASK-V2-09で画面・一覧・切替・手動再開を実装済み。TASK-V2-10で初回／追加送信、保存結果不明の確認と通常送信への復帰を実装済み。

### DES-V2-06：画面状態管理

**対応REQ：REQ-V2-02～05、11、15、17～19、21、32**

画面メモリに `conversations`、`selectedConversationId`（未保存はnull）、`turns`、`isSubmitting`、`isLoadingHistory`、`isLoadingConversations`、`isDemoDisabled`、`historyReady`、`unknownSaveState`、`requestSequence` を保持する。永続ブラウザ保存は行わない。

| 状態 | 入力 | 送信 | 切替・新規 |
|---|---|---|---|
| 未保存・履歴取得済み | 可 | 可 | 可 |
| 履歴取得中・失敗 | 可 | 不可 | 可 |
| 質問送信中・停止 | 不可 | 不可 | 不可 |
| 保存失敗確定・結果不明 | 可 | DES-V2-37の条件に従う | 可 |

送信中の詳細はDES-V2-30、初期化・停止はDES-V2-45。

### DES-V2-07：会話一覧・新規開始・切り替え・再開

**対応REQ：REQ-V2-02～06、09、15、21、22、25**

| 操作 | 処理 |
|---|---|
| 初期化・再読み込み | 一覧取得、未保存会話を表示（自動復元なし） |
| 新規開始 | 送信中でないことを確認。未送信入力の破棄確認後、IDをnull、履歴・入力を空にする。DB登録なし |
| 一覧表示 | 名称・ID・日時で識別。同名可。0件と取得障害を区別 |
| 切替・再開 | 旧履歴を消去、選択IDの履歴を取得。ID・要求番号一致時のみ反映 |

新規開始・切替で保存結果不明状態を解除しない（DES-V2-37）。

### DES-V2-08：安全な画面描画

**対応REQ：REQ-V2-09、19、30～32**

質問・回答・名称を `textContent` で描画し、`innerHTML`・HTML有効化・コード実行を禁止する。CSSは `white-space: pre-wrap` と `overflow-wrap: anywhere` を使用。秘密値のブラウザ保存・自動再送は禁止。

### DES-V2-30：送信中のUI制御・遅延応答対策

**対応REQ：REQ-V2-09、11、18、19、21、32**

送信対象会話ID・質問・要求番号を固定。送信中は入力・送信・切替・新規開始を無効化する。ブラウザ待機超過時はFetchを中断し保存結果不明に移行。古い要求番号の応答は反映しない。Fetch中断をサーバー保存中止と判断しない。TASK-V2-10では送信を45秒で中断し、送信先ID・正規化済みprompt・送信要求番号を固定する。本文はpromptのみ。停止・pagehideで要求番号を無効化し、遅延201でも画面を復帰させない。正常201のID・本文・時刻を検証してから成功扱いとし、回答を表示して一覧／履歴を再取得する。再取得失敗で保存成功を取り消さず、保存済み回答を保持して手動再取得を案内する。

## 3. API設計

### DES-V2-09：API一覧

**対応REQ：REQ-V2-02～10、13～16、22～26、35～38**

| API ID | メソッド | URL | 役割 | 成功 |
|---|---|---|---|---|
| API-V2-01 | GET | `/api/ai/v2/conversations` | 一覧 | 200 |
| API-V2-02 | POST | `/api/ai/v2/conversations` | 初回質問・会話作成 | 201 |
| API-V2-03 | GET | `/api/ai/v2/conversations/:id/turns` | 履歴 | 200 |
| API-V2-04 | POST | `/api/ai/v2/conversations/:id/turns` | 追加質問 | 201 |

標準課題では編集・削除・検索・ページング・保存結果確認専用APIは追加しない。データ変更はPOSTのみ。

### DES-V2-10：会話一覧取得API／DES-V2-11：初回質問・会話作成API

**DES-V2-10 対応REQ：REQ-V2-03、05、15、22、25、32**  
**DES-V2-11 対応REQ：REQ-V2-02、07、10、12、16、21～24、26、33**

API-V2-01（GET）は本文不要。会話一覧を全件、新しい順で返す（DES-V2-21）。AI・DB書き込み0回。0件も200。件数上限・ページングは保持期間・規模の確認後に再検討する。

API-V2-02（POST）は `{ "prompt": "質問" }` を受理し、初回質問の保存成功時のみ会話を作成する（DES-V2-22、28）。

```json
{"success":true,"items":[{"id":"12","title":"質問","createdAt":"2026-12-02T06:00:00.000Z"}]}
```

0件：`{"success":true,"items":[]}`。初回201：

```json
{"success":true,"conversation":{"id":"12","title":"質問","createdAt":"2026-12-02T06:00:00.000Z"},"item":{"id":"101","conversationId":"12","prompt":"質問","response":"回答","createdAt":"2026-12-02T06:00:00.000Z"}}
```

### DES-V2-12：会話履歴取得API／DES-V2-13：追加質問API

**DES-V2-12 対応REQ：REQ-V2-04～06、09、14、15、25、28、32**  
**DES-V2-13 対応REQ：REQ-V2-07～14、16～20、23、26、33**

API-V2-03（GET）はID検証→存在確認→最新20往復と処理状態取得→200。履歴・処理状態は単一SELECT＋LEFT JOIN LATERALで同一DBスナップショットから取得する（TASK-V2-04）。TASK-V2-07では短いトランザクション内で対象行をFOR SHARE取得し、進行中の保存と直列化した後、新しいREAD COMMITTEDスナップショットの単一SELECTで履歴と状態を読む。期限切れならprocessing:false、未失効ならtrue。読取はDMLを行わず、待機上限超過・DB障害は503とする。安全な復旧未完了時は `processing: true` または取得失敗。不存在は404。正常な空履歴は `items: []`。

```json
{"success":true,"conversationId":"12","processing":false,"items":[{"id":"101","conversationId":"12","prompt":"質問","response":"回答","createdAt":"2026-12-02T06:00:00.000Z"}]}
```

API-V2-04（POST）は `{ "prompt": "追加質問" }` を受理し、DES-V2-29の順序で保存後201を返す。先行処理中は409・AI呼び出し0回。保存先はURLのID。ブラウザ指定の履歴・回答・role・保存先は使用しない。

```json
{"success":true,"item":{"id":"102","conversationId":"12","prompt":"追加質問","response":"回答","createdAt":"2026-12-02T06:01:00.000Z"}}
```

### DES-V2-14：入力・応答の共通仕様

**対応REQ：REQ-V2-12～14、25、29～32**

JSON・UTF-8、POSTは `application/json`、圧縮identityのみ、本文16,384バイト以下（DES-V2-25）。IDはBIGINTの10進文字列（Number変換禁止）、日時はISO 8601。`response_text` → `response`、`created_at` → `createdAt`。POSTはオブジェクト・prompt必須・未知プロパティ拒否（TASK-V2-03実装済み）。全APIはno-store、成功／失敗は `success: true/false`。

TASK-V2-05時点：GET一覧・履歴と初回POSTの処理を実装済み。模擬AIはサーバー側factoryから試験内でのみ注入する。標準のAI生成ServiceはTASK-V2-08まで未接続のため初回POSTは503 AI_UNAVAILABLE／not_saved、追加POSTは501 NOT_IMPLEMENTEDを継続する。停止時503を常に優先し、公開APIに模擬切替を追加しない。

### DES-V2-15：HTTPステータス・異常応答

**対応REQ：REQ-V2-13～18、20、29、31、33～38**

```json
{
  "success": false,
  "error": {"code":"INVALID_PROMPT","message":"質問は1～2000文字で入力してください","requestId":"リクエスト識別用UUID"}
}
```

質問APIでは判定可能な場合にerror内へ `saveState: "not_saved"` または `"unknown"` を追加する。

| HTTP | コード | 条件 |
|---:|---|---|
| 400 | INVALID_BODY | 不正JSON・本文形式 |
| 400 | INVALID_PROMPT | 質問不正 |
| 400 | INVALID_CONVERSATION_ID | ID不正 |
| 404 | CONVERSATION_NOT_FOUND | 会話不存在 |
| 404 | NOT_FOUND | 未定義API |
| 409 | CONVERSATION_BUSY | 先行処理中 |
| 422 | CONTEXT_LIMIT_EXCEEDED | AI入力予算超過・質問短縮または新規会話を案内 |
| 413 | PAYLOAD_TOO_LARGE | 本文超過 |
| 415 | UNSUPPORTED_CONTENT_ENCODING | 圧縮形式不正 |
| 500 | INTERNAL_ERROR | 未分類障害 |
| 503 | DEMO_DISABLED | デモ不可 |
| 503 | CONVERSATIONS_UNAVAILABLE | 一覧取得失敗 |
| 503 | HISTORY_UNAVAILABLE | 履歴取得失敗 |
| 503 | CONTEXT_UNAVAILABLE | 文脈取得失敗 |
| 503 | AI_OUTPUT_LIMIT | 出力上限による途中終了・未保存 |
| 503 | AI_UNAVAILABLE | AI失敗・空回答 |
| 503 | SAVE_FAILED | 保存失敗確定 |
| 503 | SAVE_RESULT_UNKNOWN | 保存成否不明 |
| 503 | CONVERSATION_STATE_UNAVAILABLE | 排他・復旧確認失敗 |
| 504 | AI_TIMEOUT | AI待機超過 |
| 504 | REQUEST_TIMEOUT | サーバー処理期限超過 |

HTTPステータスのみで保存成否を判断しない。通信断・応答破損・ブラウザタイムアウトなど正常なエラー応答を受け取れない場合は結果不明。V1エラー仕様との整合は要確認。

## 4. DB設計

### DES-V2-16：テーブル構成

**対応REQ：REQ-V2-22～28**

`ai_conversations` (1) ── (N) `ai_conversation_turns`。1往復を1行に保存。初回は会話1行・往復1行を同時登録し、V1 `ai_qa_logs` と関連付けない。

### DES-V2-17：会話テーブル定義

**対応REQ：REQ-V2-03、20、22、24、25、33**

`ai_conversations`

| 列 | 型 | NULL | 制約・用途 |
|---|---|---|---|
| id | BIGINT | 不可 | PK・IDENTITY ALWAYS |
| title | TEXT | 不可 | 1～40文字、重複可 |
| created_at | TIMESTAMPTZ | 不可 | 既定値現在日時 |
| processing_token | UUID | 可 | 所有権トークン |
| processing_expires_at | TIMESTAMPTZ | 可 | 失効期限 |

排他用2列は双方NULLまたは双方非NULL。40コードポイントをTASK-V2-02で採用し、DB境界試験済み。

### DES-V2-18：往復テーブル定義

**対応REQ：REQ-V2-10、12、23～28**

`ai_conversation_turns`

| 列 | 型 | NULL | 制約・用途 |
|---|---|---|---|
| id | BIGINT | 不可 | PK・IDENTITY ALWAYS |
| conversation_id | BIGINT | 不可 | FK→ai_conversations.id |
| prompt | TEXT | 不可 | 正規化後1～2,000文字 |
| response_text | TEXT | 不可 | 非空回答 |
| created_at | TIMESTAMPTZ | 不可 | 既定値現在日時 |

ON DELETE RESTRICTで意図しない連鎖削除を防止する。

### DES-V2-19：SQL定義

**対応REQ：REQ-V2-12、16、20、22～28、30**

SQL保存先：`sql/ai/v2/040_create_ai_v2_tables.sql`。DES-V2-17・18の定義に加え、以下を設定する。

| 対象 | 制約・索引 |
|---|---|
| title | `CHECK (char_length(title) BETWEEN 1 AND 40)` |
| 排他2列 | 両方NULLまたは両方非NULLのCHECK |
| prompt | `char_length` 1～2000、`btrim` 後非空のCHECK |
| response_text | `btrim` 後非空のCHECK |
| 会話索引 | `idx_ai_conversations_created (created_at DESC, id DESC)` |
| 往復索引 | `idx_ai_conversation_turns_history (conversation_id, created_at DESC, id DESC)` |

DDLはトランザクション内で適用する。厳密なUnicode正規化はアプリ側で行う（btrim単体では代替不可）。V1テーブルの変更・移行なし。

### DES-V2-20：会話名称生成

**対応REQ：REQ-V2-03、22、31**

正規化済みの最初の質問を取得し、表示用に改行・連続空白を空白1文字へ変換し、先頭40コードポイントをタイトルとして保存する。質問本文は変更しない。追加AI呼び出しなし。

### DES-V2-21：履歴抽出・並び順

**対応REQ：REQ-V2-06、08、09、25、26、28**

| 用途 | 対象 | 件数 | 最終順 |
|---|---|---:|---|
| 会話一覧 | 保存済み会話 | 全件 | 新しい順 |
| 履歴API | 同一会話 | 20 | 新しい順 |
| 画面履歴 | 同一会話 | 20 | 古い順 |
| AI文脈 | 同一会話 | 5 | 古い順 |

往復取得は `WHERE conversation_id = $1 ORDER BY created_at DESC, id DESC LIMIT 20` または `LIMIT 5`。会話一覧も `created_at DESC, id DESC`。履歴APIは降順のまま返す。ブラウザでは配列のコピーを反転して表示する。AI文脈用の5往復のみModelで反転する。JS日時変換後の再ソートはしない。古いデータは削除しない。

### DES-V2-22：初回質問のトランザクション

**対応REQ：REQ-V2-10、16、21～24、33**

AI回答取得後、共有プールの同一接続で `BEGIN → 会話INSERT RETURNING id,title,created_at → 取得IDで往復INSERT RETURNING id,conversation_id,prompt,response_text,created_at → COMMIT`。各SQLは独立したパラメーター配列を使用。COMMIT前異常はROLLBACK、未保存確定時のみ失敗確定。COMMIT応答不明は保存結果不明（DES-V2-36）。TASK-V2-05で実装・試験済み。接続取得後と最初のINSERT直前にも期限を確認し、期限内にINSERT開始後は原子保存の完了を許容する。ROLLBACK未確認時も結果不明、COMMIT結果不明時は接続を破棄し成功済みデータを削除しない。

## 5. 質問送信・Gemini連携設計

### DES-V2-26：Gemini文脈構築

**対応REQ：REQ-V2-07～09、13、26、27**

TASK-V2-06でselectConversationContext（Model）・additionalContents（Service）を実装し単体試験済み。TASK-V2-07で追加POSTへ統合済み。存在確認・排他取得後に呼び出すこと。

同一会話の保存済み最新5往復を古い順に並べ、質問→`user`、回答→`model`、今回質問→最後の`user`として `contents` を構築する。初回は今回質問のみ。0・1・5・6往復の履歴では使用往復0・1・5・5、メッセージ1・3・11・11。

```json
[{"role":"user","parts":[{"text":"過去質問"}]},{"role":"model","parts":[{"text":"過去回答"}]},{"role":"user","parts":[{"text":"今回質問"}]}]
```

文脈総量とモデルの入力上限・出力上限・費用予算はTASK-V2-08で決定・検証済み（DES-V2-27）。最新5往復を無断で切り捨てない。入力予算超過時はAI生成前に422 CONTEXT_LIMIT_EXCEEDED（saveState: not_saved）で拒否し、取得済みの自己排他を安全に解除する。入力保持・質問短縮または新規会話を案内する。出力上限による途中終了は503 AI_OUTPUT_LIMIT（saveState: not_saved、未保存確定時）とし、部分回答を保存しない。入力予算の計測方式・上限値・出力上限・費用は開発者が実AI接続前に確定する。計測は追加の回答生成を行わず、計測失敗時は生成を中止する。

文脈取得失敗時はAI生成を中止し、単発質問への代替処理や別会話・V1履歴の使用は禁止。

### DES-V2-27：Gemini Service

**対応REQ：REQ-V2-08、10、13、18、31、33**

V1設定を継承：`@google/genai`、`gemini-3.5-flash-lite`、`GEMINI_API_KEY`、生成時に遅延SDK初期化。`models.generateContent` に `contents` を渡し、`retryOptions.attempts: 1`（再試行なし）、`automaticContinuation: false`、`abortSignal` を使用する。30秒を参考とし期限はDES-V2-31。非ストリーミング・平文回答、trim後空文字や取得失敗は保存しない。TASK-V2-08でSDK 3.6.1の型・模擬試験・実モデル情報・実生成3回が合格。生の例外・応答全体のログ出力は禁止。

TASK-V2-08開始時の予算決定（2026-12-07）：テキストのみ、入力contents全体のUTF-8 JSON 32,768バイト以下、countTokensで8,192トークン以下、maxOutputTokens=1,024、candidateCount=1。直近5往復を予算のために削らない。バイト／トークン超過は422 CONTEXT_LIMIT_EXCEEDED、MAX_TOKENS・CONTINUATION等の未完了回答は503 AI_OUTPUT_LIMIT。いずれも保存なし・自己排他解除・自動再試行なし。UIの入力保持はTASK-V2-09・10で実装する。countTokensと生成を合計して既存AI待機30秒／サーバー残時間以内に収める。countTokens失敗は生成しない。SDKは3.6.1を維持する。

費用条件：公式モデルページ（https://aistudio.google.com/docs/models/gemini-3.5-flash-lite 、2026-12-07参照）のStandard有料単価は入力$0.30／出力（thinking込み）$2.50 per 1M tokens。モデル上限は入力1,048,576／出力65,536。採用上限で1生成あたり約$0.00502、本工程の実生成3回は概算$0.0151以内（税・為替・提供者の実請求は別）。無料枠適用を仮定せず、実確認予算を$0.02とする。課金契約は変更せず、APIのアカウント別割当・請求額はこのアプリでは確認できない。ツール・検索・キャッシュ・自動継続を使わない。日次・全利用者の費用上限を実装したという意味ではなく、ローカル限定・手動停止を採用条件とする。

実測・採用条件：実Gemini生成3回はSTOPで完了し、生成部分0.484～0.639秒、初回／追加APIの試験全体1.125～2.096秒で30秒以内。Windowsの同一証明書環境ではNode 24の --use-system-ca または起動前の NODE_USE_SYSTEM_CA=1 を使用する。TLS検証は維持する。生成失敗時に別モデルへ切り替えたり自動再送したりしない。SDKのAbortSignalはクライアント側の中断で、提供者側の処理停止・課金停止を保証しない（[公式SDK](https://googleapis.github.io/js-genai/release_docs/interfaces/types.GenerateContentConfig.html)）。

### DES-V2-28：初回質問シーケンス

**対応REQ：REQ-V2-02、07、10～12、16、21～24、33**

停止判定 → JSON・質問検証 → 期限管理 → 今回の質問のみでGemini生成 → 非空回答 → 名称生成 → 期限確認 → 会話・最初の往復を同一トランザクションで保存 → COMMIT → 201。受信後 `conversation.id` を選択IDとし回答表示、一覧・履歴再取得。再取得失敗でも保存成功は取り消さない。

### DES-V2-29：追加質問シーケンス

**対応REQ：REQ-V2-07～14、16、18～20、23、26、33**

停止判定 → JSON・ID・質問検証 → 会話存在確認 → 排他取得 → 同一会話の最新5往復取得 → 古い順にuser/model文脈構築・今回質問追加 → Gemini1回 → 非空回答 → 所有権・期限確認 → 1往復保存と自己排他解除 → COMMIT → 201 → 履歴更新。排他・保存の詳細はDES-V2-32～34。

## 6. 入力検証・異常系・同時実行制御

### DES-V2-23：質問入力の正規化・文字数検証

**対応REQ：REQ-V2-12、29、30**

サーバーで文字列型を確認し、`prompt.replace(/^[\s\u200B]+|[\s\u200B]+$/gu, '')` で前後を正規化、`Array.from(normalized).length` が1～2,000の場合のみ受理する。未指定・null・文字列以外・空白/U+200Bのみは拒否。内部の空白・改行・U+200Bを保持。U+200C、U+200D、U+2060、U+3164、U+2800等は追加除去しない。ブラウザ検証は入力補助。U+0000または孤立UTF-16サロゲートを含む質問は400 INVALID_PROMPT（saveState: not_saved）で拒否し、AI・DB処理へ進まない。正しいサロゲートペアは許可する。暗黙置換は禁止する。AI回答も同じ保存可能性を検証し、不正なら503 AI_UNAVAILABLEとして保存しない。

### DES-V2-24：会話ID検証

**対応REQ：REQ-V2-09、14、24、30**

正のBIGINTの10進文字列（1～9223372036854775807）。ASCII数字のみ、0・負数・小数・指数表記・符号・先頭ゼロを拒否する。19桁以下を確認しBigIntで範囲判定。Numberへ変換しない。形式不正400、正常形式で不存在404。

### DES-V2-25：JSON本文・通信形式の検証

**対応REQ：REQ-V2-12、29、34、38**

停止判定後、POSTに `express.json({ limit: 16384, strict: true, inflate: false })` を適用する。16,384バイト以下の有効JSONを入力検証へ、超過413、不正JSON・非オブジェクト・Content-Type不正400、未対応Content-Encoding415。文字数とバイト数は独立判定する。

### DES-V2-31：待機時間・処理期限

**対応REQ：REQ-V2-17～20、33**

| 項目 | 採用値（ローカル） | 起点 |
|---|---:|---|
| AI待機 | 30秒 | AI生成要求開始 |
| ブラウザ待機 | 45秒 | 質問送信開始 |
| サーバー処理期限 | 60秒 | サーバーでの質問受理 |

起点は異なる。サーバー期限後に新たなAI呼び出し・保存を開始しない。AI待機時間はサーバー残り時間を超えないようにする。初回の期限内に開始した保存が期限後に完了することは許容する。追加質問は所有権確認と期限を組み合わせる。DB接続取得3秒、statement_timeout 3秒、lock_timeout 1秒、ドライバquery_timeout 4秒、idle_in_transaction_session_timeout 5秒を採用。DB設定はset_config(...,true)でV2トランザクション内だけに適用し、V1の共有pool設定を変更しない。接続取得期限後に到着したクライアントも返却する。Vercel実行時間上限が条件を満たさない場合はPreviewを有効にしない。

TASK-V2-07実測：AI待機30.011秒、独立ブラウザプローブ45.015秒、サーバー期限504到着60.600秒（DB後処理込み）。60秒は新規AI・保存開始の期限であり、応答到着保証ではない。サーバー期限の分離試験のみ模擬AI上限を90秒に注入し、製品値30秒は維持。接続待機3.003秒、SQL待機3.080秒、行ロック取得を含むHTTP全体1.402秒／履歴1.860秒。DB期限伝達差80.988msに対し250msの安全余裕を採用。AI開始前は残時間から余裕を差し引き、保存直前にも期限を確認する。AI待機中は接続・行ロックを保持しない。実AIの物理的中断、V2画面の45秒処理は後続工程。Preview・複数サーバー正常系は未採用。

### DES-V2-32：会話単位の排他制御

**対応REQ：REQ-V2-09、17、20、33**

プロセス内フラグのみでは複数実行単位を制御できないため、PostgreSQLのprocessing_token（UUID）とprocessing_expires_at（期限）を使用する。ローカル単一プロセス・Preview複数実行単位に対応する案とし、実測を必要とする。

入力・会話存在確認後にUUIDを生成し、条件付きUPDATEで原子的に取得する。

```sql
UPDATE ai_conversations
SET processing_token = $2,
    processing_expires_at = clock_timestamp() + ($3::double precision * interval '1 millisecond')
WHERE id = $1
  AND $3::double precision > 0
  AND (processing_token IS NULL OR processing_expires_at <= clock_timestamp())
RETURNING id, processing_token, processing_expires_at;
```

$1は会話ID、$2は処理UUID、$3は単調時計で測定したサーバー残り時間（ミリ秒）。行ロックを短いトランザクションで取得後、残り時間を再計算してUPDATEへ渡す。DB側の時計で期限を生成し、期限判定はCURRENT_TIMESTAMPでなくclock_timestamp()を用いる。通信・SQL待機による期限の延長を防ぐため、アプリ側でも単調時計による期限をAI開始前・保存開始前・INSERT直前に再確認する。残時間がない場合はROLLBACKし処理を進めない。DBへの伝達遅延による差は実測し、必要な安全余裕を設定する。1件更新のみ進行。0件は不存在・期限超過・先行処理中を区別。安全な取得を確認できなければ拒否する。

### DES-V2-33：追加質問の保存と所有権確認

**対応REQ：REQ-V2-10、16、17、20、23、33**

AI回答取得後、同一トランザクションで会話行をロックし、トークン・期限を確認、往復INSERT、自己の排他解除、COMMITを行う。COMMIT後に201。

```sql
SELECT id, processing_token, processing_expires_at
FROM ai_conversations WHERE id = $1 FOR UPDATE;
```

ロック取得後にDB時刻で再確認し、登録直前にも条件を設ける。

```sql
INSERT INTO ai_conversation_turns (conversation_id, prompt, response_text)
SELECT id, $3, $4 FROM ai_conversations
WHERE id = $1 AND processing_token = $2
  AND processing_expires_at > clock_timestamp()
RETURNING id, conversation_id, prompt, response_text, created_at;
```

```sql
UPDATE ai_conversations
SET processing_token = NULL, processing_expires_at = NULL
WHERE id = $1 AND processing_token = $2;
```

期待件数不一致は正常終了させない。解除は自己トークン一致時のみ。登録と解除は同一トランザクションで確定する。AI呼び出し中はDBトランザクション・行ロックを長時間保持しない。

### DES-V2-34：異常終了・失効・安全な復旧

**対応REQ：REQ-V2-13、16～20、33**

```text
処理なし → 排他取得 → 処理中（token・期限あり）
                           ├─ 正常終了：保存確定
                           ├─ 失敗確定：保存なし
                           └─ 異常終了：期限・状態確認
                                   ↓
                           安全確認後に再開可能
```

| 条件 | 復旧 |
|---|---|
| 正常保存 | 保存トランザクション内で解除 |
| AI失敗 | 保存せず自己トークン解除 |
| 文脈取得失敗 | AI生成せず自己トークン解除 |
| DB保存失敗確定 | ROLLBACK確認後自己トークン解除 |
| プロセス異常終了 | 期限後に条件付きUPDATEで失効 |
| 旧処理の遅延回答 | 所有権確認で拒否・保存しない |
| COMMIT結果不明 | 成否を断定せず安全な状態確認へ |
| DB障害 | 安全確認まで後続質問拒否 |

期限後の引継ぎは行ロック・所有権更新で直列化。先行保存トランザクションの確定と競合しないようにする。期限経過だけで保存失敗とは断定しない。新トークン取得後は旧処理の保存・解除を禁止する。有効な処理の直列化・保存整合性を保証対象とし、外部Geminiで開始済みの処理がAbort後に物理的に停止することまでは保証しない。

### DES-V2-35：初回質問と追加質問の排他制御の違い

**対応REQ：REQ-V2-16、17、20～23、33**

初回はブラウザ二重送信防止とサーバー期限管理のみ（会話単位排他・永続トークンなし）。追加質問はDBトークン・期限で排他。両方とも部分保存を防止するが、独立した初回処理間の重複や厳密な冪等性は保証しない。

### DES-V2-36：保存状態の分類

**対応REQ：REQ-V2-10、13、16、17、21、23**

| 状態 | 判定 | UI |
|---|---|---|
| 保存成功 | 正常な201受信 | 回答表示・履歴更新 |
| 保存失敗確定 | 未保存またはROLLBACK等で失敗確定 | 入力修正・通常送信 |
| 保存結果不明 | 通信断・応答未達・COMMIT不明等 | 履歴確認・重複リスク通知 |

AI回答だけでは成功でない。正常な成功応答が届かなくても保存済みの可能性がある。ブラウザ待機超過、通信断、期限経過、履歴にない、HTTP 500/503だけで失敗確定としない。保存未実施が明確な場合のみsaveState: not_savedを返す。

### DES-V2-37：保存結果不明時の画面・復旧操作

**対応REQ：REQ-V2-17～19、21**

対応受入条件：AC-V2-17-01～06。

```text
保存結果を確認できませんでした
質問と回答が保存されている可能性があります。
再度質問する前に会話一覧または履歴を確認してください。
[会話一覧を確認] [履歴を確認]
同じ内容の質問や会話が重複して保存される可能性があります。
[ ] 重複保存の可能性を理解しました。
```

初回は一覧再取得を案内。保存済み会話が見つかれば選択して再開。見つからなくても失敗断定しない。

追加質問では対象会話の最新履歴取得と先行処理終了または安全な失効・復旧を確認した場合のみ追加質問を許可。processing=trueなら拒否して再確認を案内。最終可否は追加質問APIで再判定する。

保存結果不明状態を保持する画面で通常送信前に明示的な重複リスク確認を求める。確認中止時はAPI呼び出し0回。専用再送ボタン・自動再送なし。会話切替や再取得だけで注意状態を消去しない。確認は今回の通常送信に適用し、新たな結果不明時には再確認する。状態は画面メモリ上で保持し、再読み込み・別タブでの復元は保証外。TASK-V2-10のunknownは発生元ID（初回はnull）と一覧／履歴の確認済み状態を保持し、新規・別会話への切替でも消さない。発生元の確認が済むまでは通常送信を保留する。初回は一覧の正常再取得、追加は発生元の履歴正常取得かつprocessing:falseが必要。確認済みでも通常送信ごとに重複リスクのconfirmを求め、中止時はAPI0回。了承して今回送信を開始したときだけ注意を解除し、新たな結果不明で再設定する。

### DES-V2-38：障害発生時の処理

**対応REQ：REQ-V2-13～18、21、34**

| 条件 | AI生成 | 往復保存 | 動作 |
|---|---|---|---|
| 入力・ID不正 | 0 | なし | 400 |
| 会話不存在 | 0 | なし | 404 |
| デモ停止 | 0 | なし | 503・停止表示 |
| 同一会話処理中 | 0 | なし | 409・履歴確認 |
| 文脈取得失敗 | 0 | なし | 503 |
| AI障害 | 最大1 | なし | 503 |
| AIタイムアウト | 最大1 | なし | 504 |
| 空回答 | 1 | なし | 503 |
| DB保存失敗確定 | 1 | なし | 503・修正送信可 |
| DB保存結果不明 | 1 | 不明 | 履歴確認 |
| ブラウザ通信断 | 不明 | 不明 | 保存結果不明 |
| 保存後応答遮断 | 1 | 保存済み | 画面では結果不明 |
| 失効後の旧処理 | 最大1 | 新規保存禁止 | 失効扱い |

AI再呼び出しによる回答作り直し・既存履歴削除を行わない。

## 7. セキュリティ・公開停止設計

### DES-V2-39：SQLインジェクション・XSS対策

**対応REQ：REQ-V2-12、14、24、30**

SQLは全入力をパラメーター化し、テーブル・列・ORDER BY・LIMITは固定。HTML・SQL構文は文字列として保存・表示（DES-V2-08）。AI回答のコード実行・外部ツール操作は禁止し、Geminiに外部ツール・関数実行権限を付与しない。

### DES-V2-40：機密情報・ログ保護

**対応REQ：REQ-V2-31、32**

秘密値はサーバー環境変数から取得しHTML・JS・JSONへ含めない。

| ログ対象 | 可否 |
|---|---|
| リクエストID・処理種別・HTTP状態・固定エラーコード・処理時間 | 可 |
| 質問・回答本文 | 原則不可 |
| APIキー・DB接続URL・生のSDK/DB例外・処理トークン | 不可 |

例外は安全な分類へ変換。試験記録にも秘密値・機密情報を残さない。

### DES-V2-41：キャッシュ・共有会話の保護

**対応REQ：REQ-V2-01、09、19、31、32、35～37**

全API・V2画面に `Cache-Control: no-store`。Fetchも `cache: 'no-store'` を指定。戻る・進む・復元時に必要に応じ会話情報を無効化し許可状態・一覧を再確認する。停止確認後は一覧・履歴・質問送信状態を解除または消去して停止画面へ。既に閲覧・複製された情報の完全消去は保証しない。

会話分離は利用者別アクセス権限分離ではない。画面に以下を表示する。

> このアプリの会話は利用を許可された環境内で共有されます。個人情報、パスワード、APIキー、その他の機密情報は入力しないでください。質問と直近の会話履歴はAIサービスへ送信されます。

共有方式が利用条件に適合しない場合は公開範囲見直しまたはログイン追加を要件変更として検討する。

### DES-V2-42：環境変数

**対応REQ：REQ-V2-31、35～39**

| 名前 | 用途・区分 |
|---|---|
| DATABASE_URL | 既存DB接続、名称要再確認 |
| GEMINI_API_KEY | 既存Gemini認証 |
| NODE_ENV | 既存Node.js実行環境 |
| VERCEL | 既存Vercel判定 |
| VERCEL_ENV | 既存Production/Preview判定 |
| VERCEL_GIT_COMMIT_REF | 既存ブランチ確認 |
| VERCEL_URL | 既存デプロイURL確認 |
| VERCEL_BRANCH_URL | 既存ブランチURL確認 |
| AI_DEMO_ENABLED | V1ローカル許可、維持 |
| AI_PREVIEW_ENABLED | V1 Preview許可、維持 |
| AI_V2_DEMO_ENABLED | V2ローカル許可、新規案 |
| AI_V2_PREVIEW_ENABLED | V2 Preview許可、新規案 |

許可設定は未設定・空・true以外を拒否。秘密値は記載しない。

### DES-V2-43：V2デモ停止制御

**対応REQ：REQ-V2-35～38**

V1 aiDemoGateのPreviewブランチはfeature/ai-app固定のためV2専用Middlewareを設計する。

```text
V2 API → リクエストID・no-store → デモ停止判定
   ├─ 停止：503 DEMO_DISABLED
   └─ 許可：Encoding → Content-Type → JSON解析 → 入力検証
            → Controller → Service/Model → 正常応答・専用エラー処理
```

停止時は入力検証・SDK初期化・AI・DB接続取得・SQLを行わない。未定義APIも対象。Productionは許可フラグtrueでも停止。

### DES-V2-44：環境別の許可条件

**対応REQ：REQ-V2-35～39**

| 環境 | 条件 | API |
|---|---|---|
| ローカル | 動作対象・開発環境・ループバック・許可あり | 利用可 |
| ローカル | 許可なし | 503 |
| 保護済みPreview | 対象環境・認証済み・許可あり | 利用可 |
| 保護済みPreview | 許可なし | 503 |
| 保護済みPreview | 未認証 | Vercel側拒否 |
| 未保護・保護未確認Preview | 許可不可 | 到達時503 |
| Production | 常時停止 | 503 |
| その他 | 対象外 | 503 |

ローカル：NODE_ENV=development、VERCEL_ENV未設定、AI_V2_DEMO_ENABLED=true、req.socket.remoteAddressがループバック。

Preview：VERCEL=1、VERCEL_ENV=preview、指定V2ブランチ、AI_V2_PREVIEW_ENABLED=true、指定ホスト、実際の認証保護確認済み、標準課題の対象環境であること。対象ブランチは `feature/ai-app-v2` とする。V1の `feature/ai-app` は変更しない。環境変数だけで保護済みと判定しない。許可フラグは実際の保護確認後に設定し、保護変更・解除前に停止と反映を確認する。

### DES-V2-45：停止時の画面

**対応REQ：REQ-V2-01、32、35、36、38**

画面初期化時は操作を無効化し、一覧API成功後に有効化する。TASK-V2-09では一覧・履歴GETにcache:no-storeと10秒の取得待機上限を適用する。取得障害は空状態と区別し、固定メッセージと手動再取得を表示する。pagehideで情報と下書きを消去し、pageshowのpersisted復元で一覧を再確認する。IDと履歴要求番号を照合し、遅れた成功・失敗で別会話を上書きしない。DEMO_DISABLED受信時は「現在AI機能は利用できません」と表示し、一覧・履歴・入力・送信・新規開始を無効化する。既存の会話表示はDES-V2-41に従い消去する。認証で画面アクセス自体が拒否された場合は独自停止表示の対象外。

### DES-V2-46：既存機能の維持・回帰対策

**対応REQ：REQ-V2-27、34、39**

V1（`/ai`、`/ai/`、`POST /api/ai/ask`、`GET /api/ai/history`、`ai_qa_logs`、既存ゲート）、TOP `/`、TODO `/todo`・`/api/v1/todos`、`/api/db-check`、`/db-sample` を維持。追加前後のビルド・既存自動試験・基本動作を確認する。共有DB自体の障害等はV2独立の障害とは扱わない。

## 8. 試験設計

### DES-V2-47：試験方針

**対応REQ：REQ-V2-01～39**

隔離DB・模擬Geminiを原則とし、実AI試験は最小限。単体・API・DB・結合・異常・同時実行・セキュリティ・環境・回帰を確認し、AI呼び出し回数・DB保存件数・処理順序も検証する。具体的な実行コマンド・証跡の取得手順はtasks.mdで定義する。TASK-V2-11で直列実行runnerと57件の名前付きassertion対応監査を実装し、433件合格を確認した。判定はローカル範囲の合格50件、環境停止模擬のみ一部合格4件、Preview未採用の適用対象外3件。TASK-V2-12で371件の回帰、既存Previewの認証付きGET停止503と画面200、未認証保護拒否を確認。Production V2は未配置、認証後Preview POSTは未実測で4件の一部合格を維持。詳細は04_test_results.md TASK-V2-12節。

### DES-V2-48：受入試験一覧

**対応REQ：REQ-V2-01～39**

2026-12-07にTASK-V2-01操作8により現行57件（TEST-DRAFT-01～48、A01～A09）を正式採用した。ID文字列は変更しない。DRAFTは証跡を維持する識別子であり未確定を意味しない。試験仕様の確定と実測の合否は別に管理する。工程別の実測・残部分は04_test_results.mdを正とする。

原本調査：originをfetchし、全取得済みブランチのMarkdown履歴とV2ファイルを検索した。最古のV2要件書はコミット79c3d96のdocs/ai/v2/request.md（Ver.1.9）、次はbc96d75（Ver.2.0）、c32df43のrequirements.mdはVer.2.1だった。指定された要件書Ver.1.6第14章（14.2・14.3）およびVer.1.8は取得できなかった。design.md Ver.1.6／1.8は別文書であり原本の代用にしない。レビュー報告の旧33・34・35・36・44・46・47は原文ではないため照合済みとは扱わない。外部の未提供資料、旧48件の本文・全枝番、Ver.1.8との差分は未確認。確認可能な原本が0件のため57件全体を代替採用する。後日原本が得られた場合は既存IDを維持して対応表を追記する。

| 現行正式試験ID | 対応REQ-V2 | 確認内容 | 期待結果 |
|---|---|---|---|
| TEST-DRAFT-01 | 01 | V2画面表示 | 必要要素・注意事項表示 |
| TEST-DRAFT-02 | 02、21、22 | 新規開始・未送信入力の放棄確認／中止・未保存のまま再読み込み | 空会話・往復の登録なし、確認中止時は入力保持 |
| TEST-DRAFT-03 | 03、22、31 | 同名3件以上・改行／連続空白・絵文字を含む名称の40コードポイント境界 | IDで識別・選択可能、未保存会話を除外、名称生成の追加AI呼出0回 |
| TEST-DRAFT-04 | 04、09 | A・B切替 | 選択会話の履歴のみ |
| TEST-DRAFT-05 | 05 | 再読み込み後の再開 | 一覧から選択・追加質問可能 |
| TEST-DRAFT-06 | 06、25、28 | 21往復以上 | APIは最新20往復降順・画面は古い順 |
| TEST-DRAFT-07 | 03、15 | 一覧0件 | 200・空配列 |
| TEST-DRAFT-08 | 07、10、22、23 | 初回質問 | 会話1・往復1・201 |
| TEST-DRAFT-09 | 07、10、23 | 追加質問 | 同じ会話に往復1・201 |
| TEST-DRAFT-10 | 08、26 | 履歴0・1・5・6往復 | 文脈0・1・5・5往復 |
| TEST-DRAFT-11 | 08、26 | role確認 | user/model交互・最後user |
| TEST-DRAFT-12 | 09、27 | 別会話・V1分離 | 文脈・保存先混入なし |
| TEST-DRAFT-13 | 10 | 保存前の応答 | COMMIT前201なし |
| TEST-DRAFT-14 | 12 | 未指定・null・型不正 | 400・AI/保存0回 |
| TEST-DRAFT-15 | 12 | 空・空白・U+200Bのみ | 400 |
| TEST-DRAFT-16 | 12 | 1・2000・2001文字 | 許可・許可・拒否 |
| TEST-DRAFT-17 | 12 | Unicode境界・内部空白 | コードポイント判定 |
| TEST-DRAFT-18 | 14 | 不正ID | 400・AI/保存0回 |
| TEST-DRAFT-19 | 14、24 | 不存在ID | 404・AI/保存0回 |
| TEST-DRAFT-20 | 29 | JSON境界 | 16384許可・16385拒否 |
| TEST-DRAFT-21 | 29、34 | 不正JSON・通信形式 | 所定4xx |
| TEST-DRAFT-22 | 13、15 | 一覧DB障害 | 503・空状態と区別 |
| TEST-DRAFT-23 | 13、15 | 履歴取得障害 | 503・失敗表示 |
| TEST-DRAFT-24 | 13、26 | 文脈取得失敗 | Gemini0回 |
| TEST-DRAFT-25 | 13、16、18 | AI障害・空回答 | 保存・再試行なし |
| TEST-DRAFT-26 | 16、22 | 初回往復登録失敗 | 部分保存なし |
| TEST-DRAFT-27 | 16、23 | 追加登録失敗 | 既存履歴維持 |
| TEST-DRAFT-28 | 17、23 | COMMIT後応答遮断 | 保存維持・結果不明 |
| TEST-DRAFT-29 | 17、21 | 初回結果不明 | 一覧確認・再開可能 |
| TEST-DRAFT-30 | 17、21 | 追加結果不明 | 履歴・重複確認後通常送信 |
| TEST-DRAFT-31 | 17、18 | 確認中止・再送制御 | API0回・自動再送なし |
| TEST-DRAFT-32 | 11 | 送信連打 | 質問API1回 |
| TEST-DRAFT-33 | 19、32 | 送信中切替・遅延応答 | 切替不可・混入なし |
| TEST-DRAFT-34 | 20 | 同一会話同時送信 | 1件のみAI処理へ |
| TEST-DRAFT-35 | 09、20 | 別会話同時送信 | 独立処理 |
| TEST-DRAFT-36 | 20 | 正常・失敗後排他解除 | 安全に追加質問可能 |
| TEST-DRAFT-37 | 20、33 | 異常終了・期限超過・旧処理復帰 | 安全失効・旧処理保存禁止 |
| TEST-DRAFT-38 | 20、33 | 保存確定と失効競合 | 二重所有・不正解除なし |
| TEST-DRAFT-39 | 17、18、33 | AI・ブラウザ・サーバー期限 | 所定期限・自動再送なし |
| TEST-DRAFT-40 | 24、25、28 | FK・同時刻順序・保存件数 | 孤立なし・安定・削除なし |
| TEST-DRAFT-41 | 30 | SQLインジェクション・XSS | 不正操作・実行なし |
| TEST-DRAFT-42 | 31、32 | 秘密値・配信ファイル・ログ・ブラウザ保存領域、no-store、戻る／進む・復元と停止後取得 | 秘密値露出・古い応答混入なし、復元時に許可状態を再確認し停止時消去 |
| TEST-DRAFT-43 | 35、38 | Production停止 | 全API503・AI/DB0回 |
| TEST-DRAFT-44 | 36、38 | 未許可・対象外 | 全API503・停止画面 |
| TEST-DRAFT-45 | 37 | Preview認証保護 | 未認証拒否・許可利用者のみ |
| TEST-DRAFT-46 | 38 | 停止時不正入力・未定義API | 本文解析前503 |
| TEST-DRAFT-47 | 20、33、37 | 複数実行単位の排他 | 同時実行防止・安全復旧 |
| TEST-DRAFT-48 | 27、34、39 | 回帰 | V1・TOP・TODO等維持 |

45・47の正常系およびA06の実環境有効化操作はPreviewを動作対象とする場合のみ実施。ローカルのみでもPreview・Production停止を確認し、A06の運用順序は模擬確認する。

#### レビュー指摘による補足試験（正式採用済み・ID維持）

| 現行正式試験ID | 対応REQ-V2 | 確認内容 | 期待結果 |
|---|---|---|---|
| TEST-DRAFT-A01 | 08、20、26 | 先行処理COMMIT後に追加質問 | 直前の保存済み往復がcontentsに含まれる |
| TEST-DRAFT-A02 | 17、19、20、33 | ブラウザ待機終了後も先行処理を継続 | 同一会話の後続POSTは409、AI追加0回 |
| TEST-DRAFT-A03 | 36、37、38 | 未保護・保護未確認Preview | 有効化不可、アプリ到達時503、AI/DB0回 |
| TEST-DRAFT-A04 | 13、16、21 | 入力不正・AI障害・保存失敗確定後に修正送信 | 入力保持・修正後に通常送信可能 |
| TEST-DRAFT-A05 | 16、22、33 | 初回質問の期限前後を個別検証 | 期限後の新規保存開始なし、期限内開始の保存完了は許容 |
| TEST-DRAFT-A06 | 35～38 | Preview保護確認→許可、停止反映→保護変更 | 順序違反では有効化・保護解除を行わない |
| TEST-DRAFT-A07 | 13、17、20、33 | 期限後の復旧確認中にDB障害 | 後続503、AI0回、保存成否断定なし。復旧後再確認 |
| TEST-DRAFT-A08 | 12、13、16、30 | NUL・孤立サロゲート・正常ペア、保存不能AI回答 | 不正質問400・AI/DB0回、正常ペア受理、不正回答は保存なし |
| TEST-DRAFT-A09 | 08、13、26、31、33 | 文脈・出力予算境界（設定確定後） | 入力超過422 CONTEXT_LIMIT_EXCEEDED・AI生成0回、出力途中終了503 AI_OUTPUT_LIMIT、いずれも往復保存なし・入力保持・新規会話案内・履歴切捨てなし |

旧版番号はレビュー報告による参考情報であり、正式対応表ではない。

| 報告された旧TEST-V2番号 | 既存TEST-DRAFT参考番号 | 補足TEST-DRAFT |
|---|---|---|
| 33 | 34、36 | A01 |
| 34 | 34、39 | A02 |
| 35 | 44、45 | A03 |
| 36 | 25、27 | A04 |
| 44（枝番未確認） | 39 | A05 |
| 46 | 45、46 | A06 |
| 47 | 37、38 | A07 |


#### 2026-12-07 現行試験採用・網羅性対応表

判断：操作8による全57件の代替採用。旧版の照合済み範囲は0件、未確認範囲は旧48件・全枝番・Ver.1.8との差分。旧IDとの同一性は推定しない。以下のDES番号はDES-V2-の接尾番号。57件の対応REQとDES-V2-51を照合し、39要件すべてに試験を割り当てた。試験02・03・42には放棄／再読み込み、名称生成、ブラウザ復元の具体条件を補記した。追加IDは不要。Unicode・JSON・ID境界はDES-V2-49、6件のACはDES-V2-50を併用する。

| 対応REQ | 対応DES | 現行正式試験ID |
|---|---|---|
| REQ-V2-01 | 01、05、41、45 | TEST-DRAFT-01 |
| REQ-V2-02 | 05～07、11、28 | TEST-DRAFT-02 |
| REQ-V2-03 | 05、07、10、17、20 | TEST-DRAFT-03、TEST-DRAFT-07 |
| REQ-V2-04 | 06、07、12 | TEST-DRAFT-04 |
| REQ-V2-05 | 07、10、12 | TEST-DRAFT-05 |
| REQ-V2-06 | 05、07、12、21 | TEST-DRAFT-06 |
| REQ-V2-07 | 11、13、26、28、29 | TEST-DRAFT-08、TEST-DRAFT-09 |
| REQ-V2-08 | 13、21、26、27 | TEST-DRAFT-10、TEST-DRAFT-11、TEST-DRAFT-A01、TEST-DRAFT-A09 |
| REQ-V2-09 | 07、08、12、13、21、29、30、32 | TEST-DRAFT-04、TEST-DRAFT-12、TEST-DRAFT-35 |
| REQ-V2-10 | 11、13、22、28、29、33、36 | TEST-DRAFT-08、TEST-DRAFT-09、TEST-DRAFT-13 |
| REQ-V2-11 | 06、28～30 | TEST-DRAFT-32 |
| REQ-V2-12 | 14、19、23、25、49 | TEST-DRAFT-14、TEST-DRAFT-15、TEST-DRAFT-16、TEST-DRAFT-17、TEST-DRAFT-A08 |
| REQ-V2-13 | 15、26、27、34、36、38 | TEST-DRAFT-22、TEST-DRAFT-23、TEST-DRAFT-24、TEST-DRAFT-25、TEST-DRAFT-A04、TEST-DRAFT-A07、TEST-DRAFT-A08、TEST-DRAFT-A09 |
| REQ-V2-14 | 12～15、24 | TEST-DRAFT-18、TEST-DRAFT-19 |
| REQ-V2-15 | 06、07、10、12、38 | TEST-DRAFT-07、TEST-DRAFT-22、TEST-DRAFT-23 |
| REQ-V2-16 | 11、22、33～36、38 | TEST-DRAFT-25、TEST-DRAFT-26、TEST-DRAFT-27、TEST-DRAFT-A04、TEST-DRAFT-A05、TEST-DRAFT-A08 |
| REQ-V2-17 | 31～37、50 | TEST-DRAFT-28、TEST-DRAFT-29、TEST-DRAFT-30、TEST-DRAFT-31、TEST-DRAFT-39、TEST-DRAFT-A02、TEST-DRAFT-A07 |
| REQ-V2-18 | 27、30、37、38 | TEST-DRAFT-25、TEST-DRAFT-31、TEST-DRAFT-39 |
| REQ-V2-19 | 06、08、30 | TEST-DRAFT-33、TEST-DRAFT-A02 |
| REQ-V2-20 | 13、31～35 | TEST-DRAFT-34、TEST-DRAFT-35、TEST-DRAFT-36、TEST-DRAFT-37、TEST-DRAFT-38、TEST-DRAFT-47、TEST-DRAFT-A01、TEST-DRAFT-A02、TEST-DRAFT-A07 |
| REQ-V2-21 | 06、07、22、30、37 | TEST-DRAFT-02、TEST-DRAFT-29、TEST-DRAFT-30、TEST-DRAFT-A04 |
| REQ-V2-22 | 11、16、17、20、22 | TEST-DRAFT-02、TEST-DRAFT-03、TEST-DRAFT-08、TEST-DRAFT-26、TEST-DRAFT-A05 |
| REQ-V2-23 | 16、18、22、33 | TEST-DRAFT-08、TEST-DRAFT-09、TEST-DRAFT-27、TEST-DRAFT-28 |
| REQ-V2-24 | 18、19、22、24 | TEST-DRAFT-19、TEST-DRAFT-40 |
| REQ-V2-25 | 10、12、19、21 | TEST-DRAFT-06、TEST-DRAFT-40 |
| REQ-V2-26 | 21、26、27 | TEST-DRAFT-10、TEST-DRAFT-11、TEST-DRAFT-24、TEST-DRAFT-A01、TEST-DRAFT-A09 |
| REQ-V2-27 | 02、03、16、19、26、46 | TEST-DRAFT-12、TEST-DRAFT-48 |
| REQ-V2-28 | 16、21 | TEST-DRAFT-06、TEST-DRAFT-40 |
| REQ-V2-29 | 14、15、25、49 | TEST-DRAFT-20、TEST-DRAFT-21 |
| REQ-V2-30 | 08、19、24、39 | TEST-DRAFT-41、TEST-DRAFT-A08 |
| REQ-V2-31 | 08、27、40～42 | TEST-DRAFT-03、TEST-DRAFT-42、TEST-DRAFT-A09 |
| REQ-V2-32 | 06、08、30、41、45 | TEST-DRAFT-33、TEST-DRAFT-42 |
| REQ-V2-33 | 27、31～35 | TEST-DRAFT-37、TEST-DRAFT-38、TEST-DRAFT-39、TEST-DRAFT-47、TEST-DRAFT-A02、TEST-DRAFT-A05、TEST-DRAFT-A07、TEST-DRAFT-A09 |
| REQ-V2-34 | 02、03、15、25、38、46 | TEST-DRAFT-21、TEST-DRAFT-48 |
| REQ-V2-35 | 42～45 | TEST-DRAFT-43、TEST-DRAFT-A06 |
| REQ-V2-36 | 42～45 | TEST-DRAFT-44、TEST-DRAFT-A03、TEST-DRAFT-A06 |
| REQ-V2-37 | 41、43、44 | TEST-DRAFT-45、TEST-DRAFT-47、TEST-DRAFT-A03、TEST-DRAFT-A06 |
| REQ-V2-38 | 25、43、44 | TEST-DRAFT-43、TEST-DRAFT-44、TEST-DRAFT-46、TEST-DRAFT-A03、TEST-DRAFT-A06 |
| REQ-V2-39 | 02、03、42、46 | TEST-DRAFT-48 |

AC-V2-17-01→28、02→29・30、03→29、04→31、05→30・31、06→30・36～38。ACの具体的な操作と期待結果はDES-V2-50およびtasks.md §4.3を正とする。現行要件に対する網羅性確認であり、旧版の欠落なしを証明するものではない。

### DES-V2-49：Unicode・JSON境界試験データ

**対応REQ：REQ-V2-12、14、29**

| Unicode入力 | 正規化・判定 |
|---|---|
| 空文字・半角空白・全角空白・タブ・改行のみ | 拒否 |
| U+200Bのみ、空白とU+200B混合のみ | 拒否 |
| 前後空白付きa、前後U+200B付きa | aとして許可 |
| 内部U+200B付きab | 内部文字保持 |
| U+200C、U+200D、U+2060、U+3164、U+2800のみ（各個別） | 文字数要件上許可 |
| U+0000、孤立上位／下位サロゲート | 400・AI/DB0回 |
| 正しいサロゲートペア（絵文字等） | 他条件を満たせば許可 |
| ASCII2,000個 | 許可 |
| ASCII2,001個 | 拒否 |
| 絵文字2,000個 | 他条件を満たせば許可 |
| 絵文字2,001個 | 拒否 |

UTF-16コードユニット数とUnicodeコードポイント数の違いを確認する。

| JSON本文サイズ | 期待結果 |
|---:|---|
| 16,383バイト | 許可 |
| 16,384バイト | 許可 |
| 16,385バイト | 413 |

有効な質問のJSONに構文上許容される末尾空白を追加し、Buffer.byteLength(body, 'utf8')で測定する。未知プロパティで調整しない。

| ID | 期待結果 |
|---|---|
| 1、9223372036854775807 | 形式正常 |
| 9223372036854775808、0、-1、1.5、1e3、001、abc | 400 |

形式正常でも不存在なら404。

### DES-V2-50：保存結果不明の受入条件対応

**対応REQ：REQ-V2-17、18、20、21**

| AC ID | 対応DES-V2 | 現行正式試験番号 | 内容 |
|---|---|---|---|
| AC-V2-17-01 | 36、37 | 28 | 保存済みの可能性表示 |
| AC-V2-17-02 | 37 | 29、30 | 一覧・履歴確認案内 |
| AC-V2-17-03 | 07、37 | 29 | 保存済み会話再開 |
| AC-V2-17-04 | 30、37 | 31 | 自動・専用再送禁止 |
| AC-V2-17-05 | 37 | 30、31 | 重複リスク明示確認 |
| AC-V2-17-06 | 32～34、37 | 30、36～38 | 最新履歴・先行処理確認 |

DBで保存有無を確認しブラウザの結果不明表示と区別する。

## 9. 要件対応表・未確認事項・引き継ぎ

### DES-V2-51：REQ・DESトレーサビリティ

**対応REQ：REQ-V2-01～39**

DES番号はDES-V2-に続く番号を示す。

| REQ ID | 概要 | 主な対応DES |
|---|---|---|
| REQ-V2-01 | V2専用画面 | 01、05、41、45 |
| REQ-V2-02 | 新規開始 | 05～07、11、28 |
| REQ-V2-03 | 一覧 | 05、07、10、17、20 |
| REQ-V2-04 | 切替 | 06、07、12 |
| REQ-V2-05 | 再開 | 07、10、12 |
| REQ-V2-06 | 最新20往復 | 05、07、12、21 |
| REQ-V2-07 | 初回・追加質問 | 11、13、26、28、29 |
| REQ-V2-08 | 最新5往復文脈 | 13、21、26、27 |
| REQ-V2-09 | 混入防止 | 07、08、12、13、21、29、30、32 |
| REQ-V2-10 | 保存後応答 | 11、13、22、28、29、33、36 |
| REQ-V2-11 | 二重送信防止 | 06、28～30 |
| REQ-V2-12 | 質問検証 | 14、19、23、25、49 |
| REQ-V2-13 | 障害分類 | 15、26、27、34、36、38 |
| REQ-V2-14 | ID検証 | 12～15、24 |
| REQ-V2-15 | 空状態・障害区別 | 06、07、10、12、38 |
| REQ-V2-16 | 部分保存防止 | 11、22、33～36、38 |
| REQ-V2-17 | 保存結果不明 | 31～37、50 |
| REQ-V2-18 | 自動再試行禁止 | 27、30、37、38 |
| REQ-V2-19 | 送信中切替禁止 | 06、08、30 |
| REQ-V2-20 | 同時送信・復旧 | 13、31～35 |
| REQ-V2-21 | 放棄・失敗時入力 | 06、07、22、30、37 |
| REQ-V2-22 | 初回永続化 | 11、16、17、20、22 |
| REQ-V2-23 | 質問・回答関連付け | 16、18、22、33 |
| REQ-V2-24 | 孤立防止 | 18、19、22、24 |
| REQ-V2-25 | 安定順 | 10、12、19、21 |
| REQ-V2-26 | 同一会話文脈 | 21、26、27 |
| REQ-V2-27 | V1・V2分離 | 02、03、16、19、26、46 |
| REQ-V2-28 | 取得・保存件数区別 | 16、21 |
| REQ-V2-29 | JSON上限 | 14、15、25、49 |
| REQ-V2-30 | SQLインジェクション・XSS | 08、19、24、39 |
| REQ-V2-31 | 機密保護 | 08、27、40～42 |
| REQ-V2-32 | キャッシュ・遅延応答 | 06、08、30、41、45 |
| REQ-V2-33 | 期限・待機 | 27、31～35 |
| REQ-V2-34 | 障害波及防止 | 02、03、15、25、38、46 |
| REQ-V2-35 | Production停止 | 42～45 |
| REQ-V2-36 | 未許可停止 | 42～45 |
| REQ-V2-37 | Preview保護 | 41、43、44 |
| REQ-V2-38 | 停止優先 | 25、43、44 |
| REQ-V2-39 | 既存維持 | 02、03、42、46 |

全39要件に対応する設計を定義する。試験設計DES-V2-47～50は共通適用。

### DES-V2-52：未決事項管理

**対応REQ：REQ-V2-01、12、17、20、29、31、33～39**

| 管理ID | 確認事項 | 現在の設計・状況 |
|---|---|---|
| OPEN-V2-01 | 共有会話の適用範囲 | 要確認 |
| OPEN-V2-02 | 初回会話作成 | 要件採用案に従う |
| OPEN-V2-03 | 名称最大文字数 | 40コードポイント採用、TASK-V2-02のDB境界試験合格 |
| OPEN-V2-04 | 一覧上限・保持期間 | 2026-12-07：今週のローカル専用DBで全件取得・自動削除なし。長期／大規模運用は対象外、必要時に要件見直し |
| OPEN-V2-05 | V1関連ファイル | 2026-12-07：Controller・Error・UI・Model・Router・SQL・既存試験の配置と実装を確認。実HTTP27チェック合格、実AI201と保存／履歴一致を含む（04_test_results.md） |
| OPEN-V2-06 | SDK・モデル | TASK-V2-08でSDK 3.6.1／gemini-3.5-flash-liteの実接続合格。WindowsではNode --use-system-caが必要 |
| OPEN-V2-07 | 期限 | TASK-V2-07で30・45・60秒をローカル採用・実測済み。DES-V2-31参照 |
| OPEN-V2-08 | Vercel実行時間上限 | ローカルのみ採用のため対象外。Preview有効化前に再確認 |
| OPEN-V2-09 | 実行環境 | 2026-12-07：ローカル単一プロセスを採用。Preview正常系・複数実行単位は対象外、環境停止試験は必須 |
| OPEN-V2-10 | ブランチ | 2026-12-07：feature/ai-app-v2、起点68593ce。TASK-V2-01は25ab387、02はa516afe、03は8e769df、04は6574bbf、05はd304593、06は630a641、07はf2502db、08は5039b16、09はbe5e90b、10は1cfd469でpush済み |
| OPEN-V2-11 | Preview保護・ホスト | 要実環境確認 |
| OPEN-V2-12 | DB接続・SQL待機 | TASK-V2-07で接続3秒・SQL3秒・ロック1秒・ドライバ4秒・アイドルTX5秒採用、実測済み |
| OPEN-V2-13 | 排他・時刻整合性 | TASK-V2-07でローカル・独立DB接続の競合／旧処理復帰／復旧を検証済み。Preview複数実行単位は対象外 |
| OPEN-V2-14 | TEST-V2-01～48 | 2026-12-07：現行57件正式採用済み（DES-V2-48）。旧版原文・枝番・Ver.1.8差分は未取得、照合0件。旧版未照合のみを理由とする移行保留は不要。原本取得後にIDを維持して追記 |
| OPEN-V2-15 | 残留リスク | 2026-12-07：DEC-V2-12として04_test_results.mdに記録。期限2026-12-13、残り32.5時間を確保する条件付き計画 |
| OPEN-V2-16 | SQL番号・配置 | 2026-12-07：既存000・010・020・030と重複なし。040をTASK-V2-02で作成・専用DBへ適用、制約・索引試験合格 |
| OPEN-V2-17 | 設計書名 | design.mdに統一済み（要件Ver.2.0） |
| OPEN-V2-18 | 保存不能文字 | 拒否方針決定・実装試験待ち |
| OPEN-V2-19 | HTTPエラー仕様 | V1命名・形式整合要確認 |
| OPEN-V2-20 | 授業時間内実現性 | TASK-V2-01でDEC-V2-11・12を記録し工程見積り。ローカル先行を推奨 |
| OPEN-V2-21 | 文脈総量・Gemini入力／出力上限・費用 | TASK-V2-08で入力32KiB・8,192トークン、出力1,024トークン採用、境界／実接続合格。費用と保証条件はDES-V2-27 |

要件保証範囲を変更する場合は要件定義書を更新し、設計だけで無断変更しない。

### DES-V2-53：発展課題との分離

**対応REQ：REQ-V2-01、27、34、39（既存・標準機能維持）**

発展課題EXT-V2-01～13と保証対象外は `requirements.md` 第4章・第10.5節を正とする。標準課題完了後に検討し、不要なAPI・テーブル・列・依存ライブラリを先行追加しない。

### DES-V2-54：設計レビュー完了条件

**対応REQ：REQ-V2-01～39**

設計レビューではREQ・AC対応、画面・API・DB・保存・排他・停止方式、従来TEST IDの引き継ぎまたは現行試験の正式採用、未決事項・残留リスクを確認する。開発開始条件は `requirements.md` 第13章を参照。工程分割、TASK-V2 ID、変更対象、実装コード、PowerShell確認方法・期待結果、隔離DB準備・公開前確認は `tasks.md` で定義する。

## 10. 改訂履歴

| Ver. | 日付 | 内容 |
|---|---|---|
| 1.0 | 2026-12-02 | 初版 |
| 1.1 | 2026-12-02 | レビュー条件・未決事項の表現整理 |
| 1.2 | 2026-12-02 | B案簡潔版。重複統合・表集約・文書分担。要件Ver.2.0に対応 |
| 1.3 | 2026-12-03 | レビュー反映：API降順、DB基準期限、保存不能文字、文脈予算、ブランチ統一、補足試験 |
| 1.4 | 2026-12-03 | 教員確認条件を除外、AI上限超過時のエラーと試験を具体化 |
| 1.5 | 2026-12-04 | 未決事項の確認工程を明確化し要件Ver.2.3に対応 |
| 1.6 | 2026-12-04 | 正式試験ID・枝番の照合と文書反映をTASK-V2-02開始前へ前倒し。要件Ver.2.4に対応 |
| 1.7 | 2026-12-04 | 原本未取得時の現行試験採用手順を追加。要件Ver.2.5に対応 |
| 1.8 | 2026-12-06 | 代替採用範囲の限定・正式採用後のDRAFT接頭辞の定義。要件Ver.2.6に対応 |
| 1.9 | 2026-12-07 | TASK-V2-01：原本調査・現行57件正式採用、REQ/DES対応表、実行環境・ブランチ記録 |
| 1.10 | 2026-12-07 | TASK-V2-02のSQL040・DB試験と名称40コードポイント採用、ブランチpush状況を記録 |
| 1.11 | 2026-12-07 | TASK-V2-03の停止優先・入力検証と開発途中501応答を記録。V1と分離したRouterを追加 |
| 1.12 | 2026-12-07 | TASK-V2-04一覧・履歴の単一SQLスナップショットと安全側processing、一覧規模・保持方針を記録 |
| 1.13 | 2026-12-07 | TASK-V2-05初回POST・原子保存・期限確認、模擬AI注入と実接続未実装範囲を記録 |
| 1.14 | 2026-12-07 | TASK-V2-06の文脈Model・Serviceと0/1/5/6往復contents検証、07での統合条件を記録 |
| 1.15 | 2026-12-07 | 追加POST・DB排他・安全な履歴復旧、DB待機上限と期限実測を記録 |
| 1.16 | 2026-12-07 | TASK-V2-08の実SDK接続・予算・中断条件・Windows起動条件を記録 |
| 1.17 | 2026-12-08 | TASK-V2-09の画面・手動再開・取得失敗・停止／復元制御と検証範囲を記録 |
| 1.18 | 2026-12-08 | TASK-V2-10の質問送信・保存状態分類・重複確認・45秒中断・安全な操作復帰を記録 |
| 1.19 | 2026-12-08 | TASK-V2-11の433件再実測、57件の証跡監査と実環境未実施の切り分けを記録 |

| 1.20 | 2026-12-08 | TASK-V2-12：DBなし起動、環境10条件・回帰371件、既存Preview修正と未検証範囲 |

## TASK13追加：停止試験の永続計測（2026-12-09）

AI入口・countTokens・generateContent・V2 DB接続取得・SQL試行をAsyncLocalStorageの要求コンテキストに関連付ける。認証済み計測ヘッダーを持つ要求だけを対象とし、要求ID・試験ID・配置SHA・起動UUID・イベントUUID・連番・各回数をV2保存先とは別のai_v2_audit DBへ非サンプリングでINSERTする。専用writerはINSERT権限のみ。質問・回答・SQL本文・資格情報は記録しない。

操作前イベントのCOMMIT受領を待って操作を開始する。要求受付と終了も永続化し、終了受領前にHTTP応答を完了しない。受付失敗は業務処理を開始せず、途中失敗は計測無効とする。トランザクション後処理の受領失敗は接続を破棄する。実行済み操作の成功/失敗を問わず試行を数える。計測が操作を止めた場合も試行イベントは残るため、0回と誤判定しない側へ倒す。

クライアント要求一覧・配置SHA・環境と受付/終了・連番・イベント一意性・各カウンターを独立照合する。欠落・重複・未終了・invalidは0回にしない。独立したDBも共有Neon computeの費用を消費する。通常要求の動作と費用を変えないため、計測ヘッダーなしでは収集しない。AI_V2_AUDIT_*はデモ許可フラグではなく、有効化を認めない。正例・SDK/DB失敗・収集障害・3プロセス/再起動を専用DBで検証する。
