"use client";

// 「AI ごとの大きいボタン1つ」で こつこつ を繋ぐ欄。設定 → AIと繋ぐ と、登録直後の「はじめの設定（おすすめ）」で使う。
// 最初に見せるのは大きいボタンだけ。押した瞬間に
// 接続用URLをコピーして、その AI の「追加」の画面を開く。手順の説明と画像は「うまくいかないとき」に畳む。
// 繋がると (MCP の initialize の記録が付くと) この欄が「繋がりました」に変わる。
// 繋ぎ方は 2026-12-11 に各社の公式と実機で確かめたもの:
//   - Claude (と Claude Duet): ?modal=addCustomConnector で「カスタムコネクタを追加」を直接開く (ClaudeConnect.tsx)。
//     Duet は claude.ai の中 (/duet) で動き、Claude アカウントに足したコネクタをそのまま使う
//   - ChatGPT・Dots: chatgpt.com/plugins の「追加」→「カスタム MCP サーバーを追加」。
//     作成→接続する→「@こつこつ」から list_my_tasks が返るまで確かめた。Dots も dot の会話の「@こつこつ」で使えた
//   - Cursor (Grok Build): cursor://anysphere.cursor-deeplink/mcp/install?name=..&config=<base64 を URL エンコード>
//     (docs.grok.com/build/agents-window/mcp/install-links)。cursor-agent で OAuth→ツール一覧まで確かめた
//   - Grok Bot (Anysphere の com.anysphere.sand): 導入リンクは無い。コネクタ → カスタムコネクタを追加 → サーバー URL
//   - Muse (Meta): URL を入れる欄が無く、Muse に頼んでコネクターを作らせる。OAuth が通るかは未確認なのでキー入りURLを渡す
import type * as React from "react";
import { useEffect, useRef, useState } from "react";
import { CLAUDE_ADD_URL, ClaudeHelp } from "./ClaudeConnect";
import { OpenButton, claudeCodeUrl, codexUrl } from "./IntegrationGuide";
import { claudeCodeSetupPrompt, codexSetupPrompt } from "../lib/integrations";
import { getMyApiKey, getMyMcpStatus, regenMyApiKey, type McpStatus } from "../lib/addness";

type Ai = "claude" | "chatgpt" | "grok" | "grokbot" | "muse" | "claudeCode" | "codex";

const OTHER_AIS: { key: Ai; label: string }[] = [
  { key: "grokbot", label: "Grok Bot" },
  { key: "muse", label: "Muse" },
  { key: "claudeCode", label: "Claude Code" },
  { key: "codex", label: "Codex" },
];

const CHATGPT_PLUGINS_URL = "https://chatgpt.com/plugins";
// Grok Bot をアプリで開く (コネクタを足すリンクは無いので、開くだけ)
const GROKBOT_URL = "grokbot://app/v1/sidebar";

/** Cursor (Grok Build) に MCP サーバーを足すリンク。設定は mcp.json の1件分と同じ形 */
export function grokInstallUrl(url: string): string {
  const config = btoa(JSON.stringify({ url }));
  return `cursor://anysphere.cursor-deeplink/mcp/install?name=kotsukotsu&config=${encodeURIComponent(config)}`;
}

/** Muse に貼る依頼文。キー入りURLなので、認証情報として保存させ、ほかに書き出させない */
export function musePrompt(keyUrl: string): string {
  return [
    "こつこつ (ゴールとタスクの管理ツール) を、あなたのカスタムコネクターとして繋いでください。",
    "",
    "- 種類: MCP サーバー (Streamable HTTP)",
    `- URL: ${keyUrl}`,
    "- 認証: 要りません (URL に私専用の鍵が入っています)。この URL は認証情報として保存し、会話・メモ・ほかの場所に書き出さないでください",
    "",
    "繋がったら、こつこつの list_my_tasks を1回だけ呼んで、私のタスクが読めたことを報告してください。書き込みはまだしないでください。",
  ].join("\n");
}

/** コピーできたか。押した瞬間 (ユーザーの操作の中) に textarea でコピーし、だめなら clipboard API に頼む。
 *  ボタンはそのまま別タブを開くので、非同期の失敗もここで受けて false を返す (投げっぱなしにしない) */
async function copy(text: string): Promise<boolean> {
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    ta.remove();
    if (ok) return true;
  } catch {
    /* 下の clipboard API へ */
  }
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

