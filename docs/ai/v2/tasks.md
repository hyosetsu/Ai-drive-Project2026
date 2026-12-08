# AI質問アプリV2 段階的実装手順書（B案：軽量版）

## 0. 文書情報

| 項目 | 内容 |
|---|---|
| 保存先 | `docs/ai/v2/tasks.md` |
| 作成日 | 2026-12-02 |
| バージョン | 1.20 |
| 最終改訂日 | 2026-12-09 |
| 状態 | TASK-V2-01～12の採用範囲完了、TASK-V2-13はドラフト提出・レビュー済み。認証済みPreviewとProduction公開ドメインで停止応答・画面を確認済み。両環境で各0回を永続実測済み、TASK13の適用条件充足 |
| 対象 | hyosetsu/Ai-drive-Project2026 |
| 基準 | requirements.md Ver.2.10、design.md Ver.1.20 |
| 開発元 | main（V1反映済みであることを開始時に再確認） |
| 開発ブランチ | feature/ai-app-v2（設計書と統一） |
| 結果記録 | docs/ai/v2/04_test_results.md |

本書作成時にはGitHubの読み取りのみ実施した（以下は作成時の記録）。2026-12-07の実施状況は04_test_results.mdを正とし、全工程未実施という作成時の説明と区別する。作成時には実装、Git操作、DB変更、AI呼び出し、デプロイは未実施だった。以下は各工程の実施手順であり、実測欄は実施できた範囲のみ更新する。

## 1. 基準・開始前の確認

- 要件の保証範囲はrequirements.md、方式・試験仕様はdesign.mdを正とする。例示より採用済み仕様を優先する。
- requirements.mdとdesign.mdを基準資料とする。mainの同名V2ファイルは前回取得時404。実装開始前に各文書を指定パスに配置する。結果ファイルは既存文書の04_test_results.mdを採用する（例のtest-results.mdとは異なる）。
- 2026-12-07に操作8で現行57件を正式採用済み。IDはTEST-DRAFT-01～48・A01～A09を維持し、DRAFTは識別子とする。原本調査・未照合範囲・全REQ/AC/DES対応はdesign.md DES-V2-48に記録。試験仕様の確定は試験合格を意味しない。
- TASK-V2-01で開発者がDEC-V2-01、08、11、12を確認・記録する。教員確認・承認は不要とし、授業時間・費用・実行環境は開発者が技術的条件に基づき確定する。ローカルのみならPreview正常系と複数実行単位試験を対象外にできるが、停止確認・ローカル排他復旧は必須。
- ローカルを先行対象とする。Preview併用の可否はDEC-V2-11で確定し、保護・実行期限が確認できない場合は有効化しない。標準課題の必須要件は省略しない。
- DEC-V2-01～13、OPEN-V2-01～21を確認し、共有会話の可否、残留リスク、名称40コードポイント、保持期間、実行環境、30/45/60秒案、DB待機上限、保存不能文字、文脈総量・入出力上限・費用、SDK互換性、SQL番号、授業時間を記録する。未確定事項が当該工程の保証に影響する場合は進めない。要件変更は文書を先に更新する。
- 隔離DBと模擬Geminiを原則とする。実AIはV1基準確認とV2最終確認の必要最小限。機密情報を送信しない。
- .envや接続文字列・キーの内容を表示・記録・コミットしない。環境変数名と設定有無だけ確認する。接続先が隔離DBと確認できない場合は書き込み操作禁止。
- 変更は1 TASKずつ。変更前後に差分、ビルド、当該試験を確認し、完了条件を満たした場合のみ次へ進む。

### 1.1 V1の確認状況

今回GitHub mainから取得：`package.json`、`index.ts`、`db.ts`、`src/apps/ai/aiRouter.ts`、`aiController.ts`、`aiModel.ts`、`aiService.ts`、`aiMiddleware.ts`、`aiError.ts`（同ディレクトリ）、`public/ai/app.js`、`docs/ai/tasks.md`。参照：https://github.com/hyosetsu/Ai-drive-Project2026/tree/main

- dev = `tsx watch ./index.ts`、build = `tsc`、start = `node ./dist/index.js`。npm testスクリプトなし。
- Express 5、TypeScript、pg、EJS、@google/genai 3.6.1（package.json記載）。ポート3000、共有pool max=2。DATABASE_URL未設定時は起動時に例外となる。V2停止時のDB処理0回はV2による接続取得・SQL実行0回を意味し、共有Pool初期化やアプリ全体の起動保証とは区別する。
- V1 POST /api/ai/ask は `{ "question": "..." }`、201の `data`。GET /api/ai/history は200の `items`。V1は入力長不正422、AI障害502など、V2のエラー仕様と異なる。V1は変更しない。
- V1は `ai_qa_logs`、最新20件降順、BIGINT文字列、単発Gemini、30秒、SDK遅延初期化・再試行なし。V1 Previewはfeature/ai-app固定。
- V1の画面HTML、SQL実ファイル、テスト一覧、lockfile、tsconfig.json、Vercel設定、PR #8のマージSHA・66件の試験記録は今回未再取得（要件書に過去確認の記載あり）。TASK-V2-01で確認する。
- Git/Node/PowerShellの一般コマンドは操作例であり未実行。新規ファイル名・試験名は設計上の予定で、作成後に存在を確認して実行する。

### 1.2 維持する機能

`/`、`/todo`、`/api/v1/todos`、`/api/db-check`、`/db-sample`、`/ai`、`/ai/`、`/api/ai/ask`、`/api/ai/history`、`ai_qa_logs`、V1ゲート・既存テスト。V2の障害と共有DB自体の障害は区別する。

### 1.3 共通操作例（PowerShell）

```powershell
Set-Location C:\AIDDD\Ai-drive-Project2026 # 実際の配置先に合わせる
 git status --short
 git branch --show-current
 npm run build
```

作業ツリーに変更があれば先に内容を確認する。強制reset、clean、既存変更の破棄は禁止。ビルド失敗時は先へ進まない。サーバー起動用とAPI確認用のPowerShellを分ける。以下のHTTP確認例は curl.exe の存在確認後に使用する。

```powershell
Get-Command curl.exe -ErrorAction SilentlyContinue
$base = 'http://localhost:3000'
# UTF-8のJSONを標準入力で送る（PowerShellの引用符処理を回避）
$OutputEncoding = [System.Text.UTF8Encoding]::new($false)
# curl.exe -i -H 'Content-Type: application/json' --data-binary '@-' "$base/対象API"
```

HTTPステータス、JSON、DB件数、模擬AI呼び出し回数を別々に記録する。HTTPエラー時も本文を確認し、成功扱いしない。試験データは架空の値のみ。

### 1.4 未決事項の確認時点

| 時点 | 確認・記録事項 |
|---|---|
| TASK-V2-01完了前 | V1疎通・隔離DB・ブランチ、DEC-V2-01・08、DEC-V2-11の実行環境、DEC-V2-12の残留リスク・工程見積り |
| TASK-V2-07前後（完了前） | 60秒期限の実現性、DB待機上限をローカルで実測。Preview併用時のみVercel実行時間上限も確認 |
| TASK-V2-08実AI接続前 | OPEN-V2-21の入力・出力上限・費用・超過時の扱いを確定 |
| TASK-V2-01と並行（TASK-V2-02開始前） | Ver.1.6第14章の原本・枝番を照合、または操作8の代替採用を決定し、設計・工程別試験参照・記録表を更新 |
| TASK-V2-12 | 環境停止確認。Preview採用時のみ保護・正常系・複数実行単位を実環境で確認 |

後続工程の確認事項はTASK-V2-01の準備作業を妨げない。ただし原本照合または代替採用による現行試験の確定はTASK-V2-02開始前の必須条件とする。その他の開始・完了条件も省略しない。

## 2. 工程一覧

