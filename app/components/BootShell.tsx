import type { ReactNode } from "react";

// 一覧が届くまでの骨組み。本物と同じ位置・高さに置き、届いたときに画面が動かないようにする
export function RowsSkeleton() {
  return (
    <div className="card px-3 md:px-5 py-1 divide-y divide-[var(--border)] kk-skeleton" role="status" aria-label="タスクを読み込み中">
      {[46, 62, 38, 54, 42, 58, 34, 50].map((w, i) => (
        <div key={i} className="flex h-[50px] lg:h-[44px] items-center gap-3">
          <span className="h-[30px] w-[30px] shrink-0 rounded-full" /><span className="h-3.5 rounded" style={{ width: `${w}%` }} />
        </div>
      ))}
    </div>
  );
}

/** ログインの確認が済むまでの画面。この端末で前にログインしていれば本物と同じ枠、初めてならロゴ (globals.css の .kk-in) */
export function BootShell({ nav, search, home }: { nav: { key: string; label: string; icon: ReactNode }[]; search: ReactNode; home: boolean }) {
  return (
    <>
      <div className="boot-logo flex h-screen w-full items-center justify-center" style={{ background: "var(--app-bg)" }} aria-busy="true" aria-label="こつこつを起動中">
        <div className="flex flex-col items-center gap-3" style={{ animation: "addy-pulse 1.6s ease-in-out infinite" }}>
          <div className="flex h-14 w-14 items-center justify-center rounded-2xl text-white" style={{ background: "var(--accent)" }}>
            <svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M20 4C11 4 4 11 4 20" /><path d="M20 4c0 7-5 13-12 14l-4 0 0-4" /><path d="M14 8l-7 7" />
            </svg>
          </div>
          <span className="text-sm font-medium" style={{ color: "var(--muted)" }}>こつこつ</span>
        </div>
      </div>
      <div className="boot-app h-screen w-full overflow-hidden" aria-hidden>
        <aside className="rail hidden md:flex flex-col items-center w-16 flex-shrink-0 py-5 px-2">
          <div className="flex flex-col items-center gap-1 w-full">
            <div className="relative mb-3 mt-1 text-[#7c93ff]">
              <button type="button" tabIndex={-1}><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M20 4C11 4 4 11 4 20" /><path d="M20 4c0 7-5 13-12 14l-4 0 0-4" /><path d="M14 8l-7 7" /></svg></button>
            </div>
            {nav.map((n) => <span key={n.key} className={`rail-item${home && n.key === "todo" ? " active" : ""}`}><span>{n.icon}</span><span>{n.label}</span></span>)}
          </div>
        </aside>
        <div className="flex flex-col flex-1 min-w-0">
          <div className="topbar h-12 flex items-center px-4 flex-shrink-0">
            <div className="search-box mx-auto flex items-center gap-2 w-full md:w-[420px] max-w-[85%] md:max-w-[55%] h-8 px-3 text-sm">
              <span className="text-white/70">{search}</span><span className="text-white/60">検索</span>
            </div>
          </div>
          <div className="flex-1 min-h-0 overflow-hidden bg-white">
            {home && (
              <div className="max-w-3xl lg:max-w-[1360px] mx-auto px-4 md:px-10 py-9">
                <div className="flex h-[37px] items-center mb-1"><span className="text-[22px] font-bold">タスク</span></div>
                <p className="text-[13px] mb-6">&nbsp;</p>
                <div className="mb-6 h-[43px] md:h-[31px]" />
                <RowsSkeleton />
              </div>
            )}
          </div>
        </div>
        <div className="rail flex md:hidden fixed inset-x-0 bottom-0 h-16 items-stretch justify-around px-1">
          {nav.map((n) => <span key={n.key} className={`rail-item flex-1 flex flex-col items-center justify-center gap-0.5${home && n.key === "todo" ? " active" : ""}`}><span>{n.icon}</span><span className="text-[10px] leading-none">{n.label}</span></span>)}
          <span className="flex-1" />
        </div>
      </div>
    </>
  );
}