// どの AI から繋がったかの見分け (MCP の initialize の clientInfo.name)。押したボタンと違う AI から
// 繋がった時に「連携完了」を出さないためのもの。知らない名前は、押したボタンの AI として受け取る
const ACCEPT: Record<Ai, RegExp> = {
  claude: /claude(?!-code)|anthropic/i,
  claudeCode: /claude-code/i,
  chatgpt: /openai|chatgpt/i,
  grok: /cursor|grok/i,
  grokbot: /cursor|grok|sand/i,
  codex: /codex/i,
  muse: /muse|meta/i,
};
const AI_LABEL: Record<Ai, string> = {
  claude: "Claude", claudeCode: "Claude Code", chatgpt: "ChatGPT", grok: "Cursor", grokbot: "Grok Bot", codex: "Codex", muse: "Muse",
};
function fromPressedAi(ai: Ai, client: string | null): boolean {
  if (!client) return true;
  if (ACCEPT[ai].test(client)) return true;
  return !(Object.keys(ACCEPT) as Ai[]).some((k) => k !== ai && ACCEPT[k].test(client));
}

type Watch = { ai: Ai; baseAt: string | null; until: number };

/** 繋がっているか、と、ボタンを押したあとに新しく繋がったか。
 *  MCP は AI が繋ぎに来るたび (initialize) に時刻とアプリ名を記録する。ボタンを押した時点の時刻を覚えておき、
 *  それより新しい記録が付いたら「連携完了」 */
function useMcpStatus(watch: Watch | null): { status: McpStatus; done: { ai: Ai; client: string | null } | null; waiting: boolean } {
  const [status, setStatus] = useState<McpStatus>({ connected: false, at: null, client: null });
  const [done, setDone] = useState<{ ai: Ai; client: string | null } | null>(null);
  const [waiting, setWaiting] = useState(false);
  useEffect(() => {
    let alive = true;
    let t: ReturnType<typeof setTimeout> | null = null;
    const tick = async () => {
      let keep = true;
      try {
        const s = await getMyMcpStatus();
        if (!alive) return;
        setStatus(s);
        if (watch && s.at && s.at !== watch.baseAt && fromPressedAi(watch.ai, s.client)) {
          setDone({ ai: watch.ai, client: s.client });
          keep = false;
        } else if (!watch && s.connected) {
          keep = false;
        }
      } catch {
        if (!alive) return; // 失敗は api() がバナーで知らせる。間を空けて見直す
      }
      if (watch && Date.now() > watch.until) keep = false;
      if (keep) t = setTimeout(tick, document.hidden ? 15000 : 4000);
      else setWaiting(false);
    };
    setDone(null);
    setWaiting(!!watch);
    void tick();
    return () => { alive = false; if (t) clearTimeout(t); };
  }, [watch]);
  return { status, done, waiting };
}

function Steps({ items }: { items: React.ReactNode[] }) {
  return (
    <ol className="flex flex-col gap-2">
      {items.map((body, i) => (
        <li key={i} className="flex gap-2 text-[13px] leading-relaxed" style={{ color: "var(--foreground-soft)" }}>
          <span className="flex-none font-bold" style={{ color: "var(--foreground)" }}>{"①②③④⑤⑥"[i]}</span>
          <span>{body}</span>
        </li>
      ))}
    </ol>
  );
}

function Note({ children }: { children: React.ReactNode }) {
  return <div className="mt-3 text-[12px] leading-relaxed" style={{ color: "var(--muted)" }}>{children}</div>;
}

/** 押したあとに出す「次にやること」(番号つきで縦に並べる) と、畳んだ詳しい手順。
 *  2026-12-11 初見の見直し: 1行に詰めると欄の場所が分からない、コピーできたかが見えない */
function Next({ copied, line, steps, img, children }: { copied?: boolean | null; line?: React.ReactNode; steps?: React.ReactNode[]; img?: { src: string; alt: string }; children?: React.ReactNode }) {
  return (
    <div className="mt-3 rounded-[10px] border px-3.5 py-3" style={{ borderColor: "var(--accent)", background: "var(--accent-soft)" }}>
      {copied === true && <div className="mb-2 text-[12.5px] font-bold" style={{ color: "#1b7a43" }}>✓ 接続用URLをコピーしました</div>}
      {line && <div className="text-[13px] leading-relaxed" style={{ color: "var(--foreground)" }}>{line}</div>}
      {steps && (
        <>
          <div className="mb-2 text-[12.5px] font-bold" style={{ color: "var(--foreground)" }}>開いた画面で、次の順に</div>
          <Steps items={steps} />
        </>
      )}
      {img && <img src={img.src} alt={img.alt} loading="lazy" className="mt-3 rounded-[10px] border" style={{ borderColor: "var(--border)", maxWidth: "min(100%, 320px)" }} />}
      {children && (
        <details className="mt-2">
          <summary className="cursor-pointer text-[12px]" style={{ color: "var(--muted)" }}>うまくいかないとき</summary>
          <div className="mt-3">{children}</div>
        </details>
      )}
    </div>
  );
}