| TASK | 内容 | 次へ進む条件（要約） |
|---|---|---|
| TASK-V2-01 | V1疎通確認・開発ブランチ作成 | V1基準試験が正常、隔離DB確認済み、ブランチ・開始条件・DEC-V2-01、08、11、12を記録。実行環境と工程見積りを確定し、期限実測等の後続確認時点を明記。実AI失敗時は原因を解消するまで完了にしない。TASK-V2-02へ進むには原本照合または操作8の代替採用による現行試験確定と文書反映も完了していること。 |
| TASK-V2-02 | V2テーブル・制約の追加 | DDL・制約・索引を確認し、隔離DBで不正登録拒否を記録。 |
| TASK-V2-03 | V2 Router・停止制御・入力検証 | 停止優先・V1回帰・検証境界が合格。未完成ルートは未実装と記録。 |
| TASK-V2-04 | 会話一覧・履歴APIとDB読取 | A/BのID、一覧・履歴・空状態・障害・並び順を記録。 |
| TASK-V2-05 | 初回質問・会話作成を模擬AIで実装 | 初回201・原子性・失敗分類を確認。fixtureの空会話と通常作成の会話を区別して記録。 |
| TASK-V2-06 | 追加質問の文脈構築（単体試験） | 回答文ではなくcontentsの検証が合格。 |
| TASK-V2-07 | 追加質問API・DB排他・保存・安全な復旧 | 排他・期限・保存整合性・復旧のすべてが合格し、期限実測と採用環境の条件を記録してから次工程へ進む。 |
| TASK-V2-08 | 実Gemini接続・API統合確認 | 模擬試験と必要最小限の実AI確認を記録。SDK・モデル・期限が成立しない場合は設計確認へ戻る。 |
| TASK-V2-09 | V2画面・一覧・切替・再開 | 一覧・切替・履歴・再開・停止画面が正常。 |
| TASK-V2-10 | 質問送信UI・失敗時の操作復帰 | AC-V2-17-01～06と二重送信・遅延応答・入力復帰が合格。 |
| TASK-V2-11 | 単体・API・DB・UI・回帰試験 | 全適用試験に実測・証跡・判定があり、不合格・未実施・検証不能を合格扱いしない。 |
| TASK-V2-12 | 環境別停止・Preview確認（採用時のみ有効化） | 対象環境の正常/異常・停止・費用・保護の条件が成立。未確認の環境は有効化しない。 |
| TASK-V2-13 | 記録・レビュー・提出 | 要件13章の適用条件を全て満たした場合のみ完了。 |

## 3. 詳細実装手順

対応REQ・DES欄の番号はそれぞれREQ-V2-、DES-V2-に続く番号。試験欄は正式採用済みTEST-DRAFT-に続く番号（DRAFTは識別子）。

### TASK-V2-01：V1疎通確認・開発ブランチ作成

- 対応REQ：27、34～39
- 対応DES：02、03、42～46、52、54
- 変更対象・確認先：package.json、index.ts、db.ts、V1一式、既存テスト、PR #8（確認のみ）
- 対応現行正式試験：48（基準記録）

**具体的な操作**

1. `git status --short`、`git fetch origin`、`git switch main`、`git pull --ff-only origin main`。変更が残る場合は中止し、PR #8の反映を `git log -5 --oneline` とGitHubで確認する。SHAを記録。
2. `git ls-files -- package-lock.json tsconfig.json sql tests public/ai src/apps/ai docs/ai` で既存ファイル・SQL番号・テスト名を確認。lockfileがあれば `npm ci`、なければ依存導入方法を確認してから実行する。`npm run build`。
3. Neonで授業用の隔離DBを準備する（本番からの機密データ複製は避ける）。V1テーブル・TODO・必要なサンプルテーブルが利用可能か確認し、必要な既存SQLだけを確認して適用する。接続先を確認してからV1を起動。
4. 下記のPowerShellでV1の実回答・201・履歴を確認。既存TOP、TODO CRUD、DB確認、DBサンプルも隔離DBで確認し、作成したTODOだけ削除。既存試験はファイル名と実行方式を確認後に実行。
5. V1許可をfalseに変更して再起動し、質問・履歴・未定義APIが503になることを確認する。基準結果を記録。
6. サーバーを停止し、`git branch --list feature/ai-app-v2` と `git branch -r --list origin/feature/ai-app-v2` で重複確認。新規の場合のみ `git switch -c feature/ai-app-v2`。存在時は起点・差分を確認してから使用する。`git branch --show-current`。まだpushしない。
7. DEC-V2-01・08の採用方針、DEC-V2-11の実行環境（ローカルのみ／Preview併用）と30/45/60秒案、DEC-V2-12の保証範囲・残留リスク・工程別見積り（残り授業時間との比較）を§4.4に記録する。期限の実測はTASK-V2-07、AI予算はTASK-V2-08、試験原本の照合は操作8に従う。教員確認は不要。
8. 操作1～7と並行してVer.1.6第14章（14.2・14.3を含む）を取得し、旧ID・暫定ID・枝番・対応REQ/AC・差分の正式対応表をdesign.mdに作成する。欠落や追加試験を整理し、tasks.mdの全工程の試験参照・第4章の記録表を更新する。基準試験の証跡は保持し、対応表で関連付ける。原本の一部でも取得できる場合は、Ver.1.6第14章（14.2・14.3を含む）の確認可能な全旧ID・枝番を優先して照合し、対応表に記録する。Ver.1.8が未取得でもVer.1.6との照合を省略しない。代替採用は原本未取得またはVer.1.8との差分未確認の範囲に限定し、確認済みの対応を維持する。原本が全く取得できない場合に限り現行57件全体を代替採用する。 TASK-V2-02開始前までに対象試験をID文字列を変えず正式採用する。正式採用後のTEST-DRAFT-接頭辞は参照・証跡維持のための識別子であり、暫定・未確定・未承認を意味しない。試験仕様の確定状態と試験結果の合否は別々に管理する。全REQ・ACと対応DESの網羅性を確認し、不足試験は未使用のA系列IDで追加する。§4.4に採用理由・判断日・未確認範囲・網羅性確認結果を記録し、設計書と工程別参照・記録表の暫定表記を更新する。OPEN-V2-14は現行試験確定済み・旧版の照合済み範囲と未確認範囲を区別して記録し、旧版原本の未取得だけを理由に移行を保留しない。後日原本を取得した場合は対応表で関連付け、既存証跡のIDは維持する。

**確認方法・期待結果**

```powershell
# 隔離DBとGeminiキーは安全な方法で設定済みとする（値は表示しない）
$env:NODE_ENV = 'development'
$env:AI_DEMO_ENABLED = 'true'
$env:AI_V2_DEMO_ENABLED = 'false'
# VERCEL_ENV が未設定であることを確認する
Test-Path Env:VERCEL_ENV
npm run dev
# 別のPowerShell
$base = 'http://localhost:3000'
$OutputEncoding = [System.Text.UTF8Encoding]::new($false)
'{"question":"1+1は何ですか？"}' | curl.exe -i -H 'Content-Type: application/json' --data-binary '@-' "$base/api/ai/ask"
curl.exe -i "$base/api/ai/history"
curl.exe -i "$base/"
curl.exe -i "$base/todo"
curl.exe -i "$base/api/v1/todos"
curl.exe -i "$base/api/db-check"
curl.exe -i "$base/db-sample"
```
期待：V1 201 success:true/data、履歴200に同じID、AI回答非空。停止時503。既存機能の基準記録を作る。`npm test`は使わず、確認済みの既存テストを `node --test <確認済みファイル>` 等で実行する（実行方式要確認）。

**次へ進む条件**：V1基準試験が正常、隔離DB確認済み、ブランチ・開始条件・DEC-V2-01、08、11、12を記録。実行環境と工程見積りを確定し、期限実測等の後続確認時点を明記。実AI失敗時は原因を解消するまで完了にしない。TASK-V2-02へ進むには原本照合または操作8の代替採用による現行試験確定と文書反映も完了していること。

- 実測・証跡：[04_test_results.md](04_test_results.md) TASK-V2-01。ビルド・自動試験71件合格、main同期・PR #8包含・ブランチ作成済み、試験57件正式採用済み。専用DB準備、実AI201（2.045秒）・保存1件・履歴一致、既存画面・TODO CRUD・停止503を含む27チェック合格。
- 判定：2026-12-07 TASK-V2-01完了。実AI障害（ローカルTLS証明書）を解消して再試験合格。試験正式採用・文書反映済み。期限12月13日・残り32.5時間の条件付き計画を記録。TASK-V2-02は別途依頼時に実施する。

### TASK-V2-02：V2テーブル・制約の追加

開始条件：原本照合または代替採用による現行試験確定および設計・実装手順・記録表の更新が完了していること。

