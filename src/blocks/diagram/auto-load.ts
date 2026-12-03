// diagram ブロックが、開いたときに自動で図を描いてよいか。
//
// 既定は true（自分のノート）。共有フォルダの他人のノートを描く画面は false を渡し、
// 利用者が「図を開く」を押したときだけ描く（コードは見せる）。
// 図の文は他人が書いたもので、描画は重くなりうるため（mcpApp の McpAppAutoLoadContext と同じ考え方）。

import { createContext } from "react";

export const DiagramAutoLoadContext = createContext<boolean>(true);