/** 大きいボタン。押した瞬間に接続用URLをコピーしてリンクを開く */
function BigButton({ href, title, sub, dark, onPress }: { href: string; title: string; sub: string; dark?: boolean; onPress: () => void }) {
  const external = href.startsWith("http");
  return (
    <a
      href={href}
      target={external ? "_blank" : undefined}
      rel={external ? "noopener noreferrer" : undefined}
      onClick={onPress}
      className="block rounded-[12px] border px-3 py-3 text-center"
      style={dark ? { background: "#0b0b0d", borderColor: "#0b0b0d", color: "#fff" } : { background: "#fff", borderColor: "var(--border-strong)", color: "var(--foreground)" }}
    >
      <div className="text-[15px] font-bold">{title}</div>
      <div className="text-[11px]" style={{ opacity: 0.7 }}>{sub}</div>
    </a>
  );
}

/**
 * url: 接続先 (kotukotu.app なら全員共通の URL、自分で立てたこつこつならキー入りURL)
 * official: 共通URL + ブラウザでログイン が使えるか
 * keyBase: キー入りURLの前半 (…/mcp)。Muse を選んだ時に、自分のキー (メンバーごとのキー) を足す
 * connectedHint: 繋がったときに添える一言 (はじめの設定では「次は2へ」)
 */
