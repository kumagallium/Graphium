import { describe, expect, it, vi } from "vitest";
import { createDescriptionLoader } from "./description-loader";

const html = (d?: string) =>
  `<script type="application/json" id="graphium-block">${JSON.stringify({ name: "A", ...(d ? { description: d } : {}) })}</script>`;

describe("createDescriptionLoader", () => {
  it("書き置きの説明を返し、読んだ結果を fileId で覚える", async () => {
    const load = vi.fn(async () => html("説明です"));
    const l = createDescriptionLoader(load);
    expect(l.peek("f1")).toBeUndefined();
    expect(await l.request("f1")).toBe("説明です");
    expect(l.peek("f1")).toBe("説明です");
    await l.request("f1");
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("説明が無い・読めないときは null（もう一度は読まない）", async () => {
    const load = vi.fn(async (id: string) => {
      if (id === "bad") throw new Error("x");
      return html();
    });
    const l = createDescriptionLoader(load);
    expect(await l.request("none")).toBeNull();
    expect(await l.request("bad")).toBeNull();
    await l.request("bad");
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("同時に読むのは 4 件まで", async () => {
    let running = 0;
    let peak = 0;
    const gates: (() => void)[] = [];
    const load = async () => {
      running++;
      peak = Math.max(peak, running);
      await new Promise<void>((r) => gates.push(r));
      running--;
      return html("d");
    };
    const l = createDescriptionLoader(load);
    const all = Array.from({ length: 10 }, (_, i) => l.request(`f${i}`));
    await Promise.resolve();
    expect(running).toBe(4);
    while (gates.length > 0 || running > 0) {
      gates.shift()?.();
      await new Promise((r) => setTimeout(r, 0));
    }
    await Promise.all(all);
    expect(peak).toBe(4);
  });
});
