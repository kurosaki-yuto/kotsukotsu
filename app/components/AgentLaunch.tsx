"use client";

import { useEffect, useRef, useState } from "react";
import { mcpConnectHint } from "../lib/hosts";
import { claudeCodeWebUrl } from "../lib/claudeLinks";

// ゴール詳細の「完了にする」の横に置く「AIで進める」プルダウン。
// このゴールの指示文を入れた状態で AI を開く (送信は本人が Enter)。
//   Claude: claude://code/new?q=...          (Claude Desktop の Code 画面。PC のみ)
//   Codex:  codex://threads/new?prompt=...   (Codex アプリ。PC のみ)
//   クラウド: https://claude.ai/code/new?q=...&repo=owner/repo
//            (Claude Code on the web。スマホでは Claude アプリが開く universal link。公式:
//             https://support.claude.com/en/articles/14898120-open-the-claude-mobile-app-with-a-link )
//   スマホ:   claude://code/new?q=...&repo=owner/repo (iOS・Android の Claude アプリ。同じ記事)
// claude.ai/code・chatgpt.com/codex は X-Frame-Options: SAMEORIGIN で埋め込めないため、別アプリ・別タブで開く形にしている。

// 細かい書き方 (完了の基準・現状の形式など) はこつこつ MCP の instructions に任せ、ここは着手の順番と止まる場所だけ書く。
// こつこつが持つのは成果の大きいループ (目標・成果の数字・現状)。AI は成果に届くまで小さいタスクのループを回し続ける。
// 今あるタスクを順にこなす形だと、作業の量を埋めるだけの刺さらないタスクが出た (2026-12-01 黒崎
// 「成果ベースでタスクを作り、成果ができるまで AI 側でガンガン回す」)。
// claude-cli の q は 5000 字まで。長くしすぎない。
function promptFor(id: string, name: string): string {
  return [
    `こつこつのタスク「${name}」を、成果が出るまで進めてください。`,
    `id: ${id}`,
    "こつこつはこのタスクの成果 (大きいループ) を持ち、あなたは成果に届くまで小さいタスクを作って回し続けます (小さいループ)。今あるタスクを順にこなすことが目的ではありません。",
    "",
    "0. 読む",
    `- こつこつのツールが読み (get_goal) と書き (add_subtask・update_goal・send_chat) の両方使えるか確かめる。どちらかが無ければ何もせず「こつこつが未接続です。${mcpConnectHint()}」とだけ返す`,
    "- get_goal・list_subtasks・list_comments で、完了の基準・現状・下のタスク・最新のコメントを読む。親を最上位まで辿り、上位の成果に寄与しないならそこで止めて理由を伝える",
    "- 作業に要るファイルやコードの場所は、今いるフォルダと、タスクの現状・リソース・コメントに書かれたパスだけを見る。ホームフォルダ全体を探し回らず、書かれていなければ聞く",
    "",
    "1. 成果の数字を決める (最初の1回だけ)",
    "- このタスクの成果を、数字1つと期日で掴む (例: 問い合わせ 月3件・入金・先方が本番で毎日使っている)。完了の基準が「記事を週2本」「毎日やる」のような作業の量なら、それは手段。上のゴールの名前と基準から、結果の数字に置き換える",
    "- その数字の今を、実データ (顧客管理・アクセス解析・メール・チャット・コミットなど) で測る。測れないなら、測れるようにすることを最初のタスクにする",
    "- 完了の基準を書き換えるときだけ、前後を見せて「これでいいですか」と1回聞く。基準に成果の数字の行が既にあれば、書き換えずその行で判定する (手段の行は消さない)",
    "",
    "2. 成果に届くまで繰り返す",
    "a. ボトルネックを決める: 成果に至る流れを段に分け (例: 表示→クリック→来訪→相談ページ→申込→商談→受注)、段ごとの今の数・前の期間の数・次の段へ進む率を実データで表にする。各段の率を前の期間か目安まで上げたら成果がいくつ増えるかを出し、一番増える段を1つ選ぶ。数が取れない段があれば、測れるようにすることを先にやる。表は現状に貼る",
    "b. 原因を確かめる: なぜその段で落ちているかの仮説を2〜3個立て、実データ (実際のページ・メッセージ・記録) で1つずつ当てる。データと合わない仮説は捨て、残った根拠を現状に書く。推測のまま打ち手を決めない",
    "c. 打ち手を2〜3案出し、成果の数字がどれだけ動きそうかを根拠つきで比べて絞る。前に誰かがやった型 (precedents) があれば先に読む",
    "d. add_subtask でタスクにする (1回に最大3本)。completion_criteria には作る物と、成果のどの数字がいつまでにどう動けば効いたと言えるかを書く。closes は成果の行。同じ打ち手のタスクが既にあれば新しく作らずそれを進める (承認待ちなら承認を取る)。成果に効かない未完了のタスクは、外す理由を現状に書く (自分以外が担当のタスクは触らない)",
    `e. 1つずつ実行する。start_task → 作業の手順を add_steps (子タスクにはしない) → 1つ終わるごとに check_step → complete_subtask (parent_current_state に成果の数字の今を書く)。コミットするときはメッセージに \`Task: ${id}\` を入れる`,
    "f. 成果の数字を測り直し、効いたか効かなかったかを現状に書いて a に戻る",
    "",
    "向いている AI に振って並列で進める (あなたが頭)",
    "- 分解・判断・結果の確かめは頭の仕事。Claude Code なら、今選べる一番上のモデルでやる (自分が下のモデルなら、分解だけ model を指定したサブエージェントに任せる)",
    "- 最初に1回、使える AI を確かめる: Codex は `codex exec`、Gemini は `agy -p` に「OK とだけ返す」と頼む。Codex が既定のモデルで落ちたら ~/.codex/models_cache.json で visibility が list のモデルを `-m` で2つまで試す。入っていない・ログインしていない・通らない AI は、設定を頼まず、無いものとして進める",
    "- 振り先: 人に出す文章・コード・重い判断 → Claude のサブエージェント / 調べもの・手順が決まった作業・画像づくり → Codex / 動画・音声・何百ページの資料 → Gemini。使えない AI の分と、画像の読み取りなどどれにも当たらない物は Claude。1分で済む小さい仕事は振らずに自分でやる。どれに振るかは私に聞かず決め、振り先を1行で知らせる",
    "- 呼び方: Codex は `codex --search exec -m <通ったモデル> -s workspace-write --skip-git-repo-check -C <作業フォルダ> \"<指示>\" </dev/null` (--search は調べもののときだけ)。Gemini は使い捨てフォルダの中で `agy --sandbox -p \"<指示>\"`。どちらも裏で動かし、10分で返らなければ止めて Claude がやる",
    "- 互いの結果を待たずにできるタスク (触るファイルが重ならない) は同時に出す。最大5本。b の仮説の確かめも並列でよい。渡すときは、やること・完了の基準・触ってよいファイルを書き、外への送信・公開・削除はさせない",
    "- こつこつの start_task (agent は Claude Code / Codex / Gemini のどれか。一覧に担当として出る)・check_step・complete_subtask は、Codex・Gemini の分はあなたが付ける。Gemini には渡すファイルだけを入れた使い捨てフォルダを使い、個人情報・お客様の情報・鍵は渡さない",
    "- 結果はあなたが実物で確かめてから成果を測り直す。私の承認待ちになったら、そのタスクの現状の1行目に何ができたか、「ボール: <私の名前> (何の確認か)」の行を書く (一覧の一番上に「確認待ち」で出る)。待つ間も、ほかは止めない",
    "",
    "3. 止まるのは次のときだけ (確認のためには止まらない)",
    "- 成果の数字に届いた: 完了の基準の各行を ○× で報告する",
    "- 外への送信・公開・金銭・契約・本番データの削除: 実行する前に私の承認を取る。待つ間も、ほかに進められる打ち手は進める",
    "- 結果が出るまで日数がかかる (返信・検索順位など): 今できる打ち手を出し切り、判定日と測り方を現状に書く",
    "- 人にしか決められない判断が要る",
    "止まるときは、成果の数字の今・試した打ち手と効き目・次の一手を現状に書き、同じ内容をこのタスクに send_chat する",
  ].join("\n");
}