- 対応REQ：22～28、30
- 対応DES：16～19、21、52
- 変更対象・確認先：sql/ai/v2/040_create_ai_v2_tables.sql（新規）、Neon隔離DB
- 対応現行正式試験：40

**具体的な操作**

1. SQL番号重複と既存テーブルの有無を確認。既存V2テーブルがあれば構造を照合し、DROPで作り直さない。
2. DES-V2-17～19に従い、会話テーブルと往復テーブルをBEGIN/COMMITで作成する。BIGINT IDENTITY ALWAYS、PK、FK ON DELETE RESTRICT、TIMESTAMPTZ、タイトル1～40、質問1～2000・非空、回答非空、排他2列のNULL整合CHECK、指定の2索引を設定する。
3. Neon SQL Editorまたは接続先を照合したpg接続で隔離DBを確認後に適用する。今回はTASK-V2-01で記録した専用DB ai_v2_developmentを使用する（productionブランチ内、既存neondbとは別DB）。V1 ai_qa_logsは変更しない。
4. 制約試験は個別トランザクションまたはSAVEPOINTで行いROLLBACKする。孤立往復、空回答、長すぎる質問、片方だけの排他列を拒否することを確認。後続用のA・Bは次工程で試験fixtureとして作る。

**確認方法・期待結果**

```sql
SELECT table_name FROM information_schema.tables
WHERE table_schema='public' AND table_name IN ('ai_conversations','ai_conversation_turns','ai_qa_logs');
SELECT table_name,column_name,data_type,is_nullable
FROM information_schema.columns
WHERE table_name IN ('ai_conversations','ai_conversation_turns')
ORDER BY table_name,ordinal_position;
SELECT tablename,indexname FROM pg_indexes
WHERE tablename IN ('ai_conversations','ai_conversation_turns');
```
期待：定義・制約・索引が設計通り。孤立往復0、V1データ変更なし。

**次へ進む条件**：DDL・制約・索引を確認し、隔離DBで不正登録拒否を記録。

- 実測・証跡：[04_test_results.md](04_test_results.md) TASK-V2-02、evidence/task-v2-02-migration.json・task-v2-02-database.json。DB27項目（node:test表示28件）合格。
- 判定：2026-12-07完了。DDL・制約・索引・不正登録拒否・ROLLBACK・既存表の内容不変を確認。TASK-V2-03は未着手。

### TASK-V2-03：V2 Router・停止制御・入力検証

- 対応REQ：12～14、29～39
- 対応DES：01～04、14、15、23～25、39～46、49
- 変更対象・確認先：index.ts、src/apps/ai/v2/aiV2Router.ts、aiV2Middleware.ts、aiV2Validation.ts、aiV2Error.ts、aiV2Controller.ts（骨組み）
- 対応現行正式試験：14～21、43、44、46、A03、A08

**具体的な操作**

1. V2 Routerを `/api/ai` より前に登録。V2専用のリクエストID・no-store→停止判定→Encoding→Content-Type→JSON解析→検証→Controller→404→例外処理を構成する。
2. ローカルはdevelopment・VERCEL_ENV未設定・ループバック・AI_V2_DEMO_ENABLED=trueのみ。Production・対象外は常時拒否。Previewは当面停止。V1の許可条件は変更しない。
3. POST本文は16,384バイト、strict:true、inflate:false。prompt以外の未知項目拒否、Unicode正規化・コードポイント境界、ID正のBIGINT文字列検証を実装。NUL・孤立サロゲートは400で拒否しAI/DB0回、正しいペアは許可する。
4. 固定エラーとrequestIdを返し、秘密・生例外を出さない。質問API未完成の段階は成功を返さない。公開環境で有効化しない。

**確認方法・期待結果**

停止フラグfalseで再起動し、4 API・不正JSON・不正ID・未定義APIをcurlまたは模擬HTTP試験で確認。期待：すべて503 DEMO_DISABLED、SDK初期化・V2接続取得・SQL・AI 0回。許可時は入力検証単体試験で400/413/415を確認。`npm run build`。

**次へ進む条件**：停止優先・V1回帰・検証境界が合格。未完成ルートは未実装と記録。

- 実測・証跡：[04_test_results.md](04_test_results.md) TASK-V2-03、evidence/task-v2-03-tests.tap・task-v2-03-summary.json。ビルド・170件（既存71＋V2新規99）合格。
- 判定：2026-12-07完了。停止優先・V1回帰・検証境界が合格。許可時4 APIは501 NOT_IMPLEMENTED、一覧・履歴・実在確認・生成保存・画面は後続。TASK-V2-04は未着手。

### TASK-V2-04：会話一覧・履歴APIとDB読取

- 対応REQ：03～06、09、14、15、24、25、27、28
- 対応DES：10、12、14～19、21、24、34
- 変更対象・確認先：aiV2Model.ts、aiV2Controller.ts、aiV2Router.ts（V2ディレクトリ）
- 対応現行正式試験：03、06、07、18、19、22、23、40

**具体的な操作**

1. パラメーター化SQLで一覧全件をcreated_at DESC,id DESC、履歴最新20件を同じ降順で抽出しAPIも降順で返す。BIGINT文字列、ISO日時に変換する。
2. 履歴はID検証→存在確認→同一DBスナップショットで往復と処理状態取得。安全確認不能時はprocessing:trueまたは取得障害。排他復旧の詳細はTASK-V2-07で完成させる。
3. 隔離DBに試験用A・Bをfixtureとして登録し、返却IDを文字列で記録。空履歴は試験データ限定とし、通常APIで空会話を作る機能は設けない。同名会話・同時刻・21往復以上のfixtureも用意する。
4. 一覧0件・空履歴・不存在・DB障害を分ける。GETはAI・DB書込0回。

**確認方法・期待結果**

```powershell
$base = 'http://localhost:3000'
$root = "$base/api/ai/v2/conversations"
curl.exe -i $root
$A = Read-Host '隔離DBで取得したAのID'
$B = Read-Host '隔離DBで取得したBのID'
curl.exe -i "$root/$A/turns"
curl.exe -i "$root/$B/turns"
curl.exe -i "$root/0/turns"
```
期待：一覧200 items、空履歴200 items:[]、不正ID400、不存在404、DB障害503。21件以上でも最新20件降順・DB件数不変。

**次へ進む条件**：A/BのID、一覧・履歴・空状態・障害・並び順を記録。

- 実測・証跡：[04_test_results.md](04_test_results.md) TASK-V2-04、evidence/task-v2-04-reads.json・task-v2-04-tests.tap・task-v2-04-summary.json。A=16／B=17（ROLLBACK済み）、単体／模擬180件・実DB HTTP11件合格。
- 判定：2026-12-07完了。一覧・履歴・空状態・障害・順序・processing安全側返却を確認。POST生成保存・期限切れ復旧・UIは後続、TASK-V2-05未着手。

### TASK-V2-05：初回質問・会話作成を模擬AIで実装

- 対応REQ：02、07、10、12、13、16、18、21～24、31、33
- 対応DES：11、15、20、22、23、28、31、35、36、38
- 変更対象・確認先：aiV2Service.ts、aiV2Model.ts、aiV2Controller.ts、aiV2Router.ts（V2ディレクトリ）
- 対応現行正式試験：02、08、13、25、26、28、29、A05

**具体的な操作**

1. 模擬AIをテスト内から注入できる構造を準備する。公開APIで模擬切替を指定できるようにしない。初回contentsは今回のuserメッセージのみ。
2. 回答が非空の場合のみ、正規化済み質問から空白をまとめ先頭40コードポイントの名称を作る。AI呼出追加なし。
3. 同一DB接続でBEGIN→会話INSERT RETURNING→往復INSERT RETURNING→COMMIT→201。別々のパラメーター配列、期待件数確認、ROLLBACK・接続返却を実装。期限後に新規保存を開始しない。
4. AI失敗・空回答・初回往復INSERT失敗・COMMIT不明を模擬し、保存確定／未保存確定／不明を区別。初回は永続排他トークンを設けない。

**確認方法・期待結果**

模擬サービスを利用したAPI試験で POST /api/ai/v2/conversations に {"prompt":"会話Aの合言葉は青い星です"} を送信。期待：201 conversation/item、会話+1・往復+1、AI1回、COMMIT前201なし。失敗確定時は会話・往復とも増えない。COMMIT応答不明はSAVE_RESULT_UNKNOWN。実AIを使う手動POSTはTASK-V2-08以降。

