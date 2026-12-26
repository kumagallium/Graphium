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
