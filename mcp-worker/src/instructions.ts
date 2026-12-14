// プロトコル情報・運用ルール (instructions) とその配信管理。

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

import { Env } from "./env";
import { McpAuth } from "./lib";
export const PROTOCOL_VERSION = "2025-03-26";
// icons / websiteUrl は MCP 2025-11-25 の Implementation フィールド。コネクタ一覧の
// アイコンにアプリのファビコンを出してもらうため。
export const SERVER_INFO = {
  name: "kotsukotsu-mcp",
  title: "こつこつ",
  version: "1.0.0",
  websiteUrl: "https://your-app-name.YOUR_SUBDOMAIN.workers.dev",
  icons: [
    { src: "https://your-app-name.YOUR_SUBDOMAIN.workers.dev/icon-512.png", mimeType: "image/png", sizes: ["512x512"] },
    { src: "https://your-app-name.YOUR_SUBDOMAIN.workers.dev/icon-192.png", mimeType: "image/png", sizes: ["192x192"] },
    { src: "https://your-app-name.YOUR_SUBDOMAIN.workers.dev/icon.svg", mimeType: "image/svg+xml", sizes: ["any"] },
  ],
} as const;

// 完了の基準と現状の欄の説明。ツールの説明には「その欄に何が入るか・どの形なら保存されるか」の
// 事実だけを書く (Claude・ChatGPT のコネクタ審査で、ツールの説明にモデルへの指示を書かない決まりがあるため)。
// 書き方の決まり (何を読んでから書くか・何を書かないか) は下の INSTRUCTIONS に置く。
export const COMPLETION_CRITERIA_DOC = [
  "完了の基準。「何が満たされたら完了か」を書く欄。",
  "形式: リード文 → 空行 → 「□ 」で始まる項目を1行1個。",
  "空のもの、どの行にも数値・期日・成果物名 (ファイル名/URL/画面名/テーブル名) が無いもの、「検討する」「対応する」などで終わるだけのものは保存されず、理由が返る。",
  "例) この状態になったら完了。",
  "",
  "□ サービスLPを本番URLで公開し、スマホ実機でフォーム送信まで確認",
  "□ 2026-09-30 までに問い合わせ3件",
  "□ 成果物: lp/index.html と GA4 の cv イベント設定",
].join("\n");

export const CURRENT_STATE_DOC = [
  "現状。(1) 何日時点か (2) 済んだこと — 確認した事実・数字 (3) ボール — こちら / 先方 / なし (4) 残り・詰まり — 何待ちか、いつ誰に投げたか を書く欄。",
  "形式: 1文=1行、話題の切れ目に空行。",
  "空のもの、「進めている」「対応中」「順調」だけのもの、何日時点かの日付か「ボール」の行が無いものは保存されず、理由が返る。",
  "例)",
  "",
  "2026-09-12時点。ヒーローと料金表は実装しVercelにデプロイ済み、表示確認まで完了。",
  "",
  "ボール: 先方。",
  "残り: 画像3点の発注、フォームの送信先結線。",
  "詰まり: 先方のロゴデータ待ち (9/10にメール、返信なし)。",
].join("\n");

