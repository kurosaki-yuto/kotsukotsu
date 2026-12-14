"use client";

// Claude で繋ぐときの「うまくいかないとき」の手順 (画像つき)。ボタンそのものは AiConnect.tsx にある。
// Claude の無料プランでも使える (自分で足せるコネクタは1つまで)。Claude Duet も同じコネクタを使う。
import type * as React from "react";

// 2026-11-24 確認: /customize/connectors は claude.ai/plugins に移る。右上の「追加」→「カスタムコネクタを追加」
export const CLAUDE_CONNECTORS_URL = "https://claude.ai/customize/connectors";
// 「カスタムコネクタを追加」の画面を直接開く。Claude デスクトップの中身で ?modal=addCustomConnector を
// 読んでいるのを確かめた (2026-12-11)。URL や名前を外から入れておく引数は無いので、URL はコピーで渡す
export const CLAUDE_ADD_URL = `${CLAUDE_CONNECTORS_URL}?modal=addCustomConnector`;

export function ClaudeHelp() {
  const steps: { body: React.ReactNode; img?: { src: string; alt: string } }[] = [
    {
      body: <>「カスタムコネクタを追加」の画面が出ていないときは、Claude の画面の右上にある<strong>「追加」</strong>→<strong>「カスタムコネクタを追加」</strong></>,
      img: { src: "/guide/claude-add-custom-menu.png", alt: "Claude のプラグイン画面の右上「追加」を押すと出るメニュー。上から2つ目が「カスタムコネクタを追加」" },
    },
    {
      body: <>名前に<strong>こつこつ</strong>と入れ、<strong>「MCP サーバー URL」</strong>に貼り付け（⌘V / Ctrl+V）て<strong>「続ける」</strong></>,
      img: { src: "/guide/claude-custom-connector-dialog.png", alt: "「カスタムコネクタを追加」の画面。名前と MCP サーバー URL の2つの欄と「続ける」ボタン" },
    },
    { body: <><strong>「連携させる」</strong>を押し、こつこつの画面で<strong>「接続する」</strong>。これで繋がります</> },
  ];
  return (
    <div>
      <ol className="flex flex-col gap-4">
        {steps.map((s, i) => (
          <li key={i} className="text-[13px] leading-relaxed" style={{ color: "var(--foreground-soft)" }}>
            <div className="flex gap-2">
              <span className="flex-none font-bold" style={{ color: "var(--foreground)" }}>{"①②③"[i]}</span>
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
