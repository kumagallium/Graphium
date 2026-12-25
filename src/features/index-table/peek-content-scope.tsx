// ピークの本文が、利用者自身の中身か（道具の画面と図を自動で読み込んでよいか・コピーに添える印の種類）と、
// どのノートの本文か（lib/peek-note-id.ts）を、中のブロックと道具に知らせる。
//
// ノート・ナレッジ・版のピークは利用者自身の保存領域から読むので、外側の指定を引き継がない。引き継ぐと、
// 他人の中身を描く画面（共有テンプレートの閲覧画面）から開いた自分のノートまで、他人の中身として扱われる。
// テンプレートのピークだけ、外側の指定（共有のものは他人の中身）に従う。
// 見本のピークはアプリに同梱した束なので、自分の中身と同じに扱う。
//
// ピークで開く id の種類を足すときは、その中身が利用者自身の保存領域のものかをここで決める。

import { useContext, type ReactNode } from "react";
import { McpAppAutoLoadContext } from "../../blocks/mcp-app/auto-load";
import { DiagramAutoLoadContext } from "../../blocks/diagram/auto-load";
import { TEMPLATE_PEEK_PREFIX } from "../../lib/peek-ids";
import { PeekNoteIdContext } from "../../lib/peek-note-id";

export function PeekContentScope({ noteId, children }: { noteId: string; children: ReactNode }) {
  const panels = useContext(McpAppAutoLoadContext);
  const diagrams = useContext(DiagramAutoLoadContext);
  const own = !noteId.startsWith(TEMPLATE_PEEK_PREFIX);
  return (
    <PeekNoteIdContext.Provider value={noteId}>
      <McpAppAutoLoadContext.Provider value={own || panels}>
        <DiagramAutoLoadContext.Provider value={own || diagrams}>{children}</DiagramAutoLoadContext.Provider>
      </McpAppAutoLoadContext.Provider>
    </PeekNoteIdContext.Provider>
  );
}