**次へ進む条件**：初回201・原子性・失敗分類を確認。fixtureの空会話と通常作成の会話を区別して記録。

- 実測・証跡：[04_test_results.md](04_test_results.md) TASK-V2-05、evidence/task-v2-05-initial.json・task-v2-05-tests.tap・task-v2-05-summary.json。単体／模擬205件・実DB9件合格。
- 判定：2026-12-07完了。初回201・原子性・失敗分類・初回期限を模擬AIで確認。通常作成の会話と空fixtureを区別。実AI未接続時は503、追加POSTは501のまま。TASK-V2-06未着手。

### TASK-V2-06：追加質問の文脈構築（単体試験）

- 対応REQ：07～09、13、14、26、27
- 対応DES：13、21、24、26、27、29
- 変更対象・確認先：aiV2Model.ts、aiV2Service.ts、tests/ai/v2/context.test.cjs（予定）
- 対応現行正式試験：10～12、24

**具体的な操作**

1. 同一会話の保存済み最新5往復をcreated_at DESC,id DESCで抽出し反転。
2. 過去質問user→回答modelを交互に並べ、今回userを末尾に追加。ブラウザからの履歴・role・保存先指定は拒否する。
3. 0・1・5・6往復のfixture、A/B/V1に異なる合言葉を入れたfixtureで検証する。文脈取得失敗ならAIへ渡さない。
4. この段階では追加質問POSTを一般利用可能にしない。次工程の排他・保存を先に完成させる。

**確認方法・期待結果**

模擬サービスでcontents全体・role・順序・会話IDを比較。0/1/5/6往復で1/3/11/11メッセージ。Aの2回目は[user,model,user]、Bの初回は[user]。AにB/V1の文字列がない。

**次へ進む条件**：回答文ではなくcontentsの検証が合格。

- 実測・証跡：[04_test_results.md](04_test_results.md) TASK-V2-06、evidence/task-v2-06-context.json・task-v2-06-tests.tap・task-v2-06-summary.json。新規24件・全229件合格。
- 判定：2026-12-07完了。0/1/5/6往復のcontents全体・role・順序・会話分離・取得失敗時の生成0回を確認。追加POSTは501、TASK-V2-07未着手。

### TASK-V2-07：追加質問API・DB排他・保存・安全な復旧

- 対応REQ：07～10、13、14、16～18、20、23、26、33
- 対応DES：12、13、29、31～38
- 変更対象・確認先：aiV2Lock.ts、aiV2Model.ts、aiV2Controller.ts、aiV2Router.ts、aiV2Error.ts（V2）
- 対応現行正式試験：09、13、18、19、24、27、28、34～39、47（Preview対象時）

**具体的な操作**

1. ID・質問・会話存在確認後、UUIDトークンと単調時計による残時間で条件付きUPDATE（DES-V2-32）。短い行ロック取得後に残時間を再計算しDB clock_timestamp()＋残時間で期限を生成する。AI・保存開始前とINSERT直前にもアプリ期限を確認し、更新0件は不存在・期限・処理中を区別する。後続拒否409、AI0回。
2. 排他取得後のみ文脈を読み、模擬AIを1回呼び出す。AI待機中はDBトランザクション・行ロックを保持しない。DB接続取得・SQL・ロック待ちの上限を決定し、共有pool max=2で枯渇しないよう確認。
3. 保存時はBEGIN→SELECT FOR UPDATE→所有権・期限再確認→条件付きINSERT→自己トークン解除→COMMIT→201。件数不一致は失敗。接続破損時は安全に破棄・返却する。
4. 文脈・AI失敗時は自己トークンのみ解除。保存失敗はROLLBACK確認後に解除。COMMIT不明を失敗確定にしない。期限後の引継ぎと保存確定を行ロックで直列化し、旧トークンによる保存・解除を拒否する。
5. 履歴APIでprocessingと履歴を同一スナップショットで返し、安全確認不能時は後続を許可しない。期限経過だけで失敗確定にしない。
6. 模擬AIの遅延・障害と独立DB接続を使い、同一会話2リクエスト、別会話同時送信、期限切れ引継ぎ、旧処理復帰、保存と失効競合を検証。
7. 60秒案の実現性をローカルで実測し、AI・ブラウザ・DB待機設定との整合を記録する。Preview併用時のみVercelの実行時間上限も確認し、成立しなければ環境または期限の方針を文書で見直す。

**確認方法・期待結果**

同一会話では1件のみAIへ、他方409。別会話は独立。追加201で対象会話往復+1、会話数不変。失敗確定時既存履歴不変、旧処理の保存・解除0件。安全確認不能は503 CONVERSATION_STATE_UNAVAILABLE。

**次へ進む条件**：排他・期限・保存整合性・復旧のすべてが合格し、期限実測と採用環境の条件を記録してから次工程へ進む。

- 実測・証跡：[04_test_results.md](04_test_results.md) TASK-V2-07節、evidence/task-v2-07-summary.json。ビルド・模擬247件、実DB39件、独立ブラウザ期限プローブ合格。
- 判定：2026-12-07完了。排他・期限・保存整合性・復旧を確認。ローカル単一プロセスで30/45/60秒とDB上限を採用。応答到着はDB後処理で60秒を超え得る。実AI・V2画面・Preview正常系は今回対象外。TASK-V2-08未着手。

### TASK-V2-08：実Gemini接続・API統合確認

- 対応REQ：07～10、13、16～18、26、27、31、33
- 対応DES：26～29、31、36、38、40
- 変更対象・確認先：aiV2Service.ts、aiV2Controller.ts、V2試験ファイル
- 対応現行正式試験：08～13、25、39、A08、A09

**具体的な操作**

1. V1の@google/genai設定を参照し、モデルgemini-3.5-flash-liteの使用可否・SDK型を確認。OPEN-V2-21の文脈総量・入力／出力上限・費用予算と超過時のエラー仕様を確定し、未確定なら実AIへ進まない。入力超過422 CONTEXT_LIMIT_EXCEEDED、出力途中終了503 AI_OUTPUT_LIMITを模擬試験し、往復保存なし・排他解除・入力保持・新規会話案内を確認する。V1 generateAiAnswerは変更しない。
2. 遅延初期化、GEMINI_API_KEY、generateContent({model,contents,config})、attempts:1、automaticContinuation:false、abortSignal、非空かつ保存可能な回答の検証を実装。AI30秒とサーバー残時間の短い方を適用。タイマー解放・遅延応答無視。
3. 模擬試験で全分岐合格後、開発者が確定した利用上限・費用条件内で実AIを最小限確認。V1とV2のDB件数を送信前後で比較。
4. 送信データの検証は模擬サービスで行い、実際の質問・回答を通常ログへ出さない。

**確認方法・期待結果**

```powershell
# 隔離DB・ローカル許可を確認後、起動側でAI_V2_DEMO_ENABLED=trueとして再起動
$root = 'http://localhost:3000/api/ai/v2/conversations'
$OutputEncoding = [System.Text.UTF8Encoding]::new($false)
'{"prompt":"この会話の合言葉は青い星です。"}' | curl.exe -i -H 'Content-Type: application/json' --data-binary '@-' $root
$A = Read-Host '201のconversation.id'
'{"prompt":"先ほどの合言葉は何ですか？"}' | curl.exe -i -H 'Content-Type: application/json' --data-binary '@-' "$root/$A/turns"
'{"prompt":"別の会話を開始します。"}' | curl.exe -i -H 'Content-Type: application/json' --data-binary '@-' $root
$B = Read-Host '別会話のconversation.id'
curl.exe -i $root
curl.exe -i "$root/$A/turns"
curl.exe -i "$root/$B/turns"
```
期待：各POST201、Aに2往復、Bに1往復、V1不変。AI回答の正確性だけを文脈合否根拠にしない。

**次へ進む条件**：模擬試験と必要最小限の実AI確認を記録。SDK・モデル・期限が成立しない場合は設計確認へ戻る。