// デスクトップアプリを開くリンク。スマホでは開けないので PC 幅だけ出す
// スマホ用の短い指示文。iPhone の Claude アプリに渡すと、長い URL (5000文字超) では指示文が入ったり入らなかったりした
// (2026-09-29 黒崎)。細かい手順はこつこつ MCP の運用ルールとして接続した AI に毎回渡っているので、ここでは要点だけ書く
function shortPromptFor(id: string, name: string): string {
  const n = name.length > 60 ? name.slice(0, 60) + "…" : name;
  return `こつこつのタスク「${n}」(id: ${id}) を、成果が出るまで進めてください。今あるタスクを順にこなすのではなく、1) get_goal・list_subtasks・list_comments で読み、このタスクの成果を数字1つと期日で掴み、今の数字を実データで測る (基準が作業の量なら結果の数字に置き換え、そのときだけ私に確認) 2) 成果までの流れを段に分けて段ごとの数と率を表にし、率を上げたとき成果が一番増える段を1つ選び、原因の仮説を実データで当て、成果が一番動く打ち手を add_subtask でタスクにして (最大3本) start_task・add_steps・check_step・complete_subtask で実行。互いに待たずにできるタスクは、あなたが頭になって同時に振る (文章・コード・判断は Claude、調べもの・決まった作業・画像は Codex、動画・長い資料は Gemini。使えない AI は無いものとして進める) 3) 成果を測り直して 2 に戻る、を成果に届くまで繰り返してください。止まるのは、外への送信・公開・金銭・契約・本番データの削除の承認、結果待ちの判定日、人にしか決められない判断のときだけ。止まるときは成果の今と次の一手を現状に書いてください。`;
}

