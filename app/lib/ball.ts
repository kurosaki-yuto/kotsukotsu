// 「あなたの番」: 現状 (current_state) の「ボール: ◯◯」の行から、次に動くのが誰かを読む。
// AI は現状を「日付 / 済んだこと / ボール / 残り・詰まり」で書く (MCP の運用ルール)。ボールの行に
// 名前が書かれたタスクが、その人の返事・作業待ち。アプリ (/api/my-turn) と MCP (list_my_turn) で共通。
//
// 2026-10-05 の本番データ: 未完了でボールの行があるタスク 135件。「ボール: 黒崎 (原稿の確認)」のように持ち主として
// 書かれたものと、「ボール: こちら (黒崎の判断待ち)」のように持ち主が「こちら」で括弧の中に出るものの両方を拾い、前者を先に並べる。

/** 現状からボールの行 (「ボール:」の後ろ) を取り出す。無ければ null */
export function ballText(state: string | null | undefined): string | null {
  if (!state) return null;
  const m = state.match(/(?:^|\n)[ \t　]*ボール[ \t　]*[:：][ \t　]*(.+)/);
  const text = m?.[1]?.trim();
  return text ? text : null;
}

const strip = (s: string) => s.replace(/[\s　]+/g, "");

/** その人を指す書き方。フルネーム・スペース抜き・姓 (スペース区切りなら前半、無ければ先頭2文字) */
export function personKeys(name: string): string[] {
  const full = name.trim();
  if (!full) return [];
  const keys = new Set<string>([full, strip(full)]);
  const parts = full.split(/[\s　]+/).filter(Boolean);
  if (parts.length > 1) keys.add(parts[0]);
  else if (strip(full).length >= 3) keys.add(strip(full).slice(0, 2));
  return [...keys].filter((k) => k.length >= 2);
}

/** 括弧の外にある区切り (。 / と 、) でだけ切る。括弧の中の「。」で切ると、中の人名を持ち主と取り違える */
/** sep = その区切りを終えた文字、rest = その後ろの文 */
type Owner = { owner: string; inner: string; sep: string; rest: string };
function splitOwners(ball: string): Owner[] {
  const out: Owner[] = [];
  let depth = 0, owner = "", inner = "";
  const flush = (at: number) => { if ((owner + inner).trim()) out.push({ owner: owner.trim(), inner, sep: ball[at] ?? "", rest: ball.slice(at + 1) }); owner = ""; inner = ""; };
  for (let i = 0; i < ball.length; i++) {
    const ch = ball[i];
    if (ch === "(" || ch === "（") { depth++; if (depth === 1) continue; }
    if (ch === ")" || ch === "）") { depth = Math.max(0, depth - 1); if (depth === 0) continue; }
    if (depth === 0 && /[。/／、,]/.test(ch)) { flush(i); continue; }
    // 「先方 (…) と佐藤さん (…)」: 閉じ括弧の直後の「と」も区切り
    if (depth === 0 && ch === "と" && /[)）]\s*$/.test(ball.slice(0, i))) { flush(i); continue; }
    if (depth === 0) owner += ch; else inner += ch;
  }
  flush(ball.length);
  return out;
}

const owns = (p: Owner, keys: string[]) => keys.some((k) => p.owner.includes(k));
// 「佐藤さんに渡す」「鈴木さんへ連絡」のように、渡す・伝える相手として出てくるものは数えない
const heldFor = (p: Owner, keys: string[]) => p.owner.includes("こちら") && keys.some((k) => new RegExp(`${k}(?:さん|様)?(?!(?:さん|様)?(?:に|へ|から))`).test(p.inner));

/**
 * ボールの行がその人を指しているか。
 * 0 = 指していない / 1 = 持ち主として書かれている (「黒崎 (…)」「…は佐藤さん」)
 * 2 = 持ち主が「こちら」で、括弧の中にその人が出る (「こちら (黒崎の判断待ち)」)
 * 「黒崎 (鈴木さんへの連絡)」の鈴木は相手であって持ち主ではない。「先方 (高橋さん本人)」の高橋は先方の人。どちらも数えない。
 */
export function ballRank(ball: string, keys: string[]): 0 | 1 | 2 {
  if (!keys.length) return 0;
  const parts = splitOwners(ball);
  return parts.some((p) => owns(p, keys)) ? 1 : parts.some((p) => heldFor(p, keys)) ? 2 : 0;
}

/**
 * その人が頼まれている中身。指していなければ null、名前だけで中身が書かれていなければ ""。
 * 「黒崎 (原稿の確認)」→ 原稿の確認 / 「黒崎。送るかどうか。」→ 送るかどうか / 「黒崎の承認」→ 黒崎の承認
 * 「先方 (原稿の提出)、黒崎」の「原稿の提出」は先方の用件なので返さない。
 */
export function ballAsk(ball: string, keys: string[]): string | null {
  if (!keys.length) return null;
  const parts = splitOwners(ball);
  const mine = parts.find((p) => owns(p, keys));
  if (!mine) return parts.find((p) => heldFor(p, keys))?.inner.trim() ?? null;
  if (mine.inner.trim()) return mine.inner.trim();
  if (mine.sep === "。" && mine.rest.trim()) return mine.rest.trim().replace(/。$/, "");
  const name = [...keys].sort((a, b) => b.length - a.length).find((k) => mine.owner.includes(k))!;
  return /^(さん|様)?$/.test(mine.owner.replace(name, "").trim()) ? "" : mine.owner;
}