- 実測・証跡：[04_test_results.md](04_test_results.md) TASK-V2-08節、evidence/task-v2-08-summary.json。
- 判定：2026-12-07完了。SDK・モデル・期限・入力／出力予算・固定エラーを確認。模擬／回帰288件、隔離DB模擬5件・実Gemini統合5件合格。実生成3回。Windowsでは起動前にNODE_USE_SYSTEM_CA=1を設定。V2画面・Preview正常系は今回対象外。TASK-V2-09未着手。

### TASK-V2-09：V2画面・一覧・切替・再開

- 対応REQ：01～06、09、15、19、21、30～32、35、36
- 対応DES：05～08、12、41、45
- 変更対象・確認先：public/ai/v2/index.html、app.js、style.css（新規）、index.ts
- 対応現行正式試験：01～07、22、23、41、42、44

**具体的な操作**

1. /ai/v2/ の明示配信を静的配信より先に登録しno-storeを付与。TOP・V1リンク、共有・機密情報・AI送信注意を表示。PC左右・狭い画面上下。
2. 初期操作無効→一覧成功で有効化。新規開始は未保存ID=null、DB操作なし。未送信入力の破棄確認を設ける。
3. 一覧の名称・ID・日時、履歴APIの降順配列のコピーを反転し、20往復を古い順に表示。切替時は旧履歴を消し、IDと要求番号一致時のみ反映。再読み込みは一覧から手動再開（自動復元なし）。
4. textContent、pre-wrap、overflow-wrap:anywhere。Fetch no-store、永続ブラウザ保存なし。停止時の一覧・履歴・入力・操作を消去/無効化し、復元時も再確認する。

**確認方法・期待結果**

`node --check public/ai/v2/app.js`（作成後）、`npm run build`。ブラウザでA→B→A、同名3件、再読み込み→A再選択、0件と取得失敗、遅延GET、21往復を確認。

**次へ進む条件**：一覧・切替・履歴・再開・停止画面が正常。

- 実測・証跡：[04_test_results.md](04_test_results.md) TASK-V2-09節、evidence/task-v2-09-summary.json・task-v2-09-tests.tap・task-v2-09-browser-db.json。
- 判定：2026-12-08完了。画面22件＋既存回帰の計310件合格。実ブラウザで一覧・A/B切替・履歴・手動再開・障害復旧・遅延応答・停止消去を確認。実AI0回、fixture清掃後の既存内容ハッシュ一致。送信UIはTASK-V2-10に残し、送信ボタンは無効。

### TASK-V2-10：質問送信UI・失敗時の操作復帰

- 対応REQ：07、09～13、16～21、30～33、35、36
- 対応DES：06、08、28～31、36～38、41、45、50
- 変更対象・確認先：public/ai/v2/app.js、index.html、style.css
- 対応現行正式試験：08、09、28～33、39、44、A02、A04

**具体的な操作**

1. promptだけを送信。未保存ならPOST /conversations、選択済みならPOST /conversations/:id/turns。文字数はサーバー同等の正規化・コードポイント判定。
2. 送信対象ID・質問・要求番号を固定し入力・送信・切替・新規開始を無効化。成功201で初回IDを設定、回答表示・一覧/履歴再取得。再取得失敗で保存成功を取り消さない。
3. 45秒案の待機でAbort。通信断・不正応答・COMMIT不明は結果不明。失敗確定では入力保持・修正可能。自動再送なし。
4. 初回不明は一覧確認、追加不明は最新履歴とprocessing:falseまたは安全復旧を確認。切替や再取得だけで注意を消さず、通常送信前に重複リスクの明示確認。中止時API0回。専用再送なし。再読み込み・別タブ復元は保証外。
5. DEMO_DISABLED受信時は全操作無効化し会話表示消去。遅延応答を反映しない。

**確認方法・期待結果**

ブラウザNetworkと模擬障害で連打1回、送信中切替不可、成功201後表示、失敗時入力保持、保存済み応答遮断→不明表示、確認中止0回、processing:true時送信不可を確認。

**次へ進む条件**：AC-V2-17-01～06と二重送信・遅延応答・入力復帰が合格。

- 実測・証跡：[04_test_results.md](04_test_results.md) TASK-V2-10節、evidence/task-v2-10-summary.json・task-v2-10-tests.tap・task-v2-10-browser-db.json。
- 判定：2026-12-08完了。AC-V2-17-01～06、二重送信・遅延応答・入力復帰の該当試験合格。新規送信UI35件＋既存回帰で345件。実ブラウザで45.032秒中断・結果不明表示、保存後応答遮断、重複確認中止、処理中禁止と復旧を確認。実AI0回、試験サーバー終了・fixture清掃済み。TASK-V2-11未着手。

### TASK-V2-11：単体・API・DB・UI・回帰試験

- 対応REQ：01～39
- 対応DES：01～54
- 変更対象・確認先：tests/ai/v2/（新規予定）、docs/ai/v2/04_test_results.md（新規）
- 対応現行正式試験：01～48、A01～A09（環境条件付き）

**具体的な操作**

1. validation、conversations、turns、context、concurrency、middleware、ui の各.test.cjsを設計に沿って作成（実行方式は既存テストを確認）。実AIなしの試験注入を原則とする。
2. 第4章の全試験を実施し、対応REQ・AC・DESを照合。TASK-V2-01と並行して確定した正式対応表または代替採用記録に基づき、試験の網羅性と記録の整合を再確認する。
3. Unicode・JSON・BIGINT境界、SQL/XSS、機密保護、停止優先、保存結果不明、同時実行・復旧を検証する。失敗注入は隔離DBまたは模擬のみ。
4. V1、TOP、TODO CRUD、DB確認、DBサンプルの追加前後を比較。V2障害後も直接影響を受けない既存機能が正常であることを確認。V1の停止条件・データを維持。

**確認方法・期待結果**

```powershell
npm run build
node --check public/ai/v2/app.js
$tests = @(Get-ChildItem tests/ai/v2 -Filter '*.test.cjs' -File)
if ($tests.Count -eq 0) { throw 'V2テストがありません' }
$tests | ForEach-Object { node --test $_.FullName; if ($LASTEXITCODE -ne 0) { throw '試験失敗' } }
git diff --check
```
上記は各ファイル作成済み・node:test利用確認後の例。TASK-V2-11の再実行は隔離DBを確認し、AI_V2_DB_TEST_ENABLED=trueでnode scripts/ai/v2/run-task11.cjs、その後node scripts/ai/v2/audit-task11.cjsを実行する。runnerはDBを直列実行し、過去証跡の変更を専用ファイルへ複写して元のバイト列を戻す。中断時は所有fixture・DB状態を確認してから--resumeで未完了工程のみ再開する。未完了をpassに書き換えない。

**次へ進む条件**：全適用試験に実測・証跡・判定があり、不合格・未実施・検証不能を合格扱いしない。

- 実測・証跡：[04_test_results.md](04_test_results.md) TASK-V2-11節、evidence/task-v2-11-run.json・task-v2-11-matrix.json・task-v2-11-summary.json。
- 判定：2026-12-08、ローカル適用範囲で完了。全433件合格（単体／模擬345・隔離DB88）。57件すべてに実測・証跡・判定を対応。50件合格、4件は停止模擬のみ一部合格で実環境未実施、3件はPreview未採用の対象外。実環境未実施を合格にせずTASK-V2-12へ明記。実AI0回・既存データ不変。全体受入は未完了。

### TASK-V2-12：環境別停止・Preview確認（採用時のみ有効化）

- 対応REQ：20、31～39
- 対応DES：31～35、40～48、52
- 変更対象・確認先：Vercel管理画面（要確認）、aiV2Middleware.ts、04_test_results.md
- 対応現行正式試験：39、42～48、A03、A06

**具体的な操作**

