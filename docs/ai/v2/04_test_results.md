> 現行判定（2026-12-09）：TASK-V2-13の適用条件充足。両環境各0回を永続実測、正式57件は合格54・対象外3。以下の旧工程判定は当時の履歴として保持し、末尾の最新実測を優先する。

# AI質問アプリV2 テスト結果・開始条件記録

記録日：2026-12-07～08（日本時間）。記録対象はTASK-V2-01～12。手順・予定・過去の報告と、今回の実測を区別する。TASK-V2-12は採用環境の範囲で完了。ProductionのV2は未配置・実環境未検証。TASK-V2-13は提出・レビュー実施、最終完了保留（末尾TASK13節）。

## TASK-V2-01：判定と開始条件

**2026-12-07 TASK-V2-01完了。TASK-V2-02の開始条件成立（後続の実施結果は本書TASK-V2-02節を参照）。** ビルド・既存自動試験・ブランチ作成・現行試験仕様の確定は完了。利用者指定のwebapp-classに専用DBを準備済み。期限は今週末2026-12-13（日）として日別計画を作成。設定されたキーで実AI疎通・保存・履歴一致を確認し、全27チェック合格。

| 項目 | 今回の実測・状態 | 判定 |
|---|---|---|
| 作業開始時 | main、`git status --short`は出力なし | 合格 |
| main同期 | fetch後、`git pull --ff-only origin main`はAlready up to date、mainとorigin/mainの差分0/0 | 合格 |
| V1基準SHA | `68593ce7d336418df236700fa4bf7225a5177480` | 記録済み |
| PR #8包含 | GitHub接続ツールで[PR #8](https://github.com/hyosetsu/Ai-drive-Project2026/pull/8)のmerged=true／base=main／マージSHA `8cbf9a39ca92da775f1c5f87fea6cd9259a7da6c`を確認（2026-12-02）。`git merge-base --is-ancestor`終了0 | 合格（GitHub・Git履歴） |
| 依存関係 | `npm ci`終了0、138パッケージ導入。lockfile変更なし | 合格 |
| ビルド | `npm run build`終了0 | 合格 |
| 既存自動試験 | 下記5ファイルをnode:testで一括実行、71件中71件合格、失敗・skipとも0 | 合格（模擬） |
| 開発ブランチ | ローカル／リモートに同名なしを確認し、基準SHAから`feature/ai-app-v2`作成 | 合格 |
| 隔離DB | webapp-class（hidden-lab-27804034）、production（br-plain-hat-b3rc3a1c）内に空の専用DB ai_v2_developmentを作成。既存neondbのデータ複製なし。実行基盤・所有ロールは共有 | 合格（DB単位の分離） |
| V1実AI→保存→履歴 | 未追跡.envに利用者がキー設定。実AI質問201（2.045秒）、非空回答、保存ID 1、履歴200とDB行の全公開項目一致。AI履歴0→1件、TODO0・商品3件を維持 | 合格 |
| TOP／TODO CRUD／DB確認／DBサンプル／V1画面の実HTTP | 5画面200、DB確認200、TODO一覧200・作成201・更新200・取得一致・作成分削除204。前後で商品3・TODO0・AI履歴0 | 合格 |
| V1許可falseで質問／履歴／未定義API 503 | 許可true起動で履歴200、falseで再起動し質問・履歴・未定義APIの全3件503 DEMO_DISABLED／no-storeを確認 | 合格 |
| 原本照合／現行試験確定 | 原本未取得・照合0件。操作8で57件正式採用、39REQ・6ACのDES対応を確認。design.md DES-V2-48／50参照 | 仕様確定済み・V2実測未実施 |
| 工程別見積り | 期限2026-12-13。残り26時間＋予備6.5時間＝32.5時間を7日間へ配分。週内に約32.5時間を確保する条件付き | 計画確定（時間確保条件あり） |

Gitの初回fetchはOpenSSLの発行元証明書エラーで失敗した。以後、コマンド単位の`git -c http.sslBackend=schannel`でWindows証明書ストアを使用してfetch／pull成功。TLS検証の無効化やGitの永続設定変更は行っていない。

## 実行環境・確認コマンド

Windows PowerShell、Node `v24.23.0`、npm `11.14.1`、TypeScript `7.0.2`、tsx `4.23.15`、Express `5.2.1`、pg `8.23.1`、EJS `6.0.1`、dotenv `18.0.6`、`@google/genai 3.6.1`。`npm ls --depth=0`で確認。V1モデルは実コードで`gemini-3.5-flash-lite`、AI30秒、ブラウザ45秒。実モデル利用と正常応答2.045秒は確認済み。30／45秒の期限超過時の実測は未実施。

```powershell
npm run build
node --test tests/ai/task04-call-count.test.cjs tests/ai/task08-boundaries.test.cjs tests/ai/task09-failures.test.cjs tests/ai/task10-history.test.cjs tests/ai/task12-preview-gate.test.cjs
node --check scripts/ai/v2/check-v1-baseline.cjs
git diff --check
```

自動試験の71件は実AI・実DBを用いない。過去のPR記録の66件とは分けて記録する。試験には入力境界、AI障害、保存結果不明、履歴障害、画面の安全な描画、ローカル／Preview／Production停止ゲートを含む。

既存SQLは000（接続確認）、010（商品）、020（TODO）、030（V1履歴）。040は未使用。専用DBにpublicテーブルが0件であることを照会後、010・020・030を同一トランザクションで適用しCOMMITした。商品3件・TODO0件・AI履歴0件。既存neondbには接続せず、V2 DDLも作成していない。[DB証跡](evidence/task-v2-01-database.json)参照。tsconfigの入口はindex.ts、出力先dist、共有pool max=2を確認した。

## DEC-V2-01・08・11・12（2026-12-07）

| 方針 | 決定・条件 |
|---|---|
| DEC-V2-01 | ログインなし・許可環境内共有を継承する。ローカルの授業用架空データに限定し、個人情報・秘密を入力しない。会話分離は利用者の権限分離ではない |
| DEC-V2-08 | 会話別の最新20往復を表示、文脈は直近5往復＋今回質問。抽出・履歴APIは日時DESC／ID DESC、表示・AI文脈は古い順。V1は変更しない |
| DEC-V2-11 | 標準動作対象はローカル単一プロセス。Previewは有効化しない。AI30／ブラウザ45／サーバー60秒案を維持し、TASK-V2-07完了前にDB待機上限とともに実測確定。今回のV1正常系1件で期限試験の代用をしない |
| DEC-V2-12 | B案の第10.5節を継承。厳密な冪等性・専用保存結果確認・結果不明状態の再読み込み／別タブ復元・独立初回処理の重複排除は保証外。初回の期限内保存開始後の期限超過完了を許容。部分保存防止、保存済み会話の排他と旧処理失効は必須 |

残留リスク：共有会話の閲覧範囲、保存結果不明後の重複、外部AIのAbort後の物理的処理継続、評価時の共有方式・共通条件変更の認識差を記録する。提出時に変更点を説明する。利用者が共有方式を受け入れられない場合は実装開始前に利用範囲または認証要件を見直す。

Preview正常系・複数サーバー実行単位の試験はローカル採用のため対象外。Preview／Production停止の模擬試験と、到達可能な配置があれば実環境の停止確認は必須。未配置の404を503合格と扱わず、Productionへの新規デプロイも本工程では行わない。

## 工程別見積り・後続の確認時点

見積りは実作業時間。利用者指定「今週中」を2026-12-13（日）までとする。授業のコマ数ではなく期限と必要工数を比較し、残り32.5時間（平均約4.7時間／日）を確保する条件付きで週内完了を計画する。実績や完了保証ではない。

| 工程 | 見積時間 | 主な作業・完了前の確認 |
|---|---:|---|
| TASK-V2-01 | 2時間 | 環境・V1基準・試験確定・計画。資格情報待ち時間は別 |
| TASK-V2-02 | 1時間 | V2 DDL・制約・隔離DB試験 |
| TASK-V2-03 | 2時間 | Router・ゲート・入力境界 |
| TASK-V2-04 | 2時間 | 一覧・履歴・取得障害 |
| TASK-V2-05 | 2時間 | 初回原子保存・失敗注入 |
| TASK-V2-06 | 1時間 | 文脈・role・分離 |
| TASK-V2-07 | 5時間 | 排他・期限・旧処理復帰・独立DB接続の競合。30/45/60秒とDB接続／SQL／ロック待機上限を実測 |
| TASK-V2-08 | 2時間 | 実AI前にモデル・SDK・入力計測方式／上限・出力上限・費用予算を確定（OPEN-V2-21）、超過系と実AI最小試験 |
| TASK-V2-09 | 2時間 | 画面・会話切替・再開 |
| TASK-V2-10 | 2時間 | 送信・保存結果不明・復旧UI |
| TASK-V2-11 | 5時間 | 全現行試験・境界・故障・回帰 |
| TASK-V2-12 | 1時間 | 環境停止・運用順序。Preview正常系は対象外 |
| TASK-V2-13 | 1時間 | 記録・レビュー・提出説明 |
| 合計 | 28時間 | 予備25%の7時間を加えて35時間を計画枠とする |

残りTASK-V2-02～13は26時間＋予備6.5時間＝32.5時間。12月7日～13日の7日間に配分する。キー設定や実測で遅延が生じ必要時間を確保できなくなった場合は、必須要件を削らず期限・実施条件を見直す。

その他の確認時点：名称40コードポイント・保持期間／一覧規模はTASK-V2-02／04前、SDK・モデルのV1実利用は本工程、V2利用は08前、ローカル排他・DB時刻差は07、Vercel実行時間は将来Preview併用へ変更する場合のみ07完了前に確認する。実環境の停止は12、共通条件からの変更点説明は13で記録する。


### 期限に対する日別配分（計画）

| 日付（日本時間） | 工程 | 実作業 | 予備 |
|---|---|---:|---:|
| 12/7（月） | TASK-V2-01残件解消後、02・03 | 3時間 | 1時間 |
| 12/8（火） | 04・05 | 4時間 | 1時間 |
| 12/9（水） | 06・07前半 | 4時間 | 1時間 |
| 12/10（木） | 07後半・08 | 4時間 | 1時間 |
| 12/11（金） | 09・10 | 4時間 | 1時間 |
| 12/12（土） | 11 | 5時間 | 0.5時間 |
| 12/13（日） | 12・13・提出準備 | 2時間 | 1時間 |
| 合計 | 02～13 | 26時間 | 6.5時間 |

これは工程見積りの配分であり、後続TASKの実施・自動着手・提出の許可を意味しない。TASK-V2-02は後続の明示依頼により実施した。TASK-V2-03は後続の明示依頼で実施した。04以降には着手しない。キー設定待ちは解消済み。以降の実測で期限・予備への影響を再評価する。

## 隔離DB確定後のV1基準試験

再実行用の`scripts/ai/v2/check-v1-baseline.cjs`を追加した。DBの正確なホスト・DB名をNeonの隔離対象と照合してから実行する。スクリプト自身はDDLを適用せず、接続先の一致と確認フラグがない場合は外部アクセス前に終了する。初回は設定不足で外部アクセス前に終了した。その後.envと隔離DBを準備し、キー未設定でも実AI以外の基準試験を進められるよう変更した。キーなしでは実AIを未実施として終了1・incompleteを維持する。[最新の証跡](evidence/task-v2-01-baseline.json)参照。実AI未実施をTASKの合格根拠にしない。

```powershell
# .envに隔離DBのDATABASE_URLとGEMINI_API_KEYを安全に設定する。
# 下記はNeonで照合した非秘密の識別情報を設定する。productionを指定しない。
$env:V1_BASELINE_DB_HOST = '<照合済み隔離DBホスト>'
$env:V1_BASELINE_DB_NAME = '<照合済みDB名>'
$env:V1_BASELINE_ISOLATION_CONFIRMED = 'true'
npm run build
node scripts/ai/v2/check-v1-baseline.cjs
```

2026-12-07（JST）の最新実行は27チェックすべて合格、status=pass・終了0。実AI生成1回・保存1行・履歴一致を確認した。停止まで実施し、起動したプロセスは終了済み。/todoは既存の末尾スラッシュ転送に追従して最終200を確認した。

スクリプトは既存サーバーがないことを確認後、ビルド済みV1を起動し、TOP・TODO・DB確認・DBサンプル・V1画面、TODO作成→取得→更新→作成分のみ削除、実AI質問1回→201→履歴／DB同一行照合、許可falseで再起動→3 APIの503／no-store、件数差を確認する。作成したV1履歴は試験証跡として隔離DBに残す。質問・回答・接続情報・生例外は証跡へ出さない。自分が起動した子プロセスのみ終了する。

再実行時に失敗があれば原因を解消して再確認する。実AI失敗・未実施・検証不能を合格に変更しない。今回の成功証跡を確認し、本書とtasks.mdを完了へ更新した。


### 実AI接続の障害と解消

