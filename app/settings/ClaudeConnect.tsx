"use client";

// 「Claude で繋ぐ」ボタンと4手の案内。Claude の無料プランでも使える (自分で足せるコネクタは1つまで)。
// 押すと接続用URLをコピーして Claude のコネクタ画面を新しいタブで開く。Claude 側に
// 「カスタムコネクタを追加」を直接開くリンクは無いので、そこから先は画像つきで案内する。
// 設定 → AIと繋ぐ と、登録直後のトップ (ゴールがまだ無い時) の両方で使う。
import { useEffect, useRef, useState } from "react";

// 2026-11-24 確認: /customize/connectors は claude.ai/plugins に移る。右上の「追加」→「カスタムコネクタを追加」
const CLAUDE_CONNECTORS_URL = "https://claude.ai/customize/connectors";

export default function ClaudeConnect({ url }: { url: string }) {
  const [pressed, setPressed] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);

  function onPress() {
    try { void navigator.clipboard?.writeText(url); } catch { /* コピーできなくても下にURLを出している */ }
    setPressed(true);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setPressed(false), 8000);
  }

  const steps: { body: React.ReactNode; img?: { src: string; alt: string } }[] = [
    { body: <>上の<strong>「Claude で繋ぐ」</strong>を押す（接続用URLのコピーと、Claude のコネクタ画面を開くのが1回で済みます）</> },
    {
      body: <>Claude の画面の右上にある<strong>「追加」</strong>→<strong>「カスタムコネクタを追加」</strong></>,
      img: { src: "/guide/claude-add-custom-menu.png", alt: "Claude のプラグイン画面の右上「追加」を押すと出るメニュー。上から2つ目が「カスタムコネクタを追加」" },
    },
    {
      body: <>名前に<strong>こつこつ</strong>と入れ、<strong>「MCP サーバー URL」</strong>に貼り付け（⌘V / Ctrl+V）て<strong>「続ける」</strong></>,
      img: { src: "/guide/claude-custom-connector-dialog.png", alt: "「カスタムコネクタを追加」の画面。名前と MCP サーバー URL の2つの欄と「続ける」ボタン" },
    },
    { body: <><strong>「連携させる」</strong>を押し、こつこつのログイン画面で<strong>「許可」</strong>。これで繋がります</> },
  ];

  return (
    <div>
      <a
        href={CLAUDE_CONNECTORS_URL}
        target="_blank"
        rel="noopener noreferrer"
        onClick={onPress}
        className="btn-dark block w-full text-center"
      >
        Claude で繋ぐ（無料プランで可）
      </a>
      <div className="mt-2 text-[12px] leading-relaxed" style={{ color: pressed ? "var(--accent)" : "var(--muted)" }} aria-live="polite">
        {pressed
          ? "接続用URLをコピーしました。開いた Claude のタブで、下の②から進めてください。"
          : "押すと接続用URLがコピーされ、Claude が新しいタブで開きます。"}
      </div>

      <ol className="mt-4 flex flex-col gap-4">
        {steps.map((s, i) => (
          <li key={i} className="text-[13px] leading-relaxed" style={{ color: "var(--foreground-soft)" }}>
            <div className="flex gap-2">
              <span className="flex-none font-bold" style={{ color: "var(--foreground)" }}>{"①②③④"[i]}</span>
              <span>{s.body}</span>
            </div>
            {s.img && (
              <img
                src={s.img.src}
                alt={s.img.alt}
                loading="lazy"
                className="mt-2 rounded-[10px] border"
                style={{ borderColor: "var(--border)", maxWidth: "min(100%, 360px)" }}
              />
            )}
          </li>
        ))}
      </ol>

      <div className="mt-4 text-[12px] leading-relaxed" style={{ color: "var(--muted)" }}>
        Claude の無料プランで自分で足せるコネクタは1つまでです。ほかのカスタムコネクタを使っている場合は、それを外すと足せます。
      </div>
    </div>
  );
}
