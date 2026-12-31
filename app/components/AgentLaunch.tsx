"use client";

import { AiLogo } from "./AiMark";
import { useEffect, useRef, useState } from "react";
import { mcpConnectHint } from "../lib/hosts";
import { claudeCodeWebUrl } from "../lib/claudeLinks";
import { APPS, useDefaultAi } from "../lib/aiLaunch";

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
// 原因を全部確かめてからタスクを出す順だと、並ぶまで2分半かかった。分かっている数字で先に並べ、原因が分からない所は
// 「原因を確かめる」をタスクにする (2026-12-29 黒崎「上位の目標に対して下のタスクがスパンって出て、クリティカルにバンバン進む」)。
// 前後の比べ: 60_自社プロダクト/経営ベンチ。claude-cli の q は 5000 字まで。長くしすぎない。
function promptFor(id: string, name: string): string {
  return [
    `こつこつのタスク「${name}」を、成果が出るまで進めてください。`,
    `id: ${id}`,
    "こつこつはこのタスクの成果 (大きいループ) を持ち、あなたは成果に届くまで小さいタスクを作って回し続けます (小さいループ)。先に効くタスクを画面に並べ、書類や作業はその後です。私は画面にタスクが並ぶのを待っています。",
    "",
    "1. 1回で読む",
    `- list_goals に goalId: ${id} を渡して1回呼ぶ。このタスクとその下が、完了の基準・現状・コメントと資料の件数つきで返る。comments が 1 件以上のものだけ list_comments を読み、0 のものは開かない`,
    "- get_goal はこのタスクだけ1回。上の目標の名前 (ancestors) を見て、上の成果に寄与しないなら、そこで止めて理由を伝える",
    `- こつこつを読む道具か書く道具が無ければ何もせず「こつこつが未接続です。${mcpConnectHint()}」とだけ返す`,
    "",
    "2. 足りない数字を出す",
    "- 成果を数字1つと期日で掴む (例: 問い合わせ 月3件・入金・先方が本番で毎日使っている)。完了の基準が「記事を週2本」のような作業の量なら、それは手段なので、上の目標の結果の数字に置き換えて考える",
    "- 目標 − 今 = 足りない数字。いま待っている物が全部うまくいっても届くかを計算し、届かない分を埋められる所を探す。流れが段に分かれるなら (例: 表示→相談→商談→受注)、率を戻したとき成果が一番増える段を1つ選ぶ",
    "- ここで使うのは、こつこつに書いてある数字と、すぐ取れる実データだけ。原因が分からない所は、調べ終わるまで待たず「原因を実データで確かめる」を、今の数字が取れない所は「測れるようにする」を、1本目のタスクにする",
    "",
    "3. すぐ並べる",
    "- 並べる先は、このタスク。下の目標に分かれていれば、その成果の数字を持つ目標の下",
    "- add_subtasks を1回呼び (無ければ add_subtask で1本ずつ)、成果の数字が一番動く順に最大5本を入れる。担当・期限・closes (成果の行) を付け、completion_criteria には作る物と、成果のどの数字がいつまでにどう動けば効いたと言えるかを書く。今から手を付ける物は start: true。state_note に、足りない数字と一番効く1本を書く",
    "- タスクは、数字を動かす行動で書く (「送って返事をもらう」「訪問して決めてもらう」)。文面や資料を作るのは、その行動の手順 (add_steps) にする。担当は、その行動をする人にする",
    "- 成果の数字が動くと言えない物は入れない。同じ打ち手が既にあれば足さずにそれを進める。前からあった、私以外の人の担当のタスクは触らない。今並べたタスクは、担当が別の人でも下準備まで進めてよい",
    "- 並べたら、足りない数字と一番効く1本を2行で私に伝え、返事を待たずに 4 へ進む",
    "",
    "4. どんどん進める",
    `- 互いの結果を待たないタスクは同時に進める (最大5本)。手順は add_steps、1つ終わるごとに check_step、終えたら complete_subtask (parent_current_state に成果の数字の今を書く)。コミットするときはメッセージに \`Task: ${id}\` を入れる`,
    "- AI でできる物は、その場で成果物まで作って閉じる。人がやる物は、送るだけ・押すだけの所まで作る",
    "- 作業に要るファイルは、今いるフォルダと、タスクに書かれたパスだけを見る。ホームフォルダ全体を探し回らず、書かれていなければ聞く",
    "",
    "向いている AI に振る (あなたが頭。分解・判断・結果の確かめは自分でやる)",
    "- 1分で済む物は振らずに自分でやる。振るときは、人に出す文章・コード・重い判断 → Claude のサブエージェント / 調べもの・手順が決まった作業・画像づくり → Codex / 動画・音声・何百ページの資料 → Gemini。どれに振るかは私に聞かず決め、振り先を1行で知らせる",
    "- Codex と Gemini は、振る物が出たときに初めて確かめる (`codex exec`・`agy -p` に「OK とだけ返す」と頼む)。Codex が既定のモデルで落ちたら ~/.codex/models_cache.json で visibility が list のモデルを `-m` で2つまで試す。Codex は返るまで1〜2分かかることがあるので、裏で確かめて3分は待ち、待つ間もほかのタスクを進める。通らない AI は無いものとして Claude でやり、設定は頼まない",
    "- 呼び方: `codex --search exec -m <通ったモデル> -s workspace-write --skip-git-repo-check -C <作業フォルダ> \"<指示>\" </dev/null` (--search は調べもののときだけ)、`agy --sandbox -p \"<指示>\"` (渡すファイルだけを入れた使い捨てフォルダで)。裏で動かし、10分で返らなければ止めて Claude がやる",
    "- 渡すときは、やること・完了の基準・触ってよいファイルを書く。外への送信・公開・削除はさせない。Gemini に個人情報・お客様の情報・鍵は渡さない。start_task (agent は Claude Code / Codex / Gemini)・check_step・complete_subtask はあなたが付け、結果は実物で確かめる",
    "",
    "5. 測り直して、また並べる",
    "- 成果の数字を測り直し、効いたかを現状に書く。届いていなければ、なぜかの仮説を2〜3個立てて実データで1つずつ当て、合わない物を捨てる。残った原因をもとに 2 へ戻り、次の効くタスクを並べる。成果に届くまで繰り返す",
    "",
    "止まるのは次のときだけ",
    "- 成果の数字に届いた: 完了の基準の各行を ○× で報告する",
    "- 外への送信・公開・金銭・契約・本番データの削除: 実行する前に私の承認を取る。待つ間も、ほかのタスクは進める",
    "- 完了の基準を書き換えたいとき: 前後を見せて「これでいいですか」と1回聞く",
    "- 結果が出るまで日数がかかる (返信・検索順位など): 今できる打ち手を出し切り、判定日と測り方を現状に書く",
    "- 人にしか決められない判断が要る",
    "承認や判断を待つタスクは、現状の1行目に何ができたか、「ボール: <私の名前> (何の確認か)」の行を書く (一覧の一番上に「確認待ち」で出る)。全体を止めるときは、成果の数字の今・試した打ち手と効き目・次の一手を現状に書き、同じ内容をこのタスクに send_chat する。",
  ].join("\n");
}

