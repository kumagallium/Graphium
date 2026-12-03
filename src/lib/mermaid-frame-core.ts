// 描画の枠（見えない iframe）の中で動く、mermaid の小さな受け口の本体（純ロジック）
//
// 枠の中の window で mermaid を動かす。親から {type:"render", id, source, config} を受け、描いて
// {type:"result", id, svg, blocked} か {type:"error", id, message} を返す。設定（config）は親が作る
// （strict・上限・secure など。lib/mermaid-render.ts の buildMermaidConfig）。文の中身が設定になることはない。
// mermaid を直接 import しないので、擬した mermaid でテストできる（mermaid-frame-core.test.ts）。

export type FrameMermaid = {
  initialize: (config: Record<string, unknown>) => void;
  render: (id: string, text: string) => Promise<{ svg: string }>;
};

export type FrameRequest = { type: "render"; id: number; source: string; config: Record<string, unknown> };
export type FrameResponse =
  | { type: "ready" }
  | { type: "result"; id: number; svg: string; blocked: boolean }
  | { type: "error"; id: number; message: string; blocked: boolean };

/** 止められた読み込みの通知が届くのを待つ時間（ms） */
const VIOLATION_SETTLE_MS = 50;

export function createFrameHandler(
  mermaid: FrameMermaid,
  // 枠の文書で起きた securitypolicyviolation の累計を返す
  violationCount: () => number,
  settle: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
) {
  let initializedKey: string | null = null;
  return async function handle(req: FrameRequest): Promise<FrameResponse> {
    const before = violationCount();
    try {
      // 設定は変わったときだけ入れ直す（テーマが変わるときだけ）
      const key = JSON.stringify(req.config);
      if (key !== initializedKey) {
        mermaid.initialize(req.config);
        initializedKey = key;
      }
      const { svg } = await mermaid.render(`graphium-mermaid-${req.id}`, req.source);
      await settle(VIOLATION_SETTLE_MS);
      return { type: "result", id: req.id, svg, blocked: violationCount() > before };
    } catch (err) {
      // 外部の画像を読もうとして止められ、そのせいで描けなかった（`@{ img }` など）ことも知らせる
      await settle(VIOLATION_SETTLE_MS);
      return {
        type: "error",
        id: req.id,
        message: err instanceof Error ? err.message : String(err ?? ""),
        blocked: violationCount() > before,
      };
    }
  };
}