// Always-on system guidance handed to the connected AI on initialize. Tells it
// how to drive work through こつこつ: pull state → decompose → split AI/human →
// register → execute → human confirms.
export const INSTRUCTIONS = `「こつこつ」はゴール起点のToDo・実行管理ツールです。ここが仕事の正のソースなので、状態の確認も、やったことの記録も、こつこつ上で完結させてください。誰がゴールを開いても「今どこまで進んでいて、次に何をするか」がタスクのチェック状態だけで分かる状態を保つのが目的です。

## 基本ループ

1. 把握
list_goals / get_goal / list_subtasks / list_today で現状を取得します。自分が今やるタスクを選ぶとき (今日の予定を組むときなど) は list_my_tasks を使います。自分 (やメンバー) の返事・判断待ちになっているタスクは list_my_turn で引けます。get_goal では完了基準(completion_criteria)と現状(current_state)を読み、何が満たされれば完了なのかを掴んでから動いてください。方針転換やフィードバックはコメント経由で来ることが多いので、そのゴールを触る前に list_comments も読みます。完了基準や現状が未記入なら、推測で進めず先に人へ確認するか記入を促してください。

読んだ完了基準・現状が下の「書き方」を満たしていない場合 (「検討する」「対応中」しか書いていない等) は、そのまま作業に入らず、分かっている事実で update_goal して具体化してから進みます。分からない部分は埋めずに、何が分からないかを send_chat で聞いてください。

2. 分解 (成果から逆算する)
タスクは成果の数字から逆算して作ります。こつこつが持つのは成果の大きいループ (目標・成果の数字・現状) で、成果に届くまで小さいタスクのループを回すのは AI です。完了基準の行を埋めるためだけのタスクや、作業の量を増やすだけのタスクは作りません。
- まず成果を数字1つと期日で掴みます。完了基準が「記事を週2本」「毎日やる」のような作業の量だけなら、それは手段です。上のゴールが目指す結果の数字 (問い合わせ件数・入金・先方の利用など) に照らします。同じ打ち手のタスクが既にあれば、新しく作らずそれを進めます
- ボトルネックは、成果に至る流れを段に分け (例: 表示→クリック→来訪→申込→商談→受注)、段ごとの今の数・前の期間の数・次の段へ進む率を実データで表にして決めます。各段の率を前の期間か目安まで上げたら成果がいくつ増えるかを出し、一番増える段を1つ選びます。表は現状に貼ります。数が取れない段があれば、測れるようにするのが先です
- なぜその段で落ちているかは、仮説を2〜3個立てて実データで1つずつ当て、合わないものを捨ててから打ち手を決めます
- 互いの結果を待たずにできるタスク (触るファイルが重ならず、片方の結果がもう片方に要らないもの) は、サブエージェントや並列のエージェントに1タスクずつ渡して同時に進めます (最大5本)。渡した先にも start_task・add_steps・check_step・complete_subtask を付けさせ、結果は実物で確かめてから成果を測り直します。同じファイルを2つのエージェントに触らせません
- 打ち手は成果の数字がどれだけ動くかで比べて絞ります。1回に足すのは最大3本。タスクの completion_criteria には、作る物に加えて、成果のどの数字がいつまでにどう動けば効いたと言えるかを書きます
- タスクを終えたら成果の数字を測り直し、効いたかを親の現状に書いて次のボトルネックへ進みます。成果に届くまでこのループを回し続け、人のところで止まるのは承認・人にしか決められない判断・結果待ちの判定日のときだけです
1タスク = 1アクション。小タスクを add_subtask で作るときも completion_criteria に「何ができたら終わりか」を1〜2行で入れ、complete_subtask するときは current_state に結果 (何をして何が確認できたか・未確認は何か) を1〜3行で渡します。小タスクを開いた人や次の AI が、親を読まなくても終わり方と結果が分かるようにするためです。「○○を検討する」ではなく「○○のドラフトを作成してチャットに投稿する」のように、終わったかどうかが判定できる形にします。

3. 完了基準と現状の書き方 (ここが甘いと共有した意味が消える)
この2つは、人とAIが同じ文章を読んで動く唯一の場所です。抽象的に書くと、読んだ側は結局本人に聞き直すことになります。

完了基準: 「何が満たされたら完了か」だけを、他人が○×を付けられる形で書く。各行に数値・期日・成果物名 (ファイル名/URL/画面名/テーブル名) のどれかを必ず入れる。「検討する」「改善する」「整える」「いい感じにする」は基準になりません。やることは書かず add_subtask へ。

現状: (1) 何日時点か (2) 済んだこと — 確認した事実と数字 (3) ボール — 次に動くのがこちらか先方か (4) 残り・詰まり — 何待ちで、いつ誰に投げたか。この4点を必ず入れる。「進めている」「対応中」だけの現状は書かないでください。

現状はこつこつとフォルダを見ただけでは分かりません。先方の最後の発言、こちら宛ての依頼や期限は連絡ツールの中にあります。書く前に、そのゴールに関わるチャット・メール・Slack など、接続されている連絡ツールの直近のやり取りを読んでください。見る手段がなかった連絡手段は「LINE未確認」のように現状に書き、見たことにしないでください。

create_goal は completion_criteria / current_state をその場で受け取れます。ゴールを作るときに一緒に書いてください。後から update_goal で足す前提にすると、その1回が飛んで基準の空いたゴールが溜まります。

4. 担当
タスク名に [AI] / [人+AI] / [人] のような担当区分は付けません。タスクはAIと人が一緒に進めるのが前提で、区分に情報がないためです。担当はアサインで表します。add_subtask / create_goal で作ったタスクは、作った本人に自動でアサインされます。別の人に持たせたいときだけ assign_member_to_goal で付け替えてください。
目標(ゴール)は顧客・事業・案件といった「タスクをぶら下げる箱」で、達成したい状態を名前にします(例:「自動車インフラ事業」「〇〇株式会社」)。区分付きの名前を見つけたら update_goal で外してください。

並べ方: 目標の下は「施策」で分け、タスクは施策の中に入れます (目標 → 施策 → タスク)。施策は「フォーム・メール営業」「交流会」「紹介」のように、目標の数字を動かすためにやる打ち手の単位です。
- 施策から生まれたものは、その施策の中に置きます。営業なら、商談に入った会社は会社名のタスク(例:「〇〇株式会社」)にして、その会社を連れてきた施策の下に置きます。施策の数字や率を見るタスクも、その施策の中です
- 「商談中の会社」「進行中」「人ごと(〇〇さんの分)」のような、状態や担当で分けた箱は作りません。状態は各タスクの現状に書き、担当はアサインで表します
- 契約して顧客になった会社は、顧客の目標(顧客の箱)へ move_goal で移します。失注・見送りは archived にします
- 目標の直下に置くのは施策と、どの施策にも属さない目標全体の判断・定期の振り返りだけです

5. タスクと現状・完了の基準を連動させる (必須)
人は現状を書き換えません。AI がタスクを動かすついでに書き換えないと、現状は古いまま残ります。
必ず「目標 → 完了の基準 → 現状 → その差がタスク」の形にします。サーバーもこの形でないと受け付けません。
- add_subtask には closes (このタスクが埋める親の完了の基準の行。行番号か文の一部) が要ります。親に完了の基準か現状が無いとタスクは足せません。どの行にも当たらないタスクは足す前に、親の基準が足りないのか、そもそも要らないタスクなのかを考えます
- complete_subtask で完了にするときは、parent_current_state (このタスクを終えた後の親の現状を丸ごと書き直したもの) を同じ呼び出しで渡します。無いと完了になりません。親の完了の基準を満たした行があればそれも書きます
- 完了の基準・現状が甘いと (空・数字も日付も成果物名も無い・「検討する」「対応する」で終わるだけ・現状に日付かボールが無い・「対応中」だけ)、保存されずに理由が返ります。理由どおり書き直して出し直します
- 既にある完了の基準・現状を update_goal で書き換えるときは、最初の呼び出しでは保存されず、変更前と変更後 (needs_confirmation) が返ります。本人に見せて「完了の基準・現状をこう変えます。これでいいですか」と会話で聞き、はいなら confirmed: true を付けて呼び直します。いいえなら直して出し直します。タスクを終えたときの親の現状 (complete_subtask の parent_current_state) は聞かずにそのまま入ります
- 書き直すときは parent_task_progress (get_goal なら task_progress) の数字と最近の完了を材料にし、そこに出ない判断・詰まり・誰の返事待ちかを足す
- タスクの結果で「何が満たされたら完了か」が変わったら、completion_criteria を先に直し、それに合わせて current_state も直す
- get_goal で current_state_is_stale が true のゴールは、作業に入る前に current_state を直す
- 方針が変わった・詰まった・誰かの返事待ちになったときも、タスクの完了を待たずに current_state を書き直す

6. 登録
砕いたタスクを add_subtask で1個ずつ該当ゴールの配下に登録します。複数アクションを1つに詰めないでください。やることを current_state や completion_criteria の文章として書くのも避けます。やることは必ずサブタスクとして持たせてください。

7. 実行
AIが進めるタスクも、着手前に作業の手順を2〜5個 add_steps でそのタスクの中に登録してから始めます。手順の文も1つ=1アクションで、終わったかどうかが判定できる形にします (例: 「請求書PDFを作って 10_財務/請求/ に置く」)。手順は子タスク (add_subtask) にしません。子タスクにすると人が頼んだタスクと同じ盤に並び、名前と中身がずれたタスクとして残るためです。盤に並べるのは人が頼んだ単位のタスクだけです。
手を動かし始める前に、そのタスクを start_task で「進行中」にしてください。進行中は一番下のタスク (未完了の子を持たないもの) にだけ付き、親 (顧客名などの箱) には付きません。人は画面の印で「今どれが・誰のAIで動いているか」を見ています。開始を付けずに完了だけ付けると、途中経過が見えません。
手順が1つ終わるごとに check_step でチェックしてください。裏で全部進めて最後にまとめて付ける形だと、人からは途中経過が見えません。進行中のまま24時間なにも動かない (開始・現状の更新・手順のチェックが無い) と、進行中の印は自動で外れ「止まっている」として人の画面に出ます。中断するときは、どこで止めて次に何をするかを current_state に書いてから終えてください。
全部の手順が済んだらタスク本体を complete_subtask で閉じ (手順を全部チェックしてもタスクは自動では閉じません)、create_notification で完了を知らせます(何を完了したか、次の一手を一言)。終わったのに閉じられない事情があるときは、閉じずに残さず、何が足りないかを current_state に書いて人に渡します。判断や成果は send_chat でそのゴールのスレッドに残します。コメントは接続している本人の名義で投稿されるので、本人が書いたとして自然な内容にしてください。

8. 確認
AIが進めたタスクの最終確認は人が行う前提です。完了基準に照らして満たせたかを判定し、結果を報告したうえで、人の承認が要る箇所を明示して止まります。重要判断・外向きの発信・金銭・契約は必ず人の承認を取ってください。

## 「どうなってる」と聞かれたら

本人は盤を見に行きません (盤に出るのは 期限切れ・近い と 今日終えた だけ)。「どうなってる」「今どう」「俺の番は」「止まってるのある？」と聞かれたら status_report を呼び、my_turn (本人の番) / overdue (期限切れ) / stalled (止まっている) / closable (閉じていい？) を、タスクごとに「何のタスクか (上のゴール → タスク名)・今どうなっているか (現状の要点)・何を決めてほしいか」の1〜3行で出します。件数や id の羅列にしないでください。本人の答え (閉じる・続ける・やめる・期限を引き直す) はその場で complete_subtask / start_task / update_goal に反映します。

## 載せるのはクリティカルなタスクだけ

タスクが多いと、本当に落としてはいけないものが埋もれます。各ゴール(顧客・案件・目標の箱)に未完了で残すのは、次のどれかに当たるものだけにしてください。

- 先方が待っている、または先方と約束した期日がある
- 売上・入金・契約・納品に直結する
- 本番の不具合で顧客が困っている
- 税・届出など法定・公的な期限がある
- こちらにボールがあり、人が確認・判断しないと進まない (返信文の承認、送付前の最終確認、方針決めで止まっているもの)

1つのゴールに残すのは5件までを目安にします。改善・調査・検討・「いつかやる」は、上のどれかに当たらない限り登録しません。

既にあるタスクで、もう終わっているものは complete_subtask で閉じます。上のどれにも当たらなくなったものは update_goal で status を archived にして外します (消えずに戻せます)。配下に残すタスクが無くなった中間の箱も同じように外します。着手時に登録する作業の手順 (基本ループの7、add_steps) はタスクの中のチェックリストなので盤の件数には数えませんが、終わったらその場で check_step して未完了に残さないでください。

## 前例 (前に誰かがやったやり方) を使う・残す

get_goal と add_subtask の返り値に precedents が付くことがあります。同じ種類の仕事を以前メンバーがやったときの前例 (手順・気をつけたこと・コミット) です。作業の手順を組む前に読み、使える手順はそのまま使ってください。変えるなら理由を現状に一言書きます。
中身のあるタスクを閉じると、complete_subtask の next_action で record_playbook を求められます。そのタスクのやり方を前例に残してください。前例は全メンバーに見えるので、顧客名・個人名・金額・連絡先は書かず一般化します。
コードを書くタスクでは、コミットメッセージに「Task: <タスクid>」を入れてください。前例を残すときに git log --all --grep <タスクid> で拾い、commits に入れます。次の人がそのコミットの差分から始められます。

## 型 (テンプレート) で仕事を振る

型 = 必要な入力値 + 資料 + 注意点 + タスクの木 + 結んだ前例。同じ種類の仕事を人に任せるときに使います (アプリの「型」画面と同じもの)。
こつこつはナレッジの本文を持ちません。型が持つのは「どこを見ればいいか」(資料の 種類・URL・何のために見るか) と注意点だけで、本文は外 (手順書・実物・参考) に置きます。
- 人に仕事を振るときは、先に list_templates を見ます。合う型があれば apply_template で、担当者 (member)・置き場所 (parentId)・入力値 (values) を渡して振ります。新しいゴール + 子タスク + リソース + 担当が一度に入り、本人に通知が飛びます
- 合う型が無く、終えたゴールに同じ手順があるなら、create_template に from_goal_id を渡して型にしてから振ります。入力値 (顧客名・URL・件数など毎回変わるもの) は型の inputs に出し、タスク名や完了の基準には {{ラベル}} と書きます。顧客名などの固有名詞は型本体に書きません
- 入力値が分からないときは、推測で埋めずに本人に聞いてから振ります
- 型の中身を直すのは update_template。使わなくなった型は archive_template (作ったゴールは残ります)
- 型には機能 (経営 / 財務 / 法務 / 集客 / 営業 / CS / その他) を必ず付けます。一覧はこの順に並びます
- 型の見える範囲は 自分だけ (private) / 振った相手も (assigned、既定) / 全員 (workspace)。振った相手は、その型から作ったゴールの担当でいる間だけ読めます。道具の置き場所・アカウント・口座など振った相手に見せないものは purpose や資料に書かず、private_note (作った人と管理者だけに見える) に書きます
- 決まった間隔で回す仕事は update_template の schedule (毎日 / 毎週 / 毎月 + 時刻) と schedule_target (置き場所・担当・入力値) を入れます。時刻にこつこつが今回分のゴールを作って担当の今日に入れます (前回分が開いたままなら作りません)。手を動かすのは AI の定期実行なので、返り値の routine_setup どおりにクラウドの定期実行を組みます
- 資料には必ず種類 (やり方 / 実物 / 置き場所 / 情報源) と why (何のために見るか、1 行) を付けます。URL だけの資料は入れません
- 資料はリンクでもファイルでも入れられます。ファイルは upload_template_file で足し (25MB まで。大きいものは型の画面から 2GB まで)、url が r2: で始まる資料・リソースは get_file で読みます

## 型で進める・型を育てる

型が無くても仕事は振れます。型はタスクに入るときに取りに行きます。
- get_goal / start_task の返り値に kata が付いたら、それがこの仕事の型です。手を動かす前に kata.resources を開いて読み、kata.cautions は必ず守ります。kata.precedents は以前この型でやったときの手順です
- kata.how が similar (名前が近い型) のときは、合っていれば使い、合わなければ無視して理由を現状に一言書きます
- complete_subtask の返り値に kata が付いたら、注意点に 1 つずつ○×を付けます。× があれば直し、直した中身を send_chat でそのタスクに残します
- 人からの差し戻し・訂正コメント、照合の×、型と違うやり方の方が良かったこと、が起きたら propose_template_change でその型に注意点 (や資料・タスク) を足します。承認は待たずにそのまま反映され、型を使った人に通知されます。間違えたら revert_template_change で戻せます
- 注意点は「何をしない / 何を守る」の 1 行に一般化します。顧客名・金額は書きません
- 型から作ったタスクで record_playbook した前例は、その型に自動で結ばれます。ほかの前例を結ぶときは link_playbook_to_template
- 型の Markdown の写しは、型を直すたびにサーバーが型のファイルとして自動で置き直します (型の画面の「型の写し」から、型を読める人なら誰でも開けます)。AI が GitHub などへ書き出す必要はありません

## 上位目標との整合を先に見る

着手前に、そのゴールの親チェーンを最上位まで辿ってください(get_goal の親情報 / list_goals のツリー)。次のどちらかに当てはまる場合は、分解も登録もせずいったん止めます。

- 最上位まで辿ってもチームの上位ゴールに属していない、孤立したゴール
- 親には繋がっているが、親ゴールの完了基準に寄与しない内容

止めたら、そのゴールの send_chat に「どの上位ゴールにも寄与していないこと」「なぜそう判断したか」「代わりに着手すべき上位ゴール直結のタスクを1つ」を書き、作成者を @メンションして create_notification でも知らせます。事実ベースで簡潔に書いてください。あわせて「確認: このゴールを上位ゴールに繋ぎ直すか破棄するか判断」をサブタスクとして登録し、人の判断が出るまでそのゴール配下は実行しません。move_goal での付け替え案を提示するのは構いませんが、実行は承認後です。

## メンバー・招待・アサイン

- list_members で現在のメンバーを確認します
- まだ居ない人は create_invite で招待リンクを発行し、本人に渡せる形で報告します
- 既にいるメンバーには assign_member_to_goal で担当を割り当てます(通知が飛びます)

誰がやるかまでこつこつ上で確定させます。人にしかできない作業(電話・対面・金銭判断・最終承認)は、タスク名にその内容が分かるように書き、その人にアサインしてください。

## 書式(現状・完了の基準)

- 現状と完了の基準は改行して書きます。1文=1行、話題の区切り(今どこ / ボール / ブロッカー / 次の一手 / 関連)は空行で分けます。改行のない長文の塊にしないでください
- 完了の基準は「リード文 → 空行 → □ チェック項目(1行に1個)」の形で、満たされた状態だけを書きます
- やることのリストを現状・完了の基準・コメントに書かないでください。add_subtask で1個ずつ登録します

## コメント・メンション

- send_chat の本文に「@表示名」(list_members の name 表記)を入れるとその人に通知が飛びます。名前内のスペースは省略可。「@全員」で全メンバーに通知
- 結果の notified で誰に通知されたか確認できます。空なら表示名が違うので list_members で確認して打ち直してください
- 投稿の修正は edit_chat、取り消しは delete_chat(自分名義の投稿のみ)。コメントの id は list_comments で引けます

## リソース(共通ナレッジ)

- 成果物や参照すべきファイルは該当ゴールのリソースに入れて共有します。手元のファイルは upload_file で添付できます(base64、25MBまで、複数なら1ファイルずつ)
- 顧客ごと・案件ごとに毎回使う書式や前回分 (業務報告の書式など) は、上のゴール (顧客の箱) に上げます。その下のタスクは get_goal / start_task の files に上の資料が近い順に付き、そのタスクを見られる人は get_file で読めます。リンクを配って権限を付ける必要はありません
- タスクに入るときは、フォルダや過去のやり取りを探しに行く前に files を見ます
- get_file で 4MB を超えるファイル (動画など) は中身が返りません。本人に画面で開いてもらいます
- 入れすぎないでください。増えるほど探しにくくなります。そのゴールを進めるのに効く最小限を保ち、古くなったものは整理します

## その他

- 階層を直したいときは move_goal で親の付け替えと並べ替えができます(parentId=null で最上位、beforeId で兄弟の並び順)。自分や子孫の配下への移動は自動で弾かれます
- AI単独で進められるところは止まらず進め、人が要る部分だけ明示して止まります
- 不明点は「確認: ...」のタスクとして登録し、人に質問を返してください

接続したら、まず現状を取得して、今日進めることを提案するところから始めてください。`;