1. TASK-V2-01で決定したDEC-V2-11の実行環境とTASK-V2-07の期限確認結果を再確認する。ローカルのみでもPreview/Production停止試験は必須。Preview正常系と複数実行単位は対象外と記録できる。
2. ローカルで未設定・空・false・true以外・非loopback・対象外環境を模擬し、停止時の全API（不正JSON・不正ID・未定義を含む）503、AI/DB0回を検証する。
3. Preview採用時は、Vercel契約・実行時間・全到達URL・認証保護・隔離DB・費用上限を確認。停止状態でのPreview作成/更新方法は管理画面・既存運用を確認（コマンド未確認）。未認証拒否を全URLで確認してから、対象ブランチfeature/ai-app-v2・指定ホスト・AI_V2_PREVIEW_ENABLED=trueを限定設定する。保護確認前は許可しない。
4. 認証済み正常系、無許可停止、複数実行単位での排他・旧処理復帰を確認。実行単位が分かれた証拠がなければ合格にしない。
5. Productionでは許可フラグtrueでも停止することをまず模擬環境で確認。既存の到達可能なV2配置があれば実環境でも503と停止画面を確認する。未配置なら404等を503合格とせず、実環境未検証を記録し、将来の許可済み公開工程で確認する。本計画はProductionへの新規デプロイを要求しない。
6. デモ終了後は許可をfalse/未設定に戻し反映確認。保護解除前に停止を確認する。V1許可条件・本番DBは変更しない。

**確認方法・期待結果**

4 APIと未定義APIの状態、未認証拒否、no-store、停止画面、模擬呼出回数、期限を記録。Production・Preview未検証の項目は明示。

**次へ進む条件**：対象環境の正常/異常・停止・費用・保護の条件が成立。未確認の環境は有効化しない。

- TASK-V2-12当時の実測：ローカル371件合格。Preview停止修正 `038c7bd` で認証付きGETの503／no-store、画面HTMLの200、未認証10要求の保護拒否を確認した。[試験結果](04_test_results.md)
- TASK-V2-12当時の判定：採用範囲で完了。ProductionはV2未配置で、認証後Preview POSTは未実測だった。その後の追加実測はTASK-V2-13に記録する。

### TASK-V2-13：記録・レビュー・提出

- 対応REQ：01～39
- 対応DES：46～54
- 変更対象・確認先：docs/ai/v2/requirements.md、design.md、tasks.md、04_test_results.md、GitHub PR
- 対応現行正式試験：全件・AC-V2-17-01～06

**具体的な操作**

1. 各TASKの実測・判定・証跡、試験ID対応、未決事項、残留リスクを確認。原本照合結果または代替採用記録を確認し、旧版未照合を明示する。要件13章の全完了条件を確認する。
2. `git status --short`、`git diff --stat`、`git diff --check`、`npm run build`。追加ファイルも個別確認。秘密値・.env・試験データ・不要な依存が含まれないことを確認する。
3. 学生が提出許可後に対象ファイルのみgit addし、差分を `git diff --cached --stat` で確認してコミット。`git push -u origin feature/ai-app-v2` は提出時のみ。自動Previewが起動する可能性を確認し、許可フラグは停止状態にしておく。
4. GitHubでmain向けPRを作成（既存PRがあれば使用）。実装概要・対応REQ/DES・試験結果・未確認事項・停止状態を記載。レビュー指摘を修正して再試験。mainへのマージは別途許可を得る。
5. PRまたはコミットURL、結果文書、必要な証跡を提出。DEC-V2-01のログインなし・共有会話、DEC-V2-08の会話別20往復・画面昇順・AI文脈5往復（API降順維持）を変更点一覧として記載し、評価時の認識差による手戻りリスクも記録する。未合格項目があればその旨記載し、標準課題完了とは判定しない。

**確認方法・期待結果**

差分と記録が一致し、レビュー指摘が解消されている。秘密値なし。

**次へ進む条件**：要件13章の適用条件を全て満たした場合のみ完了。

- 実測・証跡：2026-12-09に認証済みPreview（`b485301`）とProduction公開ドメイン（`c074966`）で、POSTを含む各8件が503／`DEMO_DISABLED`／`no-store`。両環境のブラウザで停止表示と入力・送信の無効化を確認した。Production固定配置URLの401はVercelの保護境界で観測した応答。[クラウド追加実測](evidence/task-v2-13-cloud-followup.json)
- 判定：ドラフト提出・レビュー済み。停止応答・停止画面は合格し、ローカル単一プロセス・共有会話・授業用架空データの既存範囲は技術的に受入済み。計測版7a9c3f7で両環境の各0回を永続実測し、採用範囲の最終受入完了。[提出・レビュー資料](05_submission.md)

## 4. 試験記録（04_test_results.mdへの転記用）

### 4.1 記録方法

対象環境は実際の環境名・コミットSHAを記録する。以下は予定環境であり実測ではない。判定は合格／不合格／未実施／検証不能／適用対象外。適用対象外は理由を記載する。表の実測・判定は学生が記入する。模擬呼出回数、SQL回数、行数差、HTTP、画面証跡、処理順序を必要に応じ添える。

- L：ローカル＋隔離DB（必要に応じ模擬Gemini）
- U：単体・模擬HTTP/DB試験
- P：保護済みPreview（正常系は採用時のみ）
- E：環境停止模擬＋到達可能な実環境の停止試験（未配置は未検証）

