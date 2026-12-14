"use client";

import { useEffect } from "react";

// 機能と使い方 (/features) のスクロールの動き。
// data-rv を付けた要素を、画面に入ったときに data-in="1" にする。動きは features.module.css 側。
// 動きを減らす設定の人と IntersectionObserver が無い環境では何もしない (中身は最初から見えている)。
export default function Motion() {
  useEffect(() => {
    if (!("IntersectionObserver" in window) || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const els = Array.from(document.querySelectorAll<HTMLElement>("[data-rv]"));
    els.forEach((e, i) => {
      e.dataset.rvOn = "1";
      e.style.setProperty("--rv-d", `${(i % 4) * 0.08}s`);
    });
    const io = new IntersectionObserver(
      (es) => es.forEach((x) => {
        if (x.isIntersecting) {
          (x.target as HTMLElement).dataset.in = "1";
          io.unobserve(x.target);
        }
      }),
      { rootMargin: "0px 0px -8% 0px", threshold: 0.12 },
    );
    els.forEach((e) => io.observe(e));
    return () => io.disconnect();
  }, []);
  return null;
}
