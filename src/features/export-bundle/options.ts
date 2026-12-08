// 書き出しの選択（Markdown・来歴・ナレッジ・素材）を次回のために覚える。端末ごとの好みなので localStorage に置く。

import type { BundleOptions } from "./download";
import { isTauri } from "../../lib/platform";

const KEY = "graphium-export-bundle-options";

/** 初めては Markdown と来歴。素材は大きくなりうるので既定では入れない */
export const DEFAULT_EXPORT_OPTIONS: BundleOptions = { markdown: true, prov: true, knowledge: true, materials: false, output: "zip" };

export function loadExportOptions(): BundleOptions {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return { ...DEFAULT_EXPORT_OPTIONS };
    const v = JSON.parse(raw) as Partial<BundleOptions>;
    return {
      markdown: typeof v.markdown === "boolean" ? v.markdown : DEFAULT_EXPORT_OPTIONS.markdown,
      prov: typeof v.prov === "boolean" ? v.prov : DEFAULT_EXPORT_OPTIONS.prov,
      knowledge: typeof v.knowledge === "boolean" ? v.knowledge : DEFAULT_EXPORT_OPTIONS.knowledge,
      materials: typeof v.materials === "boolean" ? v.materials : DEFAULT_EXPORT_OPTIONS.materials,
      // フォルダはデスクトップ版だけ。古い保存値・ほかの環境では ZIP
      output: v.output === "folder" && isTauri() ? "folder" : "zip",
    };
  } catch {
    return { ...DEFAULT_EXPORT_OPTIONS };
  }
}

export function saveExportOptions(options: BundleOptions): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(options));
  } catch {
    // 保存できなくても書き出しは続ける
  }
}