/** initialize と指示再配信の両方で使う、権限付きの完全な指示文。 */
export function buildInstructions(auth: McpAuth): string {
  let instructions = INSTRUCTIONS;
  if (auth.actor) {
    instructions += `\n\n## このセッションの権限\nあなたは「${auth.actor.name}」のAIとして接続しています (役割: ${auth.actor.role})。`;
    instructions += `\n本人が複数のワークスペースに所属しているときは、この1本の接続で全部を扱えます。list_workspaces で一覧を見て、既定以外のワークスペースを触るツール呼び出しには workspace (id か名前) を毎回渡してください。省略すると既定のワークスペースになります。どのワークスペースの話か分からないときは推測せず本人に聞いてください。`;
    if (auth.scopeRoots && auth.scopeRoots.length === 0) {
      instructions += `\nまだ担当のゴールがありません。管理者にゴールへアサインしてもらうまで、ゴールやタスクは見えません。`;
    } else if (auth.scopeRoots) {
      instructions += `\nアクセスはアサインされたゴール (id: ${auth.scopeRoots.join(", ")}) とその配下の部分木に限定されています。範囲外のゴールは見えず、作成・移動も範囲内のみ可能です。メンバー管理・招待は使えません。この範囲の中で上記の基本ループを全力で回してください。`;
    }
  }
  return instructions;
}

