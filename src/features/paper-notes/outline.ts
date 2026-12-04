// ノート本文の並び（紙の書き込みを「どの行のすぐ下」に入れるかの候補）を作る純関数
// 並びの番号は配列の順（1 から）。0 は本文の先頭を表す（並びには出さない）

import { collectAllSteps } from "../../blocks/step/view";

export type PaperPlaceLine =
  | { kind: "block"; step: number | null; text: string; blockId: string; blockType?: string }
  | { kind: "stepStart"; step: number; text: string; blockId: string }
  // inContainer: この step が、step でないブロック（トグルなど）の中にある
  | { kind: "stepEnd"; step: number; blockId: string; inContainer?: true };

/** サーバーへ送る並び（blockId を外した形。サーバーの PaperOutlineLine と同じ） */
export type ServerOutlineLine =
  | { kind: "block"; step: number | null; text: string }
  | { kind: "stepStart"; step: number; text: string }
  | { kind: "stepEnd"; step: number };

/** サーバーの MAX_PAPER_OUTLINE_LINES と同じ */
export const MAX_OUTLINE_LINES = 600;
export const MAX_OUTLINE_TEXT_CHARS = 120;
/** 並びの文字の合計の上限（サーバーの MAX_PAPER_OUTLINE_TOTAL_CHARS と同じ）。超えたら並びを送らない */
export const MAX_OUTLINE_TOTAL_CHARS = 20000;

const cut = (s: string, n: number) => (s.length > n ? s.slice(0, n) : s);

/** inline content の文字を連結する。リンクは中の文字、メンションなどは表示名があればそれ */
function contentText(content: any): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .map((c: any) => {
      if (!c || typeof c !== "object") return "";
      if (c.type === "text") return typeof c.text === "string" ? c.text : "";
      if (Array.isArray(c.content)) return contentText(c.content);
      const p = c.props;
      const label = p?.title ?? p?.label ?? p?.name ?? p?.display;
      return typeof label === "string" ? label : "";
    })
    .join("");
}

const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();

/** 表は見出し行（1 行目）のセルの文字を「 | 」でつなぐ（どの表かを AI と利用者が見分けられるように） */
function tableText(content: any): string {
  const first = Array.isArray(content?.rows) ? content.rows[0] : null;
  const cells: any[] = Array.isArray(first?.cells) ? first.cells : [];
  return cells
    .map((c: any) => oneLine(contentText(Array.isArray(c) ? c : c?.content)))
    .filter((x: string) => x)
    .join(" | ");
}

/**
 * editor.document（トップレベルのブロック配列）から並びを作る。
 * - step の番号・順・題は collectAllSteps と同じ（入れ子の step も、step 以外の中にある step も数える）
 * - step ブロックは stepStart → 直下の子 → stepEnd。直下の子が step なら、その場所に入れ子で並べる
 * - step でないブロックは、トップレベルと step の直下だけ block にする。その孫以下は、中に step があるときだけ step を拾う
 * - id の無い step は collectAllSteps が数えないので、ここでも step として扱わず block にする
 */
export function buildPaperOutline(doc: any[]): PaperPlaceLine[] {
  // collectAllSteps と同じ順（文書順）でたどるので、番号は出会った順に振る。
  // id で引くと、同じ id の step が 2 つあるときに番号が重なる
  const all = collectAllSteps(doc ?? []);
  let seen = 0;

  const blockLine = (b: any, step: number | null): PaperPlaceLine => {
    const raw = b.type === "table" ? tableText(b.content) : contentText(b.content);
    const text = cut(oneLine(raw), MAX_OUTLINE_TEXT_CHARS);
    return { kind: "block", step, text, blockId: String(b.id ?? ""), ...(text ? {} : { blockType: String(b.type ?? "") }) };
  };

  const out: PaperPlaceLine[] = [];
  const walk = (list: any[], ctx: number | null, emitBlocks: boolean) => {
    for (const b of list ?? []) {
      if (!b || typeof b !== "object") continue;
      const children: any[] = Array.isArray(b.children) ? b.children : [];
      if (b.type === "step" && b.id) {
        seen += 1;
        const n = seen;
        out.push({ kind: "stepStart", step: n, text: cut(all[n - 1]?.title ?? "", MAX_OUTLINE_TEXT_CHARS), blockId: b.id });
        walk(children, n, true);
        out.push({ kind: "stepEnd", step: n, blockId: b.id, ...(emitBlocks ? {} : { inContainer: true as const }) });
        continue;
      }
      if (emitBlocks) out.push(blockLine(b, ctx));
      // step でないブロックの中は、step だけを拾う（collectAllSteps と数を合わせる）
      if (children.length > 0) walk(children, ctx, false);
    }
  };
  walk(doc ?? [], null, true);
  return out;
}

/**
 * サーバーへ送れる形にする。送れないとき（null）は、並びなしでステップだけで読む。
 * - 600 行を超える・空
 * - step の数が steps と合わない（サーバーは番号が 1 から順で全部あることを求める。ふつうは起きない）
 */
export function toServerOutline(outline: PaperPlaceLine[], stepCount: number): ServerOutlineLine[] | null {
  if (outline.length === 0 || outline.length > MAX_OUTLINE_LINES) return null;
  if (outline.filter((l) => l.kind === "stepStart").length !== stepCount) return null;
  // 本文がとても長いノートでは並びを送らない（モデルの入力の上限と費用を守る）
  if (outline.reduce((sum, l) => sum + (l.kind === "stepEnd" ? 0 : l.text.length), 0) > MAX_OUTLINE_TOTAL_CHARS) return null;
  return outline.map((l) =>
    l.kind === "stepStart"
      ? { kind: "stepStart", step: l.step, text: l.text }
      : l.kind === "stepEnd"
        ? { kind: "stepEnd", step: l.step }
        : { kind: "block", step: l.step, text: l.text },
  );
}

/**
 * step 番号のステップの「最後の行」の番号（そのすぐ下が、ステップの直下の末尾になる行）。無ければ null。
 * - 直下の子が無ければ見出しの行
 * - 最後の直下の子が入れ子の step なら、その step の終わりの行
 * - トグルなどの中にある step の終わりは数えない（そこに入れるとトグルの中に入るため。トグルの行を使う）
 */
export function lastLineOfStep(outline: PaperPlaceLine[], step: number): number | null {
  const start = outline.findIndex((l) => l.kind === "stepStart" && l.step === step);
  if (start < 0) return null;
  let last = start + 1;
  let depth = 0;
  for (let i = start + 1; i < outline.length; i++) {
    const l = outline[i];
    if (l.kind === "stepStart") depth += 1;
    else if (l.kind === "stepEnd") {
      if (depth === 0) return last;
      depth -= 1;
      if (depth === 0 && !l.inContainer) last = i + 1;
    } else if (depth === 0) last = i + 1;
  }
  return null;
}