// short: 短い指示文を渡す (URL の長さに上限があるアプリ)。全文はクリップボードに入れているので、足りなければ貼れる
//   Antigravity: antigravity://open?prompt= でホームの入力欄に入る (2.34.0 の画面のコードで確認、2026-12-01 全文が入るのを Mac で確認)
//   Cursor: 公式の prompt ディープリンク (cursor.com/docs/reference/deeplinks)。URL は 8000 字ほどまでという報告があるため短い方を渡す。
//           実機で入るかは未確認 (2026-12-01 黒崎の Mac の Cursor が未ログイン) なので、画面には「コピーして開く」と出す
const APPS = [
  { key: "codex", label: "Codex で進める", short: false, url: (q: string) => `codex://threads/new?prompt=${q}` },
  { key: "antigravity", label: "Antigravity で進める", short: false, url: (q: string) => `antigravity://open?prompt=${q}` },
  { key: "cursor", label: "Cursor で進める", short: true, url: (q: string) => `cursor://anysphere.cursor-deeplink/prompt?text=${q}` },
] as const;

// クラウドの Claude Code で作業させるリポジトリ (owner/repo)。人によって違うので、その人の端末に覚えておく
const CLOUD_REPO_KEY = "kk:cloudRepo";
const REPO_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
// 以前は web 用の claude.ai/code?prompt=&repositories= を使っていたが、iPhone ではこのリンクが Claude アプリに渡ると
// アプリの /code (一覧) に着いて指示文が落ちた (2026-09-29 黒崎)。モバイルアプリが受けるのは /code/new?q=&repo= の形だけで、
// web でも同じ形で指示文とリポジトリが入る (2026-10-02 確認) ので、スマホ・PC ともこの形にそろえる
function repoParam(repo: string): string {
  return REPO_RE.test(repo) ? `&repo=${encodeURIComponent(repo)}` : "";
}
// ブラウザで開く (アプリに渡さない)。アプリに渡すと指示文が落ちることがあるため、確実に入れたいときはこちら。
// ブラウザなら長い指示文も入るので、短縮版ではなく全文を渡す (lib/claudeLinks.ts)
function cloudUrl(text: string, repo: string): string {
  return claudeCodeWebUrl(text, repoParam(repo));
}
function mobileAppUrl(q: string, repo: string): string {
  return `claude://code/new?q=${q}` + repoParam(repo);
}

