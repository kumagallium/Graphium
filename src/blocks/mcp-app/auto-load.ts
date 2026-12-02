// mcpApp ブロックが、開いたときに自動でパネルを読み込んでよいか。
//
// 既定は true（自分の vault のノート。登録済みで有効なサーバーへ接続し、道具が宣言したリソースだけを読む。
// 道具は実行しない）。共有フォルダの他人のノートを描く画面は false を渡し、
// 利用者が「画面を開く」を押したときだけ読み込む。

import { createContext } from "react";

export const McpAppAutoLoadContext = createContext<boolean>(true);
