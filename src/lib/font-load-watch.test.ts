import { describe, expect, it, vi } from "vitest";
import { onNewFontsLoaded } from "./font-load-watch";

/** document.fonts の代わり。faces と loadingdone だけを持つ */
function fakeFonts(initial: Partial<FontFace>[]) {
  const faces = initial.map((f) => ({ family: "Inter", style: "normal", weight: "400", stretch: "normal", unicodeRange: "U+0-10FFFF", status: "loaded", ...f }));
  const listeners = new Set<() => void>();
  const set = {
    forEach: (fn: (face: FontFace) => void) => faces.forEach((f) => fn(f as unknown as FontFace)),
    addEventListener: (_: string, fn: () => void) => listeners.add(fn),
    removeEventListener: (_: string, fn: () => void) => listeners.delete(fn),
  } as unknown as FontFaceSet;
  return { set, faces, fire: () => listeners.forEach((fn) => fn()), listeners };
}

describe("新しい書体の読み込みだけを知らせる", () => {
  it("読み込み済みの書体が増えないまま来た通知（WebKit の <style> 差し替え）は無視する", () => {
    const fonts = fakeFonts([{}, { weight: "700" }]);
    const cb = vi.fn();
    onNewFontsLoaded(cb, fonts.set);
    fonts.fire();
    fonts.fire();
    expect(cb).not.toHaveBeenCalled();
  });

  it("書体が新しく読み込まれたら 1 回知らせ、同じ書体では二度知らせない", () => {
    const fonts = fakeFonts([{}, { family: "Noto Sans JP", unicodeRange: "U+3000-30FF", status: "unloaded" }]);
    const cb = vi.fn();
    onNewFontsLoaded(cb, fonts.set);
    fonts.faces[1].status = "loaded";
    fonts.fire();
    fonts.fire();
    expect(cb).toHaveBeenCalledTimes(1);
  });

  it("やめたら通知を受けない。document.fonts が無ければ何もしない", () => {
    const fonts = fakeFonts([{ status: "unloaded" }]);
    const cb = vi.fn();
    const stop = onNewFontsLoaded(cb, fonts.set);
    stop();
    expect(fonts.listeners.size).toBe(0);
    expect(() => onNewFontsLoaded(cb, undefined)()).not.toThrow();
  });
});
