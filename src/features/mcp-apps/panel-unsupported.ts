// 画面が求めたが、Graphium がまだ対応していない機能の記録（枠の下の 1 行に出す）。
// 資源の宣言（permissions のキーの名前・frameDomains があるという真偽）と、実行中の頼み（小窓・リンクの保存・AI の呼び出し）を集める。

export type UnsupportedFeature = "camera" | "microphone" | "geolocation" | "frames" | "pip" | "download-link" | "sampling";

/** 表示の並び */
const ORDER: UnsupportedFeature[] = ["camera", "microphone", "geolocation", "frames", "pip", "download-link", "sampling"];

const PERMISSION_FEATURES = ["camera", "microphone", "geolocation"] as const;

/** 資源の宣言から、使えない機能を拾う。permissions は「キーの名前」だけを見る（中身は読まない） */
export function declaredUnsupported(res: { permissions?: unknown; frame_domains_declared?: unknown }): UnsupportedFeature[] {
  const out: UnsupportedFeature[] = [];
  const p = res.permissions;
  if (typeof p === "object" && p !== null && !Array.isArray(p)) {
    for (const k of PERMISSION_FEATURES) {
      if (Object.prototype.hasOwnProperty.call(p, k)) out.push(k);
    }
  }
  if (res.frame_domains_declared === true) out.push("frames");
  return out;
}

/** 重複を除き、表示の並びにそろえる */
export function orderedFeatures(features: Iterable<UnsupportedFeature>): UnsupportedFeature[] {
  const set = new Set(features);
  return ORDER.filter((f) => set.has(f));
}