// デスクトップアプリを開くリンク。スマホでは開けないので PC 幅だけ出す
// スマホ用の短い指示文。iPhone の Claude アプリに渡すと、長い URL (5000文字超) では指示文が入ったり入らなかったりした
// (2026-09-29 黒崎)。細かい手順はこつこつ MCP の運用ルールとして接続した AI に毎回渡っているので、ここでは要点だけ書く
function shortPromptFor(id: string, name: string): string {
  const n = name.length > 60 ? name.slice(0, 60) + "…" : name;
  return `こつこつのタスク「${n}」(id: ${id}) を、成果が出るまで進めてください。先に効くタスクを並べ、作業はその後です。1) list_goals に goalId でこの id を渡して1回で読む (comments が 0 の物は開かない) 2) 成果を数字1つと期日で掴み、足りない数字を出す。待っている物が全部うまくいっても届かない分を、どこで埋めるか選ぶ。原因が不明なら「原因を実データで確かめる」、数字が取れないなら「測れるようにする」を1本目にする 3) add_subtasks を1回呼び、成果が動く順に最大5本を担当・期限つきで入れる。タスクは「送って返事をもらう」のように数字を動かす行動で書き、資料作りはその手順にする 4) 返事を待たずに進める。AI でできる物は作って complete_subtask、人がやる物は押すだけの所まで作る。互いに待たない物は同時に、向いている AI に振る (文章・コード・判断は Claude、調べもの・画像は Codex、動画・長い資料は Gemini。使えなければ Claude) 5) 測り直して 2 に戻る。止まるのは、外への送信・公開・金銭・契約・本番データの削除の承認、完了の基準の書き換え、結果待ち、人にしか決められない判断だけ。止まるときは成果の今と次の一手を現状に書いてください。`;
}

