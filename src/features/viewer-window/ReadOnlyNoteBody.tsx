// ノートの本文を読むだけで描く部品（別ウィンドウの表示のみと、並べて比べる画面で使う）。
// 何も保存せず、本体のエディタとは別の置き場（Context）を持つ。

import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { GraphiumDocument } from "../../lib/document-types";
import { SandboxEditor } from "../../base/editor";
import { customBlockEntries, sanitizeBlocksForLoad } from "../../blocks/registry";
import { useRemoteContentScope } from "../../blocks/remote-content";
import { LabelStoreProvider, ProvLabelsEnabledProvider } from "../context-label/store";
import { LinkStoreProvider, useLinkStore } from "../block-link/store";
import { TableMetaStoreProvider, useTableMetaStore, migrateTableMeta } from "../table-meta";
import { MediaInlineLabelProvider } from "../inline-label/media-store";
import { BlockAlignmentProvider, useBlockAlignmentStore, AlignmentStyleLayer } from "../block-alignment";
import { MemoQuoteProvider, useMemoQuoteStore } from "../memo-quote";
import { ImageAnnotationProvider, useImageAnnotationStore } from "../image-annotations/store";
import { ImageAnnotationBlockLayer } from "../image-annotations/ImageAnnotationBlockLayer";
import { AiAssistantProvider } from "../ai-assistant/store";

export function ReadOnlyNoteBody({ noteId, doc }: { noteId: string; doc: GraphiumDocument }) {
  // SandboxEditor は note-app と同じ Context 群を要る（共有ノートのプレビューと同じ積み方）。
  // ラベルの印と AI は出さない
  return (
    <ProvLabelsEnabledProvider enabled={false}>
      <LabelStoreProvider>
        <LinkStoreProvider noteId={noteId}>
          <TableMetaStoreProvider>
            <MediaInlineLabelProvider>
              <BlockAlignmentProvider>
                <MemoQuoteProvider>
                  <ImageAnnotationProvider>
                    <AiAssistantProvider aiAvailable={false}>
                      <ReadOnlyNoteEditor doc={doc} />
                    </AiAssistantProvider>
                  </ImageAnnotationProvider>
                </MemoQuoteProvider>
              </BlockAlignmentProvider>
            </MediaInlineLabelProvider>
          </TableMetaStoreProvider>
        </LinkStoreProvider>
      </LabelStoreProvider>
    </ProvLabelsEnabledProvider>
  );
}

function ReadOnlyNoteEditor({ doc }: { doc: GraphiumDocument }) {
  const remoteScope = useRemoteContentScope();
  const linkStore = useLinkStore();
  const tableMetaStore = useTableMetaStore();
  const blockAlignmentStore = useBlockAlignmentStore();
  const memoQuoteStore = useMemoQuoteStore();
  const imageAnnotationStore = useImageAnnotationStore();
  const page = doc.pages?.[0];
  // 画像の注釈の層（見るだけ）を重ねる先の枠とエディタ
  const [layerWrapperEl, setLayerWrapperEl] = useState<HTMLDivElement | null>(null);
  const [layerEditor, setLayerEditor] = useState<any>(null);

  // ストアは毎レンダリング新しいオブジェクトになるので ref で持ち、復元は 1 度だけにする
  const storesRef = useRef({ linkStore, tableMetaStore, blockAlignmentStore, memoQuoteStore, imageAnnotationStore });
  storesRef.current = { linkStore, tableMetaStore, blockAlignmentStore, memoQuoteStore, imageAnnotationStore };
  useEffect(() => {
    if (!page) return;
    const s = storesRef.current;
    const links = [
      ...(page.provLinks ?? []),
      ...(page.knowledgeLinks ?? []),
      ...(((page as { links?: unknown[] }).links ?? []) as never[]),
    ];
    if (links.length > 0) s.linkStore.restoreLinks(links);
    // 配置揃え・引用したメモ・表の注釈（名前・列のふるまい）。ピークと同じ復元
    s.blockAlignmentStore.restoreSnapshot(page.blockAlignments);
    s.memoQuoteStore.restoreSnapshot(page.memoQuotes);
    s.imageAnnotationStore.restoreSnapshot(page.imageAnnotations);
    s.tableMetaStore.restore(migrateTableMeta(page));
  }, [page]);

  const scopeId = useId();
  const initialContent = useMemo(() => sanitizeBlocksForLoad(page?.blocks ?? []), [page]);

  return (
    <div ref={setLayerWrapperEl} className="relative" data-note-body={scopeId}>
      <AlignmentStyleLayer scope={`[data-note-body="${scopeId}"]`} />
      <SandboxEditor
        blocks={customBlockEntries}
        initialContent={initialContent as never[]}
        editable={false}
        remoteContentScope={remoteScope}
        onEditorReady={setLayerEditor}
      />
      {/* 画像の注釈は見るだけで重ねる（編集には入れない） */}
      <ImageAnnotationBlockLayer editor={layerEditor} wrapperEl={layerWrapperEl} editable={false} />
    </div>
  );
}
