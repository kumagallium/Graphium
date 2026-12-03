import { describe, expect, it, vi } from "vitest";
import { createFrameHandler, type FrameMermaid } from "./mermaid-frame-core";

const cfgLight = { securityLevel: "strict", theme: "default" };
const cfgDark = { securityLevel: "strict", theme: "dark" };

function mermaidFake(render?: FrameMermaid["render"]) {
  return { initialize: vi.fn(), render: render ?? (async () => ({ svg: "<svg/>" })) } as FrameMermaid & { initialize: ReturnType<typeof vi.fn> };
}

describe("枠の受け口の本体", () => {
  it("設定は変わったときだけ initialize する（同じ設定なら 1 回）", async () => {
    const m = mermaidFake();
    const handle = createFrameHandler(m, () => 0, () => Promise.resolve());
    await handle({ type: "render", id: 1, source: "a", config: cfgLight });
    await handle({ type: "render", id: 2, source: "b", config: cfgLight });
    await handle({ type: "render", id: 3, source: "c", config: cfgDark });
    expect(m.initialize).toHaveBeenCalledTimes(2);
    expect(m.initialize).toHaveBeenNthCalledWith(1, cfgLight);
  });

  it("文は設定に混ざらず、描く文は渡されたとおり。id で対応づける", async () => {
    const render = vi.fn(async () => ({ svg: "<svg>x</svg>" }));
    const m = mermaidFake(render);
    const handle = createFrameHandler(m, () => 0, () => Promise.resolve());
    const res = await handle({ type: "render", id: 7, source: "flowchart TD\nA-->B", config: cfgLight });
    expect(res).toEqual({ type: "result", id: 7, svg: "<svg>x</svg>", blocked: false });
    expect((render.mock.calls[0] as unknown as [string, string])[1]).toBe("flowchart TD\nA-->B");
    expect(m.initialize).toHaveBeenCalledWith(cfgLight);
  });

  it("描く間に securitypolicyviolation が増えたら blocked", async () => {
    let count = 0;
    const m = mermaidFake(async () => { count += 2; return { svg: "<svg/>" }; });
    const handle = createFrameHandler(m, () => count, () => Promise.resolve());
    expect(await handle({ type: "render", id: 1, source: "a", config: cfgLight })).toMatchObject({ blocked: true });
    const m2 = mermaidFake();
    const h2 = createFrameHandler(m2, () => 5, () => Promise.resolve());
    expect(await h2({ type: "render", id: 1, source: "a", config: cfgLight })).toMatchObject({ blocked: false });
  });

  it("失敗は error で返す", async () => {
    const m = mermaidFake(async () => { throw new Error("Parse error"); });
    const handle = createFrameHandler(m, () => 0, () => Promise.resolve());
    expect(await handle({ type: "render", id: 4, source: "a", config: cfgLight })).toEqual({ type: "error", id: 4, message: "Parse error", blocked: false });
  });

  it("外部の画像を止めたせいで失敗したときは blocked を付けて返す", async () => {
    let count = 0;
    const m = mermaidFake(async () => { count += 1; throw new Error("The source image cannot be decoded."); });
    const handle = createFrameHandler(m, () => count, () => Promise.resolve());
    expect(await handle({ type: "render", id: 5, source: "a", config: cfgLight })).toMatchObject({ type: "error", blocked: true });
  });
});
