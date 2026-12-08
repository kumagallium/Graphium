// 公式・共有のテンプレートを「中身だけ見る」ための下回り（一覧で行を押したとき）。
//
// 設計判断:
// - 見せ方は自分のテンプレートの編集画面と同じエディタ（NoteEditor）を、読み取り専用で使う。
//   ラベル・表のふるまいまで、使ったときと同じ見た目で確かめられるようにするため
//   （共有ライブラリのプレビューはラベルを出さない）。
// - 中身は書き出し・複製と同じ resolveTemplateSource でそろえる。どの入口から見ても、
//   そのテンプレートから作るノートと同じものが見えるように。
// - 共有テンプレートの素材（shared-blob:）は、見ている間だけの blob: URL に差し替える。
//   閉じたら release で手放す。

import type { GraphiumDocument } from "../../lib/document-types";
import type { StepAttributes } from "../context-label/label-attributes";
// 包み方は共有のプレビュー・AI へ渡す Markdown と同じ 1 か所を使う
import { templateToPseudoDocument } from "../sharing/shared-template-doc";
import { collectSharedBlobHashes, rewriteSharedBlobUrls, sniffMimeType } from "../sharing/materialize-blobs";
import { resolveTemplateSource, type ExportSource } from "./template-file-io";

/** 見ている間の blob: URL に付けてよい型 */
const SAFE_MEDIA_MIME = /^(image|video|audio)\/|^application\/pdf$/;

export type TemplateViewSource = Exclude<ExportSource, { kind: "user" }>;

export type LoadedTemplateView = {
  title: string;
  description?: string;
  doc: GraphiumDocument;
  attributes: [string, StepAttributes][];
  /** 見ている間だけ作った blob: URL を手放す */
  release: () => void;
};

/** 閲覧画面のエディタの保存キー（ノート・編集画面と衝突しない。保存はしない） */
export function templateViewDocKey(src: TemplateViewSource): string {
  return src.kind === "official" ? `template-view:official:${src.def.id}` : `template-view:shared:${src.entry.id}`;
}

/** テンプレートの中身を、閲覧画面に渡せる形で読む。断られた（共有の中身が記録と合わない）ら null */
export async function loadTemplateForView(src: TemplateViewSource): Promise<LoadedTemplateView | null> {
  const resolved = await resolveTemplateSource(src);
  if (!resolved) return null;
  let doc = templateToPseudoDocument(resolved.template);
  // 題はテンプレートの名前（公式は「計画テンプレート」など、共有は付けられた名前）
  doc = { ...doc, title: resolved.title, pages: doc.pages.map((p) => ({ ...p, title: resolved.title })) };

  const urls: string[] = [];
  const fetchBlob = resolved.fetchBlobBytes;
  if (fetchBlob) {
    const mapping = new Map<string, string>();
    for (const hash of collectSharedBlobHashes(doc)) {
      try {
        const got = await fetchBlob(hash);
        if (!got) continue;
        // 型は中身から推定し、画像・動画・音声・PDF のときだけ付ける。共有側の宣言は使わない
        // （text/html や SVG を名乗らせて、同じオリジンの文書として開ける足場を作らない）
        const sniffed = sniffMimeType(got.bytes);
        const mime = SAFE_MEDIA_MIME.test(sniffed) && sniffed !== "image/svg+xml" ? sniffed : "";
        const url = URL.createObjectURL(new Blob([got.bytes as BlobPart], { type: mime }));
        urls.push(url);
        mapping.set(hash, url);
      } catch {
        // 読めない素材は shared-blob: のまま残す（エディタは読めない画像として出す）
      }
    }
    doc = rewriteSharedBlobUrls(doc, mapping);
  }

  return {
    title: resolved.title,
    description: resolved.description,
    doc,
    attributes: structuredClone(resolved.template.attributes ?? []),
    release: () => {
      for (const u of urls) URL.revokeObjectURL(u);
    },
  };
}
