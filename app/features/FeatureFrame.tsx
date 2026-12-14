import Link from "next/link";
import type * as React from "react";
import Motion from "./Motion";
import f from "./features.module.css";

// 機能ごとの使い方 (/features) の外枠。ログインしていない人も読む (AppShell の isAuthPage に /features を足した)。
// 見た目は紹介ページ (public/introduction.html) のヘッダー・色・字組みに合わせる。
export default function FeatureFrame({ children }: { children: React.ReactNode }) {
  return (
    <div className={f.page}>
      <header className={f.header}>
        <div className={f.nav}>
          <Link href="/" className={f.brand} aria-label="こつこつ トップ">
            <span className={f.mark} aria-hidden="true">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                <path d="M20 4C11 4 4 11 4 20M20 4c0 7-5 13-12 14H4v-4M14 8l-7 7" />
              </svg>
            </span>
            こつこつ
          </Link>
          <nav className={f.links}>
            <Link href="/features">機能と使い方</Link>
            <a href="https://kotukotu-ai.com/media">メディア</a>
            <Link href="/login">ログイン</Link>
            <Link href="/login?signup=1" className={f.navCta}>はじめる</Link>
          </nav>
        </div>
      </header>
      <main>{children}</main>
      <Motion />
      <section className={f.closing}>
        <div className={f.wrap}>
          <div>
            <h2>その「やりたい」、<br />コツって終わらせよう。</h2>
            <p>人とAIで、ひとつずつ。こつこつ進めよう。</p>
          </div>
          <Link href="/login?signup=1" className={f.closingBtn}>メールアドレスではじめる <span aria-hidden="true">→</span></Link>
        </div>
      </section>
      <footer className={f.footer}>
        <div className={f.wrap}>
          <Link href="/" className={f.brand}>こつこつ</Link>
          <a href="https://kotukotu-ai.com/" className={f.companyLink}>株式会社こつこつ 公式サイト</a>
          <small>画面は説明用の架空の会社のデータです。</small>
        </div>
      </footer>
    </div>
  );
}

export function Laptop({ src, alt }: { src: string; alt: string }) {
  return (
    <div className={f.laptop}>
      <div className={f.lid}><img src={src} alt={alt} width={1600} height={1000} loading="lazy" /></div>
      <div className={f.base} aria-hidden="true" />
    </div>
  );
}

export function Phone({ src, alt }: { src: string; alt: string }) {
  return (
    <div className={f.phone}><img src={src} alt={alt} width={780} height={1688} loading="lazy" /></div>
  );
}

export function Duo({ pc, sp, alt }: { pc: string; sp: string; alt: string }) {
  return (
    <div className={f.duo}>
      <Laptop src={pc} alt={`${alt}（パソコン）`} />
      <div className={f.duoSp}><Phone src={sp} alt={`${alt}（スマホ）`} /></div>
    </div>
  );
}
