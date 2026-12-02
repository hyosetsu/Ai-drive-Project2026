# AI質問機能 テスト結果記録

- 対象リポジトリ：`hyosetsu/Ai-drive-Project2026`
- 対象ブランチ：`feature/ai-app`
- 記録対象：**TASK-01〜TASK-12（各工程の実装と検証結果）**
- 実施日：2026-11-18、2026-11-25、2026-12-01〜02（日本時間）
- 記録根拠：会話で提示されたビルド・HTTP応答・画面操作の報告、およびローカルで実行したビルド・自動テスト・HTTP・Chromeの実測
- 判定方針：実測・操作報告・静的確認・未実施を区別する。未測定の値を補完しない。

## TASK-01：共通ひな型・デモ停止ゲート

### 対応要件・設計

- 要件：`REQ-AI-F011`, `F012`, `N001`, `N002`, `N004`, `N005`, `N006`
- 設計：`DES-AI-001`, `002`, `006`, `007`, `009`
- 作業目的：AI Routerを既存本文解析より前に登録し、デモ停止時は本文解析・AI/DBアクセスより先に質問・履歴APIを503 `DEMO_DISABLED`で拒否する。既存TOP・TODOを壊さない。

### 事前状態と変更内容

GitHubの`feature/ai-app`において、着手前の`index.ts`にはAI Router登録がなく、`src/apps/ai/`の対象3ファイルは存在しなかった（GitHubでの事前確認）。

| 変更対象 | TASK-01での変更 |
| --- | --- |
| `index.ts` | `aiRouter`をimportし、既存の`express.urlencoded`、`express.static`より前に`app.use('/api/ai', aiRouter)`を登録 |
| `src/apps/ai/aiRouter.ts`（新規） | AI専用Router、停止ゲート、ヘッダー検査、POST `/ask`の16,384バイトJSONパーサー、暫定404、AI専用エラー処理の順で登録 |
| `src/apps/ai/aiMiddleware.ts`（新規） | `requestId`、`Cache-Control: no-store`、デモ許可判定、Content-EncodingおよびContent-Type検査 |
| `src/apps/ai/aiError.ts`（新規） | `success:false`の公開用JSONエラー形式、JSON解析エラーの分類、安全な最終エラー応答 |

既存TOP・TODO・DB実装、DB設定、秘密ファイル、公開環境設定への変更はTASK-01の範囲に含めていない。質問・履歴の本処理、Gemini SDK、AI用DBモデルは未実装。

### 実行・実測結果

| 試験ID | 条件・実行コマンド等 | 期待結果 | 報告された実際の結果 | 判定 |
| --- | --- | --- | --- | --- |
| T01-01 | `npm run build` | `tsc`がエラーなく終了 | `> tsc`の後、エラーなしでPowerShellプロンプトに復帰 | **合格** |
| T01-02 | `GET /api/ai/history`（停止時、初回ブラウザ確認） | `DEMO_DISABLED`のJSON | `success:false`、`error.code: DEMO_DISABLED`を表示。初回はHTTPステータス未記録 | **応答JSON合格、初回HTTP未記録** |
| T01-03 | `POST /api/ai/ask`（停止時、PowerShell） | HTTP 503／`DEMO_DISABLED` | `StatusCode: 503`を開発者が報告 | **合格（ステータス）** |
| T01-04 | `GET /api/ai/unknown`（停止時、`curl.exe -i`） | 404より先に503／`DEMO_DISABLED` | **503**、`DEMO_DISABLED`、`no-store`、JSONレスポンス、requestIdあり | **合格** |
| T01-05 | `POST /api/ai/ask` に不正JSON `{invalid`（停止時） | JSON解析より先に503／`DEMO_DISABLED` | **503**、`DEMO_DISABLED`、`no-store`、JSONレスポンス | **合格** |
| T01-06 | Production相当（`NODE_ENV=production`、`AI_DEMO_ENABLED=true`で起動する手順を案内）で`POST /api/ai/ask` | 許可フラグにかかわらず503／`DEMO_DISABLED` | **503**、`DEMO_DISABLED`、`no-store`。2026-11-18 15:34:38 JST相当 | **合格（提示された設定で起動した前提）** |
| T01-07 | 同条件の`GET /api/ai/history` | 503／`DEMO_DISABLED` | **503**、`DEMO_DISABLED`、`no-store`。2026-11-18 15:34:44 JST相当 | **合格（提示された設定で起動した前提）** |
| T01-08 | `POST /api/ai/ask` に`application/x-www-form-urlencoded`、`question=test`を送信（停止時） | Content-Typeや本文解析より先に503／`DEMO_DISABLED` | **503**、`DEMO_DISABLED`、`no-store`。2026-11-18 15:35:25 JST相当 | **合格** |
| T01-09 | `GET /` | TOP画面が従来どおり表示 | 開発者からTOP画面正常表示との報告 | **合格（操作報告）** |
| T01-10 | `/todo`の一覧取得・登録・更新・削除 | 既存のTODO CRUDが従来どおり動作 | 開発者から4操作とも正常との報告 | **合格（操作報告）** |
| T01-11 | `src/apps/ai`内のファイル一覧および`pool.query`、`generateContent`、`aiService`、`aiModel`、DB import等の文字列検索 | TASK-01にAI用のGemini・DB呼出処理がない | `aiError.ts`、`aiMiddleware.ts`、`aiRouter.ts`の3件のみ。指定パターンの検索結果なし | **合格（静的確認のみ）** |

#### 応答の安全性に関する観察

- HTTP実測の503応答には`Content-Type: application/json; charset=utf-8`と`Cache-Control: no-store`が存在した。
- `requestId`は提示された複数リクエストで異なるUUID形式の値だった。値は本記録に転記しない。
- 提示されたAI API応答にスタックトレース、接続文字列、APIキー、質問全文は含まれていない。
- Gemini・AI用DB Modelはこの工程では未実装で、静的検索でもAI用の呼出処理は検出されなかった。ただし**スタブ・スパイによる実行時呼出0回の計測は未実施**。既存TOP/TODOのDBアクセスとは区別する。

### 未検証・条件付き事項

| 項目 | 状態・理由 |
| --- | --- |
| Production相当の起動環境値そのものの実測証跡 | **未記録**。コマンドで指定する手順を案内し、その後に503の実測結果が提出された。実際の環境値はログに表示・保存していない |
| 実際のProduction／Previewへのアクセス | **未実施**。ホスティングの設定・公開状態は変更していない。Previewの認証保護は未決 |
| Gemini・DBスタブ／スパイ呼出回数 | **未実施**。TASK-01では呼出処理未実装の静的確認のみ |
| 停止時の大容量JSON／Content-Encodingの直接試験 | **未実施**。ゲートの先行順は未知URL、不正JSON、urlencodedで確認 |
| デモ許可時の404・400・413・415等 | **未実施**。本処理未実装のため、別途試験する |
| TODOの10KB+1入力拒否、既存DBサンプル、既存404・異常系の詳細回帰 | **未実施**。TODO CRUDとTOP表示は確認済み |
| Production相当テスト後の環境変数復旧・通常起動の再確認 | **報告未取得**。元の値に復旧し、必要なら`npm run dev`を再起動して確認する |
| Gemini APIキーなしでの新規起動の実測 | **未実施**。ゲート外のSDK初期化はコード上未追加 |

### 総合判定と残事項

**TASK-01：コード反映済み、主要受入試験に合格。実際の公開環境・実行時計測など未検証事項を残す。**

- ビルドと停止ゲートの優先順位、Production相当での両API停止、TOP/TODOの主要回帰を確認した。
- AI用のGemini・DBアクセスが未実装であることは静的に確認した。これを実行時の呼出0回測定済みと表現しない。
- 検証記録は会話で報告された範囲に限定し、秘密ファイルの内容・環境変数の値・APIキー等を保存していない。
- **TASK-02以降の実装は行っていない**。


---

## TASK-02：AI履歴DB土台・履歴取得API（2026-11-18）

- 対応要件：REQ-AI-D001/D002/D003/D004/D005、REQ-AI-F007/F008/F009、REQ-AI-N001/N005
- 対応設計：DES-AI-002/004/005/006
- 実装範囲：DDL、共有Poolを使用するModel、GET /api/ai/history、公開項目の変換、履歴障害応答
- 注意：今回の依頼に従い、従来設計の `question/answer` 列・`data` 配列ではなく、`prompt/response_text` 列・`items` 配列を採用。後続UI/INSERT実装は新形式との整合確認が必要

### 変更内容と事前状態

- 事前：TASK-01で履歴GETは未実装、AI用SQLとModel/Controllerは存在しなかった
- 新規：`sql/ai/030_create_ai_qa_logs.sql`（CREATE TABLE IF NOT EXISTS、制約、降順複合索引）
- 新規：`src/apps/ai/aiModel.ts`（固定20件SELECT、DB列→API列変換、将来用パラメータ付き1行INSERT）
- 新規：`src/apps/ai/aiController.ts`（成功200/空配列、障害500/503）
- 更新：`src/apps/ai/aiRouter.ts`（デモゲートより後にGET履歴を追加）
- 更新：`src/apps/ai/aiError.ts`（HISTORY_UNAVAILABLEを追加）
- 変更していない：`db.ts`、`index.ts`、既存TODO、環境変数、デプロイ設定

### 試験結果（2026-11-18、開発者から提示された実測／操作報告）

| 試験ID | 条件・確認方法 | 期待結果 | 報告された実結果 | 判定 |
| --- | --- | --- | --- | --- |
| TASK02-STATIC-01 | GitHubでTASK-02の変更5ファイルを再取得 | SQL、Model、Controller、Router、Errorの反映を確認 | 5ファイルをGitHubから取得・内容確認 | **合格（静的確認）** |
| TASK02-BUILD | `npm run build` | `tsc`がエラーなく終了 | `> tsc`後、エラーなしでPowerShellプロンプトに戻った | **合格** |
| TASK02-DB-01 | `information_schema.columns`から表定義を確認 | id BIGINT IDENTITY ALWAYS、prompt・response_text TEXT、created_at TIMESTAMPTZ、全列NOT NULL | 指定4列・データ型・IDENTITY・DEFAULT CURRENT_TIMESTAMP・NOT NULLを確認 | **合格（DB定義照会）** |
| TASK02-DB-INDEX | `pg_constraint`／`pg_indexes`を確認 | PK、prompt/response_text CHECK、複合降順インデックス | `ai_qa_logs_pkey`、2件のCHECK、`idx_ai_qa_logs_created_id`（created_at DESC, id DESC）を確認 | **合格（DB定義照会）** |
| TASK02-API-01 | `curl.exe -i http://localhost:3000/api/ai/history`（デモ許可時） | HTTP 200、`success:true`、`items:[]` | **HTTP 200 OK**、`{"success":true,"items":[]}`、`Cache-Control: no-store`。応答日時 2026-11-18 15:46:09 JST | **合格** |
| TASK02-SQL-ORDER | `generate_series(1,25)`を使うWITH句の模擬履歴（同一created_at）に対して`ORDER BY created_at DESC, id DESC LIMIT 20` | 20件、ID 25→6 | 20件、ID 25から6まで1ずつ降順 | **合格（SQLロジックのみ）** |
| TASK02-CHECK-A | `INSERT (prompt='', response_text='test response')` | prompt CHECK違反 | SQLSTATE `23514`、`ai_qa_logs_prompt_length_chk` | **合格（制約違反を確認）** |
| TASK02-CHECK-B | `INSERT (prompt=repeat('A',2001), response_text='test response')` | prompt CHECK違反 | SQLSTATE `23514`、`ai_qa_logs_prompt_length_chk` | **合格（制約違反を確認）** |
| TASK02-CHECK-C | `INSERT (prompt='test prompt', response_text='')` | response CHECK違反 | SQLSTATE `23514`、`ai_qa_logs_response_nonempty_chk` | **合格（制約違反を確認）** |
| TASK02-API-03A | 停止時`POST /api/ai/ask` | HTTP 503、`DEMO_DISABLED` | HTTP 503、`DEMO_DISABLED`、`no-store`。応答日時 2026-11-18 15:51:29 JST | **合格** |
| TASK02-API-03B | 停止時`GET /api/ai/history` | HTTP 503、`DEMO_DISABLED` | HTTP 503、`DEMO_DISABLED`、`no-store`。応答日時 2026-11-18 15:51:35 JST | **合格** |
| TASK02-REG-01 | `/`、`/todo`、TODO一覧・登録・完了更新・削除 | 既存動作を維持 | TOP/TODO表示、TODO一覧・登録・更新・削除すべて正常との操作報告 | **合格（操作報告）** |
| TASK02-REG-02 | `/api/v1/todos/unknown` | 既存仕様の404 `NOT_FOUND` | `success:false`、`error.code: NOT_FOUND`を確認。HTTPステータスそのものは提示されていない | **JSON確認済み／HTTPステータス未記録** |

