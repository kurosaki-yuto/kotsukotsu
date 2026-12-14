import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { FEATURES, findFeature } from "../data";
import FeatureFrame, { Duo, Laptop, Phone } from "../FeatureFrame";
import f from "../features.module.css";

// 機能ごとの使い方 (kotukotu.app/features/<slug>)。SmartHR の機能ページ (勤怠管理など) の並べ方:
// 最初の画面 (名前・ひとこと・画面) → できること3つ → 使い方の手順 (手順ごとに画面) → よくある質問 → ほかの機能
type Params = { params: Promise<{ slug: string }> };

export function generateStaticParams() {
  return FEATURES.map(({ slug }) => ({ slug }));
}

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { slug } = await params;
  const x = findFeature(slug);
  if (!x) return {};
  return { title: `${x.name}の使い方 | こつこつ`, description: x.lead };
}

export default async function FeaturePage({ params }: Params) {
  const { slug } = await params;
  const x = findFeature(slug) ?? notFound();
  const others = FEATURES.filter((o) => o.slug !== x.slug);
  return (
    <FeatureFrame>
      <section className={f.fHero}>
        <div className={`${f.wrap} ${f.fHeroIn}`}>
          <div>
            <p className={f.crumbs}><Link href="/">こつこつ</Link> / <Link href="/features">機能と使い方</Link> / {x.name}</p>
            <p className={f.fGroup}>{x.group}</p>
            <h1>{x.name}</h1>
            <p className={f.fLead}>{x.lead}</p>
            <div className={f.fBtns}>
              <a href="#video" className={f.btn}>動画で見る <span aria-hidden="true">▶</span></a>
              <a href="#howto" className={f.btnGhost}>手順を読む <span aria-hidden="true">↓</span></a>

            </div>
          </div>
          <div className={f.heroVis}><Duo pc={`/features/${x.pc}-pc.webp`} sp={`/features/${x.sp}-sp.webp`} alt={`${x.name}の画面`} /></div>
        </div>
      </section>

      {/* 動画で見る。手元のこつこつ (架空の会社) を操作して撮った字幕つきの動画。音は無い */}
      <section className={f.sec} id="video">
        <div className={f.wrap}>
          <h2 className={f.secH} data-rv>動画で見る</h2>
          <div className={f.videoBox} data-rv>
            <video className={f.video} src={`/features/video/${x.slug}.mp4`} poster={`/features/video/${x.slug}.jpg`} controls playsInline preload="none" width={1280} height={720} aria-label={`${x.name}の使い方の動画`} />
          </div>
          <p className={f.videoNote}>画面は説明用の架空の会社です。音声はありません。</p>
        </div>
      </section>

      <section className={f.sec}>
        <div className={f.wrap}>
          <h2 className={f.secH} data-rv>{x.name}で、できること</h2>
          <ol className={f.points}>
            {x.points.map((p, i) => (
              <li key={p.title} data-rv>
                <span>{String(i + 1).padStart(2, "0")}</span>
                <h3>{p.title}</h3>
                <p>{p.body}</p>
              </li>
            ))}
          </ol>
        </div>
      </section>

      <section className={`${f.sec} ${f.pale}`} id="howto">
        <div className={f.wrap}>
          <h2 className={f.secH} data-rv>使い方</h2>
          <ol className={f.steps}>
            {x.steps.map((st, i) => (
              <li key={st.title} className={i % 2 ? f.stepRev : undefined} data-rv>
                <div className={f.stepTxt}>
                  <span className={f.stepN}>STEP {i + 1}</span>
                  <h3>{st.title}</h3>
                  <p>{st.body}</p>
                </div>
                <div className={f.stepShot}>
                  <Laptop src={`/features/${st.shot}-pc.webp`} alt={`${st.title}の画面`} />
                  <div className={f.stepSp}><Phone src={`/features/${st.shot}-sp.webp`} alt={`${st.title}の画面（スマホ）`} /></div>
                </div>
              </li>
            ))}
          </ol>
        </div>
      </section>

      <section className={f.sec}>
        <div className={f.wrap}>
          <h2 className={f.secH} data-rv>よくある質問</h2>
          <dl className={f.faq}>
            {x.faq.map((q) => (
              <div key={q.q} data-rv>
                <dt><span>Q</span>{q.q}</dt>
                <dd><span>A</span>{q.a}</dd>
              </div>
            ))}
          </dl>
        </div>
      </section>

      <section className={`${f.sec} ${f.pale}`}>
        <div className={f.wrap}>
          <h2 className={f.secH} data-rv>ほかの機能</h2>
          <div className={f.cards}>
            {others.map((o) => (
              <Link key={o.slug} href={`/features/${o.slug}`} className={f.card} data-rv>
                <div className={f.cardShot}><Laptop src={`/features/${o.pc}-pc.webp`} alt={`${o.name}の画面`} /></div>
                <p className={f.cardName}>{o.name}</p>
                <p className={f.cardShort}>{o.short}</p>
                <span className={f.more}>使い方を見る <span aria-hidden="true">→</span></span>
              </Link>
            ))}
          </div>
        </div>
      </section>
    </FeatureFrame>
  );
}