export default function AiConnect({ url, official, keyBase, connectedHint }: { url: string; official: boolean; keyBase: string; connectedHint?: string }) {
  const [ai, setAi] = useState<Ai | null>(null);
  const [watch, setWatch] = useState<Watch | null>(null);
  const { status: conn, done, waiting } = useMcpStatus(watch);
  const doneRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!done) return;
    doneRef.current?.scrollIntoView({ block: "center", behavior: "smooth" });
    const was = document.title;
    document.title = `✓ ${AI_LABEL[done.ai]} と連携完了 - こつこつ`;
    const back = setTimeout(() => { document.title = was; }, 15000);
    return () => { clearTimeout(back); document.title = was; };
  }, [done]);
  const [others, setOthers] = useState(false);
  const [copied, setCopied] = useState<boolean | null>(null);
  const [ownKeyUrl, setOwnKeyUrl] = useState<string>("");
  const [keyError, setKeyError] = useState(false);
  const [museCopied, setMuseCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);

  useEffect(() => {
    if (ai !== "muse" || ownKeyUrl) return;
    let alive = true;
    getMyApiKey()
      .then((t) => { if (alive) setOwnKeyUrl(`${keyBase}/${t}`); })
      .catch(() => { if (alive) setKeyError(true); });
    return () => { alive = false; };
  }, [ai, ownKeyUrl, keyBase]);

  // 押したあと10分のあいだ、新しく繋がるのを待つ
  function startWatch(next: Ai) {
    setWatch({ ai: next, baseAt: conn.at, until: Date.now() + 10 * 60 * 1000 });
  }

  function press(next: Ai, copyUrl = true) {
    setAi(next);
    startWatch(next);
    if (!copyUrl) return setCopied(null);
    setCopied(true);
    void copy(url).then((ok) => { if (!ok) setCopied(false); });
  }

  async function regenMuseKey() {
    if (!window.confirm("作り直すと、今のキー入りURLで繋いだ AI (Muse など) は使えなくなります。続けますか？")) return;
    try {
      setOwnKeyUrl(`${keyBase}/${await regenMyApiKey()}`);
      setMuseCopied(false);
    } catch {
      setKeyError(true);
    }
  }

  const ccPrompt = claudeCodeSetupPrompt(url, official);
  const cxPrompt = codexSetupPrompt(url, official);
  // コピーできなかったときは、畳んだ手順の中ではなくこの手順の中に URL を出す
  const pasteTo = copied === false
    ? <>次の URL をコピーし（<span className="break-all font-mono">{url}</span>）、</>
    : null;
  const consent = official ? <>こつこつの画面が開いたら<strong>「接続する」</strong></> : <>これで繋がります</>;
  const consentStep = official ? <>こつこつの画面が開いたら<strong>「接続する」</strong>。これで繋がります</> : <>これで繋がります</>;

  return (
    <div>
      {done ? (
        <div ref={doneRef} className="mb-3 rounded-[12px] border px-4 py-4 text-center" style={{ background: "#e8f6ee", borderColor: "#1b7a43", color: "#1b7a43" }} aria-live="assertive">
          <div className="text-[18px] font-bold">✓ {AI_LABEL[done.ai]} と連携完了しました</div>
          <div className="mt-1 text-[13px]">{AI_LABEL[done.ai]} で「こつこつのタスクは？」と聞いてみてください。{connectedHint ?? ""}</div>
        </div>
      ) : watch && waiting ? (
        <div className="mb-3 rounded-[10px] px-3 py-2.5 text-[12.5px]" style={{ background: "#f5f5f6", color: "var(--muted)" }} aria-live="polite">
          {AI_LABEL[watch.ai]} での連携を待っています… 繋がると、ここに「連携完了しました」と出ます。
        </div>
      ) : conn.connected ? (
        <div className="mb-3 rounded-[10px] px-3 py-2.5 text-[13px] font-bold" style={{ background: "#e8f6ee", color: "#1b7a43" }} aria-live="polite">
          繋がりました{conn.at ? `（${new Date(conn.at).toLocaleString("ja-JP", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" })}）` : ""}{connectedHint ? `。${connectedHint}` : ""}
          <div className="mt-0.5 text-[11.5px] font-normal" style={{ color: "#1b7a43" }}>ほかの AI にも繋ぐときは、下のボタンをもう一度押してください。</div>
        </div>
      ) : null}

      <div className="mb-2 text-[13px] font-bold" style={{ color: "var(--foreground)" }}>どの AI に繋ぎますか？</div>
      <div className="grid grid-cols-2 gap-2">
        <BigButton href={CLAUDE_ADD_URL} title="Claude で繋ぐ" sub="おすすめ・無料プランで可" dark onPress={() => press("claude")} />
        <BigButton href={CHATGPT_PLUGINS_URL} title="ChatGPT で繋ぐ" sub="ChatGPT を使っている人" dark onPress={() => press("chatgpt")} />
        <BigButton href={grokInstallUrl(url)} title="Cursor で繋ぐ" sub="プログラムを書く人向け" onPress={() => press("grok", false)} />
        <button
          type="button"
          onClick={() => setOthers((v) => !v)}
          className="rounded-[12px] border px-3 py-3 text-center"
          style={{ background: "#fff", borderColor: "var(--border-strong)", color: "var(--foreground)" }}
          aria-expanded={others}
        >
          <div className="text-[15px] font-bold">ほかの AI</div>
          <div className="text-[11px]" style={{ color: "var(--muted)" }}>分からなければ気にしなくて大丈夫</div>
        </button>
      </div>
      {others && (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {OTHER_AIS.map((a) => (
            <button
              key={a.key}
              type="button"
              onClick={() => { setAi(a.key); setCopied(null); startWatch(a.key); }}
              className="chip"
              style={ai === a.key ? { borderColor: "var(--accent)", color: "var(--accent)" } : undefined}
            >
              {a.label}
            </button>
          ))}
        </div>
      )}

      {ai === "claude" && (
        <Next
          copied={copied}
          steps={[
            <>「カスタムコネクタを追加」の画面が出ていなければ、右上の<strong>「追加」</strong>→<strong>「カスタムコネクタを追加」</strong></>,
            <>「名前」の欄に<strong>こつこつ</strong>と入力</>,
            <>{pasteTo}<strong>「MCP サーバー URL」</strong>の欄をクリックして、貼り付け（⌘+V。Windows は Ctrl+V）</>,
            <><strong>「続ける」</strong>→<strong>「連携させる」</strong>を押す</>,
            <>{consentStep}</>,
          ]}
        >
          <ClaudeHelp />
          <Note>Claude Duet でも、ここで繋いだ こつこつ がそのまま使えます。接続用URL: <span className="break-all font-mono">{url}</span></Note>
        </Next>
      )}

      {ai === "chatgpt" && (
        <Next
          copied={copied}
          steps={[
            <>右上の<strong>「追加」</strong>→<strong>「カスタム MCP サーバーを追加」</strong></>,
            <>「名前」の欄に<strong>こつこつ</strong>と入力</>,
            <>{pasteTo}<strong>「サーバーURL」</strong>の欄をクリックして、貼り付け（⌘+V。Windows は Ctrl+V）</>,
            <>下の<strong>「理解したうえで続けます」</strong>にチェック →<strong>「プラグインとして作成」</strong>→<strong>「こつこつ に進む」</strong></>,
            <>{consentStep}</>,
          ]}
        >
          <Steps
            items={[
              <>認証は<strong>OAuth</strong>のままで構いません</>,
              <>使うときはチャットで<strong>「@こつこつ」</strong>と打って選び、「今日のタスクは？」と聞きます。ChatGPT の <strong>Dots</strong> でも、dot の会話で「@こつこつ」と打てば使えます</>,
            ]}
          />
          <Note>追加は ChatGPT の Web 版でします。会社のワークスペースでは、管理者の許可が要ることがあります。接続用URL: <span className="break-all font-mono">{url}</span></Note>
        </Next>
      )}

      {ai === "grok" && (
        <Next line={official ? <>開いた Cursor で<strong>「Install」</strong>を押し、ブラウザでこつこつの画面が開いたら<strong>「接続する」</strong>。</> : <>開いた Cursor で<strong>「Install」</strong>を押せば繋がります。</>}>
          <Steps
            items={[
              <>Cursor が開かないときは、Cursor (Grok Build) のアプリを入れてからもう一度押してください</>,
              <>ターミナルの cursor-agent でも、同じ設定のまま <span className="font-mono">cursor-agent mcp login kotsukotsu</span> で使えます</>,
            ]}
          />
        </Next>
      )}

      {ai === "grokbot" && (
        <div className="mt-3">
          <BigButton href={GROKBOT_URL} title="Grok Bot で繋ぐ" sub="URL をコピーして Grok Bot を開きます" dark onPress={() => press("grokbot")} />
          <Next line={<>Grok Bot の<strong>「コネクタ」</strong>→<strong>「カスタムコネクタを追加」</strong>。名前に<strong>こつこつ</strong>、<strong>サーバー URL に貼り付け</strong>て追加 → {consent}。</>}>
            <Note>Grok Bot のパソコンのアプリ用です。Grok Bot にログインしてから進めてください。接続用URL: <span className="break-all font-mono">{url}</span></Note>
          </Next>
        </div>
      )}

      {ai === "muse" && (
        <div className="mt-3">
          <button
            type="button"
            disabled={!ownKeyUrl}
            onClick={() => { void copy(musePrompt(ownKeyUrl)).then(setMuseCopied); }}
            className="btn-dark block w-full text-center"
          >
            Muse への依頼文をコピー
          </button>
          <Next line={keyError ? <>あなたのキーを読み込めませんでした。ページを開き直してください。</> : museCopied ? <>コピーしました。Muse の会話に貼り付けて送ってください。Muse がこつこつを繋ぎ、タスクが読めたかを返します。</> : ownKeyUrl ? <>押すと、Muse に繋いでもらうための依頼文がコピーされます。Muse の会話に貼って送るだけです。</> : <>読み込み中…</>}>
            <Note>Muse には URL を入れる欄が無いので、Muse に頼んで繋いでもらいます。依頼文にはあなた専用のキー入りURLが入っています。人に見せないでください。</Note>
            {ownKeyUrl && <button type="button" className="chip mt-2" onClick={regenMuseKey}>漏れたとき: キーを作り直す</button>}
          </Next>
        </div>
      )}

      {(ai === "claudeCode" || ai === "codex") && (
        <div className="mt-3">
          <div className="flex [&>a]:w-full">
            {ai === "claudeCode" ? (
              <OpenButton href={claudeCodeUrl(ccPrompt)} text={ccPrompt} label="Claude Code で繋ぐ" dark />
            ) : (
              <OpenButton href={codexUrl(cxPrompt)} text={cxPrompt} label="Codex で繋ぐ" dark />
            )}
          </div>
          <Next line={<>押すと、繋ぐための指示文が入った状態でアプリが開きます。送信を押すと AI が繋ぎ、{official ? <>ブラウザでこつこつの画面が開いたら<strong>「接続する」</strong></> : <>アプリを開き直すと使えます</>}。</>} />
        </div>
      )}
    </div>
  );
}
