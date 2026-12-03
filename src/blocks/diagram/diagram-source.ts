// 図ブロックの props と、空のときに入れる例（純ロジック）

/** 図の記法。将来ほかの記法を足せるように props に持つ（いまは mermaid だけ） */
export const DIAGRAM_KIND_MERMAID = "mermaid";

/** 空のブロックに入れる簡単な例（flowchart 3 行） */
export const DIAGRAM_EXAMPLE = "flowchart TD\n  A[Start] --> B{Check}\n  B -->|Yes| C[Done]";

/** props から文を読む（文字列でなければ空） */
export function diagramSourceOf(props: { source?: unknown } | null | undefined): string {
  return typeof props?.source === "string" ? props.source : "";
}

/** 描ける記法か（未知の記法は描かずに文をそのまま見せる） */
export function isSupportedDiagramKind(kind: unknown): boolean {
  return kind === undefined || kind === "" || kind === DIAGRAM_KIND_MERMAID;
}
