// チャットの回答の ```python を「Python ブロックとしてノートに入れる」ための部品（純ロジック）
// 入れるのはコード（props.code）だけ。入れたブロックは動かさない（実行は利用者が「実行」を押す）。

import type { GraphiumDocument } from "../../lib/document-types";
import { BASE_DOCUMENT_VERSION, stampDocumentVersion } from "../../lib/document-version";
import { PYTHON_MAX_CODE_CHARS } from "../../features/python-block/python";

export function pythonBlockFor(code: string, id: string = crypto.randomUUID()) {
  return {
    id,
    type: "python" as const,
    props: { code: code.slice(0, PYTHON_MAX_CODE_CHARS) },
    children: [] as never[],
  };
}

/** 単独チャットから作る新しいノート（本文は Python ブロック 1 つ） */
export function buildPythonNoteDocument(code: string, title: string, now: string = new Date().toISOString()): GraphiumDocument {
  // Python ブロックは段 7 の形なので、印で版 7 になる（古い版が開くと読むだけになる）
  return stampDocumentVersion({
    version: BASE_DOCUMENT_VERSION,
    title,
    pages: [
      {
        id: "main",
        title,
        blocks: [pythonBlockFor(code)],
        labels: {},
        provLinks: [],
        knowledgeLinks: [],
      },
    ],
    source: "human",
    createdAt: now,
    modifiedAt: now,
  });
}