キー設定後の初回は502 AI_UNAVAILABLE（469ms）となった。[失敗証跡](evidence/task-v2-01-baseline-tls-failure.json)を保持する。応答生成の再試行前に、生成を伴わないモデル一覧GETで原因を分類し、NodeのUNABLE_TO_VERIFY_LEAF_SIGNATUREを確認した。Windowsの証明書ストアを使うNode 24の`--use-system-ca`付きGETでは200で、設定モデルの存在も確認できた。基準試験スクリプトのWindows子プロセスにも同オプションを付け、TLS検証を無効化せず再実行して27件合格。生例外・キー・生成本文は記録していない。

今回のGEMINI_API_KEYはローカル実AI試験でのみ使用し、Preview設定へは書き込んでいない。試験終了後の.envの許可フラグはfalse、起動したサーバーも停止済み。手動起動時に同じ証明書環境を使う場合はPowerShellで`$env:NODE_USE_SYSTEM_CA = '1'`を設定してからNodeを起動する。キーは模擬用のダミーではなく実Gemini用の認証情報である。

## TASK-V2-02：V2テーブル・制約の追加

**2026-12-07完了。TASK-V2-03の開始条件成立（後続結果は本書TASK-V2-03節）。** TASK-V2-01はコミット[25ab387](https://github.com/hyosetsu/Ai-drive-Project2026/commit/25ab387233ed6e45bd74b43a872a2bec9269549f)としてorigin/feature/ai-app-v2へpush済み。試験57件正式採用と文書反映を確認してから本工程へ着手した。

| 対象・確認 | 実測・結果 | 判定 |
|---|---|---|
| 接続先・既存表 | Neon一覧と接続後current_database()でwebapp-class / productionブランチ内の専用DB ai_v2_developmentを確認。V2両表は不存在、SQL040番号は未使用だった | 合格 |
| DDL適用 | sql/ai/v2/040_create_ai_v2_tables.sqlをpgで明示適用。BEGIN/COMMIT、lock_timeout=5秒・statement_timeout=10秒。既存表のDROP・V1変更なし | 合格 |
| 2表の列・PK | 全列の型・NULL条件、BIGINT IDENTITY ALWAYS、TIMESTAMPTZ既定値、両表のPKをカタログと照合 | 合格 |
| FK・索引 | conversation_id→会話id、ON DELETE RESTRICT。指定の2索引の名前・先頭列・DESC順をカタログと照合 | 合格 |
| タイトル | NULL・空文字・41コードポイント拒否、1・40コードポイント受理。同名会話2件を許可 | 合格 |
| 質問・回答 | 質問NULL・空・空白・2001コードポイント拒否、1・2000受理。回答NULL・空・空白拒否 | 合格 |
| 排他列 | tokenのみ／期限のみのUPDATEは23514、両方非NULL／両方NULLは受理 | 合格 |
| 孤立・親削除 | 不存在会話への往復INSERTは23503、参照のある親会話DELETEは23001で拒否。孤立往復0件 | 合格 |
| ID制約 | 両表への明示ID挿入は428C9、通常の生成IDは文字列として取得 | 合格 |
| 保存件数と抽出順 | 同一日時21往復で、日時DESC・ID DESCの最新20／5件をSQLで照合。繰り返し取得の順序一致、保存21件を維持 | 合格（DB層） |
| 復元・既存データ | 全fixtureをROLLBACK。会話0・往復0・V1履歴1・TODO0・商品3件。各表の前後SHA-256一致 | 合格 |
| DB自動試験 | 27検証項目＋親テスト、node:test表示28件合格・失敗0・skip0 | 合格 |
| ビルド・V1回帰 | npm run build終了0、既存自動試験71件合格 | 合格 |

証跡：[DDL適用](evidence/task-v2-02-migration.json)、[最終DB試験・列／制約／索引・期待／実SQLSTATE・前後ハッシュ](evidence/task-v2-02-database.json)。試験時の基準コミットは25ab387、DDL SHA-256は証跡に記録し、未コミット実装との差を明示した。

初回試験は親削除拒否の期待SQLSTATEを23503と置いたため失敗した。実際には指定FKが23001（restrict違反）で拒否しており、個別のトランザクション内で再確認して期待値を修正した。DDL変更・制約緩和はせず、全試験を再実行して合格。[初回失敗証跡](evidence/task-v2-02-database-initial-failure.json)も保持する。

全fixtureはBEGIN内で作成し、拒否試験ごとにSAVEPOINT／ROLLBACK TO SAVEPOINT、最後にROLLBACKした。IDENTITYシーケンスの採番はROLLBACK対象外なので欠番は残る。連番を前提にせず、シーケンスのリセットや後続工程用A/Bの永続fixture作成はしていない。V1／TODO／商品は内容ハッシュも前後一致。実AI呼出0回、V2 API／画面は未実装のまま。

再実行（リポジトリ直下、.envの照合済み専用DB、DDL適用済みのときのみ）：

```powershell
$env:AI_V2_DB_TEST_ENABLED = 'true'
node --test tests/ai/v2/database.test.cjs
Remove-Item Env:AI_V2_DB_TEST_ENABLED
npm run build
git diff --check
```

オプトイン未設定の場合、この実DB試験はskipとなる。skipを合格として扱わない。試験ファイル自身はDDLを適用しない。SQL040は再実行で既存表を無視せずエラーにするため、既存表がある場合は列・制約・索引を先に照合し、DROPで作り直さない。

TEST-DRAFT-40の本工程分（DB制約・同日時順序・保存件数）を確認した。HTTP履歴・画面・実AI文脈は後続工程で検証し、V2全体の受入完了とは扱わない。

## TASK-V2-03：V2 Router・停止制御・入力検証

**2026-12-07完了。TASK-V2-04の開始条件成立（後続結果は本書TASK-V2-04節）。** TASK-V2-02はコミット[a516afe](https://github.com/hyosetsu/Ai-drive-Project2026/commit/a516afe)としてorigin/feature/ai-app-v2へpush済み。本工程ではV1ファイルの本処理・DB・許可条件を変更していない。

| 対象 | 実測・判定 |
|---|---|
| Router登録順 | index.tsで/api/ai/v2→/api/ai→既存本文解析・静的配信。コンパイル済みentryを使うHTTP回帰試験で、V2の501／400／404／503がV1へ流れないことを確認 |
| 停止優先 | リクエストID・no-store→停止判定→Encoding→Content-Type→POST JSON→ID／質問検証→Controller→404→例外。停止条件12種類×各7リクエストで503、本文パーサー呼出0回 |
| ローカル許可 | NODE_ENV=development・VERCEL_ENV未設定・AI_V2_DEMO_ENABLED=true・実接続元loopbackの全条件が必要。127.0.0.1／::1／IPv4-mapped IPv6で許可。転送ヘッダー偽装では有効化しない |
| 環境停止 | 未設定・空・false・TRUE・1、production、Preview、対象外、非loopbackは停止。Preview許可フラグ・指定ブランチ・ホストを模擬しても停止 |
| JSON・通信 | strict:true・inflate:false・16384バイト。16383／16384は検証通過後501、16385は413 PAYLOAD_TOO_LARGE。不正JSON／本文／Content-Type／非UTF-8 charsetは400、圧縮指定は415 |
| 質問 | promptだけを許可。文字列以外・空・前後空白/U+200Bのみ・2001コードポイント・NUL・孤立サロゲートは400。ASCII／絵文字の1・2000を受理。内部空白と指定外不可視文字・結合文字列を保持 |
| ID | 正のBIGINTの正規10進文字列。Numberへ変換せず最大値を受理。0・符号・先頭ゼロ・小数・指数・上限超過・非ASCII数字を拒否。形式不正400。正常形式の不存在判定は未実装 |
| 副作用0 | V2初期importでpg／db／SDKを禁止する検証を通過。V2 HTTP後のDB query／connect・模擬Gemini要求は0回。V2にModel／Service／SDK importなし |
| 応答保護 | 全V2応答no-store、固定コード・メッセージ・UUID requestId。入力拒否等のPOSTはnot_saved。未知例外の500で保存成否を断定せず、秘密のsentinel・生例外を応答へ反映しない |
| 未完成ルート | 許可時の4 APIは入力検証後501 NOT_IMPLEMENTED。未定義APIは404 NOT_FOUND。質問成功・会話不存在404・一覧／履歴取得成功を偽装しない |
| V1・既存回帰 | V2拒否後もコンパイル済みentryでTOP・TODO・DB確認／サンプル・V1画面200、TODO CRUD、模擬SDK生成→V1 201→履歴200、V1停止503を確認。実DB／実AIの追加利用なし |
| 検証結果 | npm run build終了0。V2新規99件＋既存71件＝170件合格、失敗・skipとも0。git diff --check合格 |

証跡：[試験TAP](evidence/task-v2-03-tests.tap)、[集計・基準コミット・ソースハッシュ](evidence/task-v2-03-summary.json)。試験はvalidation.test.cjs・middleware.test.cjs・routing.test.cjsと既存5ファイル。routing.test.cjsはビルド済みindex.jsを実行し、DBとGemini接続だけを模擬する。初回の回帰試験では模擬TODO更新のSQL引数取り違え（値にIDを使った）があり、模擬を修正して全件再試験した。実アプリのTODO仕様は変更していない。

再実行（リポジトリ直下）：

```powershell
npm run build
node --test tests/ai/v2/validation.test.cjs tests/ai/v2/middleware.test.cjs tests/ai/v2/routing.test.cjs tests/ai/task04-call-count.test.cjs tests/ai/task08-boundaries.test.cjs tests/ai/task09-failures.test.cjs tests/ai/task10-history.test.cjs tests/ai/task12-preview-gate.test.cjs
git diff --check
```

一覧・履歴のDB読取はTASK-V2-04、初回生成・保存は05、追加質問の排他・保存は07、V2画面・停止表示は09で実装する。正常IDの実在確認・保存不能AI回答・実環境Preview／Production・画面状態は未検証。Previewは本実装で有効化できない。現在の501は開発途中の明示応答であり、受入条件の成功／不存在応答ではない。

TEST-DRAFT-14～18・20・21・43・44・46・A03・A08のうち、本工程の入力／停止API部分を検証した。19（不存在404）、43／44の画面、A08のAI回答検証など残部分を合格にしない。

## TASK-V2-04：会話一覧・履歴APIとDB読取

**2026-12-07完了。TASK-V2-05の開始条件成立（後続結果は本書TASK-V2-05節）。** TASK-V2-03はコミット[8e769df](https://github.com/hyosetsu/Ai-drive-Project2026/commit/8e769df)としてorigin/feature/ai-app-v2へpush済み。今回の実装・試験はそのコミットを基準とする未コミット変更で、ソースハッシュを証跡に記録した。

| 確認項目 | 実測・結果 | 判定 |
|---|---|---|
| 一覧 | GET /api/ai/v2/conversationsは全件200 items。作成日時DESC、同日時はID DESC。BIGINT文字列・ISO日時・no-store。模擬23件でも件数制限なし | 合格 |
| 履歴 | GET /conversations/:id/turnsは同一会話の最新20往復、日時DESC・同日時ID DESC。conversationId・prompt・response・createdAtを公開 | 合格 |
| 同一スナップショット | 存在・processing・最新20往復を単一SELECTとLEFT JOIN LATERALで取得。DB日時をJSで再ソートしない | 合格 |
| 試験会話 | A="16"、B="17"、空履歴C="18"。3件同名、Aの作成日はB/Cより古く、B/Cは同日時。一覧順は18→17→16 | 合格 |
| Aの最新20件 | 同日時21往復からID 86→67の20件、繰り返しGETで一致。保存件数21を維持 | 合格 |
| 会話分離 | BはB固有の1往復のみ、A・V1データ混入なし。V1/TODO/商品の前後ハッシュ一致 | 合格 |
| 空状態・不存在 | 会話0件は200 items:[]、空履歴Cは200 items:[]／processing:false。不正IDは400・SQL0回、正常形式の不存在IDは404 CONVERSATION_NOT_FOUND | 合格（GET） |
| 障害 | 一覧DB障害は503 CONVERSATIONS_UNAVAILABLE、履歴DB障害は503 HISTORY_UNAVAILABLE。itemsを返さず、内部例外を露出しない。復旧後200 | 合格（障害注入） |
| 処理状態 | 有効期限内／期限切れのtokenがある場合、履歴200とprocessing:true。1 GETは1 SELECT、token解除等の書込なし | 合格（安全側の読取） |
| 副作用とfixture | APIの全SQLがSELECTのみ。fixture作成・状態変更は試験準備用接続で実施、全fixtureをROLLBACK。V2会話・往復は前後0件、V1履歴1・TODO0・商品3件 | 合格 |
| 回帰・試験 | ビルド合格。既存71件を含む模擬／単体180件合格。実DB＋HTTPは10検証項目・親を含む11件合格。失敗・skip0 | 合格 |

証跡：[実DB・HTTP・A/B/C IDと順序・件数／ハッシュ](evidence/task-v2-04-reads.json)、[模擬／単体180件TAP](evidence/task-v2-04-tests.tap)、[集計・ソースハッシュ](evidence/task-v2-04-summary.json)。試験用のA/B/CはROLLBACK済みで現在DBに存在しない。IDENTITY採番の欠番は許容しリセットしていない。

実DB試験は、未COMMITのfixtureをHTTP APIから読めるようModelのpool.queryを試験専用の実pg接続へ委譲する。SQLは実際のPostgreSQLで実行し、障害時だけ同じ委譲点で例外を注入する。実AIは呼び出していない。ModelのpoolはCommonJSの同一キャッシュから遅延取得し、停止時／不正ID時はロード・接続・SQLを行わない。

OPEN-V2-04の本工程方針：今週のローカル授業用・専用DBで会話一覧は全件取得、保持期限による自動削除なし。表示20／文脈5を理由とする削除もしない。長期・大規模運用は対象外とし、必要になればページング／保持条件を要件として見直す。DB削除等の後片付けは別途依頼時に行う。

期限切れtokenの解放・安全な復旧はTASK-V2-07で実装する。それまでは期限だけを理由にprocessing:falseへ戻さずtrueを維持する。正常IDの実在確認はGETのみ実装済みで、POSTは入力検証後501 NOT_IMPLEMENTEDを継続する。通常APIで空会話を作る機能や、質問生成・保存、画面切替／再開は追加していない。

再実行（リポジトリ直下、実DB試験は専用DBのV2表が空であることを前提）：

```powershell
npm run build
node --test tests/ai/v2/validation.test.cjs tests/ai/v2/middleware.test.cjs tests/ai/v2/routing.test.cjs tests/ai/v2/conversations.test.cjs tests/ai/task04-call-count.test.cjs tests/ai/task08-boundaries.test.cjs tests/ai/task09-failures.test.cjs tests/ai/task10-history.test.cjs tests/ai/task12-preview-gate.test.cjs
$env:AI_V2_DB_TEST_ENABLED = 'true'
node --test tests/ai/v2/reads.integration.test.cjs
Remove-Item Env:AI_V2_DB_TEST_ENABLED
git diff --check
```

TEST-DRAFT-03・06はAPI部分のみ合格で画面は未実装、18・19はGETのみ合格でPOSTの不存在判定は後続。22・23の取得障害と07の一覧空状態は検証済み。40の保存件数／順序はSQL・履歴APIで確認済み。V2全体の受入完了とは扱わない。

## TASK-V2-05：初回質問・会話作成を模擬AIで実装

**2026-12-07完了。TASK-V2-06の開始条件成立（後続結果は本書TASK-V2-06節）。** TASK-V2-04はコミット[6574bbf](https://github.com/hyosetsu/Ai-drive-Project2026/commit/6574bbf)としてorigin/feature/ai-app-v2へpush済み。本工程は模擬AIのみ使用し、実Geminiは呼び出していない。

| 検証対象 | 実測・判定 |
|---|---|
| 初回201 | 正規化した今回の質問のみをuserメッセージ1件で模擬AIに送信。回答取得・検証後、会話INSERT→往復INSERT→COMMITを同一接続で完了してから201 conversation/item。COMMIT待機中にHTTP成功が届かないことも確認 |
| 名称と保存 | 改行・連続空白を空白1文字にまとめ、先頭40コードポイントを名称に使用。質問本文は変更せず、名称生成の追加AI呼出なし。BIGINTは文字列、日時ISO |
| 原子性 | BEGIN／会話INSERT／往復INSERT失敗・RETURNING件数不一致はROLLBACK確認後503 SAVE_FAILED／not_saved。実DBで往復INSERT失敗後に空会話が残らないことを確認 |
| 保存結果不明 | COMMIT送信後の応答喪失、ROLLBACK確認失敗は503 SAVE_RESULT_UNKNOWN／unknown。COMMIT結果不明時は接続破棄、再生成・再保存・削除なし |
| 応答喪失 | 実COMMIT後に成功応答送信だけを模擬遮断しても会話と往復が残る。201送信処理は保存失敗分類のcatch外に置き、保存成功を取り消さない |
| AI失敗 | 模擬例外・空／空白回答・NUL・孤立サロゲートを含む回答は503 AI_UNAVAILABLE／not_saved、DB接続0回・自動再試行なし。AI待機タイマーはabortと504 AI_TIMEOUT、解放も確認 |
| 処理期限 | AI開始前・AI完了後・接続取得後・BEGIN後の初回INSERT直前に単調時計で確認。期限切れは504 REQUEST_TIMEOUT／not_saved、新規INSERTなし。期限内に始めた保存の期限後完了は許容 |
| 注入範囲 | createAiV2Routerのサーバー側依存注入でのみ模擬AIを使用。POSTの未知項目は拒否し、URLや環境変数による模擬切替は実装していない |
| 未接続時 | 通常Routerの初回APIは実AI未接続のため503 AI_UNAVAILABLE／not_saved。合成回答や成功を返さない。TASK-V2-08で実接続を追加する |
| 試験結果 | ビルド成功。単体・模擬205件（初回新規25件）合格、実DBは8項目・親込み9件合格、失敗・skip0 |

実DBで通常作成された会話IDは27・32、直接INSERTした空会話fixtureは28。通常API作成は必ず最初の往復と一緒に保存され、空会話fixtureを通常成功として扱わない。COMMIT応答不明時の会話30、成功応答喪失時の会話31も、検証時点では往復付きで保存されていた。全件がこの実行で取得した試験用IDで、最後に該当する往復→会話のみ削除した。現在はV2会話・往復0件で、V1履歴1・TODO0・商品3件の内容ハッシュも前後一致。IDENTITY欠番はリセットしていない。

証跡：[実DBのCOMMIT／ROLLBACK・ID・前後ハッシュ](evidence/task-v2-05-initial.json)、[単体・模擬205件TAP](evidence/task-v2-05-tests.tap)、[集計・ソースハッシュ](evidence/task-v2-05-summary.json)。実DB試験は初回保存の接続を実pg接続でラップし、往復INSERT前／実COMMIT後に失敗を注入する。GETは独立した実接続で保存済み行を照合する。成功応答喪失は応答境界の模擬であり、実TCP切断を狙った試験ではない。

初回の実DB試験では試験専用Pool.connectラッパーがPool.queryのコールバック方式に対応せず待機した。該当試験プロセスのみ終了し、ID19（最初の作成）と20（空fixture）を条件照合して後片付けした。HTTP試験に10秒上限を設け、GETを独立実接続へ委譲して修正後に全項目合格。[中断・後片付けの記録](evidence/task-v2-05-interrupted-test.json)も保持する。これは試験ラッパーの問題で、製品のPool実装は変更していない。

AI30秒・サーバー60秒は参考設定をコードに反映した。今回の期限試験は短い実タイマーと注入した単調時計であり、実環境の30／45／60秒・DB待機上限の実測確定はTASK-V2-07。追加質問の文脈・排他・安全復旧、画面の二重送信防止／保存結果不明UI、実AI予算／接続は未実装。追加POSTは501 NOT_IMPLEMENTEDを継続する。

再実行（リポジトリ直下。実DB試験は専用DBのV2表が空の状態でのみ実行し、作成した自分のIDだけを削除する）：

```powershell
npm run build
node --test tests/ai/v2/initial.test.cjs tests/ai/v2/validation.test.cjs tests/ai/v2/middleware.test.cjs tests/ai/v2/routing.test.cjs tests/ai/v2/conversations.test.cjs tests/ai/task04-call-count.test.cjs tests/ai/task08-boundaries.test.cjs tests/ai/task09-failures.test.cjs tests/ai/task10-history.test.cjs tests/ai/task12-preview-gate.test.cjs
$env:AI_V2_DB_TEST_ENABLED = 'true'
node --test tests/ai/v2/initial.integration.test.cjs
Remove-Item Env:AI_V2_DB_TEST_ENABLED
git diff --check
```

TEST-DRAFT-08・13・25・26・28・A05の初回API／保存部分を検証。02（新規開始UI）・29（結果不明後の画面案内／再開UI）・追加質問に関する部分は後続であり、全体合格にはしない。

## TASK-V2-06：追加質問の文脈構築（単体試験）

**2026-12-07完了。TASK-V2-07の後続結果は次節参照。** TASK-V2-05はコミット[d304593](https://github.com/hyosetsu/Ai-drive-Project2026/commit/d304593)としてorigin/feature/ai-app-v2へpush済み。本工程はDB・AIをメモリ上のfixtureで模擬し、回答文ではなく生成関数に渡されたcontents全体を検証した。

| 保存履歴 | 抽出した往復 | contentsメッセージ数 | 検証結果 |
|---|---:|---:|---|
| 0往復 | 0 | 1 | 今回userのみ |
| 1往復 | 1 | 3 | 過去user→model→今回user |
| 5往復 | 5 | 11 | 全5往復を古い順、今回userを末尾に追加 |
| 6往復 | 最新5 | 11 | 最古1往復を除外、選択した5往復は古い順 |

ModelのselectConversationContextはpublic.ai_conversation_turnsからconversation_id=$1、created_at DESC,id DESC LIMIT 5で読取後、配列コピーを反転する。日付やBIGINTをJS Numberへ変換して並べ替えず、保存件数も変更しない。ServiceのadditionalContentsは過去質問をuser・過去回答をmodelとして新規partsへ入れ、今回の正規化済み質問だけを最後に追加する。履歴本文の空白・改行・roleに見える文字列を変換／解釈しない。

新規24件で以下を検証した。

- 同日時のBIGINT（2^53超）と微小な日時差でDB順を保持。0／1／5／6往復のcontents全体をdeepEqualし、入力fixtureを変更しない。
- A=101・B=202・V1に固有文字列を用意。生成に渡すAのcontentsへB/V1が混入しない。Aの2回目は[user,model,user]、B初回は[user]。
- DB取得失敗、別会話ID、欠落／不正な保存履歴、6件超のloader戻り値は中止。単発質問への代替や無断切捨てをせず、模擬生成呼出0回。
- 不正なサーバー引数はDB読取0回。中止済み、または取得中にAbortされた場合も生成0回。
- ブラウザのhistory／role／保存先指定は400。追加POSTは501 NOT_IMPLEMENTED、文脈取得・生成・保存へ進まない。

証跡：[実行時のcontents全体（架空fixtureのみ）](evidence/task-v2-06-context.json)、[229件TAP](evidence/task-v2-06-tests.tap)、[集計・ソースハッシュ](evidence/task-v2-06-summary.json)。既存205件を含む計229件が合格、失敗・skip0、npm run build・git diff --checkも合格。実DB／実AIの利用、データ変更は行っていない。

内部のgenerateAdditionalAnswerは、contents準備の完了後だけ注入先の生成関数を呼ぶ。公開Routerには接続していない。TASK-V2-07では会話の実在確認・排他取得を済ませてから文脈を読み、サーバー期限／残りAI待機時間・保存整合性と統合する。現段階の文脈読取だけでは不存在と0往復を区別しないため、存在確認を省略して追加APIを有効化してはならない。入出力・費用予算の確定と実AI接続はTASK-V2-08、V2画面は09以降。

再実行（リポジトリ直下、実資格情報不要）：

```powershell
npm run build
node --test tests/ai/v2/context.test.cjs tests/ai/v2/initial.test.cjs tests/ai/v2/validation.test.cjs tests/ai/v2/middleware.test.cjs tests/ai/v2/routing.test.cjs tests/ai/v2/conversations.test.cjs tests/ai/task04-call-count.test.cjs tests/ai/task08-boundaries.test.cjs tests/ai/task09-failures.test.cjs tests/ai/task10-history.test.cjs tests/ai/task12-preview-gate.test.cjs
git diff --check
```

TEST-DRAFT-10・11・12・24の文脈／生成前中止部分が合格。12の追加保存先・表示、排他取得後の先行COMMIT反映（A01）、実AIへの送信・UIを含む総合受入は後続であり、全体合格にはしない。

## TASK-V2-07：追加質問API・DB排他・保存・安全な復旧

**2026-12-07完了。TASK-V2-08は未着手。** TASK-V2-06はコミット[630a641](https://github.com/hyosetsu/Ai-drive-Project2026/commit/630a641)としてorigin/feature/ai-app-v2へpush済み。TASK-V2-07は未コミット。実Gemini呼出し0回、模擬生成関数を注入して検証した。標準生成関数は実AI未接続のためAI_UNAVAILABLEで停止する。

採用環境はWindows・Node v24.23.0・ローカル単一プロセス。Neon webapp-classのproductionブランチ内の専用DB ai_v2_developmentを使用。既存neondbは使用していない。Preview正常系・複数サーバー正常系（TEST-DRAFT-47）は対象外。停止優先の模擬回帰は実施済み。V2有効化フラグを恒久変更せず、デプロイも実施していない。

### 実装と判定

- 追加POSTは入力検証・会話確認・UUID排他取得後だけ文脈を読み、模擬AIを呼ぶ。同一会話の後続は409・追加AI0回、別会話は独立。先行COMMIT済み往復が次のcontentsに含まれ、他会話・V1は混入しない。
- AI待機中はDB接続・トランザクション・行ロックを保持しない。共有pool max=2を維持し、独立した2つのDBバックエンドでも同時所有者は1件だけだった。
- 保存は行ロック→所有UUID・DB期限再確認→条件付きINSERT→自己UUID解除→COMMIT→201。追加質問で会話数は増えず往復のみ増える。INSERT失敗はROLLBACKして既存履歴を維持する。
- COMMIT応答喪失はSAVE_RESULT_UNKNOWN・unknownとし、実際に保存された往復を削除・再試行しない。既知の未保存失敗のみ自己UUIDを解除する。解除失敗・状態確認不能も503・unknown。期限切れ旧処理は新所有者の解除も保存もできない。
- 履歴GETはFOR SHAREで進行中保存と直列化し、新しいスナップショットで履歴・processingを読む。安全に期限切れを確認できた場合だけfalse。ロック待機・障害時は503で、保存成否を断定しない。GETはDMLなし。保存COMMITと失効引継ぎの競合も安全だった。
- TEST-DRAFT-A07専用実DB試験では、期限後の復旧確認を行ロックで妨げるとGET/POSTは503、POSTのsaveStateはunknown、AI0回。DB復旧後は既存の保存行を維持し、履歴確認・追加201が可能だった。

### 期限・DB待機の採用値と実測

| 項目 | 採用値 | 実測と条件 |
|---|---|---|
| AI待機 | 30秒 | 模擬AI待機30.011秒、AI_TIMEOUT 504の到着31.622秒（DB解除込み） |
| ブラウザ待機 | 45秒 | Windows Chrome 158の独立loopbackプローブでAbortError・45.015秒。DB統合試験のHTTPクライアント中断45.011秒後も同会話は409・追加AI0回 |
| サーバー新規AI／保存開始期限 | 60秒 | 分離試験ではAI上限だけ90秒に注入。残時間によるAI中断後REQUEST_TIMEOUT 504、応答到着60.600秒。新しい保存なし |
| DB接続取得 | 3秒 | poolを占有して3.003秒で終了。遅れて取得した接続も返却 |
| SQL statement_timeout | 3秒 | pg_sleep(4)を3.080秒で中断（57014） |
| DB lock_timeout | 1秒 | 追加取得のHTTP全体1.402秒、履歴1.860秒。設定・接続・ROLLBACKを含むため1秒超の到着 |
| ドライバquery_timeout／idle TX | 4秒／5秒 | 接続破損・後片付け不能時は破棄。設定はV2トランザクション内のみ、終了後にV1用の元設定へ戻ることを実DB確認 |
| 期限の安全余裕 | 250ms | DBへの期限伝達差80.988ms。ロック取得後に残時間再計算、AI開始前・保存開始前・INSERT直前にも期限確認 |

60秒は応答到着を保証する値ではない。期限前に開始済みの保存COMMITと後片付けは超過し得る。上記は当該ローカル・専用DBでの測定であり、ネットワーク遅延の普遍的な上限ではない。ブラウザプローブはV2画面そのものではなく、画面統合・入力保持・再送操作はTASK-V2-09・10で検証する。実Geminiへの中断通知が提供者側の生成を物理的に停止させる保証も今回の模擬試験の対象外。

### 検証・証跡

ビルド成功、メモリ上の模擬／回帰247件合格。実DBは競合・期限18件、初回／読取回帰20件、障害復旧1件の計39件合格（Nodeの親テストを含む集計）。独立ブラウザプローブも合格。競合試験のA/Bは41/42、期限用43/44、障害復旧45。所有fixtureのみ削除した。競合前後の件数はV1=1、TODO=0、products=3、会話=0、往復=0、内容ハッシュも一致した。

証跡は[evidence/task-v2-07-summary.json](evidence/task-v2-07-summary.json)、task-v2-07-tests.tap、task-v2-07-concurrency.json/.tap、task-v2-07-recovery.json、task-v2-07-db-regression.tap、task-v2-07-initial-regression.json、task-v2-07-reads-regression.json、task-v2-07-browser.json。

初回の長時間試験は試験側のURL記録がRouter処理後のreq.pathを参照したため失敗した。req.originalUrlで記録し、応答記録完了を待つよう修正して同じ期限で全件再試験・合格。失敗証跡task-v2-07-initial-wall-failure.json/.tapも保持した。初回／読取のDB回帰は並行実行で互いのfixture件数が干渉したため、直列実行へ修正して20件合格。DB試験を同じ専用DBで並行実行しない。

再実行（秘密値を表示せず、専用DB確認済みのローカル環境でのみ実施）：

```powershell
npm run build
node --test tests/ai/v2/concurrency.test.cjs tests/ai/v2/context.test.cjs tests/ai/v2/initial.test.cjs tests/ai/v2/validation.test.cjs tests/ai/v2/middleware.test.cjs tests/ai/v2/routing.test.cjs tests/ai/v2/conversations.test.cjs tests/ai/task04-call-count.test.cjs tests/ai/task08-boundaries.test.cjs tests/ai/task09-failures.test.cjs tests/ai/task10-history.test.cjs tests/ai/task12-preview-gate.test.cjs
$env:AI_V2_DB_TEST_ENABLED='true'
$env:AI_V2_WALL_CLOCK_TEST_ENABLED='true'
node --test tests/ai/v2/concurrency.integration.test.cjs
Remove-Item Env:AI_V2_WALL_CLOCK_TEST_ENABLED
node --test tests/ai/v2/recovery.integration.test.cjs
$env:AI_V2_REGRESSION_EVIDENCE='true'
node --test --test-concurrency=1 tests/ai/v2/initial.integration.test.cjs tests/ai/v2/reads.integration.test.cjs
Remove-Item Env:AI_V2_REGRESSION_EVIDENCE
Remove-Item Env:AI_V2_DB_TEST_ENABLED
node scripts/ai/v2/check-browser-deadline.cjs
# 表示されたloopback URLをブラウザで開き、45秒のAbortError記録を確認
```

## TASK-V2-08：実Gemini接続・API統合確認

**2026-12-07完了。TASK-V2-09は未着手。** TASK-V2-07は[f2502db](https://github.com/hyosetsu/Ai-drive-Project2026/commit/f2502db)としてorigin/feature/ai-app-v2へpush済み。TASK-V2-08は未コミット。従来節の「実AI未接続」は各工程終了時の履歴であり、本節が現在の実装状況。

### SDK・モデル・予算

標準V2 Serviceを実Geminiへ接続した。SDKは既存の@google/genai 3.6.1、モデルはgemini-3.5-flash-liteを維持し、V1のServiceは変更していない。型チェックに加えて実モデルGETで入力上限1,048,576／出力上限65,536を確認した。初回は今回質問だけ、追加はサーバーが選んだ同会話の最新5往復＋今回質問。contents全体の比較は模擬試験を合否根拠とし、回答文の正しさで代用しない。

実呼出し前にdesign.md DES-V2-27へ入力contents JSON 32,768 UTF-8バイト・8,192トークン、出力1,024トークン、実確認3生成・概算$0.02の予算を記録した。countTokensで全contentsを計測し、超過422 CONTEXT_LIMIT_EXCEEDED、出力MAX_TOKENS／CONTINUATION等は503 AI_OUTPUT_LIMIT。いずれもnot_savedで保存せず、追加時は自己排他解除。トークン数不明／計測失敗時も生成しない。予算のために履歴を削らない。入力保持・画面案内はTASK-V2-09・10で実装する。

SDKは認証キー確認後に遅延ロードし、retryOptions.attempts=1、automaticContinuation=false、candidateCount=1、maxOutputTokens=1024を指定する。countTokensと生成で1つの30秒以内の待機予算を共有し、親の中断も伝達する。STOPの単一候補の平文だけを保存対象とし、thought・空白・保存不能文字・拒否・未完了・ツール回答を正常保存しない。SDKの生例外や応答本文を通常ログ・証跡に出していない。

料金の根拠は[公式モデル・料金表](https://aistudio.google.com/docs/models/gemini-3.5-flash-lite)。確認時のStandard有料単価で1生成の上限概算$0.00502、3生成$0.0151。実際の請求／アカウント割当・無料枠適用は未取得であり、契約は変更していない。全利用者・日次の課金上限を保証する機能は含めず、ローカル限定・フラグ停止を採用条件とする。SDKの中断は提供者側の処理・課金停止を保証しない（[公式SDKのAbortSignal説明](https://googleapis.github.io/js-genai/release_docs/interfaces/types.GenerateContentConfig.html)）。

### 実測・検証

| 確認 | 結果 |
|---|---|
| ビルド・模擬／回帰 | build成功、288件合格（新規41件）。予算境界、終了理由、SDK設定、認証欠如、HTTP障害分類、計測・生成中断、初回／追加の未保存分類、既存V1回帰を含む |
| 模擬SDK＋実DB | 5件合格（親含む）。初回／追加の入力・出力超過4条件で件数不変・processing:false・入力超過の生成0回 |
| 実Gemini＋API＋実DB | 5件合格（親含む）。A初回201→A追加201→B初回201、A=65に2往復、B=66に1往復。会話2・往復3、一覧・履歴・保存本文一致 |
| 実生成回数・時間 | 3回のみ（countTokensも3回）。生成部分639／549／484ms、API各検証1.870／2.096／1.125秒。いずれも30秒以内、STOP、再試行・自動継続なし |
| 利用量 | 入力21+36+11=68、出力2+3+2=7トークン。上記単価による参考概算$0.0000379、実請求額ではない |
| データ保全 | 所有fixtureのみ削除。前後のV1=1、TODO=0、products=3、V2会話=0／往復=0、全内容ハッシュ一致 |
| 実行環境 | Node 24.23.0・Windows・ローカル単一プロセス・既存専用DB ai_v2_development。Preview有効化・デプロイなし |

最初の実接続はモデル情報GET前のTLS証明書エラーで失敗し、生成0回・DB不変だった。秘密値を含まない分類でUNABLE_TO_VERIFY_LEAF_SIGNATUREを確認し、Node --use-system-caでモデルGET成功後に再実行して全件合格。失敗証跡task-v2-08-live-attempt1.json/.tapも保持する。TLS検証は無効化していない。

追加した標準Service呼出し試験はtsxの読取専用exportを差し替えようとして失敗したため、生成済みCommonJSのテスト境界へ修正し、全288件を再実行して合格した。製品の制限値は緩和していない。

証跡：[task-v2-08-summary.json](evidence/task-v2-08-summary.json)、task-v2-08-tests.tap、task-v2-08-db-mock.json/.tap、task-v2-08-live.json/.tap。実API試験はサーバー側factoryに実SDKの計測用ラッパーを注入し、同じ製品の生成関数を使用した。標準Serviceからその生成関数への委譲もビルド済みコードで模擬確認済み。ブラウザ用のmock切替や秘密値の公開は追加していない。

再実行手順（DB試験は直列、実AI試験は明示的に有効化した場合のみ課金が発生し得る）：

```powershell
npm run build
node --test tests/ai/v2/gemini.test.cjs tests/ai/v2/concurrency.test.cjs tests/ai/v2/context.test.cjs tests/ai/v2/initial.test.cjs tests/ai/v2/validation.test.cjs tests/ai/v2/middleware.test.cjs tests/ai/v2/routing.test.cjs tests/ai/v2/conversations.test.cjs tests/ai/task04-call-count.test.cjs tests/ai/task08-boundaries.test.cjs tests/ai/task09-failures.test.cjs tests/ai/task10-history.test.cjs tests/ai/task12-preview-gate.test.cjs
$env:AI_V2_DB_TEST_ENABLED='true'
node --test tests/ai/v2/gemini.integration.test.cjs
$env:AI_V2_REAL_AI_TEST_ENABLED='true'
node --use-system-ca --test tests/ai/v2/gemini.integration.test.cjs
Remove-Item Env:AI_V2_REAL_AI_TEST_ENABLED
Remove-Item Env:AI_V2_DB_TEST_ENABLED
```

手動起動で同じWindows証明書環境を使う場合は、PowerShellで起動前に $env:NODE_USE_SYSTEM_CA='1' を設定してからnpm run devを実行する。dotenv読み込み後の設定だけではNode起動時の証明書設定は変わらない。今回終了時の.envのV2許可フラグはfalse、試験サーバーは停止済み。

## TASK-V2-09：V2画面・一覧・切替・再開

**2026-12-08完了。TASK-V2-10は未着手。** TASK-V2-08は[5039b16](https://github.com/hyosetsu/Ai-drive-Project2026/commit/5039b16)としてorigin/feature/ai-app-v2へpush済み。TASK-V2-09は未コミット。実AI呼出し0回。前工程の「V2画面未実装」は当時の状況として保持する。

### 実装範囲

/ai/v2、/ai/v2/、/ai/v2/index.htmlを汎用静的配信より先に明示配信し、V2配下のHTML・JS・CSSをno-storeとした。TOP／V1リンク、共有・機密情報・AI送信の注意、会話一覧・履歴・下書き欄を実装。PCは左右、760px以下は上下配置。送信ボタンは無効でフォーム送信もpreventDefaultとし、質問POST・45秒の送信待機・保存結果不明の操作復帰はTASK-V2-10に残す。「再開」は保存済み会話の再選択・履歴確認・下書き再開までを指す。

初期は操作無効、一覧成功後に有効。名称・文字列ID・日時で同名会話を区別し、空一覧と障害を区別する。新規開始は未保存ID=nullでAPI・DB登録なし。新規／別会話への移動で下書き破棄を確認し、中止時は入力・選択を保持。再読み込み後は未選択へ戻し、一覧から手動再開する。

履歴の降順配列をコピーして反転し、最新20往復を古い順に表示。選択直後に旧履歴を消し、選択IDと要求番号が一致する応答だけを反映する。GETはno-store・10秒の待機上限。取得失敗は固定メッセージと手動再取得を表示し、生のサーバーエラーを出さない。描画はtextContentとpre-wrap／overflow-wrap:anywhere、永続ブラウザ保存なし。DEMO_DISABLEDでは一覧・履歴・入力を消し、全操作を無効化する。pagehideで消去し、pageshowのpersisted復元時は一覧から再確認する。

### 検証結果

| 境界・操作 | 実測・判定 |
|---|---|
| 構文・ビルド | node --check public/ai/v2/app.js、npm run build成功 |
| 画面状態・回帰 | 画面ロジック22件、新規配信の検査を含む既存回帰288件、計310件合格。V1質問・履歴、TOP、TODO CRUD、DB確認・商品画面の模擬回帰を含む |
| 配信 | V2の3つの画面URLとapp.js／style.cssが200・Cache-Control:no-store。停止条件でもページ配信はAI／DBを呼ばず、一覧APIの503で停止表示 |
| UI→実API→実DB→UI | 同名3会話、Aの21往復、Bの1往復、空fixtureを用意。A→B→A、最新20往復（Aの2～21）、空履歴、再読み込み→未選択→手動再開が正常 |
| 文字列とレイアウト | script文字列をそのまま表示、実行なし。長文・改行を保持。狭い画面で上下配置を目視、1280pxで列幅300px／849px・横はみ出しなしをDOM確認 |
| 下書き | 移動確認の中止で下書き・選択維持、承諾後は破棄して移動。正規化後のUnicodeコードポイント数を表示 |
| 障害・復旧 | 履歴障害で旧履歴0件・再取得可能、復旧後Bの履歴を再表示。一覧障害は空状態と区別、0件成功時は新規開始可能 |
| 遅延・停止 | AのGETを遅延させBへ切替後もB表示を維持。停止応答で一覧0・履歴0・下書き空・全操作無効、再読み込み後も停止表示 |
| ブラウザ復元 | pagehideで消去、persisted pageshowで再取得することを22件中の専用試験で確認。実ブラウザのBFCache採用そのものを強制した試験ではない |

ブラウザ確認はChatGPT in-app browser（Windows）から、専用DB ai_v2_developmentと製品Router／Modelを使うloopback試験サーバーで実施した。画面APIの障害・空状態・遅延は試験サーバーの制御で注入し、製品へ試験切替URLを追加していない。サーバーは質問POSTを受け付けず、実AI生成0回。実環境は従来のローカル単一プロセス、Preview正常系・デプロイは対象外。

2026-12-07の初回確認ではA/B/空=68/69/70、再起動後71/72/73を使用。操作用stdinが閉じたため試験専用の一時制御ファイルへ変更した。チャット中断で後者のサーバーが終了しfixtureが残ったため、12-08の再開時に既知の所有IDのみ削除し元の内容ハッシュとの一致を確認した（task-v2-09-interrupted-cleanup.json）。これは製品APIの障害ではなく試験環境の終了処理の問題。fixture生成直後にも所有IDを記録するよう補強した。

最終確認はA/B/空=74/75/76で実施。終了コマンドでサーバーを止めてfixtureだけを削除し、V1=1、TODO=0、products=3、V2会話=0・往復=0の件数・全内容ハッシュが前後一致した。試験サーバーは終了済み、.envのV2有効化フラグはfalseのまま。

証跡：[task-v2-09-summary.json](evidence/task-v2-09-summary.json)、task-v2-09-tests.tap、task-v2-09-browser-observations.json、task-v2-09-browser-db.json、task-v2-09-interrupted-cleanup.json。観測記録とDB清掃記録を区別し、全57件の総合受入合格とは扱わない。

再実行（実AI不要、DB fixtureの確認は隔離DBの明示許可が必要）：

```powershell
node --check public/ai/v2/app.js
npm run build
node --test tests/ai/v2/ui.test.cjs tests/ai/v2/gemini.test.cjs tests/ai/v2/concurrency.test.cjs tests/ai/v2/context.test.cjs tests/ai/v2/initial.test.cjs tests/ai/v2/validation.test.cjs tests/ai/v2/middleware.test.cjs tests/ai/v2/routing.test.cjs tests/ai/v2/conversations.test.cjs tests/ai/task04-call-count.test.cjs tests/ai/task08-boundaries.test.cjs tests/ai/task09-failures.test.cjs tests/ai/task10-history.test.cjs tests/ai/task12-preview-gate.test.cjs
$env:AI_V2_DB_TEST_ENABLED='true'
node scripts/ai/v2/serve-ui-fixture.cjs
# 表示されたURLで操作。別のPowerShellから表示されたcontrolPathへ
# normal / history-failure / list-failure / empty / delay / stop を書いて切替。
# 最後に必ずfinishを書き、cleanup:passとサーバー終了を確認する。
# Set-Content -LiteralPath <表示されたcontrolPath> -Value 'finish' -NoNewline
```

## TASK-V2-10：質問送信UI・失敗時の操作復帰

**2026-12-08完了。TASK-V2-11は未着手。** TASK-V2-09は[be5e90b](https://github.com/hyosetsu/Ai-drive-Project2026/commit/be5e90b)としてorigin/feature/ai-app-v2へpush済み。TASK-V2-10は未コミット。実AI呼出し0回。前節の送信UI未実装は前工程時点の履歴であり、現在は初回・追加の通常送信が可能。

### 変更と検証範囲

未保存ならPOST /conversations、選択済みならPOST /conversations/:id/turnsへpromptだけを送る。前後のECMAScript空白・U+200B除去、1～2,000コードポイント、NUL・孤立サロゲート拒否はサーバーと同じ。送信先ID・本文・要求番号を固定し、送信開始と同時に入力・送信・切替・新規・再取得を無効化する。45秒の待機上限とAbortを適用し、遅延応答・停止・pagehideの古い応答は画面へ反映しない。

正常201は会話／往復の文字列ID・送信先・正規化済み質問・非空回答・日時まで検証する。保存成功後は回答を直ちに表示し、初回IDを選択、入力を消去して一覧・履歴を再取得する。再取得だけの失敗は保存成功を取り消さず、保存済み回答と成功表示を維持する。追加送信は最新履歴の取得成功・processing:falseが必要。

未保存確定は、対応するHTTP・既知エラーコード・requestId・saveState:not_savedが整合する場合だけ。入力を保持して編集・通常送信へ戻す。通信断、HTML／壊れたJSON／不正201、保存状態欠落、未知のエラー、COMMIT不明、排他状態不明は結果不明。生のサーバーエラーは表示しない。結果不明の注意は新規開始・会話切替・再取得だけでは解除しない。発生元が初回なら一覧、追加なら発生元IDの履歴と処理終了を確認し、通常送信前の重複リスクconfirmに了承した場合だけ次の送信を始める。中止時はAPI0回。専用再送・自動再送なし。

### 受入条件の結果

| 条件 | 証拠・結果 |
|---|---|
| AC-V2-17-01 保存結果不明 | 初回と追加で実COMMIT後のレスポンスsocketを遮断。DB保存を維持し、画面には保存済みの可能性を表示。未保存と断定しない |
| AC-V2-17-02 履歴確認 | 初回は一覧再取得で会話80を発見。追加は対象80の最新3往復を確認。確認前は送信不可 |
| AC-V2-17-03 会話再開 | 初回応答を失った保存済み会話80を選択して履歴を表示し、通常の追加送信へ復帰 |
| AC-V2-17-04 再送禁止 | 応答遮断・45秒中断後も自動POSTなし。質問を即時再実行する専用ボタンなし。連打も1 POST・1保存 |
| AC-V2-17-05 重複確認 | 一覧確認・選択・会話切替でも注意を保持。confirm中止後のPOSTは5回のまま増加せず、了承後の通常送信のみ6回目として保存 |
| AC-V2-17-06 追加整合性 | 対象履歴取得失敗・processing:trueでは送信不可。実DBの有効排他fixtureでも禁止を確認。自己fixture解除後に履歴falseを確認し、重複確認を経て201へ復帰 |

以上はTASK-V2-10の該当範囲の合格であり、後続TASK-V2-11の全57件総合試験を代行したものではない。別タブ・再読み込み後の結果不明状態の復元は保証外。停止時は入力・一覧・履歴・送信状態・注意を消去する。

### 模擬・実ブラウザ・実DBの実測

JS構文確認・build成功。新規送信UI35件、既存画面22件と既存回帰288件で計345件合格。正規化・境界、初回／追加201、連打、既知の未保存障害、未知結果、確認中止0 API、発生元の処理状態確認、再取得失敗、pagehide・停止後の遅延201無視を含む。

実ブラウザはChatGPT in-app browser（Windows）から、loopback試験サーバーの製品Router・Model・排他・保存を通し、専用DB ai_v2_developmentへ接続した。生成だけはサーバー側factoryで模擬し、製品にmock切替を公開していない。seed A=77（1往復）・B=78（空）、通常初回79、応答喪失初回80。合計POST10回、生成関数10回、保存8往復。保存失敗注入1回・待機中断1回は追加保存なし。COMMIT後の応答遮断2回の保存行も清掃前に実在を照合した。終了時9往復はseed1＋今回保存8で、自動再送による余分な保存なし。

ダブルクリックでは送信中の入力・送信・新規・全選択ボタンがdisabledとなり、slowモードのPOSTは1件、履歴は2→3往復。未保存確定時は原文の下書き・編集可能状態を保持。保存成功後にGETだけ503を注入しても、保存成功表示・回答を維持した。

45秒のブラウザ試験では、サーバー受信からHTTP接続closeまで45.032秒を観測し、製品画面は結果不明と入力保持へ移行した。サーバー側は60秒期限でREQUEST_TIMEOUTとなり保存なし。AI30秒よりブラウザ45秒の方を先に切らせる分離試験のため、追加ControllerのaiTimeoutMsだけ90秒に注入し、requestTimeoutMs=60秒を維持した。製品AI30／ブラウザ45／サーバー60秒は変更していない。模擬の中断通知は生成開始から59.027秒で記録された。

ブラウザでの履歴再確認が60秒の処理終了後になり、最初のprocessing:true待機は一致せず、正常な履歴falseを確認した。このため、処理中UIの確認は別途B=78へ試験専用の有効なUUID排他を置いて実施した。最新履歴でprocessing:trueを得ると送信ボタン無効、元の注意を保持。自己UUIDを条件にfixture解除後、false取得・重複確認・通常送信が成功。45秒中断直後に先行処理を維持する条件自体はTASK-V2-07の実DB試験でも確認済みであり、この追加fixtureを元の待機処理が継続していた証拠とは扱わない。

試験側の「saveState欠落」fixtureが関数の既定引数でnot_savedを補っていたため1件失敗し、欠落JSONを明示するよう修正して全345件を再実行・合格。製品の分類を緩めてはいない。連打後の短いブラウザ待機も一度タイムアウトしたが、続く画面観測とDB記録で3往復・1 POSTを確認した。

サーバー終了後、所有ID77～80のfixtureだけを削除。前後のV1=1、TODO=0、products=3、V2会話=0・往復=0、全内容ハッシュ一致。V2許可フラグは.envでfalseを維持、デプロイ・Preview有効化なし。実AIのSDK呼出しは本工程0回で、実Gemini接続の確認はTASK-V2-08の証跡を継承する。

証跡：[task-v2-10-summary.json](evidence/task-v2-10-summary.json)、task-v2-10-tests.tap、task-v2-10-browser-observations.json、task-v2-10-browser-db.json、task-v2-10-busy-fixture.json。

再実行：

```powershell
node --check public/ai/v2/app.js
npm run build
node --test tests/ai/v2/ui-submit.test.cjs tests/ai/v2/ui.test.cjs tests/ai/v2/gemini.test.cjs tests/ai/v2/concurrency.test.cjs tests/ai/v2/context.test.cjs tests/ai/v2/initial.test.cjs tests/ai/v2/validation.test.cjs tests/ai/v2/middleware.test.cjs tests/ai/v2/routing.test.cjs tests/ai/v2/conversations.test.cjs tests/ai/task04-call-count.test.cjs tests/ai/task08-boundaries.test.cjs tests/ai/task09-failures.test.cjs tests/ai/task10-history.test.cjs tests/ai/task12-preview-gate.test.cjs
$env:AI_V2_DB_TEST_ENABLED='true'
node scripts/ai/v2/serve-submit-fixture.cjs
# 表示URLで操作。表示されたcontrolPathへ normal / slow / lost / hold /
# save-failure / ai-failure / refresh-failure / stop を書いて障害等を注入。
# 最後は必ずfinishを書き、cleanup:passとサーバー終了を確認する。
```

## TASK-V2-11：単体・API・DB・UI・回帰試験

**2026-12-08、ローカル適用範囲の試験・記録を完了。TASK-V2-12は未着手。** TASK-V2-10は[1cfd469](https://github.com/hyosetsu/Ai-drive-Project2026/commit/1cfd469)としてorigin/feature/ai-app-v2へpush済み。TASK-V2-11は当時未コミット（現在はd575519でpush済み）。全体受入や実環境の確認を完了したという意味ではない。

### 57件の適用・判定

現行正式ID TEST-DRAFT-01～48・A01～A09の57件を維持し、全行に実測の根拠となる名前付きassertionとTAPまたは対象外理由を対応した。[機械可読対応表](evidence/task-v2-11-matrix.json)に各IDの対応REQ・DES・実施工程・assertion名・残範囲を記録する。対応監査は欠番・重複・存在しないassertion・未合格工程を検出して停止する。REQ-V2-01～39とAC-V2-17-01～06の対応を確認した。DES対応は既存DES-V2-51のREQ対応表を継承しており、文書対応の存在だけで試験合格を判定してはいない。

| 判定 | 件数 | 範囲 |
|---|---:|---|
| 合格 | 50 | ローカル・単体模擬・隔離DBの適用範囲。全assertionと再実測の証跡あり |
| 一部合格・実環境未実施 | 4 | 43・44・46・A03。停止条件の模擬とローカル画面は合格。Production／Previewの実配置・到達URLでの停止はTASK-V2-12で未実施 |
| 適用対象外 | 3 | 45（Preview認証正常系）・47（複数実行単位）・A06（Preview有効化・保護変更の順序）。DEC-V2-11でPreview正常系を採用せず、有効化や保護変更を行わないため |

4件の実環境未実施分を合格数50に含めていない。対象外3件も合格にはしていない。ローカル工程の完了条件として全57件の実測・証跡・判定を確定したが、実環境を含む全適用条件の合格・標準課題全体の完了は未判定である。未配置の404等を停止503の合格へ読み替えることもしていない。

### 再実行の結果

新規のrun-task11.cjsでJS構文・ビルド、既存の全単体／模擬HTTP・画面試験、DDL／制約、読取、初回保存、模擬SDK、排他／期限、復旧、実アプリ回帰を実行した。DB工程は共有pool max=2・同じ専用DBでのfixture干渉を避けて直列とする。実AIのフラグをfalse、子プロセスの認証キーを空に固定し、DB接続資格情報以外を必要としない。

| 工程 | Nodeテスト数 | 結果・証跡（evidence配下） |
|---|---:|---|
| 単体・API模擬・UI・既存回帰 | 345 | 全合格、task-v2-11-unit.tap |
| DDL・制約・索引・不正登録拒否 | 28 | 全合格、task-v2-11-schema.tap／schema-02-database.json |
| 会話一覧・履歴・順序・空／障害 | 11 | 全合格、task-v2-11-reads.tap／reads-07-reads-regression.json |
| 初回201・原子性・保存不明・期限 | 9 | 全合格、task-v2-11-initial.tap／initial-07-initial-regression.json |
| 模擬SDK・実DBの入出力上限 | 5 | 全合格、task-v2-11-gemini-mock.tap／gemini-mock-08-db-mock.json |
| 独立接続・排他・失効競合・期限実測 | 18 | 全合格、task-v2-11-concurrency.tap／concurrency-07-concurrency.json |
| 期限後のDB障害と安全復旧 | 1 | 合格、task-v2-11-recovery.tap／recovery-07-recovery.json |
| コンパイル済み実アプリ・実DB・画面経路・V1等 | 16 | 全合格、task-v2-11-full-flow.tap／flow.json |
| 合計 | 433 | fail=0、skipped=0。実DBを伴うものは88件。親テストを含むNode集計 |

今回の製品コード変更はない。full-flow.integration.test.cjsを追加し、VM上の同じ画面JS→実HTTP→コンパイル済みindex.ts／Router→実DB→画面描画を検証した。生成処理だけをサーバー内部で模擬し、実Geminiへは接続していない。通常・異常・停止のV2境界を通した後、V1質問・履歴、TOP、TODO作成／完了変更／一覧／削除、DB接続確認、商品画面を実DBで確認した。V1を停止するとV2許可で有効化されないことも確認した。

不足していたSQL／XSSの経路は、固定のSQL構文・img/script文字列を実POSTし、DBのprompt／response_textの一致とテーブル存続、UIのtextContent平文表示を検証した。3つの同名会話・40コードポイントの絵文字名称・空白集約・名称用の追加生成なし、再読み込み後の追加送信、6往復から最新5往復のcontents全体、予算超過／保存不能回答／AI障害時の入力保持と復帰も確認。公開HTML・JS・CSSのno-store、秘密値非配信、/.env・DBソース・SDKソースの404、固定エラーと生例外ログ0件を確認した。

実ブラウザの表示・応答遮断・重複確認・45秒中断はTASK-V2-09・10の観測記録を継承する。TASK-V2-10のHTML／CSS／JSと現在のファイルのSHA-256一致をaudit-task11.cjsで確認した。今回のVM画面試験を新しい実ブラウザ操作と称してはいない。BFCache採用自体・別タブ復元は既存の保証外のまま。

### 期限とデータ保全

今回の再実測はAI待機30.011秒、HTTPクライアント中断45.015秒、サーバー期限504到着60.601秒（DB後処理込み）。これはNodeのHTTPクライアントによる分離試験であり、製品UIの実ブラウザ45.032秒はTASK-V2-10の証跡。サーバー期限分離時だけ模擬AI上限90秒を注入し、製品30/45/60秒は維持。DB接続待機3.010秒、SQL待機3.085秒、DB期限伝達差81.646msは採用安全余裕250ms以内。60秒は新規AI・保存の開始期限で、応答到着の上限ではない。

元の試験が生成する過去工程名のJSONは、今回専用のtask-v2-11-*.jsonへ複写し、元ファイルを保存時のバイト列へ戻した。run.jsonのhistoricalEvidenceRestored=trueを確認。各DB工程は専用DB ai_v2_development（webapp-classのproductionブランチ内、既存neondbと分離）で所有fixtureのみを清掃。最終的なV1=1、TODO=0、products=3、V2会話=0・往復=0、既存行の内容ハッシュは前後一致した。IDENTITYの消費番号まで元に戻すという意味ではない。実AI生成0回、V2環境フラグfalse、試験サーバー終了、デプロイなし。

### 失敗・中断の扱いと再実行

最初のrunner起動はTypeScript 7のpackage exportsによりbin/tscのrequire.resolveが拒否され、試験前に失敗した。package.jsonで公開されるbinパスから実行するよう修正。task-v2-11-run-launch-failure.jsonを保持した。

その後の直列実行はconcurrency工程の途中でプロセスが終了した。途中の試行は合格にせずtask-v2-11-run-interrupted.jsonへ保存。所有ID106～109のtitleと範囲を照合して削除し、既存行ハッシュ一致を確認した（task-v2-11-interrupted-cleanup.json）。--resumeは同じ基準コミット・合格済みのTAPを検査し、未完了工程だけを再実行する。排他／期限工程は新しいID110～113で全件再実測・合格。fixture IDを先に保存する進捗証跡も追加した。concurrency-progress.jsonは実行開始時の記録で、最終判定には使用しない。

合格済み工程は中断前の実測を継承し、途中工程をpassへ変更する処理は追加していない。今後の再開でも、稼働プロセス・DB状態・所有fixtureを確認してから--resumeを使う。単純に未清掃DBで再開してはいけない。

再実行（リポジトリ直下、専用DB確認後）：

```powershell
$env:AI_V2_DB_TEST_ENABLED='true'
node scripts/ai/v2/run-task11.cjs
if ($LASTEXITCODE -ne 0) { throw '試験不合格・中断を確認してください' }
node scripts/ai/v2/audit-task11.cjs
Remove-Item Env:AI_V2_DB_TEST_ENABLED
```

証跡の起点：[task-v2-11-run.json](evidence/task-v2-11-run.json)、[task-v2-11-matrix.json](evidence/task-v2-11-matrix.json)、[task-v2-11-summary.json](evidence/task-v2-11-summary.json)。対応表の一部合格・未実施・対象外の理由を維持してTASK-V2-12へ進むこと。

## TASK-V2-12：環境別停止・Preview確認

**2026-12-08、ローカル採用範囲と既存Previewの停止確認を完了。** TASK-V2-11は[d575519](https://github.com/hyosetsu/Ai-drive-Project2026/commit/d575519)でcommit・push済み。Preview停止の修正は[038c7bd](https://github.com/hyosetsu/Ai-drive-Project2026/commit/038c7bd)として同じ開発ブランチへpushし、自動Previewで確認した。Productionへの新規配置・mainマージ・V2有効化は実施していない。TASK-V2-13は未着手。

| 確認 | 実測・判定 |
|---|---|
| 開始時の既存Preview | TASK11の配置は認証付きGETで500 FUNCTION_INVOCATION_FAILED。停止合格としない。[修正前記録](evidence/task-v2-12-authenticated-preview.json) |
| 原因と修正 | 共通DB・V1・TODOの起動時読込を、該当リクエスト時へ遅延。DB設定がない状態の起動失敗をローカル再現し、V2停止API・画面が先に動くよう修正。クラウドログの原因断定ではなく、配置設定と再現試験による診断。[修正前失敗](evidence/task-v2-12-bootstrap-before.tap) |
| 停止境界10条件 | Production／Preview両許可true、未設定・空・false・TRUE・1、対象外環境、空VERCEL_ENV、非loopback偽装。各条件で4 API・不正JSON・不正ID・未知APIが503/no-store。DB/SDK読込・本文解析・生成0回。HTML/JS/CSSも200。[環境試験](evidence/task-v2-12-environment.tap) |
| 既存機能回帰 | build・JS構文確認、単体/模擬355件＋隔離DBフロー16件＝371件合格、失敗・skip 0。実AI0回。旧TASK06/11証跡を復元し、過去実測を書き換えない。[実行記録](evidence/task-v2-12-local.json)、[DBフロー](evidence/task-v2-12-flow.json) |
| ローカル実ブラウザ | DB/キーなし・Preview模擬・両許可trueで停止文言、空一覧、入力・ボタン無効。サーバー終了0、DB/SDK読込・解析・生成0回。[画面確認記録](evidence/task-v2-12-browser-local.json) |
| 修正後Preview | deployment dpl_7CHq8WCkPLGLEVZgXX628BF4GEnF／038c7bd。固定URLとブランチURLの認証付き一覧GETが503 DEMO_DISABLED/no-store、画面200。固定URLの不正ID・未知API GETも503、JS200。[配置実測](evidence/task-v2-12-deployed.json) |
| Preview保護 | 2 URL×5要求＝10件合格。未認証GETは302でVercel認証へ、POSTは401。アプリ到達後POSTの直接実測とは区別。[保護実測](evidence/task-v2-12-protection-after.json) |
| キャッシュ差 | ローカルは画面・静的もno-store。Vercelの画面・JSはpublic,max-age=0,must-revalidateへ変更される。APIはno-storeを維持。クラウド画面もno-storeだったとは記録しない |
| Production | main/V1基準68593ceの配置を維持。公開URLのV2画面404、保護URLは認証転送。V2未配置のため実環境の503・停止画面は未検証。TASK12操作5に従い将来の許可済み公開工程で確認する。404を停止合格へ読み替えない |
| 採用環境・期限・費用 | DEC-V2-11のローカル単一プロセスを維持。TASK07の30/45/60秒、TASK08の入力8192/出力1024トークン・contents 32KiBを継承。追加実AI0回。Vercel契約・実AI費用・期限・複数実行単位の正常系は未確認のためPreview正常系を採用しない。ビルド/HTTP自体の利用費が0とは保証しない |
| 設定・資格情報 | AI_V2_*のクラウド設定なし、ローカル.envの許可falseを維持。V1設定・本番DB・保護設定を変更しない。認証付きGETにはVercelコネクターが生成/再利用する23時間の一時共有資格情報を使用し、値は記録しない |

再現：`node scripts/ai/v2/run-task12-local.cjs`（隔離DB用.envが必要）、`node --use-system-ca scripts/ai/v2/check-task12-protection.cjs`。後者は記録した固定PreviewとブランチURLの未認証境界を調べる。初回はNodeの証明書検証で中断したためWindows証明書ストアを使用し、TLS検証は無効化していない。POST保護の期待値を実際の401へ修正後、全10件合格。

TASK12時点では認証後Preview POSTとクラウドAI／DB呼出回数が未計測で、ProductionもV2未配置だった。ローカルの0回と旧配置の未認証POST 401を観測し、正式ID43・44・46・A03は当時一部合格とした。45・47・A06のPreview正常系はDEC-V2-11に従い現行範囲では対象外。後続の停止実測と現行判定は末尾の「2026-12-09 追加実測・受入判断」を参照。

## 現行V2試験の記録表

試験仕様は2026-12-07正式採用済み。実測は各工程の該当部分のみ記録する。全57件の操作・期待結果・REQはtasks.md §4.1、DES・網羅性はdesign.md DES-V2-48～51を参照する。後続工程で各行の実測・判定・証跡を追記する。TEST-DRAFT-48のV1基準は今回の部分結果を参照するが、V2追加後の回帰合格とは扱わない。


| 試験ID | 予定環境 | 対応REQ | 操作 | 期待結果 | 実測・証跡 | 判定 |
|---|---|---|---|---|---|---|
| TEST-DRAFT-01 | L/U | 01 | V2画面表示 | 必要要素・注意事項表示 | [TASK-V2-11対応表](evidence/task-v2-11-matrix.json) unit・full-flow | 合格（ローカル適用範囲） |
| TEST-DRAFT-02 | L/U | 02、21、22 | 新規開始・放棄確認／中止・未保存再読み込み | DB登録なし、中止時入力保持 | [TASK-V2-11対応表](evidence/task-v2-11-matrix.json) unit・full-flow | 合格（ローカル適用範囲） |
| TEST-DRAFT-03 | L/U | 03、22、31 | 同名3件以上・名称40コードポイント境界・空白／絵文字 | ID識別・未保存除外・名称生成の追加AI0回 | [TASK-V2-11対応表](evidence/task-v2-11-matrix.json) full-flow・reads | 合格（ローカル適用範囲） |
| TEST-DRAFT-04 | L/U | 04、09 | A・B切替 | 選択会話の履歴のみ | [TASK-V2-11対応表](evidence/task-v2-11-matrix.json) unit | 合格（ローカル適用範囲） |
| TEST-DRAFT-05 | L/U | 05 | 再読み込み後の再開 | 一覧から選択・追加質問可能 | [TASK-V2-11対応表](evidence/task-v2-11-matrix.json) full-flow | 合格（ローカル適用範囲） |
| TEST-DRAFT-06 | L/U | 06、25、28 | 21往復以上 | API降順・画面古い順 | [TASK-V2-11対応表](evidence/task-v2-11-matrix.json) reads・unit | 合格（ローカル適用範囲） |
| TEST-DRAFT-07 | L/U | 03、15 | 一覧0件 | 200・空配列 | [TASK-V2-11対応表](evidence/task-v2-11-matrix.json) reads・unit | 合格（ローカル適用範囲） |
| TEST-DRAFT-08 | L/U | 07、10、22、23 | 初回質問 | 会話1・往復1・201 | [TASK-V2-11対応表](evidence/task-v2-11-matrix.json) full-flow・initial | 合格（ローカル適用範囲） |
| TEST-DRAFT-09 | L/U | 07、10、23 | A初回後に同じIDへ追加POST、DB行数と模擬contentsを確認 | 同じ会話に往復1・201 | [TASK-V2-11対応表](evidence/task-v2-11-matrix.json) full-flow・unit | 合格（ローカル適用範囲） |
| TEST-DRAFT-10 | L/U | 08、26 | 0/1/5/6往復をfixtureで用意し追加質問のcontentsを比較 | 文脈0・1・5・5往復 | [TASK-V2-11対応表](evidence/task-v2-11-matrix.json) unit | 合格（ローカル適用範囲） |
| TEST-DRAFT-11 | L/U | 08、26 | Aの2回目は[user,model,user]、B初回は[user]を捕捉 | user/model交互・最後user | [TASK-V2-11対応表](evidence/task-v2-11-matrix.json) unit | 合格（ローカル適用範囲） |
| TEST-DRAFT-12 | L/U | 09、27 | A/B/V1に固有の文字列を置き、模擬contents・DB保存先・画面を比較 | 文脈・保存先混入なし | [TASK-V2-11対応表](evidence/task-v2-11-matrix.json) reads・full-flow・unit | 合格（ローカル適用範囲） |
| TEST-DRAFT-13 | L/U | 10 | 保存前の応答 | COMMIT前201なし | [TASK-V2-11対応表](evidence/task-v2-11-matrix.json) unit | 合格（ローカル適用範囲） |
| TEST-DRAFT-14 | L/U | 12 | 未指定・null・型不正 | 400・AI/保存0回 | [TASK-V2-11対応表](evidence/task-v2-11-matrix.json) unit | 合格（ローカル適用範囲） |
| TEST-DRAFT-15 | L/U | 12 | 空・空白・U+200Bのみ | 400 | [TASK-V2-11対応表](evidence/task-v2-11-matrix.json) unit | 合格（ローカル適用範囲） |
| TEST-DRAFT-16 | L/U | 12 | 1・2000・2001文字 | 許可・許可・拒否 | [TASK-V2-11対応表](evidence/task-v2-11-matrix.json) unit | 合格（ローカル適用範囲） |
| TEST-DRAFT-17 | L/U | 12 | Unicode境界・内部空白 | コードポイント判定 | [TASK-V2-11対応表](evidence/task-v2-11-matrix.json) unit | 合格（ローカル適用範囲） |
| TEST-DRAFT-18 | L/U | 14 | GET/POSTのIDに0、-1、001、1e3、上限超過を指定 | 400・AI/保存0回 | [TASK-V2-11対応表](evidence/task-v2-11-matrix.json) unit | 合格（ローカル適用範囲） |
| TEST-DRAFT-19 | L/U | 14、24 | GET/POSTに形式正常かつDBに存在しないIDを指定 | 404・AI/保存0回 | [TASK-V2-11対応表](evidence/task-v2-11-matrix.json) reads・concurrency | 合格（ローカル適用範囲） |
| TEST-DRAFT-20 | L/U | 29 | JSON境界 | 16384許可・16385拒否 | [TASK-V2-11対応表](evidence/task-v2-11-matrix.json) unit | 合格（ローカル適用範囲） |
| TEST-DRAFT-21 | L/U | 29、34 | 不正JSON・通信形式 | 所定4xx | [TASK-V2-11対応表](evidence/task-v2-11-matrix.json) unit | 合格（ローカル適用範囲） |
| TEST-DRAFT-22 | L/U | 13、15 | 一覧DB障害 | 503・空状態と区別 | [TASK-V2-11対応表](evidence/task-v2-11-matrix.json) reads・full-flow | 合格（ローカル適用範囲） |
| TEST-DRAFT-23 | L/U | 13、15 | 履歴取得障害 | 503・失敗表示 | [TASK-V2-11対応表](evidence/task-v2-11-matrix.json) reads・unit | 合格（ローカル適用範囲） |
| TEST-DRAFT-24 | L/U | 13、26 | 文脈取得失敗 | Gemini0回 | [TASK-V2-11対応表](evidence/task-v2-11-matrix.json) unit・concurrency | 合格（ローカル適用範囲） |
| TEST-DRAFT-25 | L/U | 13、16、18 | 模擬AI例外と空白回答を別々に注入 | 保存・再試行なし | [TASK-V2-11対応表](evidence/task-v2-11-matrix.json) initial・unit | 合格（ローカル適用範囲） |
| TEST-DRAFT-26 | L/U | 16、22 | 初回の会話INSERT成功後、往復INSERTを失敗させROLLBACK確認 | 部分保存なし | [TASK-V2-11対応表](evidence/task-v2-11-matrix.json) initial | 合格（ローカル適用範囲） |
| TEST-DRAFT-27 | L/U | 16、23 | 追加往復INSERT失敗を注入し前後の履歴を比較 | 既存履歴維持 | [TASK-V2-11対応表](evidence/task-v2-11-matrix.json) concurrency | 合格（ローカル適用範囲） |
| TEST-DRAFT-28 | L/U | 17、23 | COMMIT成功後にHTTP応答を遮断しDB保存とUI結果不明を確認 | 保存維持・結果不明 | [TASK-V2-11対応表](evidence/task-v2-11-matrix.json) initial・concurrency・unit | 合格（ローカル適用範囲） |
| TEST-DRAFT-29 | L/U | 17、21 | 初回結果不明 | 一覧確認・再開可能 | [TASK-V2-11対応表](evidence/task-v2-11-matrix.json) unit | 合格（ローカル適用範囲） |
| TEST-DRAFT-30 | L/U | 17、21 | 追加結果不明 | 履歴・重複確認後通常送信 | [TASK-V2-11対応表](evidence/task-v2-11-matrix.json) unit | 合格（ローカル適用範囲） |
| TEST-DRAFT-31 | L/U | 17、18 | 確認中止・再送制御 | API0回・自動再送なし | [TASK-V2-11対応表](evidence/task-v2-11-matrix.json) unit | 合格（ローカル適用範囲） |
| TEST-DRAFT-32 | L/U | 11 | 送信連打 | 質問API1回 | [TASK-V2-11対応表](evidence/task-v2-11-matrix.json) unit | 合格（ローカル適用範囲） |
| TEST-DRAFT-33 | L/U | 19、32 | 送信中切替・遅延応答 | 切替不可・混入なし | [TASK-V2-11対応表](evidence/task-v2-11-matrix.json) unit | 合格（ローカル適用範囲） |
| TEST-DRAFT-34 | L/U | 20 | 模擬AIを待機させ同じIDへ並行POST | 1件のみAI処理へ | [TASK-V2-11対応表](evidence/task-v2-11-matrix.json) concurrency | 合格（ローカル適用範囲） |
| TEST-DRAFT-35 | L/U | 09、20 | 別会話同時送信 | 独立処理 | [TASK-V2-11対応表](evidence/task-v2-11-matrix.json) concurrency | 合格（ローカル適用範囲） |
| TEST-DRAFT-36 | L/U | 20 | 正常・失敗後排他解除 | 安全に追加質問可能 | [TASK-V2-11対応表](evidence/task-v2-11-matrix.json) concurrency | 合格（ローカル適用範囲） |
| TEST-DRAFT-37 | L/U | 20、33 | 期限切れ旧トークンを保持した処理を新取得後に復帰させる | 安全失効・旧処理保存禁止 | [TASK-V2-11対応表](evidence/task-v2-11-matrix.json) concurrency | 合格（ローカル適用範囲） |
| TEST-DRAFT-38 | L/U | 20、33 | 独立接続で保存トランザクションと失効取得を競合させる | 二重所有・不正解除なし | [TASK-V2-11対応表](evidence/task-v2-11-matrix.json) concurrency | 合格（ローカル適用範囲） |
| TEST-DRAFT-39 | L/U | 17、18、33 | AI・ブラウザ・サーバー期限を個別に遅延注入して検証 | 所定期限・自動再送なし | [TASK-V2-11対応表](evidence/task-v2-11-matrix.json) concurrency・unit | 合格（ローカル適用範囲） |
| TEST-DRAFT-40 | L/U | 24、25、28 | FK・同時刻順序・保存件数 | 孤立なし・安定・削除なし | [TASK-V2-11対応表](evidence/task-v2-11-matrix.json) schema・reads・full-flow | 合格（ローカル適用範囲） |
| TEST-DRAFT-41 | L/U | 30 | SQLインジェクション・XSS | 不正操作・実行なし | [TASK-V2-11対応表](evidence/task-v2-11-matrix.json) full-flow | 合格（ローカル適用範囲） |
| TEST-DRAFT-42 | L/U | 31、32 | 秘密値・配信・ログ・保存領域、復元と停止後取得 | 露出・古い応答混入なし・no-store・停止時消去 | [TASK-V2-11対応表](evidence/task-v2-11-matrix.json) full-flow・unit | 合格（ローカル適用範囲） |
| TEST-DRAFT-43 | E | 35、38 | Production条件・許可trueで全4 APIと未定義APIを確認 | 全API503・AI/DB0回 | [TASK11](evidence/task-v2-11-matrix.json)・[TASK13計測](evidence/task-v2-13-cloud-measurement.json)・[環境](evidence/task-v2-12-environment.tap)・[追加実測](evidence/task-v2-13-cloud-followup.json) | 停止応答は合格。クラウドAI／V2 DB各0回の実測待ち |
| TEST-DRAFT-44 | E | 36、38 | 未設定/空/false/対象外、初期画面と停止後画面を確認 | 全API503・停止画面 | [TASK11](evidence/task-v2-11-matrix.json)・[TASK13計測](evidence/task-v2-13-cloud-measurement.json)・[環境](evidence/task-v2-12-environment.tap)・[追加実測](evidence/task-v2-13-cloud-followup.json) | 停止応答・画面は追加実測で確認済み |
| TEST-DRAFT-45 | P（正常系は採用時）/E（停止） | 37 | Preview認証保護 | 未認証拒否・許可利用者のみ | [TASK-V2-11対応表](evidence/task-v2-11-matrix.json)・[停止時の未認証保護実測](evidence/task-v2-12-protection-after.json)・[追加実測](evidence/task-v2-13-cloud-followup.json) | 正常系は対象外。停止時の未認証拒否と認証後POSTの応答は確認済み |
| TEST-DRAFT-46 | E | 38 | 停止条件で不正JSON・不正ID・未知ルートを送る | 本文解析前503 | [TASK11](evidence/task-v2-11-matrix.json)・[TASK13計測](evidence/task-v2-13-cloud-measurement.json)・[環境](evidence/task-v2-12-environment.tap)・[追加実測](evidence/task-v2-13-cloud-followup.json) | 不正JSON・不正ID・未知APIの503を追加実測で確認済み |
| TEST-DRAFT-47 | P（採用時） | 20、33、37 | 複数実行単位の排他 | 同時実行防止・安全復旧 | [TASK-V2-11対応表](evidence/task-v2-11-matrix.json) DEC-V2-11 | 適用対象外（未実施・有効化なし） |
| TEST-DRAFT-48 | L/U | 27、34、39 | V2正常/異常/停止後にV1質問・履歴、TOP、TODO CRUD、DB確認、サンプルを再試験 | V1・TOP・TODO等維持 | [TASK-V2-11対応表](evidence/task-v2-11-matrix.json) full-flow | 合格（ローカル適用範囲） |
| TEST-DRAFT-A01 | L/U | 08、20、26 | 先行処理COMMIT後に追加質問 | 直前の保存済み往復がcontentsに含まれる | [TASK-V2-11対応表](evidence/task-v2-11-matrix.json) concurrency | 合格（ローカル適用範囲） |
| TEST-DRAFT-A02 | L/U | 17、19、20、33 | ブラウザ待機終了後も先行処理を継続 | 同一会話の後続POSTは409、AI追加0回 | [TASK-V2-11対応表](evidence/task-v2-11-matrix.json) concurrency | 合格（ローカル適用範囲） |
| TEST-DRAFT-A03 | E/P（有効化は採用時） | 36、37、38 | 未保護・保護未確認Preview | 有効化不可、アプリ到達時503、AI/DB0回 | [TASK11](evidence/task-v2-11-matrix.json)・[TASK13計測](evidence/task-v2-13-cloud-measurement.json)・[環境](evidence/task-v2-12-environment.tap)・[追加実測](evidence/task-v2-13-cloud-followup.json) | アプリ到達時の停止応答は確認済み。クラウドAI／V2 DB各0回の実測待ち |
| TEST-DRAFT-A04 | L/U | 13、16、21 | 入力不正・AI障害・保存失敗確定後に修正送信 | 入力保持・修正後に通常送信可能 | [TASK-V2-11対応表](evidence/task-v2-11-matrix.json) unit・full-flow | 合格（ローカル適用範囲） |
| TEST-DRAFT-A05 | L/U | 16、22、33 | 初回質問の期限前後を個別検証 | 期限後の新規保存開始なし、期限内開始の保存完了は許容 | [TASK-V2-11対応表](evidence/task-v2-11-matrix.json) initial・unit | 合格（ローカル適用範囲） |
| TEST-DRAFT-A06 | E/P（有効化は採用時） | 35～38 | Preview保護確認→許可、停止反映→保護変更 | 順序違反では有効化・保護解除を行わない | [TASK-V2-11対応表](evidence/task-v2-11-matrix.json) DEC-V2-11 | 適用対象外（未実施・有効化なし） |
| TEST-DRAFT-A07 | L/U | 13、17、20、33 | 期限後の復旧確認中にDB障害 | 後続503、AI0回、保存成否断定なし。復旧後再確認 | [TASK-V2-11対応表](evidence/task-v2-11-matrix.json) recovery | 合格（ローカル適用範囲） |
| TEST-DRAFT-A08 | L/U | 12、13、16、30 | NUL・孤立サロゲート・正常ペア、保存不能AI回答 | 不正質問400・AI/DB0回、正常ペア受理、不正回答は保存なし | [TASK-V2-11対応表](evidence/task-v2-11-matrix.json) unit | 合格（ローカル適用範囲） |
| TEST-DRAFT-A09 | L/U | 08、13、26、31、33 | 文脈・出力予算境界（設定確定後） | 入力超過422 CONTEXT_LIMIT_EXCEEDED・AI生成0回、出力途中終了503 AI_OUTPUT_LIMIT、いずれも往復保存なし・入力保持・新規会話案内・履歴切捨てなし | [TASK-V2-11対応表](evidence/task-v2-11-matrix.json) gemini-mock・full-flow | 合格（ローカル適用範囲） |

## TASK-V2-13：記録・レビュー・提出

2026-12-08の初回自己レビュー（`a8f6735`）では、要件13章の全20項目を[提出・レビュー資料](05_submission.md)に照合し、build・JS構文・差分・秘密値検査を実施した。この時点のTASK11 433件とTASK12 371件はそれぞれ当時の実測。以降のPRレビューを受けた2件の修正とその検証は次節に記録する。

初回レビュー時点の判定は保留で、正式57件の内訳は合格50・一部合格4・対象外3だった。追加実測で確認済みとなった停止応答・画面・利用範囲と、現在の最終受入の残件は末尾に記録する。

提出先：[日本語ドラフトPR #9](https://github.com/hyosetsu/Ai-drive-Project2026/pull/9)。作成時draft=true／open／merged=falseを確認。提出資料は855058eと後続のPRリンク記録コミットに保存。

### PRレビュー修正後の再検証

2026-12-09（JST）。PR head・ローカルHEADはともに `b4853019e4f60b5bd2d7285b341fe3b1378f9350`。レビュー記載の `124b9cb` はローカルでは解決できなかった。依存関係が揃ったWindows、一時チェックアウト、Node.js 24.23.0、npm 11.14.1で再実行した。[検証記録JSON](evidence/task-v2-13-review.json)

| 実行コマンド | 結果 |
|---|---|
| `npm run build` / `node --check public/ai/v2/app.js` | ともに成功 |
| `npm run dev` / `npm start` | 新規プロセスでそれぞれ起動成功。許可フラグは一時.envだけに設定。V2画面は200、初回一覧GETは停止ゲートを通過し、DB未設定のため503 `CONVERSATIONS_UNAVAILABLE` |
| `node --test tests/ai/v2/environment-stop.test.cjs` | 11件合格、失敗0・スキップ0。起動時に.envだけから許可を読み込んだ新規プロセスの最初のV2要求は400 `INVALID_CONVERSATION_ID`。DB・SDK読込、本文解析、AI生成0回 |
| `node --test tests/ai/v2/ui.test.cjs tests/ai/v2/ui-submit.test.cjs` | 59件合格、失敗0・スキップ0。失敗中に送信できず、復旧後は元の会話へ追加POST。元の会話が一覧から消えた場合も新規POSTなし |
| `node scripts/ai/v2/run-task11.cjs` | 446件合格、失敗0・スキップ0。単体・模擬358件、隔離DB88件（スキーマ28、読取11、初回9、Gemini模擬5、排他18、復旧1、全体フロー16）。実AI呼出0回 |
| `git diff --check HEAD^ HEAD` / `git diff --check origin/main...HEAD` | 修正コミット単体は成功。PR全差分は過去の証跡TAP 2ファイルの末尾空白4箇所で失敗。証跡原本を保持 |

環境11件・UI59件は446件に含まれる。回帰ランナーは専用DB名と隔離設定を照合したうえで、そのプロセスだけでDB試験を許可し、Windows証明書ストアを使用した。既存の証跡を保持した。TASK11の433件とTASK12の371件は修正前の履歴。

GitHub Actionsは対象SHAの `pull_request` / `push` で実行を確認できず、ワークフロー実行URLはなし。同じSHAでVercelのステータスは成功。[PRのチェック](https://github.com/hyosetsu/Ai-drive-Project2026/pull/9/checks)・[Vercelのビルド・配置](https://vercel.com/hyosetsus-projects/ai-drive-project2026/ZLUf84g6KMZP1fkfVzB3oh4rGeMZ)

### 追加実測前の判定（履歴）

- **Production。** 当時の配置 `68593ce` では公開V2画面が404で、停止試験を実施できなかった。
- **Preview。** 固定配置 `b485301` で認証付きGET 4件の停止応答と画面HTML 200を確認した。この段階ではコネクター経由のGETのみで、認証後POSTとブラウザの停止表示は未実施だった。
- **クラウドAI／DB・採用範囲。** クラウド側の直接計測は未取得で、既存ローカル範囲の受入判断も当時は保留だった。

### 適用条件

Preview正常系・複数実行単位は現行範囲では対象外。旧試験原本は未照合だが、2026-12-07に現行57件を正式採用し、39 REQ・6 ACとの対応を確認した。原本未照合だけではマージを保留せず、入手後に対応を追記する。[提出・レビュー資料](05_submission.md)


## 2026-12-09 追加実測・受入判断

通常のCodexタスクとして固定Preview（b485301、dpl_ZLUf84g6KMZP1fkfVzB3oh4rGeMZ）を認証付きで確認した。実測区間は2026-12-09 01:21:20～01:21:25 JST。API GET 4件と、両POSTの正常本文・不正JSONの4件は全8件503／DEMO_DISABLED／no-store。POSTはsaveState=not_saved。認証済みブラウザで「現在AI機能は利用できません。」と質問入力・送信等の無効状態を確認した。HTML・JSは200だがCache-Controlはpublic, max-age=0, must-revalidateだった。APIのno-storeと区別する。

同一区間のVercel実行ログでは起動メッセージ3件を観測した。クラウド側のAI生成・V2 DB処理の回数は未計測。Preview計測時点の旧Production配置 `68593ce` では `/ai/v2/` が404だった。

要件12.1の開発者による方針管理とDEC-V2-01／11／12に基づき、ローカル単一プロセス・共有会話・授業用架空データの既存利用範囲を技術的に受入可能と判断した。根拠は記録済みの回帰446件と保証範囲の開示。利用者別分離、長期大規模運用、再読み込み後の保存結果不明状態復元は保証範囲外。一般公開・利用者別分離を採用する場合は要件見直しが必要。クラウド停止の残件があるため全体の最終受入は保留。

証跡は[evidence/task-v2-13-cloud-followup.json](evidence/task-v2-13-cloud-followup.json)。

### 許可後のProduction停止実測

利用者が本番配置・停止試験を明示許可したため、c074966をProductionへ配置した。配置IDはdpl_HiaDxf3XBxF3XkaW91T2zhJWqp9p、固定URLはhttps://ai-drive-project2026-n4ey2sik5-hyosetsus-projects.vercel.app。Vercel READYとGit SHA一致を確認。公開ドメインhttps://ai-drive-project2026-nine.vercel.appで2026-12-09 01:24:01～01:24:05 JSTにAPI停止8件すべて503／DEMO_DISABLED／no-store、両POSTはnot_savedを確認した。ブラウザで停止表示・質問入力と送信の無効状態を確認した。固定配置URLの保護境界401は別途観測し、アプリ停止合格の根拠にはしていない。旧配置dpl_Cdhe58yk9KUMzo3snH9qRiGeEmAVを復旧参照先として記録する。

この追加実測時のローカル再実行ではbuild、環境試験11件、UI試験59件が合格した。回帰446件は `b485301` を対象とした先行実測。

**現行判定。** 認証済みPreviewとProduction公開ドメインは各8件のAPI停止とブラウザの停止表示に合格。既存のローカル単一プロセス・共有会話・授業用架空データの範囲は技術的に受入済み。最終受入は両環境でのAI生成・V2 DB処理各0回の直接計測待ち。[計測と証跡の判定条件](05_submission.md#クラウド呼出0回の判定条件)

提出記録の更新時に `fcdae2c` を基準として `npm run build` と `node --test tests/ai/v2/environment-stop.test.cjs tests/ai/v2/ui.test.cjs tests/ai/v2/ui-submit.test.cjs` を実行。ビルド成功、環境11件・UI59件の計70件合格、失敗・スキップ0。クラウド追加実測時の各配置SHAと、先行の回帰446件の対象SHAは上記のとおり。

## 2026-12-09 永続計測・最終受入

計測版7a9c3f7でPreview・Production各8要求、各16永続受領を全件照合。AI入口/countTokens/generateContent/DB取得/SQL試行が全て各0回。要求欠落・未終了・重複・連番不一致なし。正例では期待件数3/3/2/2/2を検出し、収集障害を0回に誤認しないことも確認。計測実装自己レビュー済み、最新回帰452件＋追加HTTP1件合格、build/JS構文合格、実AI生成0回。旧証跡は復元して保持。

[正例](evidence/task-v2-13-audit-positive.json)、[クラウド各0回](evidence/task-v2-13-cloud-measurement.json)、[全回帰](evidence/task-v2-13-measured-regression-run.json)、[HTTP試験](evidence/task-v2-13-audit-http.tap)。実測区間・配置URL/SHA・要求一覧・boot/event ID・受領時刻はJSON参照。計測SQLはV2処理には含めず、別DB・別writerで永続化する。

現行判定：正式57件の合格54、対象外3（45/47/A06）。ローカル単一プロセスの採用範囲で要件13章を充足し、TASK13完了。共有方式と保証対象外は05_submission.mdに維持する。GitHub CI/Vercel合格を確認し、全未解決スレッドへ根拠を返信、ドラフト解除。マージはしない。
