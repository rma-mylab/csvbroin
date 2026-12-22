# ChatGPT 開発環境リファレンス

- 調査日：2026-12-17（JST）
- 対象：rma-mylab/csvbroin、既定ブランチ main、調査開始時HEAD `730360c26804cb7425835f8d73fc6ca559eaa67f`
- 共通マニュアル：[only-CGPT-manual](https://github.com/rma-mylab/only-CGPT-manual/tree/c882a78f08cadc51e0738b5da6c42a29cded403b)（参照時点 `c882a78f08cadc51e0738b5da6c42a29cded403b`）
- 参照資料：README、AGENTS、[環境調査](https://github.com/rma-mylab/only-CGPT-manual/blob/c882a78f08cadc51e0738b5da6c42a29cded403b/docs/environment-discovery.md)、[開発ガイド](https://github.com/rma-mylab/only-CGPT-manual/blob/c882a78f08cadc51e0738b5da6c42a29cded403b/docs/development-guide.md)、[セキュリティ](https://github.com/rma-mylab/only-CGPT-manual/blob/c882a78f08cadc51e0738b5da6c42a29cded403b/docs/security-guide.md)、[Actions](https://github.com/rma-mylab/only-CGPT-manual/blob/c882a78f08cadc51e0738b5da6c42a29cded403b/docs/github-actions.md)、個別リファレンスひな型。
- 対象アプリ： [#1](https://github.com/rma-mylab/csvbroin/issues/1) に定めるサイドパネル型の閉域対応Chrome拡張。Excel/CSV転記、画面上の要素指定、自動入力、操作手順、実行管理。Chrome拡張のインストールは管理者が可能と確認済み（実機試験とは別）。

## 採用する開発方法
ChatGPTを開発主体とし、GitHubプラグインでIssue、ブランチ、PRを管理する。**継続的なブラウザ・Chrome拡張機能の検証はGitHub Actionsを主経路とする。** ChatGPT内の一時実行環境はコード作成、設計・レビュー、可能な単体試験・ファイル生成に利用する。Actionsはブラウザ試験に加え、必要な依存取得・ビルド・配布物生成にも利用する。双方で代替できない実機固有の確認のみ、理由・範囲・合格条件を添えてローカルCodex/管理者等へ切り分ける。

ChatGPTのスレッドを変えた後もインストール状態が残る保証はない。また、GitHub Actionsの標準ホストランナーも一時環境で、ブラウザ本体が次のrunへ永続化するわけではない。環境構築手順（workflow）、依存バージョン・lockfile、試験コードをGitHubで管理することで、どのセッション・開発担当からでも同一の手順を再現する。個々のセッションでのChromiumの修復や導入は開発課題とせず、必要な検証が可能な主経路を優先する。

製品の実行環境は閉域であり、開発時にインターネットを利用して依存を取得することと混同しない。製品にテスト用ブラウザ・開発依存を同梱しない。

## 現セッションの環境確認

| 項目 | 状態 | 確認方法・結果 |
| --- | --- | --- |
| ChatGPT / GitHubプラグイン | 利用可能 | 共通マニュアルのファイルと両repoのmain HEAD、対象repoのIssue・公開設定・権限を取得。Issue #9作成、作業ブランチ作成に成功 |
| コード実行・Node.js・npm・Git | 利用可能 | コマンド実行。node v24.24.0、npm 11.21.3、git 2.56.1。バージョンは現セッションの観測値であり製品の指定版ではない |
| ChatGPT内のChromium / Playwright | 起動不可（調査時点の経路） | Debian 13/x86_64。Playwright 1.62.1は存在するが、Chromium起動スクリプトの参照先 `/opt/codex/browsers/chromium` とPlaywrightのブラウザキャッシュに実体がなく、両経路の起動に失敗。GitHub Actions上の環境ではない。インストーラーのdry-runで配布CDN等を確認したが、当時の外部通信許可範囲外につき実ダウンロードは未実施。修復を前提としない |
| ネットワーク／Git・npm依存取得 | 条件付き | ChatGPT内の直接Git/npm通信は未検証。Actionsでは #11 の最終runで npm ci とPlaywrightのOS依存・Chromium取得に成功 |
| Actions・runner・CI | 利用可能（先行検証） | #11 / PR #12 にて [run 49943844626](https://github.com/rma-mylab/csvbroin/actions/runs/49943844626)、attempt 1、対象HEAD `9c87452e1fbde99098ee0b8107959a622488dcf6`、最終conclusion success。GitHubプラグインでrun/job/logを取得。Ubuntu 26.04.1 LTS、Node v24.22.3、npm 11.19.1、Playwright 1.62.1、Chromium 151.0.7922.34。PRは承認待ちでmain未反映 |
| 実ブラウザ・Chrome拡張・日本語画面 | 条件付き | Actionsで同梱Chromiumの永続コンテキスト起動、架空ローカルHTMLのDOM取得・日本語入力・クリック・結果照合に成功。Manifest V3拡張読み込み、sidePanel、要素選択・実画面/日本語フォント・閉域実機は未検証、#3で確認 |
| artifact取得・ZIP・実際の閉域動作 | 未検証 | 初回の必要な実装/配布で確認する。利用環境のインストール可否は管理者確認済み。Chrome版・運用ポリシーの詳細と閉域実動作は別確認 |
| 公開範囲・費用 | 条件付き | 公開・MIT repoと書き込み権限をAPIで確認。Actions実行時の条件・費用等は必要な場合のみ確認し、無断で有料サービスや権限拡大を導入しない |

## 初期セキュリティ方針・検証範囲

前提：Manifest V3の拡張機能、サイドパネルと対象ページのDOM操作、CSV/TSV・JSON・Excel貼り付け、公開ソース、業務上の個人情報・機密データを扱う可能性。外部AI/API/CDN・サーバー・解析通信不要。対象業務サイトとの既存の通信は必要範囲のみ。詳細は設計時に確定し、新リスクが生じた場合だけ範囲を更新する。

| 主なリスク | 対策・重点確認 |
| --- | --- |
| 不正なCSV/TSV/JSON・DOM由来の値 | 文字列扱い・入力サイズ/構造/許可操作の検証、HTML実行/XSS・任意JSを防ぐ。JSON読込だけで実行しない。 不正形式・引用符・改行・数式注入・先頭ゼロ等を代表ケースで確認。無断のデータ変換をしない |
| 過剰権限・誤った対象ページや要素の操作 | 最小権限、明示的な対象サイト/タブ・フレーム・画面確認、選択時クリック抑止、一意な識別と値反映確認。不一致や権限不足で停止。メッセージ送受信元・内容を検証する |
| 誤登録・重複・結果不明 | 単行半自動から開始し、連続登録には確認・停止・成功条件・結果不明の手動確認を用意。登録クリックだけで成功判定せず無条件再送しない（#6、#7） |
| 機密データの保存・外部送信・公開混入 | 既定で必要最小限の一時保持、削除・保存範囲を明示。設定・ログに認証情報・不要なデータを含めない。コード/PR/CI/スクリーンショット/成果物は架空データ。非対象の外部通信なしを確認 |
| 外部依存・配布・Actions | 依存は最小化、採用版・lockfile・ライセンス原文・既知脆弱性を必要時確認し同梱。Actionの信頼性・固定SHA・権限を確認。開発依存が配布物に入らないこと、ZIPの内容、対象HEAD/証跡の一致を確認 |

通常の設計、コードレビューと関連する異常系試験に組み込む。共通セキュリティガイドの関連OWASP ASVS/Top 10/CWE、Secure Code Review等を必要時参照。SCA・Secret Scanning等もリスク/依存に応じ採用判断する。現時点でコンテナ・クラウド・DB・生成AI機能は対象外。専用の全項目監査、固定セキュリティ帳票、定期全面検査、規格準拠宣言は不要。重大な結果・未確認事項はPR/Issueに残し管理者と判断する。

## 開発・確認・承認

- Issueの仕様/完了条件 → リスクと確認範囲 → Issue番号付きブランチ → 実装/重点試験 → 関連PR → 管理者による最終HEADの承認 → マージ → 必要時に別途正式公開承認。main直接変更はしない。
- 変更行数ではなく利用者/データ/安全性への影響で、着手時にリスクを分類しIssue/PRに簡潔に残す。複合変更は高い方を基準にする。
  - **リスク1（軽微）**：表示文言/余白等。セルフレビューと関連確認。
  - **リスク2（通常）**：通常UI・機能変更。セルフレビュー、関連回帰（必要な設計/実機確認）。独立監査は下の「独立監査の要否と回数」に当たる場合に行う。
  - **リスク3（重要）**：要素誤操作、登録/再試行、保存契約・機密保護、権限、CI合否、配布・承認ルール変更。実装前の独立設計レビュー、重点確認、最終独立確認、必要な実機試験を基本候補とする。具体的範囲は管理者と合意し、独立確認は実装担当と異なるセッション等で実差分・証跡を確認する（独立監査の範囲は下の項目）。
- **独立監査の要否と回数**（#110）：行数やファイルの種類ではなく、利用者への影響で決める。
  - 対象：押す対象、書き込む値、再送、操作のタイミングと順序、停止・再開・中止、実行前の確認、結果の表示、権限・保存・配布・CI の合否を変える変更。これに当たらない軽微な表示と文書は、自己確認と Actions で済ませる。
  - 最終の1回を原則とする。差分が固まれば、Actions の完了を待たずに始めてよい。
  - 指摘は「マージ前に直す」「後続の Issue」「任意」に分け、まとめて処理する。
  - 再確認は、指摘の区分ではなく直した内容で決める。製品コード、停止・再開・再送の案内、試験の期待値、CI の合否条件を変えたときは、その箇所だけ独立に確認する。それ以外の説明の直しは、管理担当が差分を画面や操作の結果と照らして終える。
- **独立監査の範囲**（#101、管理者の指示：2026-12-22）：実装担当や管理担当の確認を重ねず、別の目でないと分からない確認に絞る。監査の指示にもこの範囲を書く。
  - 行う：不具合の再現手順を修正前後で実行する。順序や操作を変えて抜け道を探す。承認した仕様より広い制限・挙動の変更がないか、文書と画面の文言が動きと合うかを確かめる。
  - 試験の壊し込み（修正を外すと試験が落ちるかの確認）は、重要な2〜3か所に限り、関係する試験ファイルだけを実行する。
  - 行わない：全ブラウザ試験の流し直しと、Actions の原ログの確認。対象HEADの GitHub Actions と、管理担当による原ログの確認で足りる。
- **判断の分担と承認の依頼**（#110）：着手時に、実装担当に任せる判断と、管理者の承認が必要な判断を Issue に書く。質問は、新たに止まる場面・誤操作の有無・試験結果を添えて、まとめて聞く。マージの承認を頼むときは、満たした完了条件と残る条件を書く。
- **README に書くこと**（#110）：止まる条件、次にすること、利用者の次の判断を変える自動操作。細かい分岐や操作回数は、回帰試験に残す。
- **時間の記録**（#110）：このルールの適用後の2〜3件は、時間を「回答待ち・実作業・CI の待ちと再実行・監査」に分けて PR に記録し、ルールを見直す。
- 仕様、重要リスク、費用、権限、重要な未検証事項が変わった場合は該当作業を止めて協議。承認された範囲内の反復作業に不要な再承認を求めない。本ルール自体は承認・マージ後に適用。
- 記録の正本：AGENTS＝継続ルール、個別リファレンス＝環境・検証方針、Issue＝仕様、PR＝差分・検証・承認・次工程、Actions＝実行証跡、Releases＝正式配布、必要なCHANGELOG＝重要変更。重複資料を作らない。
- 初回の環境文書のみの変更（#9）はアプリが未実装のため、変更箇所の読み直し・主要参照と方針の整合確認・管理者レビューに限定する。

## CI・配布方針（主経路として採用、先行環境構築PR #12で実測済み・main反映済み）

- 管理者指示により #11 / PR #12 で先行CIを構築し、Node v24.22.3、Playwright 1.62.1、生成済みlockfileを保持。`npm ci --ignore-scripts --no-audit --no-fund`、`npx --no-install playwright install --with-deps --no-shell chromium`、`npm run test:browser` によるブラウザ実行を確認した。#3 でこの構成を拡張試験に活用。再調査を重複実施せず、できない部分のみ実機へ切り分ける。[Playwright拡張機能試験](https://playwright.dev/docs/chrome-extensions)・[CI公式ガイド](https://playwright.dev/docs/ci)を参照。
- #11 / PR #12 の先行CIはUbuntu標準ランナー、一つのジョブ、PR更新起動、同一PRの古いrunのキャンセル、15分タイムアウト・contents: read・認証情報を保持しないcheckout。Playwright版/lockfileとNode版を固定し、OS/ブラウザ版を実行ログで記録。成果物保存期間14日程度は成果物が必要になった時の候補であり、先行CIはログのみ。pushとPRの重複起動を避ける。文書のみならアプリ試験を省ける設計。ただし必須チェックの取りこぼしを防ぐ。
- 統合ZIP試験（`CSVBROIN_COMBINED=1 node tests/offline-registration-zip.mjs`）は、一度作ったZIPを4まとまり（`start`・`rows`・`screens`・`stops`）で並列に試験し、全まとまりが合格したときだけ保存する（#95）。1まとまりだけの再実行は `CSVBROIN_PART=rows` のように指定する（このときはZIPを保存しない）。統合版の場面はいずれかのまとまりに入れる。
- 手元の試験は、単体試験と、追加した場面や判断に必要な場面にする（#110）。全ブラウザ試験は Actions を主経路にする。案の比較は、単体試験を先に流す。不安定な試験は、合否条件を緩めず原因を直す。
- checkout等は原則読み取り権限・不要な認証情報を残さず、外部Actionは信頼できるものを完全SHAで固定。依存を採用する場合はlockfile、npm ci等を使用。コスト削減目的で必要なチェックや安全条件を削らない。
- 架空のCSVとローカルデモフォームを使う。必要な単体、ブラウザ操作、代表画面の日本語表示（必要時Noto CJK）・外部通信/例外を確認。拡張の実画面はCIでの可否を確認してから採用し、UIの全画面網羅や不要な専用試験はしない。
- PRに検証対象HEAD、run ID/attempt、最終conclusion、ログ/必要な成果物の実確認を残す。旧run、途中結果、未取得artifactを合格としない。必要時だけ軽量artifactと実バイト/ハッシュ照合を採用。
- 実機に切り分ける例：閉域・組織ポリシー・拡張機能のインストール/権限・サイドパネル固有挙動。CIで同一HEAD・実配布物を確認して目的を代替できる場合のみ管理者合意のもと省略。利用者への依頼は理由・範囲・合格条件を限定。
- 配布は拡張機能ZIPを予定（#8）。開発artifactと正式Releaseを区別する。承認済みSHAからのZIP内容・ライセンス・必要ならチェックサムを照合し、正式公開は別途承認。公開済み資産を無断で置換しない。

## 先行CI実測結果（2026-12-17 JST、#11 / PR #12）

| 実行 | 対象HEADと結果 |
| --- | --- |
| [初回run 49943652596](https://github.com/rma-mylab/csvbroin/actions/runs/49943652596) | `817fdb87df9b80312e73f2e2d8ced4aeff169b94` / attempt 1 / success。npm install、lockfile取得、Chromium・OS依存導入、最小操作試験に合格 |
| [run 49943844626](https://github.com/rma-mylab/csvbroin/actions/runs/49943844626) | `9c87452e1fbde99098ee0b8107959a622488dcf6` / attempt 1 / success。実際のcheckout HEAD一致、npm ci、ブラウザ導入・起動、ローカルHTMLのDOM取得・日本語入力・クリック・結果照合が成功。最終run開始から更新まで約32秒（費用や将来の実行時間の保証ではない） |

ログ（job 153938436802）で `PLAYWRIGHT_VERSION=1.62.1`、`CHROMIUM_VERSION=Chrome/151.0.7922.34`、`BROWSER_SMOKE_PASS: local file, DOM, Japanese input, click, result` および全ステップのsuccessを照合した。先行PRのlockfileとworkflowを再取得し作成内容と一致。成果物ZIP/拡張機能/sidePanel/日本語画面の目視/閉域実機/意図的な異常系CI実行は未検証。アサーション失敗は非ゼロ終了する構成だが、故意にCIを失敗させる試験は行っていない。

## 拡張機能の試験経路（2026-12-17 JST、#3 / PR #13）
#10・#12 統合後の既存CIで、[初回run 49946698350](https://github.com/rma-mylab/csvbroin/actions/runs/49946698350/job/153948092819)（`f72576210c1104a309b5b02b077aa4b9c5eef28e`）を確認。Playwright 1.62.1 で `launchPersistentContext`、`channel: 'chromium'`、一時プロファイルと未パックの src を使い、ヘッドレスでも MV3 の Worker・Content Script・パネルHTMLの連携が動作した。別タブのパネル文書を操作する場合はデモをアクティブのまま保つ。さらに [sidePanel.open](https://developer.chrome.com/docs/extensions/reference/api/sidePanel) の解決と [runtime.getContexts](https://developer.chrome.com/docs/extensions/reference/api/runtime) の SIDE_PANEL 1件まで実測。これだけではツールバーからの実操作・描画・フォーカスの証明にはならない。[追加試験](https://github.com/rma-mylab/csvbroin/actions/runs/49947662004/job/153951325984)では SIDE_PANEL の tabId と windowId が -1。非タブでは [MessageSender](https://developer.chrome.com/docs/extensions/reference/api/runtime#type-MessageSender) の documentId も常に得られるとは限らないため、パネル固有の文書とウィンドウの一意性をブラウザで照合する。最終HEADでの試験範囲と結果は [PR #13](https://github.com/rma-mylab/csvbroin/pull/13) を参照。

## 未確認・引継ぎ
- 架空フォーム限定の技術検証。Chrome実機のネイティブUI、組織ポリシー、物理閉域は未確認。正式配布・実サイト対応の承認とは区別する。
- 次セッションではAGENTS、本書、最新main/Issue/PRと承認範囲を先に確認。環境変化やエラーがある場合のみ差分調査する。日付だけを理由に全項目再試験しない。
- 共通マニュアルは参照専用。知見共有は任意で、利用者の明示依頼なしに投稿しない。

## 重要な更新履歴
| 日付 | 内容 |
| --- | --- |
| 2026-12-17 | #9 共通マニュアルに基づく初期環境確認、セキュリティ範囲、Issue/PR・承認・CI方針を整備 |
| 2026-12-17 | #9/PR #10 ChatGPT内のChromiumの再調査と管理者方針に基づき、継続ブラウザ検証の主経路をGitHub Actionsに明確化 |
| 2026-12-17 | #11/PR #12 GitHub ActionsでPlaywright/Chromiumの起動・ローカルHTML操作・npm ciによる再現を実測し、証跡を追記（当時は承認待ち） |
| 2026-12-17 | #3/PR #13 既存CIでのMV3とサイドパネルの検証経路・限界を追記 |
| 2026-12-23 | #110 独立監査の要否・回数・再確認の条件、手元の試験、判断の分担と時間の記録を追記（承認・マージ後に適用） |