#### CHECK制約試験の実行状態・注意

- Aでは`BEGIN`、`SAVEPOINT test_case`の成功が報告された。B/CもSAVEPOINTまで同様との報告。
- 3ケースともINSERTは制約違反（SQLSTATE `23514`）で拒否された。エラーに表示されたID 1、2、3はIDENTITYシーケンスの採番結果を示し、挿入成功の証拠ではない。
- SQL Editorが失敗後の`ROLLBACK TO SAVEPOINT`／`ROLLBACK`を実行したか、および試験後のトランザクション状態は**未確認**。必要なら同一セッションで`ROLLBACK;`を単独実行して確認する。
- WHEN句で模擬した25件は`ai_qa_logs`へINSERTしていない。この結果は**実テーブルを通るModel/APIの21件以上の試験ではない**。
- CHECKのエラー出力にはテスト用の入力断片が含まれたが、APIキー・DB接続情報は提示されていない。本記録では長文のテスト入力やrequestIdの具体値を転載しない。

### 未検証・保留事項（合格として数えない）

| 項目 | 状態と理由 |
| --- | --- |
| 実テーブルに21件以上存在する場合の`GET /api/ai/history` | **未実施**。SQL WITH句での20件確認のみ。実APIでの最大20件・同時刻ID降順は未測定 |
| DB列→公開JSONの`id`文字列、`prompt`、`response`、`createdAt`への変換 | **未実測**。0件応答しか確認されていない |
| DB障害時のHTTP 500/503 `HISTORY_UNAVAILABLE` | **未実施**。安全な故障注入を実施していない |
| 停止ゲート通過前のDB SELECT呼出回数 | **実行時計測未実施**。Middleware/Routerの先行順は静的確認済み |
| CHECK拒否後のトランザクション終了・行の不存在照会 | **未確認**。SQLSTATE 23514の拒否は確認済み、ROLLBACK実行完了の証跡なし |
| 実デプロイProduction／保護済みPreviewでの確認 | **未実施**。ローカルで停止応答を確認 |
| TODOの10KB+1リクエスト拒否、既存DBサンプル、その他既存エラー応答の回帰 | **未実施**。TOP/TODO通常操作と未知TODO APIのJSONは確認済み |
| SQL DDL実行の完全な履歴・接続先識別 | **未記録**。対象表の構造が存在することは照会で確認したが、実行時のDB名・ブランチとDDL適用ログは提示されていない |

### 総合判定

**TASK-02：実装済み。ビルド・テーブル定義・空履歴API・SQL並び順・CHECK拒否・停止ゲート・TOP/TODOの主要回帰は合格。上記未検証事項があるため、全受入条件の完全合格とは記録しない。**

- 既存データ削除、TRUNCATE、DROP、表の再作成を本記録作成時には行っていない。
- 記録作成に伴うDB操作、環境変数変更、デプロイ操作は実施していない。
- TASK-03以降の実装は行っていない。


---

## TASK-03：履歴取得API（実装状態の確認・記録）

- 対象ブランチ：`feature/ai-app`
- 対応要件：`REQ-AI-F007`／`F008`／`F009`／`D002`／`D003`／`D004`／`N001`
- 対応設計：`DES-AI-001`／`002`／`004`／`005`／`006`
- 実装状況：**TASK-02で実装済みだった履歴取得処理を再利用**。本工程では重複実装・新しいAPI・DB更新を行わず、`aiRouter.ts`の工程説明コメントだけを更新した。
- 仕様差分：現行のHTTP成功形は、この開発で後から指定された`{ "success": true, "items": [] }`を採用。古い`spec.md`や`tasks.md`に残る`data: []`とは異なる。Modelの公開項目は`id`（文字列）、`prompt`、`response`、`createdAt`。
- `@google/genai`：開発者からローカルで`npm install @google/genai`実施済みと報告あり。ただし、この工程ではGemini APIを呼び出さない。GitHub側の`package.json`では、確認時点で同SDKの依存記載は未確認。インストール後のローカル差分やビルドは本工程で実測していない。

### 実測結果（2026-11-25、日本時間）

開発者がNeonの隔離テスト用ブランチ`test-ai-history-task03`とローカルPowerShellで確認した内容。HTTP日時は応答ヘッダーのUTCをJSTへ換算した。DB接続文字列・認証情報・requestIdの値は転記しない。

| 試験ID | 条件・期待結果 | 報告された実測結果 | 判定 |
| --- | --- | --- | --- |
| TASK03-01 | デモ停止中の`GET /api/ai/history`は503 `DEMO_DISABLED` | HTTP **503**、`success:false`、`DEMO_DISABLED`、`no-store`。11/18 16:14:03 JST | **合格** |
| TASK03-02 | ローカル許可・履歴0件なら200 `{success:true,items:[]}` | HTTP **200**、`{"success":true,"items":[]}`、`no-store`。11/18 16:17:31 JST | **合格** |
| TASK03-03 | 隔離DBに25件の同時刻履歴を用意し、実APIから最新20件のみ取得 | Neon SQL Editorで`COUNT(*)=25`、接続設定修正後`success=True`、`Count=20` | **合格（実DB・HTTP統合）** |
| TASK03-04 | 同時刻の並びを`created_at DESC,id DESC`とする | `FirstId=25`、`LastId=6`、`IdDescending=True`。HTTP本文でも25→6の20件を確認 | **合格** |
| TASK03-05 | `id`を文字列として公開 | `IdIsString=True`、HTTP本文`"id":"25"`等 | **合格** |
| TASK03-06 | DB列`prompt/response_text/created_at`を`prompt/response/createdAt`へ変換 | `AllFieldsValid=True`、先頭`TASK03_TEST_25`／`TASK03_RESPONSE_25`／`2026-11-18T00:00:00.000Z`、HTTP本文と一致 | **合格** |
| TASK03-07 | DB接続不能時は履歴0件成功ではなく`HISTORY_UNAVAILABLE` | 無効なローカルDB接続先に切替後、HTTP **503**、`success:false`、`HISTORY_UNAVAILABLE`、`no-store`。11/25 13:41:44 JST | **合格** |
| TASK03-08 | 障害試験後にテスト用DBへ復旧し再び正常取得 | 環境復旧手順を実行、`DatabaseUrlConfigured=True`・`AI_DEMO_ENABLED=true`・`NODE_ENV=development`、HTTP **200**、20件（ID25→6）。11/25 13:43:46 JST | **合格（復旧先の動作）** |

補足：

- 25件のデータはNeon隔離テスト用DBに登録された。通常DBへの追加・削除はこの作業記録の対象外。SQL Editorで25件を確認してもAPIが0件だった時点では接続先未一致の可能性があり、その後`DATABASE_URL`を正しく設定した同じPowerShellからサーバーを起動して20件取得を実測した。
- `id`の具体値25→6はこのテストでの実測値。採番値が常に1〜25になるという一般仕様ではない。
- `createdAt`の先頭値`2026-11-18T00:00:00.000Z`は実際のAPI応答から転記。25件は同じ作成日時で、同時刻のID降順も確認できた。
- DB障害試験はNeonを停止せず、ローカルプロセスの接続先を一時的に到達不能なアドレスへ変えたもの。DB障害による`success:true,items:[]`への誤変換は起こらなかった。
- 復旧後の`DatabaseUrlConfigured=True`は設定有無の証跡で、接続先識別そのものの証明ではないが、同じ25件のテスト履歴を再び取得できたことを確認した。

### 未検証・保留事項（合格扱いにしない）

| 項目 | 状態・理由 |
| --- | --- |
| ゲート停止時のDB SELECT実行回数 | **未実施**。ルート順序の静的確認と503応答はあるが、スパイによる呼出0回の計測なし |
| 64ビットBIGINTの安全整数範囲を超えるID | **未実施**。ID文字列での返却は実測済みだが境界値は未試験 |
| 追加のDB障害分類（SQLSTATE別） | **未実施**。今回の到達不能DBでの503のみ実測 |
| TASK-03変更取得後のビルド／TOP・TODO詳細回帰 | **今回の新たな実測報告なし**。以前のTASK-02合格結果を流用して新たな検証済みと扱わない |
| 実際の公開Production／Preview | **未実施**。公開設定は変更していない |
| Neonブランチの自動削除・DB接続資格情報のローテーション完了 | **未確認**。接続文字列が会話に露出したため、資格情報の無効化・再発行は別途必須 |

### 総合判定

**TASK-03：履歴API実装済み。デモ停止・空履歴・隔離DB25件からの最新20件・同時刻ID降順・公開JSON変換・DB接続障害・復旧の主要受入検証に合格。**

上表の未検証事項は保留として記録する。今回の検証記録更新ではDB実行・コード変更・公開設定変更を行っていない。TASK-04（模擬回答保存）・TASK-05（Gemini接続）は未着手。


---

## TASK-04：模擬回答生成・質問回答の同一行保存（実装・検証記録）

- 対象ブランチ：`feature/ai-app`
- 実施日：2026-11-25（日本時間）
- 対応：`REQ-AI-F002/F003/F005/F009/D001/D005/D006/N003`、`DES-AI-001/002/004/005/006/008`
- 実装変更：`src/apps/ai/aiService.ts`（新規）、`aiController.ts`・`aiRouter.ts`・`aiError.ts`（更新）、`aiModel.ts`の既存パラメータ付きINSERTを再利用。検証用`tests/ai/task04-call-count.test.cjs`を追加し、TypeScript変換部分を修正。
- 記録根拠：開発者から提示されたPowerShellでのビルド・HTTP結果、Neon SQL EditorのSQL実行結果、Nodeテストランナー出力、ブラウザ表示報告。未測定のHTTPコード、DB件数、呼出回数を推測で補わない。
- 仕様整合：POST本文は`question`、成功時は`{success:true,data:{id,prompt,response,createdAt}}`。保存テーブルは`prompt/response_text/created_at`、履歴GETは`items`を使用（設計書の旧例`question/answer`・`data`とは差分あり）。

### 実装内容

1. 既存デモ停止ゲート・Content-Encoding/Content-Type検査・16KiB JSON解析の後に`POST /api/ai/ask`を接続。ローカル`development`・`AI_DEMO_ENABLED=true`・`VERCEL_ENV`未設定・ループバック接続の場合だけ模擬回答保存を許可。
2. `question`の型、前後空白除去、1〜2,000 Unicodeコードポイント、NUL拒否を実装。無効入力で模擬Service/DBを実行しない。
3. Gemini SDK呼出しを持たない固定模擬Service→パラメータ化した同一行INSERT→保存成功時のみHTTP 201。保存失敗・結果不明は回答本文を返さず、INSERTを自動再試行しない。
4. 明示的なPostgreSQLエラー`severity=ERROR`かつSQLSTATEクラス22/23/42/P0を500 `SAVE_FAILED`、それ以外を503 `SAVE_RESULT_UNKNOWN`として分類。
5. `tests/ai/task04-call-count.test.cjs`でController/Middlewareをスタブ・スパイで隔離して検査。初版はTypeScript読み込みの`ts.ScriptTarget.ES2022`参照エラーで8件中1件合格・7件失敗（**テスト用ハーネスの不具合**）。`esbuild`による変換へ修正後、8件すべて成功。

### 実測結果：正常系・入力境界・デモ停止

| 試験ID | 条件・期待結果 | 実際に報告された結果 | 判定 |
| --- | --- | --- | --- |
| TASK04-BUILD | `npm run build`のTypeScript検査 | `> tsc`の後エラーなくPowerShellプロンプトに復帰 | **合格** |
| TASK04-01 | `POST /api/ai/ask`有効質問→201・模擬回答・保存ID | `question="  TASK04_SAVE_TEST_001  "`を送信→**201**、`success:true`、`id:"4"`、`prompt:"TASK04_SAVE_TEST_001"`、固定の模擬回答、`createdAt:"2026-11-25T04:53:44.992Z"` | **合格** |
| TASK04-02 | 保存後の`GET /api/ai/history`で同じ質問・回答を取得 | ID 4・質問`TASK04_SAVE_TEST_001`と同じ模擬回答が履歴一覧に表示された | **合格（履歴照合）** |
| TASK04-03A | 空文字・空白のみは422、数値・項目なしは400 | 空文字**422**、空白のみ**422**、数値**400**、項目なし**400** | **4件合格（ステータス）** |
| TASK04-03B | 日本語「あ」1/2,000/2,001文字→201/201/422 | **201／201／422**、すべて`PASS` | **3件合格** |
| TASK04-03C | 絵文字😀1,500/2,000/2,001個→201/201/422 | **201／201／422**、すべて`PASS` | **3件合格** |
| TASK04-05A | デモ停止時のPOSTは503 `DEMO_DISABLED` | **HTTP 503**、`success:false`、`DEMO_DISABLED`、`Cache-Control:no-store`、UUID形式requestId。2026-11-25 **14:00:47 JST** | **合格** |
| TASK04-05B | デモ停止時のGET履歴は503 `DEMO_DISABLED` | **HTTP 503**、同様の安全なエラーJSON。2026-11-25 **14:00:48 JST** | **合格** |