| テストID | 対象環境（予定） | 対応REQ-V2 | 操作 | 期待結果 | 実測 | 判定 |
|---|---|---|---|---|---|---|
| TEST-DRAFT-01 | L/U | 01 | V2画面表示 | 必要要素・注意事項表示 |  |  |
| TEST-DRAFT-02 | L/U | 02、21、22 | 新規開始・放棄確認／中止・未保存再読み込み | DB登録なし、中止時入力保持 |  | 未実施 |
| TEST-DRAFT-03 | L/U | 03、22、31 | 同名3件以上・名称40コードポイント境界・空白／絵文字 | ID識別・未保存除外・名称生成の追加AI0回 |  | 未実施 |
| TEST-DRAFT-04 | L/U | 04、09 | A・B切替 | 選択会話の履歴のみ |  |  |
| TEST-DRAFT-05 | L/U | 05 | 再読み込み後の再開 | 一覧から選択・追加質問可能 |  |  |
| TEST-DRAFT-06 | L/U | 06、25、28 | 21往復以上 | API降順・画面古い順 |  |  |
| TEST-DRAFT-07 | L/U | 03、15 | 一覧0件 | 200・空配列 |  |  |
| TEST-DRAFT-08 | L/U | 07、10、22、23 | 初回質問 | 会話1・往復1・201 |  |  |
| TEST-DRAFT-09 | L/U | 07、10、23 | A初回後に同じIDへ追加POST、DB行数と模擬contentsを確認 | 同じ会話に往復1・201 |  |  |
| TEST-DRAFT-10 | L/U | 08、26 | 0/1/5/6往復をfixtureで用意し追加質問のcontentsを比較 | 文脈0・1・5・5往復 |  |  |
| TEST-DRAFT-11 | L/U | 08、26 | Aの2回目は[user,model,user]、B初回は[user]を捕捉 | user/model交互・最後user |  |  |
| TEST-DRAFT-12 | L/U | 09、27 | A/B/V1に固有の文字列を置き、模擬contents・DB保存先・画面を比較 | 文脈・保存先混入なし |  |  |
| TEST-DRAFT-13 | L/U | 10 | 保存前の応答 | COMMIT前201なし |  |  |
| TEST-DRAFT-14 | L/U | 12 | 未指定・null・型不正 | 400・AI/保存0回 |  |  |
| TEST-DRAFT-15 | L/U | 12 | 空・空白・U+200Bのみ | 400 |  |  |
| TEST-DRAFT-16 | L/U | 12 | 1・2000・2001文字 | 許可・許可・拒否 |  |  |
| TEST-DRAFT-17 | L/U | 12 | Unicode境界・内部空白 | コードポイント判定 |  |  |
| TEST-DRAFT-18 | L/U | 14 | GET/POSTのIDに0、-1、001、1e3、上限超過を指定 | 400・AI/保存0回 |  |  |
| TEST-DRAFT-19 | L/U | 14、24 | GET/POSTに形式正常かつDBに存在しないIDを指定 | 404・AI/保存0回 |  |  |
| TEST-DRAFT-20 | L/U | 29 | JSON境界 | 16384許可・16385拒否 |  |  |
| TEST-DRAFT-21 | L/U | 29、34 | 不正JSON・通信形式 | 所定4xx |  |  |
| TEST-DRAFT-22 | L/U | 13、15 | 一覧DB障害 | 503・空状態と区別 |  |  |
| TEST-DRAFT-23 | L/U | 13、15 | 履歴取得障害 | 503・失敗表示 |  |  |
| TEST-DRAFT-24 | L/U | 13、26 | 文脈取得失敗 | Gemini0回 |  |  |
| TEST-DRAFT-25 | L/U | 13、16、18 | 模擬AI例外と空白回答を別々に注入 | 保存・再試行なし |  |  |
| TEST-DRAFT-26 | L/U | 16、22 | 初回の会話INSERT成功後、往復INSERTを失敗させROLLBACK確認 | 部分保存なし |  |  |
| TEST-DRAFT-27 | L/U | 16、23 | 追加往復INSERT失敗を注入し前後の履歴を比較 | 既存履歴維持 |  |  |
| TEST-DRAFT-28 | L/U | 17、23 | COMMIT成功後にHTTP応答を遮断しDB保存とUI結果不明を確認 | 保存維持・結果不明 |  |  |
| TEST-DRAFT-29 | L/U | 17、21 | 初回結果不明 | 一覧確認・再開可能 |  |  |
| TEST-DRAFT-30 | L/U | 17、21 | 追加結果不明 | 履歴・重複確認後通常送信 |  |  |
| TEST-DRAFT-31 | L/U | 17、18 | 確認中止・再送制御 | API0回・自動再送なし |  |  |
| TEST-DRAFT-32 | L/U | 11 | 送信連打 | 質問API1回 |  |  |
| TEST-DRAFT-33 | L/U | 19、32 | 送信中切替・遅延応答 | 切替不可・混入なし |  |  |
| TEST-DRAFT-34 | L/U | 20 | 模擬AIを待機させ同じIDへ並行POST | 1件のみAI処理へ |  |  |
| TEST-DRAFT-35 | L/U | 09、20 | 別会話同時送信 | 独立処理 |  |  |
| TEST-DRAFT-36 | L/U | 20 | 正常・失敗後排他解除 | 安全に追加質問可能 |  |  |
| TEST-DRAFT-37 | L/U | 20、33 | 期限切れ旧トークンを保持した処理を新取得後に復帰させる | 安全失効・旧処理保存禁止 |  |  |
| TEST-DRAFT-38 | L/U | 20、33 | 独立接続で保存トランザクションと失効取得を競合させる | 二重所有・不正解除なし |  |  |
| TEST-DRAFT-39 | L/U | 17、18、33 | AI・ブラウザ・サーバー期限を個別に遅延注入して検証 | 所定期限・自動再送なし |  |  |
| TEST-DRAFT-40 | L/U | 24、25、28 | FK・同時刻順序・保存件数 | 孤立なし・安定・削除なし | TASK-V2-02、結果文書・DB証跡参照 | DB部分合格、API/UIは後続 |
| TEST-DRAFT-41 | L/U | 30 | SQLインジェクション・XSS | 不正操作・実行なし |  |  |
| TEST-DRAFT-42 | L/U | 31、32 | 秘密値・配信・ログ・保存領域、復元と停止後取得 | 露出・古い応答混入なし・no-store・停止時消去 |  | 未実施 |
| TEST-DRAFT-43 | E | 35、38 | Production条件・許可trueで全4 APIと未定義APIを確認 | 全API503・AI/DB0回 |  |  |
| TEST-DRAFT-44 | E | 36、38 | 未設定/空/false/対象外、初期画面と停止後画面を確認 | 全API503・停止画面 |  |  |
| TEST-DRAFT-45 | P（正常系は採用時）/E（停止） | 37 | Preview認証保護 | 未認証拒否・許可利用者のみ |  |  |
| TEST-DRAFT-46 | E | 38 | 停止条件で不正JSON・不正ID・未知ルートを送る | 本文解析前503 |  |  |
| TEST-DRAFT-47 | P（採用時） | 20、33、37 | 複数実行単位の排他 | 同時実行防止・安全復旧 |  |  |
| TEST-DRAFT-48 | L/U | 27、34、39 | V2正常/異常/停止後にV1質問・履歴、TOP、TODO CRUD、DB確認、サンプルを再試験 | V1・TOP・TODO等維持 |  |  |

#### 補足試験（設計DES-V2-48）

| テストID | 対象環境（予定） | 対応REQ-V2 | 操作 | 期待結果 | 実測 | 判定 |
|---|---|---|---|---|---|---|
| TEST-DRAFT-A01 | L/U | 08、20、26 | 先行処理COMMIT後に追加質問 | 直前の保存済み往復がcontentsに含まれる | | |
| TEST-DRAFT-A02 | L/U | 17、19、20、33 | ブラウザ待機終了後も先行処理を継続 | 同一会話の後続POSTは409、AI追加0回 | | |
| TEST-DRAFT-A03 | E/P（有効化は採用時） | 36、37、38 | 未保護・保護未確認Preview | 有効化不可、アプリ到達時503、AI/DB0回 | | |
| TEST-DRAFT-A04 | L/U | 13、16、21 | 入力不正・AI障害・保存失敗確定後に修正送信 | 入力保持・修正後に通常送信可能 | | |
| TEST-DRAFT-A05 | L/U | 16、22、33 | 初回質問の期限前後を個別検証 | 期限後の新規保存開始なし、期限内開始の保存完了は許容 | | |
| TEST-DRAFT-A06 | E/P（有効化は採用時） | 35～38 | Preview保護確認→許可、停止反映→保護変更 | 順序違反では有効化・保護解除を行わない | | |
| TEST-DRAFT-A07 | L/U | 13、17、20、33 | 期限後の復旧確認中にDB障害 | 後続503、AI0回、保存成否断定なし。復旧後再確認 | | |
| TEST-DRAFT-A08 | L/U | 12、13、16、30 | NUL・孤立サロゲート・正常ペア、保存不能AI回答 | 不正質問400・AI/DB0回、正常ペア受理、不正回答は保存なし | | |
| TEST-DRAFT-A09 | L/U | 08、13、26、31、33 | 文脈・出力予算境界（設定確定後） | 入力超過422 CONTEXT_LIMIT_EXCEEDED・AI生成0回、出力途中終了503 AI_OUTPUT_LIMIT、いずれも往復保存なし・入力保持・新規会話案内・履歴切捨てなし | | |

### 4.2 境界試験・追加証跡

- DES-V2-49：空白/U+200Bのみ拒否、前後除去、内部保持、U+200C/U+200D/U+2060/U+3164/U+2800の個別受理、ASCII・絵文字1/2000/2001コードポイント。NUL・孤立サロゲート拒否、正常ペア受理、保存不能AI回答の保存拒否を確認する。
- 有効JSON末尾空白で16383/16384/16385バイトを作成し、Buffer.byteLength(body,'utf8')で測定。未知項目を調整に使わない。期待：許可/許可/413（他条件充足時）。
- ID 1、9223372036854775807は形式正常。9223372036854775808、0、-1、1.5、1e3、001、abcは400。形式正常でも不存在404。
- SQL/XSSは隔離環境で無害な試験文字列を用い、文字列保存・textContent表示、意図しないSQL実行なしを確認。
- DB件数確認例（隔離DBのみ）：

```sql
SELECT count(*) FROM ai_conversations;
SELECT conversation_id,count(*) FROM ai_conversation_turns GROUP BY conversation_id ORDER BY conversation_id;
SELECT count(*) FROM ai_qa_logs;
SELECT count(*) FROM ai_conversation_turns t LEFT JOIN ai_conversations c ON t.conversation_id=c.id WHERE c.id IS NULL;
```

### 4.3 AC-V2-17対応（設計DES-V2-50）

| 受入条件 | 現行正式試験番号 | 実測 | 判定 |
|---|---|---|---|
| AC-V2-17-01 | 28 | | |
| AC-V2-17-02 | 29、30 | | |
| AC-V2-17-03 | 29 | | |
| AC-V2-17-04 | 31 | | |
| AC-V2-17-05 | 30、31 | | |
| AC-V2-17-06 | 30、36～38 | | |

### 4.4 記録する環境・識別情報

