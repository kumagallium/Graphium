// chrome API に依存しない関数群（vitest で検証する）

/** ペアリングコード "<port>.<token>" を解析する。不正なら null */
export function parsePairingCode(code) {
  if (typeof code !== "string") return null;
  const m = /^(\d{1,5})\.([A-Za-z0-9_-]{32,})$/.exec(code.trim());
  if (!m) return null;
  const port = Number(m[1]);
  if (!Number.isInteger(port) || port < 1 || port > 65535) return null;
  return { port, token: m[2] };
}

/** http/https の URL だけクリップ対象にする */
export function isClippableUrl(url) {
  if (typeof url !== "string") return false;
  try {
    const u = new URL(url);
    return u.protocol === "http:" || u.protocol === "https:";
  } catch {
    return false;
  }
}

/** 送信 body を組み立てる。空白だけの選択は page 扱い（長さはそのまま） */
export function buildClipPayload({ selection, title, url, doi, kind, now }) {
  const hasText = typeof selection === "string" && selection.trim() !== "";
  const payload = {
    url,
    title: title || "",
    clippedAt: (now instanceof Date ? now : new Date(now ?? Date.now())).toISOString(),
    kind: hasText && kind !== "page" ? "selection" : "page",
  };
  if (hasText && payload.kind === "selection") payload.text = selection;
  if (doi) payload.doi = doi;
  return payload;
}

/** キューの末尾に追加し、max を超えたら古いものから捨てる（元の配列は変更しない） */
export function enqueue(queue, item, max = 200) {
  const next = [...(Array.isArray(queue) ? queue : []), item];
  return next.length > max ? next.slice(next.length - max) : next;
}

/** meta の値群から DOI を取り出して "10.xxx" に正規化する。無ければ null */
export function extractDoi(metaValues) {
  for (const raw of metaValues || []) {
    if (typeof raw !== "string") continue;
    let v = raw.trim().replace(/^https?:\/\/(dx\.)?doi\.org\//i, "").replace(/^doi:\s*/i, "");
    try { v = decodeURIComponent(v); } catch { /* そのまま */ }
    const m = /^(10\.\d{4,9}\/\S+)$/.exec(v.trim());
    if (m) return m[1];
  }
  return null;
}

/**
 * Kindle の「メモとハイライト」（read.amazon.<tld>/notebook）は、どの本を開いても URL と題が変わらない。
 * 開いている本の番号（ASIN）と書名が読めたら、出典をその本の商品ページ（www.amazon.<tld>/dp/<ASIN>）に
 * 置き換え、題を書名にする。Graphium は URL ごとにノートをまとめるので、本ごとのノートに分かれる。
 * 当てはまらなければ受け取った url・title をそのまま返す。
 */
export function resolveClipSource({ url, title, book }) {
  let u;
  try {
    u = new URL(url);
  } catch {
    return { url, title };
  }
  // Kindle の各国のストアだけ（read.amazon.co.jp.example.com のような名前を取り違えない）
  const m = /^read\.(amazon\.(?:com|co\.jp|co\.uk|de|fr|it|es|nl|se|pl|ca|in|cn|sg|ae|sa|eg|com\.au|com\.br|com\.mx|com\.tr|com\.be))$/i.exec(u.hostname);
  if (u.protocol !== "https:" || !m || !/^\/notebook\/?$/.test(u.pathname)) return { url, title };
  const asin = typeof book?.asin === "string" ? book.asin.trim().toUpperCase() : "";
  if (!/^[A-Z0-9]{10}$/.test(asin)) return { url, title };
  const bookTitle = typeof book?.title === "string" ? book.title.replace(/\s+/g, " ").trim() : "";
  return { url: `https://www.${m[1].toLowerCase()}/dp/${asin}`, title: bookTitle || title };
}

// ---- 送る相手の確認 ----
/** 証明に混ぜる前置き。受け口（Graphium の routes/clip.ts）と同じ値にすること */
const PROOF_PREFIX = "graphium-clip-proof:";

const toHex = (bytes) => Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");

/**
 * 127.0.0.1:<port> の相手が、ペアリングの合言葉を知っている Graphium かを確かめる。
 * 保存してある合言葉やクリップを送る前に、相手を確かめる関所。送るのは乱数だけで、合言葉は流さない。
 * 合言葉つきの要求は、これが "ok" を返したときだけ出すこと。
 *
 * @returns {Promise<"ok"|"mismatch"|"outdated"|"unreachable">}
 *   outdated は確認の口が無い（古い Graphium）。mismatch は合言葉が合わない相手
 */
export async function verifyServer(cfg) {
  const nonce = toHex(crypto.getRandomValues(new Uint8Array(32)));
  let res;
  try {
    res = await fetch(`http://127.0.0.1:${cfg.port}/api/clip/proof?nonce=${nonce}`, { redirect: "error" });
  } catch {
    return "unreachable";
  }
  if (res.status === 403) return "mismatch";
  // 古い版には口が無い（合言葉を求める構成では 401 になる）
  if (res.status === 401 || res.status === 404) return "outdated";
  if (res.status !== 200) return "unreachable";
  const body = await res.json().catch(() => null);
  const proof = body?.proof;
  if (typeof proof !== "string") return "outdated";
  if (!/^[0-9a-f]{64}$/.test(proof)) return "mismatch";
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", encoder.encode(cfg.token), { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
  const signature = new Uint8Array(proof.match(/../g).map((h) => parseInt(h, 16)));
  // subtle.verify は一定時間で比べる
  const ok = await crypto.subtle.verify("HMAC", key, signature, encoder.encode(PROOF_PREFIX + nonce));
  return ok ? "ok" : "mismatch";
}
