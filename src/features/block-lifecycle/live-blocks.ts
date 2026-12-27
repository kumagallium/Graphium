/** 本文にあるブロック（子ブロックを含む）。blockId → ブロック */
export type LiveBlocks = ReadonlyMap<string, any>;

/** 本文のブロックを id で引けるようにする。形の崩れた本文でも投げない */
export function liveBlocksOf(blocks: unknown): LiveBlocks {
  const live = new Map<string, any>();
  const rest: unknown[] = [blocks];
  while (rest.length > 0) {
    const list = rest.pop();
    if (!Array.isArray(list)) continue;
    for (const block of list) {
      if (typeof block?.id === "string") live.set(block.id, block);
      rest.push(block?.children);
    }
  }
  return live;
}

/**
 * 子ブロックも辿って、props を差し替える。何も変わらなければ同じ参照（変わらないブロックも同じ参照）。
 * blocks は書き換えない
 */
export function mapBlockProps<T>(blocks: T[], propsOf: (block: any) => unknown): T[] {
  const visit = (list: any[]): any[] => {
    const next = list.map((block) => {
      const props = block?.props && typeof block.props === "object" ? propsOf(block) : block?.props;
      const children = Array.isArray(block?.children) ? visit(block.children) : block?.children;
      return props === block?.props && children === block?.children ? block : { ...block, props, children };
    });
    return next.some((block, i) => block !== list[i]) ? next : list;
  };
  return visit(blocks);
}
