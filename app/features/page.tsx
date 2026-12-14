import type { Metadata } from "next";
import Link from "next/link";
import { FEATURE_GROUPS, FEATURES } from "./data";
import FeatureFrame, { Duo } from "./FeatureFrame";
import f from "./features.module.css";

// 機能一覧 (kotukotu.app/features)。SmartHR の機能一覧 (smarthr.jp/function) の並べ方:
// 見出しの帯 → 分類へ飛ぶ帯 → 分類ごとに機能のカード (画面・名前・1行・使い方を見る)
export const metadata: Metadata = {
  title: "機能と使い方 | こつこつ",
  description: "こつこつの機能ごとの使い方。目標と完了の基準、タスクと担当、AIと繋ぐ、AIが進めるタスク、コメントと通知、型、メンバーと見える範囲。",
};

const GROUP_LEAD: Record<(typeof FEATURE_GROUPS)[number], string> = {
  目標とタスク: "何ができたら終わりかを決めて、やることを並べる。",
  AIと進める: "AIを繋いで、会話からタスクを進める。",
  チームで使う: "やり取りと進め方を、チームに残す。",
};

export default function FeaturesPage() {
  return (
    <FeatureFrame>
      <section className={f.listHead}>
        <div className={f.wrap}>
          <p className={f.crumbs}><Link href="/">こつこつ</Link> / 機能と使い方</p>
          <h1>機能と使い方</h1>
          <p>こつこつは、目標・タスク・AI・チームのやり取りを、ひとつの場所で進めるためのツールです。機能ごとに、できることと使い方の手順をまとめました。</p>
        </div>
      </section>
      <nav className={f.groupNav} aria-label="分類">
        <div className={f.wrap}>
          {FEATURE_GROUPS.map((g) => (
            <a key={g} href={`#${encodeURIComponent(g)}`}>{g} <span aria-hidden="true">↓</span></a>
          ))}
        </div>
      </nav>
      {FEATURE_GROUPS.map((g) => {
        const items = FEATURES.filter((x) => x.group === g);
        return (
          <section key={g} id={encodeURIComponent(g)} className={f.group}>
            <div className={f.wrap}>
              <h2 className={f.groupH} data-rv>{g}</h2>
              <p className={f.groupLead}>{GROUP_LEAD[g]}</p>
              <div className={`${f.cards} ${items.length === 2 ? f.cards2 : ""}`}>
                {items.map((x) => (
                  <Link key={x.slug} href={`/features/${x.slug}`} className={f.card} data-rv>
                    <div className={f.cardShot}><Duo pc={`/features/${x.pc}-pc.webp`} sp={`/features/${x.sp}-sp.webp`} alt={`${x.name}の画面`} /></div>
                    <p className={f.cardName}>{x.name}</p>
                    <p className={f.cardShort}>{x.short}</p>
                    <span className={f.more}>動画と使い方を見る <span aria-hidden="true">→</span></span>
                  </Link>
                ))}
              </div>
            </div>
          </section>
        );
      })}
    </FeatureFrame>
  );
}