### 実測結果：DB保存失敗・安全な後片付け

| 試験ID | 条件・期待結果 | 実際に報告された結果 | 判定 |
| --- | --- | --- | --- |
| TASK04-06A | DB接続不能→503 `SAVE_RESULT_UNKNOWN` | 接続先をローカルの到達不能なDBへ一時変更してPOST→**503**、`success:false`、`SAVE_RESULT_UNKNOWN`、保存結果の再確認を促すメッセージ、requestIdあり。回答本文・DB接続情報なし | **合格（接続不能ケース）** |
| TASK04-06B | 隔離DBで確定的なINSERT拒否→500 `SAVE_FAILED` | 隔離Neonで指定テスト質問だけ拒否する一時CHECK制約を追加。`TASK04_SAVE_FAILED_TEST`のPOST→**HTTP 500**、`success:false`、`SAVE_FAILED`、回答本文なし | **合格（CHECK拒否ケース）** |
| TASK04-06C | 失敗した質問はDBに保存されず、一時制約は残らない | Neon SQL Editorで`failed_test_rows=0`、`remaining_constraints=0`を照会 | **合格（事後照会・制約削除確認）** |
| TASK04-06D | DB接続不能試験後に通常の履歴APIへ復旧 | `DATABASE_URL`未設定のPowerShellがあったが、起動中のAPIでGET履歴**200**・`success:true`・テスト履歴ID 4〜8等を取得 | **合格（履歴APIの動作復旧）／接続ブランチ識別は別途注意** |

補足：

- **接続先食い違いを実測**：SQL Editorで`history_count=25`、テスト質問0件、制約存在を確認した一方、当初のPOSTは**201**・`id:"9"`で保存された。接続先が一致していない可能性が高く、この最初の201は`SAVE_FAILED`の合格判定に使っていない。接続環境変数を適切に設定後、同じ質問で500を再現した。
- `database_name=neondb`と`schema_name=public`だけではNeonブランチを一意に特定できない。DB操作前の隔離ブランチ確認と、サーバーを起動するPowerShellの接続設定一致を重視する。
- 500試験では既存の共有DBの権限・トリガーを変更せず、隔離DBに限定した一時CHECK制約を利用。制約追加・削除と0件照会は開発者がNeon SQL Editorで実施した。DBの削除・TRUNCATEは行っていない。
- 503は接続不能を使った結果不明応答の再現であり、**INSERT送信後・応答喪失**の実故障は未再現。500試験でドライバが返したSQLSTATEコードそのものはHTTP応答に記載されず、今回は既知のCHECK違反からエラー分類を確認した。

### 実測結果：スタブ・スパイおよびTOP・TODO回帰

