// 共有の画面が描いているのは、自分が共有したままの中身か（lib/storage/shared/own-body.ts の控えと一致するか）。
//
// 共有の画面からのコピー・ドラッグは、他人の中身として関所（blocks/shared-slice-gate.ts）を通る。
// 自分が共有したままの中身なら自分のノートから写すのと同じなので、関所を通さない。
// 道具の画面や図を押すまで読み込まない扱いは、これでは変わらない。

import { createContext } from "react";

export const OwnSharedContentContext = createContext(false);
