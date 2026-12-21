import type { CustomBlockEntry } from "../../base/schema";
import { InkBlock } from "./view";

// ブロック登録エントリー（手書きの欄。書き終えると標準の画像ブロックに替わる）
export const inkBlock: CustomBlockEntry = {
  type: "ink",
  spec: InkBlock,
};