| 試験ID | 条件・期待結果 | 実際に報告された結果 | 判定 |
| --- | --- | --- | --- |
| TASK04-SPY | `node --test tests/ai/task04-call-count.test.cjs` | 初版は**pass 1/fail 7**（テストハーネスのTypeScript変換エラー）。修正後は**tests 8、pass 8、fail 0**、約930 ms | **合格（修正版）** |
| TASK04-SPY-VALID | 有効入力で模擬Service 1回、INSERT 1回、SELECT 0回・HTTP 201 | スタブの計測と応答アサーションが成功 | **合格（隔離単体試験）** |
| TASK04-SPY-INVALID | 空文字・空白・2,001コードポイント・数値・項目なしでService/INSERT/SELECT全0回 | 5ケースのアサーションが成功 | **合格（隔離単体試験）** |
| TASK04-SPY-GATE | 停止ゲート時にControllerへ進まずService/DB 0回・503 | アサーションが成功 | **合格（隔離単体試験）** |
| TASK04-SPY-STATIC | 模擬ServiceコードにGemini SDK importや外部通信処理なし | 静的検査1件が成功 | **合格（静的検査）** |
| TASK04-REG-01 | TOP `/`が200、TODO画面が表示される | HEAD `/`は**200**、HEAD `/todo`は**301 Location:/todo/**、`curl -L -I`で最終**200**、ブラウザで`/todo/`正常表示 | **合格（応答・操作報告）** |
| TASK04-REG-02 | TODO一覧が取得できる | GET `/api/v1/todos` → **200**、`{"success":true,"data":[]}` | **合格** |
| TASK04-REG-03 | TODOの登録・完了更新・削除 | テスト用TODO `TASK04_REGRESSION_TEST`を登録、`id=1`、PATCH後`completed=True`、DELETEがエラーなく終了。各操作のHTTPコードそのものは未記録 | **合格（操作結果）／HTTPコード未記録** |
| TASK04-REG-04 | テストTODOの削除後に一覧が元の0件へ戻る | GETの`success=True`、`Count=0` | **合格** |
| TASK04-REG-05 | TODOテーブル存在 | `to_regclass('public.todo_tasks')` → `todo_tasks` | **合格（DB照会）** |

### 残る未検証・条件付き事項

| 項目 | 状態・理由 |
| --- | --- |
| 1件のHTTP POSTに対する実DBの増分を前後COUNTで厳密確認 | **未測定**。201成功と履歴上の同一記録確認、およびスタブでのINSERT1回は実施済み。実DBの行数増分比較は別 |
| ゲート停止時のDB SELECT/Gemini通信の実プロセス計測 | **未実施**。Middlewareスタブによる0回・模擬Service静的検査は成功したが、実Gemini/DBネットワーク通信計測ではない |
| Gemini APIへの実通信 | **未実施（TASK-04の対象外）**。TASK-05にて実装する |
| INSERT結果不明の送信後障害、SQLSTATE 42501/P0001、他クラス | **未実施**。接続不能とCHECK制約拒否のみ |
| Production・保護済みPreviewでの動作、非ループバックの模擬機能拒否 | **未実施**。コード上の条件は確認済み。公開環境の検証は後続 |
| AIリクエストのJSON構文不正、16KiB超、未対応Content-Encodingなどの全境界 | **TASK-04としては実測未報告**。パーサーとエラーハンドラは実装済みだが、後続の異常系工程で確認 |
| TOPブラウザの表示細部、TODO既存404や10KB超、DBサンプル等の詳細回帰 | **未実施／今回の報告なし**。TOP HEAD200とTODOの画面/CRUDは確認済み |
| NeonのDB接続資格情報のローテーション完了 | **未確認**。過去に接続文字列が会話へ露出しているため、無効化・再発行の確認が必要 |

### 総合判定

**TASK-04：実装済み。模擬回答のPOST→201→履歴GET、入力不正・Unicode文字数境界、デモ停止、DB保存異常（500/503）、隔離DBの後片付け、スタブ・スパイ8件、TOP/TODO主要回帰の受入試験に合格。**

未測定項目を上表に留保し、**TASK-05の実Gemini接続は未着手**とする。今回の記録更新ではソースコード・DB・環境変数・デプロイ設定を変更しない。


---

## TASK-05：実Gemini API接続（実装・検証記録）

- 対象ブランチ：`feature/ai-app`
- 実施日：**2026-11-25（日本時間）**
- 対応：`REQ-AI-F004/F005/F010/D006/N002/N007`、`DES-AI-001/002/004/007/008`
- 実装・確認対象：`package.json`、`package-lock.json`、`src/apps/ai/aiService.ts`、`aiController.ts`、`aiRouter.ts`、`aiError.ts`、`tests/ai/task04-call-count.test.cjs`、Neon隔離テストDB。既存TODO・共有`db.ts`は変更しない。
- 記録根拠：開発者が提示した`npm`・Nodeテスト・PowerShell HTTP出力、Neon SQL Editor照会、GitHubの実装・依存ファイル確認。HTTPで未提示のステータス値、Gemini実送信回数、未実施のブラウザ操作は補完しない。
- 採用構成：`@google/genai@3.6.1`、環境変数名`GEMINI_API_KEY`、**最終採用モデル`gemini-3.5-flash-lite`**。固定システムプロンプトはなく、当該質問1件だけを送信し過去履歴は渡さない。
- 成功JSON：`POST /api/ai/ask` は `{success:true,data:{id,prompt,response,createdAt}}`、履歴GETは `{success:true,items:[...]}`。旧設計文書の `question/answer`／`data[]` と名称差分があるため後続UIの実装時に現行形へ合わせる。

### 実装内容と採用判断

1. ゲート・型・空白除去・1〜2,000 Unicodeコードポイント検証を通過してからGemini SDKを遅延import・初期化。`NODE_ENV=development`、`AI_DEMO_ENABLED=true`、`VERCEL_ENV`未設定、ループバック接続の場合だけ実AIへ進む。キー未設定時はAIを呼ばず502 `AI_UNAVAILABLE`。
2. Gemini `generateContent`の呼出しを1回に限定するコード。SDKオプション`retryOptions: {attempts:1}`、`automaticContinuation:false`で自動再試行・追加生成を抑制。暫定タイムアウトは30秒（TASK-09で再検討）。空白回答・一般AIエラーは502 `AI_UNAVAILABLE`、タイムアウト判定は504 `AI_TIMEOUT`。
3. AI回答取得後のパラメータ化したINSERT成功時のみHTTP 201。AI失敗ならINSERTへ進まず、保存失敗は確定500 `SAVE_FAILED`／結果不明503 `SAVE_RESULT_UNKNOWN`に分類。例外の生情報、キーや接続URLは公開応答に含めない。
4. **モデル変更理由**：初期モデル`gemini-2.5-flash`は`models.get`に成功したが、直接`generateContent`は404 `ApiError`。このモデルでのExpress POSTも502 `AI_UNAVAILABLE`となり、隔離DBの件数は25件のまま・該当質問0行。代替`gemini-3.5-flash-lite`でモデル情報取得と直接回答生成に成功したため、`aiService.ts`のモデルIDのみを更新（コミット`15e938a`）。404の内部原因（利用制限など）は未確定。
5. 依存更新では`npm install`後の監査でHigh `body-parser`、Moderate `qs`の2件を検出。`npm audit fix --dry-run`→`npm audit fix`を実施し、`body-parser@2.4.0`・`qs@6.17.1`へ更新、全体・本番用とも脆弱性0件となった。`package-lock.json`をGitHubへコミットしたことを確認済み。`package.json`にはローカル差分なし。

### 実測結果：依存・ビルド・スタブ／スパイ

| 試験ID | 条件・期待結果 | 開発者が提示した実測結果 | 判定 |
| --- | --- | --- | --- |
| TASK05-DEPS-01 | `npm install`完了、SDK 3.6.1が使用可能 | `npm install`正常終了、`npm ls`で`@google/genai@3.6.1`を確認。lockfileをブランチへコミット | **合格** |
| TASK05-DEPS-02 | npm監査の検出問題が解消 | 初回`npm audit`・`--omit=dev`はHigh 1件、Moderate 1件。`npm audit fix`後、両コマンドとも`found 0 vulnerabilities` | **合格（実施時点の監査）** |
| TASK05-DEPS-03 | 修正された依存の確認 | `npm ls body-parser qs @google/genai`で`body-parser@2.4.0`、`qs@6.17.1`、`@google/genai@3.6.1`。GitHub lockfileでも一致 | **合格** |
| TASK05-BUILD | `npm run build`がエラーなく終了 | `> tsc`後、エラーなしで終了。依存修正後も再実施・成功 | **合格** |
| TASK05-SPY-01 | 有効入力でGemini Service1回、INSERT1回、SELECT0回・201 | スタブ・スパイでアサーション成功 | **合格（単体テスト）** |
| TASK05-SPY-02 | 空文字・空白・2,001コードポイント・数値・項目なしはService/DB0回 | 5ケースとも成功 | **合格（単体テスト）** |
| TASK05-SPY-03 | デモ停止時は呼出0回・503、AI失敗時はINSERT0回で502、タイムアウト時はINSERT0回で504 | 各アサーション成功 | **合格（単体テスト）** |
| TASK05-SPY-04 | SDKの遅延import・自動再試行禁止・自動継続禁止 | ソースに対する静的検査に成功 | **合格（静的検査）** |
| TASK05-SPY-ALL | `node --test tests/ai/task04-call-count.test.cjs` | 依存修正後も**tests 10、pass 10、fail 0、約193ms** | **合格** |

### 実測結果：隔離DB・Gemini API・履歴照合

| 試験ID | 条件・期待結果 | 開発者が提示した実測結果 | 判定 |
| --- | --- | --- | --- |
| TASK05-DB-PRE | 隔離NeonとExpressのデータが一致 | Neon `database_name=neondb`、`schema_name=public`、`history_count=25`、ID25/24/23。Express履歴取得で`Success=True`、20件、先頭ID25・`TASK03_TEST_25`、末尾ID6。POST前COUNT 25 | **合格（既知の隔離データ一致）** |
| TASK05-KEY | キーなどの設定有無確認（値は非表示） | `DatabaseUrlConfigured=True`、`GeminiKeyConfigured=True`、`DemoEnabled=true`、`NodeEnv=development`、`VercelEnvConfigured=False` | **合格（設定有無）** |
| TASK05-MODEL-OLD | 初期モデル`gemini-2.5-flash`で回答生成 | `models.get`は`Success:true`、しかし直接`generateContent`で**404 ApiError**、Express POSTでは**502 AI_UNAVAILABLE** | **旧モデルで生成失敗／原因は未特定** |
| TASK05-DB-FAILED | Geminiエラー時はDBへ保存しない | 旧モデル失敗後に`after_count=25`・`task05_rows=0`をSQLで確認 | **合格（保存抑止）** |
| TASK05-MODEL-NEW | 新モデル`gemini-3.5-flash-lite`で情報取得・回答生成 | `models.get`で`Success:true`・`models/gemini-3.5-flash-lite`、直接`generateContent`で`Success:true`、`HasAnswer:true`、`AnswerLength=104` | **合格（SDK直接実測）** |
| TASK05-REAL | Expressから短い質問1件→Gemini回答→DB保存後のみ201 | `TASK05_REAL_AI_TEST_002：日本の首都を一言で答えてください。`を1回POSTし、**HTTP 201**、`success=True`、保存ID `27`、回答長2文字 | **合格（実AI／API／DB統合）** |
| TASK05-DB-SAVE | 実DBに指定質問が1行保存され、前後COUNTが1増加 | NeonでID27の質問・`response_length=2`・`created_at=2026-11-25 06:17:52.053916+00`を確認。COUNT **25→26**、該当質問1行 | **合格** |
| TASK05-HISTORY | 保存後の履歴GETでID・質問・回答一致 | `HistorySuccess=True`、`MatchCount=1`、`SavedIdMatches=True`、`AnswerMatches=True` | **合格** |

補足：

- ID27は実測された保存ID。25件から26件へ増えたことと両立し、IDENTITYに欠番がある可能性があるため、ID26の存在は推定しない。
- 日時`2026-11-25 06:17:52.053916+00`はUTC表示（日本時間15:17:52.053916に相当）。回答本文は記録せず長さと比較結果のみ残す。
- 最初の旧モデルでの失敗は、Express側の公開エラー502とSDK直接404から切り分けた。`models.get`が成功しても生成可能とは限らない。API利用制限などの具体的原因は未立証。
- `retryOptions.attempts=1`と`automaticContinuation=false`は実装・静的テストで確認し、Geminiネットワークの実送信回数まではパケット等で測っていない。
- 接続識別は既知の25件と履歴の一致に基づく。NeonのDB名`neondb`単独からブランチを確定したとは扱わない。共有DB・Productionへの書込みを意図的に実施していない。

### 実測結果：TOP・TODO回帰

| 試験ID | 条件・期待結果 | 開発者が提示した実測結果 | 判定 |
| --- | --- | --- | --- |
| TASK05-REG-01 | TOP `/` | `curl.exe -L -I`でHTTP **200** | **合格（HEAD応答）** |
| TASK05-REG-02 | TODO `/todo` | **301 Location:/todo/** → 最終**200**（`curl -L -I`） | **合格（リダイレクト・HEAD応答）** |
| TASK05-REG-03 | TODO一覧 | GET `/api/v1/todos`で**200**、`{"success":true,"data":[]}` | **合格** |
| TASK05-REG-04 | TODO登録 | テスト用`TASK05_REGRESSION_TEST`を登録し`id=2`を取得 | **合格（操作結果）／HTTPコード未記録** |
| TASK05-REG-05 | TODO完了更新 | PATCH後`completed=True` | **合格（操作結果）／HTTPコード未記録** |
| TASK05-REG-06 | TODO削除と復旧 | DELETEがエラーなく終了、GET一覧`Success=True`・`Count=0`。登録前も空配列 | **合格（操作結果と復旧）／DELETEのHTTPコード未記録** |

### 未検証・残事項（今回の合格に含めない）

| 項目 | 状態・理由 |
| --- | --- |
| Geminiの実ネットワーク呼出回数 | **未計測**。ソースとスタブで1回呼出・自動再試行0設定は確認済み |
| 実際のタイムアウト発生、SDK障害の複数分類、HTTP 504 | **未実施**。単体スタブで504を確認したのみ。TASK-09で扱う |
| キー未設定時のHTTP応答を新しい実AIコードで直接確認 | **未実施**。キー未設定判定のコード確認と失敗スタブはあるが、実HTTPは未計測 |
| TASK-05変更後のProduction相当／保護済みPreview拒否・非ループバック拒否 | **未実施**。過去TASK-01/04での停止確認とは区別する。TASK-12で実環境検証 |
| TOP・TODOの実ブラウザ描画 | **TASK-05では未報告**。HEADレスポンスとTODO CRUDは確認済み |
| TODO異常系、DBサンプル、AI JSON上限・不正本文 | **未実施**。後続のTASK-08/10で確認 |
| 共有DB・Productionの設定変更、Gemini/Neon資格情報ローテーション | **今回の検証では変更しない**。以前に接続文字列が会話へ露出したため資格情報のローテーション完了は別途確認が必要 |

### 総合判定

**TASK-05：実装済み。SDK導入と依存脆弱性2件の修正、TypeScriptビルド、隔離スタブ・スパイ10件、Gemini 3.5 Flash-Lite実回答、隔離Neonへの1件INSERT、HTTP 201、履歴GET照合、TOP/TODO主要回帰の受入試験に合格。**

追加のネットワーク計測・実故障注入・公開環境の検証等は上表のとおり保留。**次工程TASK-06（履歴UI）の実装へ進行可能**とする。今回の文書更新でアプリ実装・DB内容・環境変数・デプロイ設定は変更していない。


---

## TASK-06：履歴UI（実装・検証記録）

- 対象ブランチ：`feature/ai-app`、実施日：2026-11-25（日本時間）
- 対応：`REQ-AI-F007/F008/F009/D003/D004/N002`、`DES-AI-002/003/004/007`
- 変更対象：新規`public/ai/index.html`・`public/ai/app.js`・`public/ai/ai.css`、更新`index.ts`。`/ai`と`/ai/`の明示ルートを追加。既存AI API、TODO、DBスキーマ、秘密情報、Production/Preview設定は変更なし。
- 仕様整合：現行の履歴APIは`{success:true,items:[...]}`で、旧設計文書の`data[]`ではない。最新20件をテキスト描画し、空配列・失敗・手動再取得を区別。質問のPOSTフォームはTASK-07の範囲。
- 根拠：開発者が提示したPowerShellのビルド・テスト・curl応答、ブラウザ表示・DevToolsの一時的fetch模擬に関する操作報告。未確認事項を推定で合格としない。

### 実測結果

| 試験ID | 条件・期待結果 | 実際に報告された結果 | 判定 |
| --- | --- | --- | --- |
| TASK06-BUILD | `npm run build` | `> tsc`後エラーなし | **合格** |
| TASK06-JS | `node --check public/ai/app.js` | エラーなしで終了 | **合格** |
| TASK06-SPY | 既存単体テストの回帰 | `node --test tests/ai/task04-call-count.test.cjs` → **10件成功・0件失敗**（約200ms） | **合格** |
| TASK06-01 | `GET /ai`・`GET /ai/` | いずれも**HTTP 200**、HTML配信、`Cache-Control: no-store` | **合格** |
| TASK06-ASSETS | JS・CSSの静的配信 | `HEAD /ai/app.js`・`HEAD /ai/ai.css`とも**HTTP 200** | **合格** |
| TASK06-02 | 26件の隔離履歴から最新20件表示 | ブラウザで**26件中20件表示**との操作報告 | **合格（操作報告）** |
| TASK06-03 | 正常200・`success:true,items:[]`なら「履歴なし」 | DevToolsのfetch模擬後、**「履歴なし」・一覧空**を報告 | **合格（ブラウザ内模擬）** |
| TASK06-04 | 503 `DEMO_DISABLED`は履歴0件と区別 | fetch模擬で**「現在、AI履歴機能は利用できません。」**、履歴なしにはならない | **合格（ブラウザ内模擬）** |
| TASK06-05A | Content-Type JSONの不正本文 | fetch模擬後、固定の履歴取得エラー表示 | **合格（ブラウザ内模擬）** |
| TASK06-05B | 200・非JSON（HTML）本文 | fetch模擬後、**「履歴の取得に失敗しました。接続状況を確認して再読み込みしてください。」**を表示 | **合格（ブラウザ内模擬）** |
| TASK06-06 | 手動再取得と通常状態への復帰 | 模擬fetchを戻して画面再読込すると再び最新20件表示。各模擬試験は再読み込みボタンで再取得 | **合格（操作報告）** |
| TASK06-07 | HTML風文字列はHTMLとして解釈しない | `<img src=x onerror=alert(1)>`と`<script>alert(1)</script>`を質問・回答の**文字列として表示** | **合格（文字列描画）／スクリプト非実行の明示報告なし** |
| TASK06-08A | TOP維持 | `HEAD /`で**HTTP 200**（2026-11-25 06:49:49 UTC） | **合格（HTTP）** |
| TASK06-08B | TODO画面維持 | `HEAD /todo`が**301**、`Location:/todo/`、追跡後**200** | **合格（HTTP）** |
| TASK06-08C | TODO一覧API維持 | `GET /api/v1/todos`が**HTTP 200**、`{"success":true,"data":[]}` | **合格（HTTP）** |

### 未検証・留保

- XSS試験でHTML風文字列の可視表示は確認済みだが、アラート未発火・画像要素未生成の独立した明示報告はない。コードでは`textContent`を利用。
- BIGINTの安全整数上限を超える履歴ID（`9007199254740993`）の表示／DOM文字列保持は、fetch模擬データに含めたが、その保持状態の検証ログは未提出。
- 初期表示におけるfetch実発行回数の通信計測、空データや503などを実API・隔離DB障害から再現する試験、非ループバック・保護済みPreview・Productionでの画面制限は未実施。上記異常系はブラウザ内の模擬応答によるUI検証である。
- TASK-06のTOP/TODOはHEAD・TODO一覧GETのみ実測。ブラウザの詳細表示やTODO CRUDを今回新たに行ったという報告はない（TASK-05でCRUD合格済み）。
- 再読み込み後の既存DB保持件数26件について今回のSQL再照会は行っておらず、ブラウザでの20件表示を実測とする。

### 総合判定

**TASK-06：履歴UI実装済み。ビルド・JS構文・既存10テスト、画面/静的配信、既存26件中の最新20件表示、空配列・503・JSON不正/非JSON・手動再取得、HTML風文字列のテキスト表示、TOP/TODO主要HTTP回帰に合格。主要受入条件は達成。**

未計測事項は留保し、**次工程TASK-07（送信UI）に進行可能**。本記録の更新ではDB・アプリ実装・APIキー・デプロイ設定を変更していない。


---

## TASK-07：送信UI（実装・実測記録）

- 対象ブランチ：`feature/ai-app`、実施日：2026-11-25（日本時間）
- 対応：`REQ-AI-F001/F002/F003/F006/F009/F010/F012`、`DES-AI-001/002/003/004/007/008`
- 変更対象：`public/ai/index.html`・`public/ai/app.js`・`public/ai/ai.css`、`views/index.ejs`・`views/todo/index.ejs`。入力保持・再送判断は`docs/ai/ai-log.md`に記録。
- 仕様：画面遷移なしPOST、送信中フラグとボタン無効化、201成功後のみ回答表示・質問欄クリア・履歴GET1回。失敗時は入力保持とボタン復帰。質問・回答・エラーは`textContent`等によるテキスト描画。保存結果不明や暫定45秒のブラウザ待機終了時は自動再送せず履歴確認を案内。
- 記録根拠：開発者が提示したPowerShellのビルド・構文・単体テスト実行結果、ブラウザ上の操作報告、開発者ツールでの一時的なfetch模擬。未測定のHTTPステータスや実Geminiの通信回数は推定しない。

### 実測結果

| 試験ID | 条件・期待結果 | 報告された結果 | 判定 |
| --- | --- | --- | --- |
| TASK07-BUILD | `npm run build` | `> tsc`、エラーなく終了。構文修正後も再実施・成功 | **合格** |
| TASK07-JS-INITIAL | `node --check public/ai/app.js` | 初回は217行目のJSON Content-Type確認用正規表現で`SyntaxError: Invalid regular expression flags` | **初版不合格（修正済み）** |
| TASK07-JS-FIX | 修正後の`node --check public/ai/app.js` | 余分なバックスラッシュを修正（コミット`be82117`）。再実行後エラーなし | **合格** |
| TASK07-SPY | 既存AI単体テスト回帰 | `node --test tests/ai/task04-call-count.test.cjs` → **tests 10、pass 10、fail 0**、約323ms | **合格** |
| TASK07-01 | 画面で質問欄・送信ボタン・履歴を表示 | 3要素とも表示された | **合格（ブラウザ操作報告）** |
| TASK07-02 | 短い質問を送信し待機表示・ボタン無効化 | 「送信中...」表示、ボタン無効化を確認 | **合格（ブラウザ操作報告）** |
| TASK07-03 | 成功時に回答を表示・質問欄クリア・画面遷移なしで履歴更新 | 回答表示、質問欄クリア、同一画面で履歴再取得を確認 | **合格（ブラウザ操作報告）／実HTTP 201・GET回数は今回のネットワークログ未提出** |
| TASK07-04 | 連打してもPOST1回 | fetchモックで3秒遅延させ連打後、`window.__postCount=1` | **合格（ブラウザ内模擬）** |
| TASK07-05 | 502 `AI_UNAVAILABLE`時に固定エラー・入力保持・ボタン復帰・自動再送なし | 期待したエラーメッセージ、入力保持、ボタン再有効化、自動再送なしを報告 | **合格（ブラウザ内模擬）** |
| TASK07-06 | 503 `SAVE_RESULT_UNKNOWN`時に再送前履歴確認の案内 | 「保存結果を確認できませんでした。再送前に履歴をご確認ください。」、入力保持、ボタン再有効化 | **合格（ブラウザ内模擬）** |
| TASK07-07 | 無効入力ではPOSTなし、正常短文のみPOSTあり | 初回累積カウント`3`で判定不能だったため、カウンターを0に初期化して再試験。**空白のみ→0、短い質問→1、2,001文字→1**（各操作後の累積値）を確認 | **合格（ブラウザ内模擬・再測定）** |
| TASK07-08 | AbortError時の未確定案内・入力保持・ボタン復帰 | 「応答が確認できませんでした。保存済みの可能性があります。再送前に履歴をご確認ください。」を表示 | **合格（表示）／45秒タイマーの実測ではない** |
| TASK07-09 | HTML風のAI回答がプレーンテキスト表示される | 模擬201の回答`<img src=x onerror=alert(1)><script>alert(1)</script>`が「AIの回答」欄に文字列として表示された | **合格（文字列描画）／スクリプト非実行の独立計測なし** |
| TASK07-10 | 通常fetch・ページ表示への復帰 | 各模擬試験後、元の状態へ戻ったとの報告 | **合格（操作報告）** |

### 未検証・留保事項

- 実送信時のNetworkタブにおけるPOSTのHTTP 201と履歴GETの厳密な回数は未提示。画面動作としては回答・履歴再表示を確認した。
- ブラウザ待機終了45秒の実タイマー動作、タイムアウト時のサーバー処理継続、実Gemini・DB障害による保存結果不明は未実測。今回のAbortError・502・503はブラウザ内の模擬応答。
- XSS模擬回答は文字列として表示された。実際の`alert`非発火・画像要素未生成の別途DOM検査はTASK-08へ。
- TOP/TODOへの画面導線はリンク実装済み。通常状態への復帰は報告されたが、全リンクの個別クリック記録や今回のTODO CRUDは未提出（既存TASK-05/06のHTTP・CRUD回帰結果と区別）。
- 今回の記録作成では新しいGemini API呼出・DB操作・公開環境アクセスを行っていない。Production/Preview保護・異常系網羅は後続TASK-08〜12で確認する。

### 総合判定

**TASK-07：実装済み。構文エラー修正後のビルド・JS構文・既存10テスト、質問送信の正常画面動作、連打時POST1回、無効入力でPOST0回、502/503失敗後復帰、AbortError案内、HTML風回答のテキスト表示に合格。主要受入条件は達成。**

未計測事項を保留として**TASK-08（異常系：入力／JSON／画面）へ進行可能**とする。

---

## TASK-08 異常系①（2026-12-01）

- 対象は `feature/ai-app` の `b777ed1` と、テストローダーの警告修正。Node.js v24.22.3、Express 5.2.1、Router 2.2.0で検証した。
- HTTP回帰では、ビルド済みExpressアプリに一時的なインメモリPostgreSQL（PGlite）を接続し、リポジトリのDDLを適用した。BIGINTの読み取りには `pg` の文字列パーサーを使用した。Geminiはスタブを使用した。
- Chromeの画面試験では、既存のAI画面と `app.js` にローカルの模擬API応答を返した。

### ビルド・API境界・呼出回数

| 確認項目 | 実測結果 |
| --- | --- |
| ビルド・構文 | `npm run build`、`app.js` とTASK-08テストの `node --check` が成功 |
| 自動テスト | TASK-04の10件、TASK-08の18件が合格。失敗0件 |
| 400 | 空本文・配列・質問の欠落または型不正・フォーム形式は `INVALID_BODY`。`null`・文字列・不正JSONは `INVALID_JSON` |
| 413／415／422 | JSON 16,385バイトは `REQUEST_TOO_LARGE`、`Content-Encoding: gzip` は `UNSUPPORTED_CONTENT_ENCODING`、空文字・空白・2,001コードポイント・NULは `VALIDATION_ERROR` |
| 受理する境界 | JSON 16,384バイト、絵文字1,500／2,000コードポイントはHTTP 201。16,384バイトのリクエストで、保存した1件が履歴に返ることもローカルHTTPで確認 |
| 拒否時の呼出回数 | 隔離テストの各拒否ケースで、Gemini・INSERT・履歴SELECTは各0回 |
| ダミー秘密値 | ダミー値を環境変数・不正JSON・模擬障害の例外に設定。AI画面のHTML／JS、確認したHTTP 200／201／400／413／415／422／404／502／503の本文・ヘッダー、ローカルサーバーログで露出0件 |

### Chromeでのエラー表示・HTML要素の検査

| 模擬応答 | 表示された固定文言 |
| --- | --- |
| 400 `INVALID_BODY`／`INVALID_JSON` | 送信形式が正しくありません。画面を再読み込みしてお試しください。 |
| 413 `REQUEST_TOO_LARGE` | 送信データが大きすぎます。質問を短くしてください。 |
| 415 `UNSUPPORTED_CONTENT_ENCODING` | 対応していない送信形式です。画面を再読み込みしてください。 |
| 422 `VALIDATION_ERROR` | 質問内容を確認してください。1〜2,000文字で入力してください。 |

各エラー後に入力が保持され、送信ボタンが再有効化され、回答欄が非表示になることを確認した。模擬エラー本文のタグ風文字列は画面のエラー文言に混入しなかった。模擬回答および履歴の質問・回答に含めた無害な `<img>` と `<script type="text/plain">` の文字列は、そのまま表示された。対象の画像要素・スクリプト要素はDOM上で各0件だった。

### TOP・TODO回帰

- `GET /` と `GET /todo` は最終HTTP 200。ChromeのTODO画面にテスト用の一覧項目が表示された。
- `GET /api/v1/todos` と、ローカルデモ許可時の `GET /api/ai/history` はHTTP 200。
- `POST /api/v1/todos` の10,241バイトのJSONは、既存仕様どおりHTTP 400 `REQUEST_TOO_LARGE`。
- `GET /api/db-check` と `GET /db-sample` はHTTP 200。応答のヘッダーと本文にダミー秘密値の露出は0件。

### Routerの非推奨警告

修正前は、TASK-08テストの `vm.runInNewContext` で読み込んだ非同期ハンドラーが、Routerと異なる実行コンテキストの `Promise` を返していた。Routerの `instanceof Promise` が偽になることを再現し、これが `handlers that are Promise-like are deprecated` の発生条件であることを確認した。テストローダーを `vm.runInThisContext` に変更し、既存のスタブを使ったまま28件が合格し、警告が再発しないことを確認した。

### 判定

**TASK-08のローカル受入確認は合格。** 実Gemini・Neon・公開環境への接続試験は未実施。外部AI・DB障害やタイムアウトの詳細検証はTASK-09で扱う。

---

## TASK-09 異常系②（2026-12-01）

Node.js v24.22.3、Gemini SDK 3.6.1、`pg` 8.23.1で実施。Gemini SDKの接続先をローカルの模擬サーバーに向け、DB結合試験では隔離したPGlite PostgreSQLエンジンに `pg` からTCP接続した。DBの事後照会はアプリの接続プールから独立した接続で実施した。

### 外部AIと待機期限

| 条件 | 実測結果 |
| --- | --- |
| 上流HTTP 503、または回答なし | HTTP 502 `AI_UNAVAILABLE`。各ケースで上流への送信1回、DB接続・INSERTは0回 |
| 上流HTTP 504 | HTTP 504 `AI_TIMEOUT`。上流への送信1回、DB接続・INSERTは0回 |
| 上流が応答を返さない | 約30.04秒でHTTP 504 `AI_TIMEOUT`。SDKの接続が切断され、送信1回、INSERT 0回。対象行0件 |
| Chromeで保存後のHTTP応答を50秒遅延 | 45秒の待機期限で結果不明を表示。入力を保持し、送信ボタンを再有効化。手動の履歴再読み込みで対象行1件を確認 |

### INSERTの故障注入と事後照会

| 試験ID | 注入箇所と方法 | HTTP／画面 | 事後照会 |
| --- | --- | --- | --- |
| `TEST-AI-D005-01`（権限拒否） | INSERT権限のないロール。`pg.DatabaseError`、`42501`、重大度 `ERROR` を確認 | 500 `SAVE_FAILED` | INSERT試行1回。対象行0件、部分行0件 |
| `TEST-AI-D005-01`（トリガー例外） | `AFTER INSERT` トリガーで例外を発生。`pg.DatabaseError`、`P0001`、重大度 `ERROR` を確認 | 500 `SAVE_FAILED` | INSERT試行1回。対象行0件、部分行0件 |
| `TEST-AI-D005-02a` | 接続取得段階で送信前の接続断を模擬 | 503 `SAVE_RESULT_UNKNOWN` | INSERT 0回。対象行0件 |
| `TEST-AI-D005-02b` | 隔離DBで実際にINSERTを実行し、コミット済みの結果をアプリに渡さず、DBアクセススタブで接続断を模擬 | 503 `SAVE_RESULT_UNKNOWN`。Chromeでは再送前の履歴確認を案内 | INSERT試行1回。質問・回答が揃った行1件、重複0件 |
| `TEST-AI-N007-02` | INSERT成功後、201をクライアントに送る直前にHTTP接続を切断 | Chromeで通信エラーと履歴確認の案内を表示。入力保持、送信ボタン再有効化 | 手動で履歴を再取得すると対象行1件、重複0件 |

アプリによる自動INSERT再試行とChromeからの自動再送は0回。故障ケースで模擬回答と例外の識別文字列はエラー応答・試験サーバーログに各0件。要求処理中の判定に履歴の追加照会は使用していない。`SAVE_FAILED` と `SAVE_RESULT_UNKNOWN` はChromeで別々の固定文言になることも確認した。

### ホスティング設定と未実施事項

- Vercelの対象プロジェクトはHobbyプランでFluid Computeが有効。公式のNode.js Function既定値・上限は300秒。参照値の設定上の差は、Gemini生成30秒に対して270秒、ブラウザ待機45秒に対して255秒。Functionの期限は呼出全体、アプリの30秒はGemini生成、45秒はブラウザ待機に適用される。公開環境での強制終了と冷間起動時の実測は未実施。 [プロジェクトのFunctions設定](https://vercel.com/hyosetsus-projects/ai-drive-project2026/settings/functions) · [Vercel Functionsの実行時間制限](https://vercel.com/docs/functions/limitations)
- 実GeminiおよびNeonを使った故障注入と、DBの実TCP通信で「INSERT送信後かつ応答受信前」を狙った遮断は未実施。`02b`はDBアクセス層の応答喪失模擬と、実行済みINSERTの事後照会を行った。

**ローカル検証は合格。** ビルド・構文チェックと自動テスト43件（TASK-09追加15件）が成功した。隔離環境で確定失敗・保存結果不明・保存後のHTTP応答未達を個別に確認した。

### Vercel認証付きPreviewでの追加検証（2026-12-01）

`feature/ai-app` の `014e96d` を、検証専用プロジェクト `ai-drive-task09-validation` のPreview上で検証した。検証用FunctionはNode.js 24、Fluid Compute、実行上限の設定値90秒。未認証リクエストはHTTP 302でVercel認証へ転送された。同一プロジェクトの短命OIDC認証で実行した3試験グループは、最終的にそれぞれHTTP 200の試験レポートを返した。 [検証用Previewのデプロイ詳細](https://vercel.com/hyosetsus-projects/ai-drive-task09-validation/4hiuePr8s8CLUCVRtRe5sCVc5DkU)

各実行内で、アプリのAIルーターとGemini SDKをループバック上の模擬Geminiサーバーに接続した。DBは実行ごとに作成するインメモリのPGlite PostgreSQLで、`pg` からTCP接続した。保存結果はアプリのプールとは独立した接続で事後照会した。本番アプリ・共有DB・実Geminiへの接続は発生していない。

| 試験ID・障害条件 | アプリ／クライアントの実測 | INSERT試行／事後照会 |
| --- | --- | --- |
| `TEST-AI-GEMINI-ERROR`、模擬上流HTTP 503 | 502 `AI_UNAVAILABLE` | 0回／0行 |
| `TEST-AI-GEMINI-DEADLINE`、模擬上流が応答を保留 | 30.114秒で504 `AI_TIMEOUT`。SDKの接続中断も確認 | 0回／0行 |
| `TEST-AI-D005-01-42501`、INSERT権限拒否 | `pg.DatabaseError` の `42501`（重大度 `ERROR`）、500 `SAVE_FAILED` | 1回／0行、部分行なし |
| `TEST-AI-D005-01-P0001`、`AFTER INSERT` トリガー例外 | `pg.DatabaseError` の `P0001`（重大度 `ERROR`）、500 `SAVE_FAILED` | 1回／0行、部分行なし |
| `TEST-AI-D005-02a`、INSERT送信前に接続断を模擬 | 503 `SAVE_RESULT_UNKNOWN` | 0回／0行 |
| `TEST-AI-D005-02b`、コミット済みのDB応答をアクセス層で破棄 | 503 `SAVE_RESULT_UNKNOWN` | 1回／完全な行1件、重複なし |
| `TEST-AI-N007-02`、INSERT成功後にHTTP接続を切断 | アプリは201を生成。クライアントはHTTP応答を受け取らなかった | 1回／完全な行1件、重複なし |
| `TEST-AI-CLIENT-DEADLINE`、保存後のHTTP応答を50秒遅延 | Preview内のNode.js HTTPクライアントが45.004秒で待機終了 | 1回／完全な行1件、重複なし |

8ケースすべてで模擬Geminiへの送信は各1回。自動再送・再INSERTは0回。エラー応答への模擬回答・例外の識別文字列の露出も0件だった。Node.jsクライアントの45秒試験に対応するChromeの画面表示は、上記のローカル試験で確認した。

生成期限とクライアント期限を並列実行した初回は、検証用Functionの使用メモリが割り当ての2,048 MBを超え、生成期限の試験ワーカーが終了した。生成期限を単独で再実行し、上表の結果を得た。Vercel Function自体の90秒での強制終了と、実Gemini・Neonでの故障注入は未実施。

---

## TASK-10 異常系③（2026-12-01）

変更前 `fa6c42d` と変更後のExpressアプリを、同じDDLから毎回作成した隔離PGlite PostgreSQLへ `pg` でTCP接続して比較した。履歴のDB障害はSELECTの差し替えで再現した。Chromeの表示試験にはローカルの模擬HTTP応答を使用した。

### 履歴の取得・表示

| 条件 | 実測結果 |
| --- | --- |
| 正常な空履歴／正常な履歴あり | HTTP 200は `success: true` と `items` を返す。空配列で「履歴なし」、2件の模擬応答では「履歴を2件表示しています。」を表示。履歴IDは文字列で保持 |
| 履歴が20件を超える | HTTP 200で最新20件。`created_at` の降順、同じ時刻はIDの降順を確認 |
| DB接続断（`ECONNRESET`、`pg` のソケット切断）、サーバー停止（`57P01`） | HTTP 503 `HISTORY_UNAVAILABLE`。接続断・ソケット切断の分類は変更前500、変更後503。失敗JSONに `items` は含まれない |
| SQLエラー（`42P01`） | HTTP 500 `HISTORY_UNAVAILABLE`。失敗JSONに `items` は含まれない |
| HTMLログイン画面、不正JSON、`items` 欠落、不正な行、HTTP 201の空配列 | Chromeで履歴取得エラーを表示。「履歴なし」は表示されなかった |
| HTTP 500／503 `HISTORY_UNAVAILABLE`、503 `DEMO_DISABLED`、上記の応答形式異常 | Chromeの8ケースすべてでエラーを表示し、再読み込みボタンを再有効化。手動の再読み込みが正常なHTTP 200の空配列を返した時点で「履歴なし」に復帰 |
| 新しい履歴取得が失敗した後、古い応答のJSON解析が完了 | 自動テストで、新しいエラー表示が維持されることを確認 |

AIの未知URLはデモ許可時に404 `NOT_FOUND`、停止時に503 `DEMO_DISABLED`。ダミー識別値は、確認したHTTP応答の本文・ヘッダーと試験ログで露出0件だった。

### TOP・TODO・DBサンプルの回帰

| 試験対象 | 変更前後で一致した結果 |
| --- | --- |
| TOP・TODO画面 | `/` は200。`/todo` は301で `/todo/` に転送され、画面は200 |
| TODO一覧・登録・更新・削除 | GET 200、POST 201、PATCH 200、DELETE 204。テスト項目を登録し、完了に更新して削除した後、一覧が空になった |
| TODOの不正リクエスト | 不正JSONは400 `INVALID_JSON`、10,241バイトのJSONは400 `REQUEST_TOO_LARGE`、未知のTODO APIは404 `NOT_FOUND` |
| その他のExpress応答 | 未知の一般URLは404のHTML、既存のURLエンコード本文上限超過は413のHTML |
| DB接続確認・商品一覧・新規登録画面 | `/api/db-check` は200 `connected`、`/db-sample` と `/db-sample/new` は200 |
| 商品登録・削除 | 隔離DBのテスト商品を登録・削除。両方とも302で商品一覧へ転送。削除後に元の商品一覧と一致 |
| 既存機能のDB障害応答 | DB接続確認・商品一覧・TODO一覧は503、商品登録・削除は500 |

既存の26ケースは、時刻・試験用TODO IDを正規化し、Express既定の413はステータスとContent-Typeを比較した。履歴SELECTのエラー後も既存の正常系・入力エラー・404は同じ結果だった。

**ローカル受入確認は合格。** ビルド・構文チェック、自動テスト57件（TASK-10追加14件）、Chrome表示試験、既存応答の変更前後比較に合格した。TASK-10の公開環境および共有DBでの試験は未実施。

---

## TASK-11 標準課題の通し検証・証跡の確定（2026-12-01）

### 実行範囲と証跡

- 対象は `feature/ai-app` の `18b9b8e`。再試験は2026-12-01 20:58頃（日本時間）。過去の証跡を引用する場合は該当TASKを明記した。TASK-02は11月18日、TASK-05〜07は11月25日、TASK-08〜10は12月1日（日本時間）の記録。
- Node.js v24.22.3でTypeScriptビルド・JavaScript構文チェックを実行し、自動テスト57件が合格。隔離PGlite PostgreSQLへ `pg` でTCP接続し、既存26ケースのHTTP応答をTASK-10の変更前の記録と比較して一致を確認した。
- 通し試験では、ChromeとHTTPクライアントからビルド済みExpressアプリを使用した。Gemini SDKの接続先はローカルの模擬Gemini。SDKの送信回数・質問内容と、隔離DBでの保存・履歴照会を確認した。実Geminiに関する過去の実測はTASK-05、Vercelの隔離環境での実測はTASK-09の記録を参照する。
- 以下のDES列は `DES-AI-` に続く番号。判定の「合格」は各行に示した検証範囲での判定。「一部確認」は受入条件に未実施部分があるもので、要件全体の合格には含めない。

### 要件と親試験IDの対応

| 要件ID | 試験ID | DES | 条件と期待結果 | 実結果・証跡 | 判定 |
| --- | --- | --- | --- | --- | --- |
| `REQ-AI-F001` | `TEST-AI-F001` | 003, 008 | 送信中を表示し、二重操作でもPOSTは1回。待機後は手動再送できる | Chromeで遅延応答中にダブルクリック。送信中表示・ボタン無効化、成功後のPOST 1回と履歴再取得1回を、他の操作と合わせたHTTP計数で確認した。504後に同じ質問を手動送信すると1回だけ追加。ブラウザの待機終了後のボタン復帰はTASK-09 | 合格 |
| `REQ-AI-F002` | `TEST-AI-F002` | 001, 004 | 入力した質問をPOSTし、検証後の質問がServiceへ渡る | Chromeで同一画面から送信。HTTP通し試験で全角空白・改行を含む短文を送信し、模擬Geminiがトリム済みの質問を受信 | 合格 |
| `REQ-AI-F003` | `TEST-AI-F003` | 004, 007 | トリム後1〜2,000コードポイント。範囲外・NULは拒否し、Gemini・DB呼出0回 | 枝番に記録。全角空白・改行のみと2,001コードポイントは422、トリム後1文字は201、絵文字1,500／2,000は201。拒否時の呼出0回 | 合格 |
| `REQ-AI-F004` | `TEST-AI-F004` | 001, 002, 008 | 今回の質問だけで回答を生成する | 実SDKから模擬上流に1回送信し、応答の回答値が201の `data.response` と一致。既存履歴を投入したうえで受信した `contents` は今回質問1件のみ。実Geminiの正常応答はTASK-05の `TASK05-REAL` | 合格 |
| `REQ-AI-F005` | `TEST-AI-F005` | 001, 004, 005, 008 | 生成と保存が成功した場合だけ201。保存拒否と保存結果不明を区別 | 通し試験で201後に同一行と履歴を確認。`TEST-AI-D005` の枝番で確定拒否500／対象0行と、結果不明503／事後の0行・1行を確認 | 合格 |
| `REQ-AI-F006` | `TEST-AI-F006` | 003, 007 | 成功した回答・履歴をテキスト表示し、タグ風文字列から要素を生成しない | Chromeで回答を表示。TASK-08では模擬回答と履歴の対象画像・スクリプト要素が各0件。自動テストで危険なHTML挿入APIの使用なしを再確認 | 合格 |
| `REQ-AI-F007` | `TEST-AI-F007` | 003, 004, 005, 009 | 最新20件・同時刻はID降順。停止時は503と利用不可表示 | 隔離DBの23行から最新20件を取得し、順序を照合。TASK-06 `TASK06-02` では26件中20件を表示したとの報告。停止時は履歴503、Chromeで利用不可表示・一覧空 | 合格 |
| `REQ-AI-F008` | `TEST-AI-F008` | 003, 004, 007, 009 | HTTP 200の正常な空配列だけが「履歴なし」になる | 枝番に記録。TASK-10のChromeと自動テストで正常空配列・HTML・非JSON・欠落・不正な項目・500/503を区別。TASK-08で履歴のタグ風文字列はテキストとして表示 | 合格 |
| `REQ-AI-F009` | `TEST-AI-F009` | 003, 004, 007, 008, 009 | 7区分を独立して表示し、保存結果不明では履歴確認を案内 | 枝番に記録。TASK-08〜10と今回のChromeで各区分を確認。画面は固定文言を使用し、レスポンスの `requestId` は描画に使用していないことをコードで確認 | 合格 |
| `REQ-AI-F010` | `TEST-AI-F010` | 002, 008 | ブラウザ・SDKとも自動再送なし。手動再送だけが新規送信 | SDKは `attempts: 1`、自動継続なし。Chromeの成功・502・504・手動再送の4操作でアプリPOSTと模擬Gemini送信が各4回。応答喪失後の自動再送なしはTASK-09 | 合格 |
| `REQ-AI-F011` | `TEST-AI-F011` | 006, 009 | Productionで質問・履歴とも503 `DEMO_DISABLED`、Gemini・DB呼出0回 | Production相当のローカル環境で許可フラグが有効でも両APIが503、SDK送信・DB接続取得は各0回。停止状態をChromeでも確認。実Productionの両APIはTASK-12で確認 | 一部確認 |
| `REQ-AI-F012` | `TEST-AI-F012` | 006, 007 | AI失敗後もTOP・TODO・既存エラー処理が動作 | 履歴障害の前後でTOP・TODO CRUD・入力エラー・404が一致し、DBを含む既存26ケースが変更前の記録と一致 | 合格 |
| `REQ-AI-N001` | `TEST-AI-N001` | 001, 002 | Router・Controller・Service・Modelの責務と依存を分離 | コードレビューで、Routerがルートと入口、Controllerが入力・応答、ServiceがGemini、Modelが共有PoolによるDBアクセスを担当。起動入口がAI RouterとTODO Routerを登録する構成を確認 | 合格（静的確認） |
| `REQ-AI-N002` | `TEST-AI-N002` | 002, 007 | dotenv・環境変数を使用し、限定した配信物・応答・ログに秘密値が出ない | `db.ts` のdotenv読み込みとServiceの環境変数参照を確認。ダミー識別値は今回のAI HTML・JS、200／201／404／422／500／502／503／504の本文・ヘッダーと試験ログで0件。400／413／415はTASK-08、既存DB確認・商品応答はTASK-10と今回の再試験で0件 | 合格（限定試験） |
| `REQ-AI-N003` | `TEST-AI-N003` | 004, 006 | JSON 16,384バイトは受理、16,385バイトと圧縮は拒否。TODOの既存上限を維持 | 自動テストで201／413／415、拒否時のGemini・DB各0回。TODOの10,241バイトは既存の400 `REQUEST_TOO_LARGE` | 合格 |
| `REQ-AI-N004` | `TEST-AI-N004` | 004, 006, 007 | 想定外例外はAI専用500に変換。既存404と既存失敗応答を維持 | 履歴の成功応答直前に模擬例外を注入し、500 `INTERNAL_SERVER_ERROR`、問い合わせID付き、例外本文・スタック非露出。停止時の503が不正／圧縮本文より優先。既存のHTML 404・413とDB障害応答は変更前と一致 | 合格 |
| `REQ-AI-N005` | `TEST-AI-N005` | 002, 006 | TOP・TODO・DB接続と既存応答を維持 | TASK-10の基準記録と26ケースが一致。`/`、`/todo` の転送と表示、TODO CRUD、既存404／413、`/api/db-check`、商品一覧・登録・削除、模擬DB失敗を含む | 合格 |
| `REQ-AI-N006` | `TEST-AI-N006` | 006, 009 | 対象アプリの保護済みPreviewの全URLで未認証POST／GETを拒否し、共有履歴を非公開にする | TASK-09の別プロジェクトで検証用入口への未認証HTTP 302を確認。対象アプリの正規・別名URLの列挙と、両APIの未認証・認証済み試験は未実施。枝番をTASK-12に引き継ぐ | 未実施（対象Preview） |
| `REQ-AI-N007` | `TEST-AI-N007` | 003, 008 | Geminiとブラウザの期限・保存結果を照合し、運用上の値を確定 | TASK-09でVercel隔離環境の生成30.114秒／クライアント45.004秒を計測。ローカルChromeで待機後の保存済み1件を確認。対象アプリの実環境条件と採用値は未確定 | 一部確認 |
| `REQ-AI-N008` | `TEST-AI-N008` | 010 | 全要件について試験ID、条件、期待・結果、実施日、判定を追跡可能にする | 本章に26要件・26親試験と枝番、実測、未実施理由を集約。公開前の検証をTASK-12に引き継ぐ | 合格（記録確認） |
| `REQ-AI-D001` | `TEST-AI-D001` | 001, 005 | 201後に質問・回答が同一行で保存され取得できる | 通し試験で201のID・質問・回答・作成日時が、履歴GETと隔離DBの1行に一致。TASK-05でも実Geminiと隔離Neonを使った一致の報告あり | 合格 |
| `REQ-AI-D002` | `TEST-AI-D002` | 004, 005 | ID一意・作成日時非NULL。同時刻はID降順、BIGINTは文字列 | TASK-02でPKと日時制約を照会。通し試験でJavaScriptの安全整数上限を超える連続2件を実DBから取得し、201・履歴APIで文字列IDと有効な日時を確認。TASK-10でChromeのDOM属性でも文字列IDを保持 | 合格 |
| `REQ-AI-D003` | `TEST-AI-D003` | 004, 005 | 21件以上から作成時刻降順、同時刻はID降順で20件を取得 | 隔離DBの23行から最新の20件を取得し、時刻優先と同時刻のID降順を期待列と照合 | 合格 |
| `REQ-AI-D004` | `TEST-AI-D004` | 003, 004, 005 | 正常0件と履歴DB障害をAPIと画面の双方で区別 | 正常0件は200 `items: []`。模擬接続断・SQLエラーは503／500 `HISTORY_UNAVAILABLE` で `items` なし。Chromeでエラー表示・再読み込み後の正常0件への復帰をTASK-10で確認 | 合格 |
| `REQ-AI-D005` | `TEST-AI-D005` | 005, 008 | 確定拒否と結果不明を別試験にし、行の有無・部分行・重複を照合 | 枝番に記録。TASK-09の隔離DB・Vercel Previewで確定拒否0行、送信前断0行、コミット後応答喪失1行を区別。両異常分類と再試行抑止を57件の自動テストでも再確認 | 合格（故障注入） |
| `REQ-AI-D006` | `TEST-AI-D006` | 001, 002, 007 | 既存履歴があってもGeminiに今回の質問だけを送る | 事前保存した質問・回答がある状態でSDKの送信JSONを採取。`contents` は `user` の質問1件で、過去の質問・回答の混入は0件 | 合格 |

### 主な枝番と公開前に引き継ぐ試験

| 試験ID | 条件と期待結果 | 実結果・判定 |
| --- | --- | --- |
| `TEST-AI-F003-01` | トリム後0／1／2,000／2,001コードポイント、NULと全角空白・改行のみを検証 | 0／2,001とNULは422、妥当な1／2,000は201。全角空白・改行付きの1文字はトリム後に受理。拒否時の呼出は各0回。TASK-08、自動テストと今回の通し試験で合格 |
| `TEST-AI-F003-02` | UTF-8の絵文字を1,500／2,000／2,001コードポイント送信 | 1,500／2,000は201、2,001は422で呼出0回。自動テストで合格 |
| `TEST-AI-F008-01` | 正常200、`success: true`、`items: []` | 「履歴なし」。TASK-10のChromeと自動テストで合格 |
| `TEST-AI-F008-02` | HTML、壊れたJSON、`data` のみ、`items` が配列でない応答、不正な項目、201＋空配列 | 履歴取得エラー。TASK-10のChromeまたは自動テストで合格。古いJSON応答によるエラー表示の上書きも自動テストで抑止を確認 |
| `TEST-AI-F008-03` | DB障害の500／503と停止503はエラーまたは利用不可を表示 | 「履歴なし」は表示されず、再取得ボタンは復帰。TASK-10のChromeで合格 |
| `TEST-AI-F009-01` | 不正入力400／422、下位ケースの未対応圧縮415は送信形式・入力エラーを表示 | それぞれ固定文言、Gemini／DB各0回。TASK-08で合格 |
| `TEST-AI-F009-02` | 本文16,385バイトは413。質問文字数エラーと区別 | `REQUEST_TOO_LARGE` と専用文言。TASK-08で合格 |
| `TEST-AI-F009-03` | 上流障害・空回答は502、保存なし | `AI_UNAVAILABLE`、DB接続0回、Chromeで専用文言。自動テスト・今回の通し試験で合格 |
| `TEST-AI-F009-04` | Gemini期限は504。ブラウザ待機終了は保存の成否が未確定 | `AI_TIMEOUT` の専用文言と、待機終了時の履歴確認案内を確認。今回のChromeとTASK-09で合格 |
| `TEST-AI-F009-05` | 確定保存拒否500と保存結果不明503を別表示 | `SAVE_FAILED` と `SAVE_RESULT_UNKNOWN` の固定文言、後者は再送前の履歴確認を案内。TASK-09のChromeで合格 |
| `TEST-AI-F009-06` | 履歴障害は500／503とエラー表示 | `HISTORY_UNAVAILABLE` の専用文言。TASK-10で合格 |
| `TEST-AI-F009-07` | 停止環境の質問・履歴は503と利用不可表示 | Production相当のHTTPと、ローカル停止時の両画面文言を確認。ローカル合格。実Productionは `TEST-AI-F011` を参照 |
| `TEST-AI-N003-01` | トリム後に有効な質問でUTF-8 JSONを16,384／16,385バイトに調整 | 16,384は201、16,385は413と呼出0回。TASK-08と自動テストで合格 |
| `TEST-AI-N003-02` | `Content-Encoding: gzip` は415。TODOの10,241バイトは従来の400 | 呼出0回の415とTODOの400を確認。TASK-08と今回の回帰で合格 |
| `TEST-AI-N006-01` | 全到達URLの未認証質問POSTは201にならず、Gemini・INSERT 0回 | 未実施。対象アプリのPreview保護設定・URL一覧・無権限経路の確認をTASK-12で行う |
| `TEST-AI-N006-02` | 全到達URLの未認証履歴GETは履歴200にならず、本文・転送先・キャッシュに履歴が出ない | 未実施。対象アプリのURL別にレスポンス・転送・キャッシュをTASK-12で確認する |
| `TEST-AI-N007-01` | 上流無応答で生成期限、ブラウザにも期限があり、再送なし | TASK-09のVercel隔離試験で生成30.114秒、クライアント45.004秒。ローカルChromeで期限後の履歴確認を実施。計測済み、運用上の最終値は保留 |
| `TEST-AI-N007-02` | INSERT成功後にHTTP応答未達。履歴に保存済みの場合がある | TASK-09のChromeとVercel隔離試験で、応答未達時も完全な1行を確認。自動再送・再INSERTは0回。合格 |
| `TEST-AI-D005-01` | 当該INSERTへの確定拒否 `42501` と `P0001` は500、保存0行 | `TEST-AI-D005-01-42501` と `TEST-AI-D005-01-P0001` の両条件で500、各INSERT試行1回、0行・部分行なし。TASK-09で合格 |
| `TEST-AI-D005-02a` | DBへのINSERT送信前に遮断し、503で結果不明とする | TASK-09の接続取得時スタブで503、INSERT 0回、対象0行。合格（模擬） |
| `TEST-AI-D005-02b` | DBへINSERT後に応答を喪失し、503の後で別接続から照会 | TASK-09でコミット後の結果をアクセス層で破棄。503、完全な1行、再試行・重複0回。合格（アクセス層の模擬とDB事後照会）。実TCPでの時点を狙った遮断は未実施 |

### 授業提出用の起動・確認手順

1. Node.js 24系で `npm ci` を実行する。隔離したPostgreSQLに `sql/ai/030_create_ai_qa_logs.sql` を適用する。既存機能も試す場合は `sql/010_setup_sample_products.sql` と `sql/todo/020_create_todo_tasks.sql` も用意する。
2. `.env` または起動プロセスの環境に、隔離DBの `DATABASE_URL` を設定する。ローカルAI質問を試す場合は `NODE_ENV=development`、`AI_DEMO_ENABLED=true` とし、`VERCEL_ENV` は未設定とする。実Geminiへの質問送信では `GEMINI_API_KEY` を設定する。キーと接続情報の実値は履歴・証跡・Gitに記載しない。模擬の自動テストには実キーや共有DBは不要。
3. `npm run build` と `npm start` を実行する。`http://localhost:3000/ai` に質問・履歴画面がある。`node --check public/ai/app.js` と `node --test tests/ai/*.test.cjs` でローカルの自動検証を再実行できる。

| 確認入口 | 主な契約 |
| --- | --- |
| `POST /api/ai/ask` | `Content-Type: application/json`、本文は `{"question":"質問"}`。生成・保存成功で201 `success: true` と `data` |
| `GET /api/ai/history` | 正常は200 `success: true` と `items`。最新20件まで、IDは文字列 |
| 停止・異常時 | 両APIの停止は503 `DEMO_DISABLED`。異常時は `success: false` と公開用 `error.code`・`message`・`requestId`。代表例は上表を参照 |
| 既存機能 | `/`、`/todo/`、`/api/v1/todos`、`/api/db-check`、`/db-sample` |

### 判定とTASK-12への引き継ぎ

- 親試験26件を記録。検証範囲内の合格23件、一部確認2件（F011・N007）、対象Preview未実施1件（N006）。一部確認・未実施の3件は合格数に含めない。

| 親試験ID | TASK-11の判定 | TASK-12で確認すること |
| --- | --- | --- |
| `TEST-AI-F011` | 一部確認。ローカルのProduction相当で両APIの停止を確認 | 実Productionの質問POST・履歴GETがともに503 `DEMO_DISABLED` となり、Gemini・DB呼出が各0回であることを確認する |
| `TEST-AI-N006` | 未実施。TASK-09では専用検証プロジェクトの認証を確認 | 対象アプリのPreviewの正規URL・別名を列挙し、全到達URLで未認証の質問POST・履歴GETが拒否され、共有履歴が露出しないことを確認する。認証済みの経路で両APIが利用できることも確認する |
| `TEST-AI-N007` | 一部確認。隔離環境で生成・待機期限を計測済み。運用値は30／45秒の暫定値 | 対象デプロイの実行期限・冷間起動などの運用条件を照合し、Geminiとブラウザの待機時間の採用値を決定して記録する |

- TASK-09の保護付き検証プロジェクトは障害試験の証跡として扱う。対象アプリのデモ公開は保護確認後に判断する。
- 実Gemini・Neonでの追加故障注入と、DB応答前を狙った実TCP切断は今回未実施。タイムアウトや保存結果不明の再送対策、物理保存・削除方針、U+200Bの扱い、デモの乱用・費用対策は既存のOPEN-AI項目で継続する。
- **TASK-11のローカル通し検証・記録は完了。** 要件、設計、試験結果と未実施理由を追跡できる状態でTASK-12へ進行可能。

---

## TASK-12 保護済みPreview・Production停止・提出（2026-12-01）

対象はVercelの `ai-drive-project2026`。Productionは `main` の `a10289c`、検証したPreviewは `feature/ai-app` の `f36c11a`。VercelのExpressプリセット、`index.ts`、`npm run build`（`tsc`）、Node.js 24、リージョン `iad1`、Fluid Compute有効を確認した。環境変数は名前と適用先だけを照会した。 [対象プロジェクトのデプロイ一覧](https://vercel.com/hyosetsus-projects/ai-drive-project2026/deployments)

### 対象Previewの全到達URLと認証（N006）

現行Previewのデプロイ詳細・別名・プロジェクトのドメイン一覧を照合し、下の2件を確認した。対象Previewに追加のカスタムドメインはなかった。Vercel Authenticationが有効で、照会時点の自動化バイパスキーは0件。未認証の試験には認証情報を持たないHTTPクライアントを用い、転送は追従しなかった。質問POSTには妥当な短いテスト質問でも401になることを確認した。認証付きの試験は同一プロジェクトの短命OIDCで行った。 [Vercel Deployment Protection](https://vercel.com/docs/deployment-protection)

| 対象URL | 未認証の質問POST | 未認証の履歴GET | 認証付きの質問POST／履歴GET |
| --- | --- | --- | --- |
| `ai-drive-project2026-j9717njqj-hyosetsus-projects.vercel.app` | 401 | 302、`vercel.com/sso-api` | 両方503 `DEMO_DISABLED`、`no-store` |
| `ai-drive-project2026-git-feature-ai-app-hyosetsus-projects.vercel.app` | 401 | 302、`vercel.com/sso-api` | 両方503 `DEMO_DISABLED`、`no-store` |

`TEST-AI-N006-01`／`TEST-AI-N006-02` の未認証アクセスでは、両URLで `no-store` が付き、共有履歴は観測されなかった。認証付きでは両URLとも `/`、`/todo/`、`/ai` が200。停止中のため認証済みの質問201・履歴200、および認証拒否時のGemini／DBの個別呼出回数は未実測。Vercelの拒否応答とアプリの機能停止応答を区別した。

### 実Productionと既存機能の確認（F011、F012、N005）

| 到達先 | 質問POST／履歴GET | 既存機能・判定 |
| --- | --- | --- |
| 公開Productionドメイン `ai-drive-project2026-nine.vercel.app` | **両方404**。`DEMO_DISABLED` の503は未達 | `/` 200、`/todo` 301 → `/todo/` 200、`/db-sample` と `/api/db-check` は200 |
| ProductionのデプロイURL、`git-main` 別名、プロジェクトのチーム別名 | 未認証POST 401、未認証GET 302 | Vercel認証で拒否された。アプリの停止応答とは区別 |

実ProductionのコミットにはAIルートがなく、404の原因をソースから確認した。AI実装を含むローカル統合候補でビルドと自動テストを実行し、`main` にのみ存在するTODOの試験記録が統合後も含まれることを確認した。実Productionの更新、両APIの503と呼出0回の実測、更新後の既存機能再試験はリリース判断待ち。

### 運用上の待機時間とPreview実装（N002、N007）

- 運用値は **Gemini生成30秒、ブラウザ待機45秒** とする。対象VercelプロジェクトはHobby／Fluid Computeで上書き設定がなく、Function全体の既定上限は300秒。対象PreviewのTOPで冷間起動480msを1件確認した。TASK-09の保護付きVercel試験では模擬Gemini 30.114秒とクライアント45.004秒を計測。15秒の差は冷間起動・DBアクセス・通信時間の余裕であり、45秒以内の保存完了を保証しない。認証済みPreviewの実Gemini・DBを使った通し計測は未実施。 [Vercel Functionsの実行時間制限](https://vercel.com/docs/functions/limitations)
- Previewの許可は、Vercel実行環境の `VERCEL=1`、`VERCEL_ENV=preview`、`VERCEL_GIT_COMMIT_REF=feature/ai-app`、`AI_PREVIEW_ENABLED=true`、かつリクエストのホストが `VERCEL_URL` または `VERCEL_BRANCH_URL` と一致するときだけ。アプリの許可条件はVercel Authenticationと組み合わせる。既知の全到達URLで認証を確認したあと、Previewかつ対象ブランチに限って許可フラグを設定する。Productionでは許可フラグの組み合わせにかかわらず停止する。 [Vercelのシステム環境変数](https://vercel.com/docs/environment-variables/system-environment-variables)
- 現在、`DATABASE_URL` と `DATABASE_URL_POOLED` はProductionと対象Previewに別スコープで存在する。`GEMINI_API_KEY` はProductionにのみ存在し、対象Previewでの成功試験には専用キーと隔離DBの接続先の確認が必要。認証・接続情報の実値は取得・記録していない。公開設定、環境変数、リモートブランチは今回変更していない。

### 2026-12-01時点の判定と残作業（N008）

ローカルではビルド・構文チェック、自動テスト66件（Previewゲート追加9件）が合格。模擬Previewでは履歴200、模擬GeminiとDBを使った質問201、Production相当では両APIの503とDBアクセス0回を確認した。現行Previewは認証付きでもAI機能を停止したまま。N006は未認証経路の拒否を確認し、認証済みの両API成功は未確認。F011は実Productionで404のため未達。N007は運用値を決めて記録し、実Geminiでの運用時測定を保留とした。残作業はProductionリリース判断、対象Previewの専用キーと隔離DB、認証付き成功試験と再デプロイ後の全URL再確認。

### PR #7 反映時の実環境受入確認（2026-12-02、日本時間）

Previewゲートと回帰試験を含む実装コミット `983083e` を `feature/ai-app` にpushした。直前のビルド・構文チェック・自動テスト66件はすべて合格。試験は許可フラグなしのデプロイ、許可フラグありのPreview、`main` への統合後のProductionの順に行った。

| 試験・範囲 | 到達URL | 実測結果 |
| --- | --- | --- |
| フラグ未設定のPreview | `ai-drive-project2026-8dpnwzyig-hyosetsus-projects.vercel.app` と `ai-drive-project2026-git-feature-ai-app-hyosetsus-projects.vercel.app` | 両URLで未認証の質問POSTは401、履歴GETは302でVercel認証へ転送。認証後は両APIが503 `DEMO_DISABLED` |
| `TEST-AI-N006-01`／`TEST-AI-N006-02`。Preview専用フラグ設定後 | `ai-drive-project2026-hcqk5z6hw-hyosetsus-projects.vercel.app` と同じブランチ別名 | 両URLで未認証の質問POSTは401、履歴GETは302。応答は `no-store`、履歴配列なし。設定した `AI_PREVIEW_ENABLED=true` はPreviewの `feature/ai-app` 限定 |
| Previewの認証済み経路 | フラグ設定後の2 URL | 同じプロジェクトの短命OIDCで認証。両URLの履歴GETは200。直近20件のID・質問・回答のハッシュが隔離されたNeon `test-ai-history-task03` の結果と一致し、Production側の結果とは異なることを確認してから送信 |
| `TEST-AI-F005`／`TEST-AI-D001`。認証済みの実Gemini・保存 | フラグ設定後のブランチ別名で質問POSTを1回。履歴は両URLでGET | 201、Vercel入口から応答まで1.877秒。両URLの履歴は200で、保存ID `29` と回答の一致を確認。事後SQL照会で隔離DBの対象1件、Production DBの対象0件。回答本文は記録していない |
| `TEST-AI-F011`。実Productionの停止 | 公開ドメイン `ai-drive-project2026-nine.vercel.app` | 質問POSTと履歴GETは両方503 `DEMO_DISABLED`、`no-store`。正常な形式のテスト質問も503。`/ai` は200 |
| ProductionのVercel認証付き経路 | デプロイURL `ai-drive-project2026-79bq56p1u-hyosetsus-projects.vercel.app`、`git-main` 別名、プロジェクトのチーム別名 | 各URLで未認証POSTは401、未認証GETは認証への302。Vercelの拒否応答として記録 |
| `TEST-AI-F012`／`TEST-AI-N005`。Productionの既存機能 | 公開Productionドメイン | `/` 200、`/todo` 301 → `/todo/` 200、TODO一覧API 200、`/db-sample` 200、`/api/db-check` 200 `connected`。既存データの変更は行っていない |

フラグなしPreviewでもTOP・TODO一覧・商品一覧・DB接続確認は成功した。未認証の全試験とProduction停止応答に共有履歴は観測されなかった。リモートで観測した503は、本文解析・Service・Modelより前の停止ゲートの応答と一致した。呼出0回は同じコードのProduction相当の自動テストで確認した。Vercelの実行時に外部Gemini／DBの通信を独立して計数する試験は未実施。

`main` への統合はPR #7で行い、マージコミット `f3f92b6` のProductionが `Ready` になったあとに確認した。統合後のAI実装がPreviewで試験した内容と一致し、`main` 固有のTODO試験記録が維持されていることも差分で確認した。 [GitHub PR #7](https://github.com/hyosetsu/Ai-drive-Project2026/pull/7) · [合格したPreview](https://vercel.com/hyosetsus-projects/ai-drive-project2026/6HTTNERmLrjPjcLgk1S3g4UZK2PY) · [Productionデプロイ](https://vercel.com/hyosetsus-projects/ai-drive-project2026/Ho3jthrJaCN1paNr4iZgq2WDzP1i)

**PR #7 反映時の実環境受入確認は合格。** 認証済みPreviewで質問・履歴が成功し、未認証の両APIは全到達URLで拒否された。公開Productionの両API停止と既存機能の正常動作を確認した。運用値のGemini生成30秒・ブラウザ待機45秒を維持し、実Geminiを用いた正常系の実測を追記した。実Geminiでの期限・故障注入は実施せず、TASK-09の隔離環境の計測を期限の証跡として参照する。

### PR #7 の取り消し後のProductionとPR #8 再マージ後の確認

2026-12-02（日本時間）、`main` の `addbe50` でPR #7のマージを取り消した。PR #8のレビュー対応時にリモートの `main` が `addbe50` であることを確認し、公開Productionドメイン `ai-drive-project2026-nine.vercel.app` で `POST /api/ai/ask`（不正JSON）と `GET /api/ai/history` がともに **404** を返すことを実測した。上表の503 `DEMO_DISABLED` は `f3f92b6` 反映時の実測であり、取り消し後のF011の判定は未達。 [取り消しコミット](https://github.com/hyosetsu/Ai-drive-Project2026/commit/addbe50)

PR #8の再マージ後は、対象コミットのProductionデプロイが `Ready` となり、公開ドメインに割り当てられたことを確認してから次の試験を行う。結果はコミット、デプロイURL、確認日時とともに記録する。

- `TEST-AI-F011`。公開ドメインで質問POST（正常なJSONと不正JSON）・履歴GETがいずれも503 `DEMO_DISABLED`、`Cache-Control: no-store` を返すことを再確認する。同じコミットのProduction相当の自動試験で、許可フラグを有効にしても本文解析より先に拒否し、Gemini・DBを呼び出さないことを確認する。
- `TEST-AI-F012`／`TEST-AI-N005`。公開ドメインでTOP、TODO画面・一覧API、DBサンプル、DB接続確認を再試験する。
