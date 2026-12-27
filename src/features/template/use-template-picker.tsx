// スラッシュメニューの「テンプレート」から開くピッカー（メインエディタと SidePeek の共通部品）
//
// ピッカーの開閉・受け口の登録・選んだテンプレートの挿入をまとめる。ホストは自分の
// エディタと、そのエディタで開いているノートのストアを渡し、返ってきた dialog を描く。
// SidePeek はメインの並行実装で、同じ処理を別々に書くと片方だけ直って片方が取り残される
// 漏れが繰り返し起きてきたので、ここ 1 か所にまとめてある。

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import type { SharedEntry } from "../../lib/storage/shared";
import { TemplatePickerModal } from "./TemplatePickerModal";
import {
  insertPageTemplate,
  insertTemplateDef,
  loadSharedTemplate,
  type TemplateTargetStores,
} from "./insert";
import { setTemplatePickerCallback } from "./slash-menu-item";
import { getUserTemplate } from "./user-template-store";
import { getUserTemplateEditHandler } from "./template-edit";
import { getAllTemplates } from "./templates";
import type { NoteKind } from "../note-context/reserved-folders";

type Options = {
  /**
   * 挿入先のエディタで開いているノートのストア。毎レンダリング作り直してよい
   * （選んだ時点の最新を使う）。
   */
  stores: TemplateTargetStores;
  /** 共有テンプレート内の画像・ファイルを自分の素材へ取り込む経路 */
  uploadFile?: (file: File) => Promise<string>;
  /**
   * 保存済みノートを開くときと同じブロックの整え。テンプレートの本文は他人が書けるので、
   * 挿す前に通す（insert.ts は blocks/registry を直接読まないので、ホストから受け取る）
   */
  sanitizeBlocks: (blocks: any[]) => any[];
  /**
   * 種類を持つテンプレート（計画テンプレート = "plan"）を差し込んだとき、開いているノートを
   * その種類にする。計画の表を差し込んでも普通のノートのままだと、表の行が工程にならず、
   * 「…」の「計画として扱う」に気づかないと計画として使えないため。
   * ホストが種類を持てないノート（ナレッジ等）なら渡さない
   */
  onApplyKind?: (kind: NoteKind) => void;
};

/**
 * editor のスラッシュメニュー「テンプレート」にピッカーを繋ぐ。
 * open はピッカーを出している間 true（ピークはモーダル用の層のクリック受けに使う）。
 */
export function useTemplatePicker(
  editor: any | null,
  { stores, uploadFile, sanitizeBlocks, onApplyKind }: Options,
): { open: boolean; dialog: ReactNode } {
  const [open, setOpen] = useState(false);
  // スラッシュを打ったブロック（挿入位置）。ピッカーを出している間にカーソルが
  // 動いても、開いた時点の位置に挿す
  const triggerBlockRef = useRef<any>(null);
  const storesRef = useRef(stores);
  storesRef.current = stores;
  const uploadFileRef = useRef(uploadFile);
  uploadFileRef.current = uploadFile;
  const sanitizeBlocksRef = useRef(sanitizeBlocks);
  sanitizeBlocksRef.current = sanitizeBlocks;
  const onApplyKindRef = useRef(onApplyKind);
  onApplyKindRef.current = onApplyKind;

  useEffect(() => {
    if (!editor) return;
    setTemplatePickerCallback(editor, (triggerBlock) => {
      triggerBlockRef.current = triggerBlock;
      setOpen(true);
    });
    return () => setTemplatePickerCallback(editor, null);
  }, [editor]);

  /** 挿入位置を取り出す（次の選択に備えて空に戻す） */
  const takeTriggerBlock = useCallback((): any => {
    const block = triggerBlockRef.current ?? editor?.getTextCursorPosition?.()?.block ?? null;
    triggerBlockRef.current = null;
    return block;
  }, [editor]);

  const onSelect = useCallback(
    (templateId: string) => {
      setOpen(false);
      const triggerBlock = takeTriggerBlock();
      const template = getAllTemplates().find((x) => x.id === templateId);
      if (!editor || !triggerBlock || !template) return;
      insertTemplateDef(editor, triggerBlock, template, storesRef.current);
      // 計画テンプレートなら、このノートを計画にする（普通のノートに戻すことはしない）
      if (template.kind === "plan") onApplyKindRef.current?.("plan");
    },
    [editor, takeTriggerBlock],
  );

  const onSelectShared = useCallback(
    async (entry: SharedEntry) => {
      setOpen(false);
      // 挿入位置は本文の読み出し（非同期）を跨ぐので先に確保する
      const triggerBlock = takeTriggerBlock();
      if (!editor || !triggerBlock) return;
      const template = await loadSharedTemplate(entry, uploadFileRef.current);
      if (!template) return;
      // 読み出しを待つ間にピークを閉じた・ノートを切り替えたときは挿さない。
      // 画面から外れたエディタに挿しても何も出ず、注釈だけが（いま開いている
      // 別のノートの）ストアに残る
      if (!editor.domElement?.isConnected) return;
      const blocks = sanitizeBlocksRef.current(template.blocks);
      insertPageTemplate(editor, triggerBlock, { ...template, blocks }, storesRef.current);
    },
    [editor, takeTriggerBlock],
  );

  const onSelectUser = useCallback(
    async (id: string) => {
      setOpen(false);
      // 挿入位置は本文の読み出し（非同期）を跨ぐので先に確保する
      const triggerBlock = takeTriggerBlock();
      if (!editor || !triggerBlock) return;
      const record = await getUserTemplate(id);
      if (!record) return;
      // チームの経路と同じく、待つ間にピークを閉じた・ノートを切り替えたときは挿さない
      if (!editor.domElement?.isConnected) return;
      const blocks = sanitizeBlocksRef.current(record.template.blocks);
      insertPageTemplate(editor, triggerBlock, { ...record.template, blocks }, storesRef.current);
    },
    [editor, takeTriggerBlock],
  );

  const onClose = useCallback(() => setOpen(false), []);

  // 「中身を編集」はメイン画面の編集画面へ移る。受け口（NoteApp）が無い場所では出さない。
  // 挿入位置は使わないので捨てる（次に開いたときに古い位置へ挿さないため）
  const editHandler = getUserTemplateEditHandler();
  const onEditUser = useCallback((id: string) => {
    setOpen(false);
    triggerBlockRef.current = null;
    getUserTemplateEditHandler()?.(id);
  }, []);

  const dialog = open ? (
    <TemplatePickerModal
      onSelect={onSelect}
      onSelectUser={onSelectUser}
      onSelectShared={onSelectShared}
      onEditUser={editHandler ? onEditUser : undefined}
      onClose={onClose}
    />
  ) : null;
  return { open, dialog };
}