export default function AgentLaunch({ goalId, goalName }: { goalId: string; goalName: string }) {
  const [open, setOpen] = useState(false);
  const [repo, setRepo] = useState("");
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    try { setRepo(localStorage.getItem(CLOUD_REPO_KEY) ?? ""); } catch { /* private mode */ }
  }, []);
  const saveRepo = (v: string) => {
    setRepo(v);
    try { localStorage.setItem(CLOUD_REPO_KEY, v.trim()); } catch { /* private mode */ }
  };
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("mousedown", onDown); document.removeEventListener("keydown", onKey); };
  }, [open]);

  const text = promptFor(goalId, goalName);
  const q = encodeURIComponent(text);
  const qShort = encodeURIComponent(shortPromptFor(goalId, goalName));
  // 押した時点で指示文もコピーしておく (スマホで Claude アプリに渡ったときに URL の中身が落ちても、貼れば始められる)
  const copy = () => { try { void navigator.clipboard.writeText(text); } catch { /* 非対応 */ } };
  // 「指示文をコピー」: 開かずにコピーだけする (Cursor や別の AI に貼るとき用)。押した結果をその場で見せてから閉じる
  const [copied, setCopied] = useState<"idle" | "ok" | "ng">("idle");
  const copyOnly = async () => {
    let ok = false;
    try { await navigator.clipboard.writeText(text); ok = true; } catch {
      // clipboard API が使えない環境 (http・古いブラウザ) の代わり
      try {
        const ta = document.createElement("textarea");
        ta.value = text;
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.select();
        ok = document.execCommand("copy");
        ta.remove();
      } catch { /* 非対応 */ }
    }
    setCopied(ok ? "ok" : "ng");
    if (ok) setTimeout(() => { setCopied("idle"); setOpen(false); }, 1200);
  };
  useEffect(() => { if (!open) setCopied("idle"); }, [open]);
  const repoOk = REPO_RE.test(repo.trim());
  return (
    <div ref={ref} className="relative flex items-center gap-1.5">
      {/* 選ばせずに Claude Code を開く。Claude が頭になって、使える Codex・Gemini に振る (2026-12-22 黒崎)。スマホは Claude アプリに渡す */}
      <a
        href={`claude://code/new?q=${q}`}
        onClick={copy}
        title="Claude Code を指示文入りで開きます。送信すると、Claude が分解して使える Codex・Gemini にも振り分けます"
        className="hidden md:inline-flex items-center rounded-full px-3.5 py-1 text-[12.5px] font-bold text-white hover:opacity-85 transition-opacity"
        style={{ background: "var(--foreground)" }}
      >
        AIで進める
      </a>
      <a
        href={mobileAppUrl(qShort, repo.trim())}
        onClick={copy}
        className="inline-flex md:hidden items-center rounded-full px-3.5 py-1 text-[12.5px] font-bold text-white"
        style={{ background: "var(--foreground)" }}
      >
        AIで進める
      </a>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="menu"
        aria-expanded={open}
        className="inline-flex items-center gap-1 rounded-full border px-3 py-1 text-[12.5px] font-bold hover:bg-[var(--hover)] transition-colors"
        style={{ borderColor: "var(--border-strong)", color: "var(--foreground)", background: "var(--background)" }}
      >
        ほかのAI
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M6 9l6 6 6-6" /></svg>
      </button>
      {open && (
        <div role="menu" className="absolute top-full left-0 md:left-auto md:right-0 mt-1 z-20 w-[min(300px,calc(100vw-48px))] card py-1" style={{ boxShadow: "var(--shadow-pop)" }}>
          <button
            type="button"
            role="menuitem"
            onClick={() => { void copyOnly(); }}
            className="block w-full text-left px-4 py-2.5 text-sm hover:bg-[var(--hover)] border-b"
            style={{ borderColor: "var(--border)" }}
          >
            {copied === "ok" ? "コピーしました" : "指示文をコピー"}
            <span className="block text-[11px] mt-0.5" style={{ color: copied === "ng" ? "var(--danger)" : "var(--muted)" }}>
              {copied === "ng" ? "コピーできませんでした。ブラウザの設定を確認してください" : "開かずにコピーだけします。好きな AI に貼って使えます"}
            </span>
          </button>
          {APPS.map((a) => (
            <a
              key={a.key}
              role="menuitem"
              href={a.url(a.short ? qShort : q)}
              onClick={() => { copy(); setOpen(false); }}
              className="hidden md:block w-full text-left px-4 py-2.5 text-sm hover:bg-[var(--hover)]"
            >
              {a.label}
              {a.short && (
                <span className="block text-[11px] mt-0.5" style={{ color: "var(--muted)" }}>
                  指示文をコピーして Cursor を開きます。入力欄が空なら貼り付けてください
                </span>
              )}
            </a>
          ))}
          {/* スマホの Claude アプリに指示文とリポジトリを直接渡す (公式のモバイル用リンク) */}
          <a
            role="menuitem"
            href={mobileAppUrl(qShort, repo.trim())}
            onClick={() => { copy(); setOpen(false); }}
            className="block md:hidden w-full text-left px-4 py-2.5 text-sm hover:bg-[var(--hover)]"
          >
            Claude アプリで進める
            <span className="block text-[11px] mt-0.5" style={{ color: "var(--muted)" }}>
              アプリに渡します。入っていなければ貼り付けてください (コピー済み)
            </span>
          </a>
          <a
            role="menuitem"
            href={cloudUrl(text, repo.trim())}
            target="_blank"
            rel="noopener noreferrer"
            onClick={() => { copy(); setOpen(false); }}
            className="block w-full text-left px-4 py-2.5 text-sm hover:bg-[var(--hover)] md:border-t"
            style={{ borderColor: "var(--border)" }}
          >
            ブラウザの Claude Code で進める
            <span className="block text-[11px] mt-0.5" style={{ color: "var(--muted)" }}>
              アプリに渡さずブラウザで claude.ai/code を開きます。指示文が確実に入ります
            </span>
          </a>
          <label className="block px-4 pt-1 pb-2 text-[11px]" style={{ color: "var(--muted)" }}>
            Claude アプリ・クラウドで使うリポジトリ (owner/repo)
            <input
              value={repo}
              onChange={(e) => saveRepo(e.target.value)}
              placeholder="例: acme/ops"
              inputMode="url"
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
              className="mt-1 block w-full rounded-md border px-2 py-1 text-[13px] text-[var(--foreground)] bg-transparent focus:outline-none"
              style={{ borderColor: repo && !repoOk ? "var(--danger)" : "var(--border-strong)" }}
            />
            <span className="block mt-1">
              {repo && !repoOk ? "owner/repo の形で入れてください" : "空なら開いた先で選びます。この端末に覚えます"}
            </span>
          </label>
          <div className="px-4 pt-1 pb-1.5 text-[11px] border-t" style={{ color: "var(--muted)", borderColor: "var(--border)" }}>
            指示文を入れた状態で開きます (コピーもしています)
          </div>
        </div>
      )}
    </div>
  );
}