const NEW_TAB = { target: "_blank", rel: "noopener noreferrer" };
const MAIN = "items-center gap-1.5 rounded-l-full pl-3 pr-2.5 py-1 text-[12.5px] font-bold text-white hover:opacity-85 transition-opacity";
const ITEM = "items-center gap-3 w-full text-left px-4 py-2.5 text-sm font-bold hover:bg-[var(--hover)]";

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
  const def = useDefaultAi();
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
  const app = APPS.find((a) => a.key === def); // 無ければブラウザ
  const web = cloudUrl(text, repo.trim());
  const repoOk = REPO_RE.test(repo.trim());
  return (
    <div ref={ref} className="relative flex items-center">
      {/* 選ばせずに、設定 › 個人設定 で選んだ AI を開く (最初は Claude Code。頭になって使える Codex・Gemini に振る)。スマホは Claude アプリに渡す */}
      <a
        href={app ? app.url(app.short ? qShort : q) : web}
        {...(app ? {} : NEW_TAB)}
        onClick={copy}
        title={`${app ? app.label : "ブラウザの Claude"} を指示文入りで開きます。開く AI は 設定 › 個人設定 で変えられます`}
        className={`hidden md:inline-flex ${MAIN}`}
        style={{ background: "var(--foreground)" }}
      >
        <AiLogo kind={app?.logo ?? "claude"} size={15} />
        AIで進める
      </a>
      <a
        href={app ? mobileAppUrl(qShort, repo.trim()) : web}
        {...(app ? {} : NEW_TAB)}
        onClick={copy}
        className={`inline-flex md:hidden ${MAIN}`}
        style={{ background: "var(--foreground)" }}
      >
        <AiLogo kind="claude" size={15} />
        AIで進める
      </a>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label="使う AI を選ぶ"
        title="使う AI を選ぶ"
        className="inline-flex self-stretch items-center rounded-r-full pl-1.5 pr-2.5 text-white hover:opacity-85 transition-opacity"
        style={{ background: "var(--foreground)", borderLeft: "1px solid rgba(255,255,255,.28)" }}
      >
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M6 9l6 6 6-6" /></svg>
      </button>
      {open && (
        <div role="menu" className="absolute top-full left-0 md:left-auto md:right-0 mt-1 z-20 w-[min(270px,calc(100vw-48px))] card py-1" style={{ boxShadow: "var(--shadow-pop)" }}>
          {/* PC: デスクトップアプリを指示文入りで開く */}
          {APPS.map((a) => (
            <a
              key={a.key}
              role="menuitem"
              href={a.url(a.short ? qShort : q)}
              onClick={() => { copy(); setOpen(false); }}
              title={a.short ? "指示文をコピーして開きます。入力欄が空なら貼り付けてください" : undefined}
              className={`hidden md:flex ${ITEM}`}
            >
              <AiLogo kind={a.logo} size={20} />{a.label}
            </a>
          ))}
          {/* スマホの Claude アプリに指示文とリポジトリを直接渡す (公式のモバイル用リンク) */}
          <a role="menuitem" href={mobileAppUrl(qShort, repo.trim())} onClick={() => { copy(); setOpen(false); }} className={`flex md:hidden ${ITEM}`}>
            <AiLogo kind="claude" size={20} />Claude
          </a>
          {/* アプリに渡さずブラウザで開く。指示文が確実に入る */}
          <a role="menuitem" href={web} {...NEW_TAB} onClick={() => { copy(); setOpen(false); }} className={`flex ${ITEM}`}>
            <AiLogo kind="claude" size={20} />Claude（ブラウザ）
          </a>
          <button type="button" role="menuitem" onClick={() => { void copyOnly(); }} className={`flex ${ITEM} border-t`} style={{ borderColor: "var(--border)", color: copied === "ng" ? "var(--danger)" : undefined }}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="shrink-0" aria-hidden><rect x="9" y="9" width="11" height="11" rx="2" /><path d="M5 15V6a2 2 0 0 1 2-2h8" /></svg>
            {copied === "ok" ? "コピーしました" : copied === "ng" ? "コピーできませんでした" : "指示文をコピー"}
          </button>
          <label className="block px-4 pt-2.5 pb-2 text-[11px] border-t" style={{ color: "var(--muted)", borderColor: "var(--border)" }}>
            スマホ・ブラウザの Claude で使うリポジトリ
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
        </div>
      )}
    </div>
  );
}
