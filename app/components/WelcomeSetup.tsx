"use client";

// 新規登録の直後 (/?welcome=1) と、ゴールがまだ無いトップに出す「はじめの設定（おすすめ）」。
// こつこつは AI に繋いで使うのが前提なので、登録した時点で ① 使っている AI に繋ぐ ② AI に最初のゴールを
// 一緒に作らせる ③ (Claude Code の人は) ふだんの道具もまとめて繋がせる、の順におすすめを出す。
// どれもボタン1つ。こつこつ側で勝手にゴールや設定を作らず、本人の AI が本人に聞きながら作る。
import { useEffect, useRef, useState } from "react";
import AiConnect from "../settings/AiConnect";
import { MCP_SHARED, mcpEndpoint, sharedLoginAvailable } from "../settings/ApiKeyTab";
import { OpenButton, claudeCodeUrl } from "../settings/IntegrationGuide";
import { setupAllPrompt } from "../lib/aiSetup";
import { getMyApiKey } from "../lib/addness";

export const FIRST_PROMPT = [
  "こつこつ を使い始めます。おすすめの形で、最初の設定を手伝ってください。",
  "",
  "1. 私の仕事について3つだけ質問する (どんな仕事か・今いちばん進めたいこと・いつまでに)",
  "2. 答えから最初のゴールを1つ決め、完了の基準 (数字・期日・成果物の名前が入った行) と今の状態を案にして見せる",
  "3. 私が OK したら、こつこつにそのゴールを作り、すぐ手を付けられるタスクを3つまで足す",
  "4. 最後に、明日からは「今日のタスク」と声をかければ一緒に進められることを伝えて止まる",
].join("\n");

function Step({ n, title, sub, children }: { n: number; title: string; sub: string; children: React.ReactNode }) {
  return (
    <li className="flex gap-3">
      <span className="flex h-6 w-6 flex-none items-center justify-center rounded-full text-[12px] font-bold text-white" style={{ background: "var(--accent)" }}>{n}</span>
      <div className="min-w-0 flex-1">
        <div className="text-[14px] font-bold" style={{ color: "var(--foreground)" }}>{title}</div>
        <div className="mb-3 text-[12px] leading-relaxed" style={{ color: "var(--muted)" }}>{sub}</div>
        {children}
      </div>
    </li>
  );
}

export default function WelcomeSetup({ onClose }: { onClose?: () => void }) {
  const [official, setOfficial] = useState(true);
  const [url, setUrl] = useState(MCP_SHARED);
  const [keyBase, setKeyBase] = useState("");
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);

  useEffect(() => {
    const shared = sharedLoginAvailable();
    const base = mcpEndpoint();
    setOfficial(shared);
    setKeyBase(base);
    if (shared) return;
    // 自分で立てたこつこつは共通URLのログインが使えないので、本人のキー入りURLで繋ぐ
    let alive = true;
    getMyApiKey().then((t) => { if (alive) setUrl(`${base}/${t}`); }).catch(() => { if (alive) setUrl(""); });
    return () => { alive = false; };
  }, []);

  async function copyFirst() {
    try { await navigator.clipboard.writeText(FIRST_PROMPT); } catch { /* 下に全文を出している */ }
    setCopied(true);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopied(false), 3000);
  }

  const toolsPrompt = setupAllPrompt(url, official);

  return (
    <section className="card w-full p-5 text-left md:p-6">
      <div className="mb-1 flex items-start justify-between gap-3">
        <h2 className="text-[16px] font-bold">はじめの設定（おすすめ）</h2>
        {onClose && <button type="button" className="chip flex-none" onClick={onClose}>あとで</button>}
      </div>
      <p className="mb-2 text-[13px] leading-relaxed" style={{ color: "var(--foreground-soft)" }}>
        いつも使っている AI に こつこつ を繋ぐと、AI に「今日のタスクは？」と聞くだけで、やることの一覧・期限・進み具合を答えてくれます。
        「〇〇の件、終わった」と言えば、AI がタスクを完了にして記録します。
      </p>
      <p className="mb-5 text-[12px] leading-relaxed" style={{ color: "var(--muted)" }}>
        AI を繋がなくても、この画面だけでゴールとタスクは使えます。上から順に、どれもボタン1つです。あとからでも 左の「設定」→「AIと繋ぐ」でできます。
      </p>
      <ol className="flex flex-col gap-6">
        <Step n={1} title="いつも使っている AI に繋ぐ" sub="ボタンを押すと、その AI の追加の画面が開きます。パソコンでやるのがいちばん確実です。">
          {url ? <AiConnect url={url} official={official} keyBase={keyBase} connectedHint="次は2へ" /> : (
            <div className="text-[12.5px]" style={{ color: "var(--muted)" }}>接続用URLを読み込めませんでした。設定 → AIと繋ぐ を開いてください。</div>
          )}
        </Step>
        <Step n={2} title="AI に最初の一言を送る" sub="繋いだ AI で新しい会話を開き、入力欄に貼って送ってください。AI が3つ質問してから、最初のゴールとタスクを一緒に作ってくれます。">
          <button type="button" className="btn-dark w-full" onClick={copyFirst}>{copied ? "コピーしました。AI に貼って送ってください" : "最初の一言をコピー"}</button>
          <pre className="mt-2 rounded-[8px] px-3 py-2.5 text-[12px] leading-relaxed" style={{ background: "#f5f5f6", color: "var(--foreground-soft)", whiteSpace: "pre-wrap" }}>{FIRST_PROMPT}</pre>
        </Step>
        <Step n={3} title="ふだんの道具もまとめて繋いでもらう（Claude Code を使う人）" sub="Chatwork・Gmail・Notion・GitHub などを AI に繋ぐと、AI が先方とのやり取りを読んでタスクの「今の状態」を書いてくれます。使っているものを聞いてから入れます。">
          <div className="hidden md:flex [&>a]:w-full">
            <OpenButton href={claudeCodeUrl(toolsPrompt)} text={toolsPrompt} label="Claude Code にまとめて入れてもらう" />
          </div>
          <div className="text-[12px] md:hidden" style={{ color: "var(--muted)" }}>パソコンの Claude Code で使います。パソコンで開いてください。</div>
        </Step>
      </ol>
    </section>
  );
}