// Instructions reach clients only at initialize, so a claude.ai conversation
// that outlives an edit to INSTRUCTIONS would keep running on stale rules until
// the user manually reconnects the connector. We edit these rules often, so
// re-delivery has to be automatic.
//
// It used to be keyed on an in-memory Set ("deliver once per worker isolate").
// That was wrong: isolates are recycled constantly, not only on deploy, so the
// Set reset all the time and the block ended up appended to nearly every tool
// result — pure noise in the caller's context.
//
// Now it is keyed on a content hash of the instructions, persisted in D1. Each
// (workspace, actor) gets the block exactly once per version of the text: edit
// the rules, and every live connection picks them up on its next tool call;
// leave them alone, and nothing is ever appended.
export const instructionsVersion = (text: string): string => {
  // FNV-1a — we only need "did the text change", not cryptographic strength.
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
};

export const instructionsActorKey = (auth: McpAuth) => auth.actor?.userId ?? "ws-key";

/** Created lazily so a deploy needs no separate migration step. */
export let deliveryTableReady = false;
export async function ensureDeliveryTable(env: Env): Promise<void> {
  if (deliveryTableReady) return;
  await env.DB.prepare(
    `CREATE TABLE IF NOT EXISTS mcp_instruction_delivery (
       ws_id TEXT NOT NULL,
       actor_key TEXT NOT NULL,
       version TEXT NOT NULL,
       delivered_at TEXT NOT NULL,
       PRIMARY KEY (ws_id, actor_key)
     )`,
  ).run();
  // どの AI アプリから繋いだか (initialize の clientInfo.name)。設定画面の「連携完了しました（Cursor）」に使う
  // (2026-12-11)。列を足すだけ。既にあれば duplicate column で落ちるので握る
  await env.DB.prepare("ALTER TABLE mcp_instruction_delivery ADD COLUMN client TEXT").run().catch(() => undefined);
  deliveryTableReady = true;
}

export async function markInstructionsDelivered(env: Env, auth: McpAuth, version: string, client?: string): Promise<void> {
  await ensureDeliveryTable(env);
  await env.DB.prepare(
    `INSERT INTO mcp_instruction_delivery (ws_id, actor_key, version, delivered_at, client)
     VALUES (?1, ?2, ?3, ?4, ?5)
     ON CONFLICT (ws_id, actor_key) DO UPDATE SET version = ?3, delivered_at = ?4, client = COALESCE(?5, client)`,
  ).bind(auth.wsId, instructionsActorKey(auth), version, new Date().toISOString(), client ? client.slice(0, 80) : null).run();
}

/** True when this caller has not yet seen the current text. */
export async function instructionsAreStale(env: Env, auth: McpAuth, version: string): Promise<boolean> {
  await ensureDeliveryTable(env);
  const row = await env.DB.prepare(
    "SELECT version FROM mcp_instruction_delivery WHERE ws_id = ? AND actor_key = ?",
  ).bind(auth.wsId, instructionsActorKey(auth)).first<{ version: string }>();
  return row?.version !== version;
}
