// 共有の署名の「署名した時点の内容」を読み取り専用で開く。
// 封筒の中の本文（検証を通ったものだけ）を、共有エントリと同じ本文表示で出す。

import { useCallback, useMemo, useState, type ReactNode } from "react";
import type { GraphiumDocument } from "../../lib/document-types";
import type { SharedEntry } from "../../lib/storage/shared";
import { useT } from "../../i18n";
import { Modal, ModalBody, ModalHeader } from "../../ui/modal";
import type { SignatureSummary } from "../note-signature/signature-actions";
import { SharedEntryBody } from "./SharedEntryBody";
import { loadSignedDocument, readSharedSignatureExtra, type SharedSignatureBodyReader } from "./shared-signatures";

export function SignedDocumentModal({
  open,
  onClose,
  entry,
  doc,
}: {
  open: boolean;
  onClose: () => void;
  /** 署名の対象の共有エントリ（本文の見せ方の種別に使う） */
  entry: SharedEntry;
  doc: GraphiumDocument | null;
}) {
  const t = useT();
  const body = useMemo(() => (doc ? JSON.stringify(doc) : null), [doc]);
  return (
    <Modal open={open} onClose={onClose} className="w-[860px] max-w-[94vw] max-h-[90vh]">
      <ModalHeader onClose={onClose}>{t("signature.signedContentTitle")}</ModalHeader>
      <ModalBody className="overflow-auto" data-testid="signed-document-modal">
        <SharedEntryBody entry={entry} body={body} bodyError={doc ? null : t("signature.signedContentFailed")} />
      </ModalBody>
    </Modal>
  );
}

/**
 * 一覧の行（共有の署名）から「署名した時点の内容」を開く部品。
 * open(row) で封筒を読んで検証し、通れば modal に出す。通らなければ onFail。
 */
export function useSignedDocumentViewer(opts: {
  /** 署名の対象の共有エントリ */
  getTarget: () => SharedEntry | null;
  findEntry: (id: string) => SharedEntry | undefined;
  read?: SharedSignatureBodyReader;
  onFail: (message: string) => void;
}): { open: (row: SignatureSummary) => void; modal: ReactNode } {
  const t = useT();
  const [state, setState] = useState<{ doc: GraphiumDocument; entry: SharedEntry } | null>(null);
  const { getTarget, findEntry, read, onFail } = opts;
  const open = useCallback(
    (row: SignatureSummary) => {
      const entry = row.entryId ? findEntry(row.entryId) : undefined;
      if (!entry) return;
      // 開くたびに封筒を読み直して検証し直す（本文は控えに持たない）
      void loadSignedDocument(entry, read).then((doc) => {
        const target = getTarget();
        if (!doc || !target) {
          onFail(t("signature.signedContentFailed"));
          return;
        }
        // 署名した時点の本文が指す画像は、対象の今の blob ではなく、署名に載せた blob で引く
        const blobs = (readSharedSignatureExtra(entry).blobs ?? []) as unknown[];
        setState({ doc, entry: { ...target, extra: { ...(target.extra ?? {}), blobs } } });
      });
    },
    [findEntry, getTarget, read, onFail, t],
  );
  const modal = state ? (
    <SignedDocumentModal open onClose={() => setState(null)} entry={state.entry} doc={state.doc} />
  ) : null;
  return { open, modal };
}