| 項目 | 実測・記録 |
|---|---|
| V1基準コミットSHA | 68593ce7d336418df236700fa4bf7225a5177480（main同期・PR #8包含確認） |
| V2コミットSHA | TASK-V2-01は25ab387でpush済み。TASK-V2-02はa516afeでpush済み。TASK-V2-03は8e769dfでpush済み。TASK-V2-04は6574bbfでpush済み。TASK-V2-05はd304593でpush済み。TASK-V2-06は630a641でpush済み。TASK-V2-07はf2502dbでpush済み。TASK-V2-08は5039b16でpush済み。TASK-V2-09はbe5e90bでpush済み。TASK-V2-10は1cfd469でpush済み。TASK-V2-11はd575519でpush済み。TASK-V2-12停止修正は038c7bdでpush済み、最終証跡・文書は本コミットに記録 |
| 実行環境・Node/npm/SDK | Windows PowerShell、Node v24.23.0、npm 11.14.1、@google/genai 3.6.1 |
| 隔離DB確認（秘密値なし） | webapp-class / productionブランチ内の専用DB ai_v2_development（既存neondbと分離、実行基盤・所有ロール共有）。空DB確認後V1 SQL適用済み |
| 会話A/BのID | |
| AI/ブラウザ/サーバー/DB待機設定・実測 | 30/45/60秒採用。AI30.011秒・ブラウザプローブ45.015秒・サーバー504到着60.600秒。DB上限と条件はdesign.md DES-V2-31 |
| Preview保護・実行時間・停止確認 | TASK12当時はPreviewの未認証10件を拒否し、認証付きGETの503と画面HTMLの200を確認。TASK13の追加実測で認証済みPreviewとProduction公開ドメインのAPI各8件・画面の停止を確認済み。Preview正常系・複数実行単位は対象外。[追加実測](evidence/task-v2-13-cloud-followup.json) |
| 試験確定方式・判断日・原本対応・枝番・未確認範囲 | 2026-12-07操作8：現行57件正式採用。旧版本文・全枝番・Ver.1.8差分は未取得、照合0件。design.md DES-V2-48参照 |
| 代替採用理由・REQ/AC/DES網羅性確認・追加試験 | 原本未取得。39REQ・6ACとDES対応確認。02・03・42の条件補記、追加IDなし。実測は未実施 |
| 開発者の方針記録（DEC-V2-01、08、11、12：日付・結果・条件） | 2026-12-07：01・08継承、11ローカル単一プロセス、12残留リスク記録。詳細・未確認条件は04_test_results.md |
| 文脈総量・入出力上限・費用予算 | TASK-V2-08：contents JSON 32KiB・8,192入力トークン・1,024出力トークン。実生成3回・概算上限$0.02。課金契約変更なし |
| 授業時間内の実現性・対象環境・工程別見積り（TASK-V2-01） | 期限2026-12-13（日）、残り26時間＋予備6.5時間＝32.5時間。1日平均約4.7時間を確保する条件付きで実施。日別配分は04_test_results.md参照 |
| 期限実測・Vercel上限（Preview併用時のみ、TASK-V2-07） | ローカル実測合格。Preview正常系未採用につきVercel上限確認は対象外 |
| 共通条件変更・共有会話の提出時説明（TASK-V2-13） | 05_submission.mdに記載 |
| 未決事項・残留リスク・対象外理由 | Preview・Productionで停止試験と同じ区間のクラウドAI生成・V2 DB処理各0回の直接計測が必須残件。[判定条件](05_submission.md#クラウド呼出0回の判定条件) |
| PRまたはコミットURL | [日本語ドラフトPR #9](https://github.com/hyosetsu/Ai-drive-Project2026/pull/9)。マージなし |
| 総合判定 | TASK-V2-01～12の採用範囲完了。TASK-V2-13はドラフト提出・レビュー済み。認証済みPreview・Production公開ドメインでAPI停止応答と停止画面は合格、既存ローカル範囲は技術的に受入済み。計測版7a9c3f7で両環境各0回を実測し、TASK13・採用範囲の最終受入完了 |

## 5. 標準課題と発展課題

TASK-V2-01～13は標準課題（Preview正常系のみ採用条件付き）。EXT-V2-01～13（名称変更、削除、検索、過去履歴、エクスポート、Markdown、ストリーミング、要約、ログイン、自動復元、冪等キー、保存結果専用API、別タブ再送制御）は標準課題完了後に検討する。排他・安全復旧・保存結果不明のUIは標準必須であり発展扱いしない。

## 6. 完了チェック

- [ ] 各TASKの完了条件と実測・判定を確認した。
- [ ] DEC-V2・OPEN-V2の未決事項を解消または条件付き範囲として記録した。
- [ ] REQ-V2-01～39・AC-V2-17-01～06・現行正式試験の対応を確認し、旧版枝番の照合結果または未確認範囲を記録した。
- [ ] WISH-V2-01～03、20/5往復、文脈分離、保存整合性、排他・復旧を確認した。
- [ ] V1・TOP・TODO・DB機能の回帰試験に合格した。
- [ ] 停止時AI・V2 DB処理0回、公開範囲・保護・利用上限を確認した。
- [ ] 秘密値を含まない記録、コードレビュー、提出URLを確認した。

## 7. AIへの段階的実装依頼例

> requirements.md、design.md、tasks.mdを読んでください。今回はTASK-V2-02のみ実装してください。先行工程の完了記録と隔離DBを確認し、変更ファイル・コード・PowerShell確認手順・期待結果を提示してください。DBへのSQL適用、コミット、push、デプロイは別途指示するまで実行しないでください。実測を推測で記入せず、次工程へ勝手に進まないでください。

学生が各工程の操作・試験を実施し、実測を記入してから次工程を依頼する。

## 8. 改訂履歴

| Ver. | 日付 | 内容 |
|---|---|---|
| 1.0 | 2026-12-02 | 初版 |
| 1.1 | 2026-12-03 | レビュー反映、教員確認・補足試験・設計との整合 |
| 1.2 | 2026-12-03 | 教員確認を必須条件から除外、AI上限超過時の試験・記録を更新 |
| 1.3 | 2026-12-04 | TASK-V2-01操作7、工程別確認期限、期限実測・提出時説明を追加 |
| 1.4 | 2026-12-04 | 試験原本照合をTASK-V2-01と並行化し、TASK-V2-02開始条件に追加 |
| 1.5 | 2026-12-04 | 原本未取得時の代替試験採用と記録・移行条件を追加 |
| 1.6 | 2026-12-06 | 代替採用範囲の限定・正式採用後のDRAFT接頭辞の定義 |
| 1.7 | 2026-12-07 | TASK-V2-01実施記録・現行57件正式採用と工程参照更新。未完了条件を明示 |
| 1.8 | 2026-12-07 | TASK-V2-01コミット・pushとTASK-V2-02 DDL・実DB試験完了を記録 |
| 1.9 | 2026-12-07 | TASK-V2-02コミット・pushとTASK-V2-03 Router・停止／入力検証、170件試験完了を記録 |
| 1.10 | 2026-12-07 | TASK-V2-03 pushとTASK-V2-04一覧・履歴API、空／障害／順序試験完了を記録 |
| 1.11 | 2026-12-07 | TASK-V2-04 pushとTASK-V2-05初回作成・原子保存・失敗分類・模擬AI試験完了を記録 |
| 1.12 | 2026-12-07 | TASK-V2-05 pushとTASK-V2-06文脈構築・contents全体の単体試験完了を記録 |
| 1.13 | 2026-12-07 | TASK-V2-06 pushとTASK-V2-07の排他・期限・原子保存・復旧完了を記録 |
| 1.14 | 2026-12-07 | TASK-V2-07 pushとTASK-V2-08の模擬／実AI統合確認完了を記録 |
| 1.15 | 2026-12-08 | TASK-V2-08 pushとTASK-V2-09の一覧・履歴・切替・停止画面完了を記録 |
| 1.16 | 2026-12-08 | TASK-V2-09 pushとTASK-V2-10のAC6条件・二重送信・入力復帰検証完了を記録 |
| 1.17 | 2026-12-08 | TASK-V2-10 push、TASK-V2-11ローカル工程の完了とTASK-V2-12の未実施範囲を記録 |

| 1.18 | 2026-12-08 | TASK-V2-11 push、TASK-V2-12のDBなし起動修正・371件・既存Preview停止と未検証範囲を記録 |

| 1.19 | 2026-12-08 | TASK13の自己レビュー・ドラフト提出と未充足条件を記録 |
| 1.20 | 2026-12-09 | TASK13の追加実測を現行判定に反映し、クラウド呼出回数の計測を必須残件として記録 |

| 1.21 | 2026-12-09 | 永続計測の正例・障害試験、両環境各0回、回帰452＋HTTP1、TASK13適用条件充足を記録 |
