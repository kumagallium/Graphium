// 共有ノートの閲覧画面（SharedNoteView）の署名の状態をまとめる hook。
// useNoteSignatures（手元のノート用）と同じ形で返すので、画面側は同じ部品
// （SignNoteDialog・NoteSignaturesBadge・NoteSignaturesPanel）をそのまま使える。
//
// 署名するのは持ち主も相手も同じ操作。共有フォルダに自分の封筒を 1 通置く（作者の署名は作者の端末で）。
// 「署名後に変更あり」の判定は、共有エントリの hash が署名時と変わっているときだけ本文を見る。

import { useCallback, useEffect, useRef, useState } from "react";
import type { AuthorIdentity } from "../document-provenance/types";
import type { GraphiumDocument } from "../../lib/document-types";
import type { SharedEntry } from "../../lib/storage/shared";
import { t } from "../../i18n";
import { confirmAction } from "../../ui/confirm-dialog";
import type { SignatureSummary } from "../note-signature/signature-actions";
import type { SignNoteSubmit } from "../note-signature/SignNoteDialog";
import type { SignatureInk } from "../note-signature/NoteSignaturesPanel";
import type { PostJson } from "../version-seal/receipts";
import type { SharedEntryBodyReader } from "./SharedEntryBody";
import { notifySharedLibraryChanged, readSharedEntryBody } from "./shared-library-store";
import {
  retrySharedSignatureProofs,
  signSharedEntry,
  summarizeSharedSignatures,
  withdrawSharedSignature,
  type SharedSignatureProvider,
} from "./shared-signatures";

export interface UseSharedNoteSignaturesOptions {
  entry: SharedEntry;
  /** 共有エントリの一覧（署名の封筒を含む） */
  entries: readonly SharedEntry[];
  /** 自分（未登録なら null） */
  identity: AuthorIdentity | null;
  /** 署名を置く共有フォルダ（対象のエントリがあるフォルダ） */
  root: string;
  title: string;
  readEntryBody?: SharedEntryBodyReader;
  /** 署名できる種別か（共有ノートだけ） */
  enabled: boolean;
  /** DI（テスト用） */
  post?: PostJson;
  __provider?: SharedSignatureProvider;
}

export function useSharedNoteSignatures(options: UseSharedNoteSignaturesOptions) {
  const { entry, entries, identity, enabled } = options;
  const optsRef = useRef(options);
  optsRef.current = options;

  const [summaries, setSummaries] = useState<SignatureSummary[]>([]);
  const [inks, setInks] = useState<Record<string, SignatureInk | null>>({});
  const [omittedCount, setOmittedCount] = useState(0);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [panelOpen, setPanelOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  /** 画面の中に出す一言（署名できなかった理由など） */
  const [notice, setNotice] = useState<string | null>(null);
  const seqRef = useRef(0);

  const readBody = useCallback(
    (e: SharedEntry) => (optsRef.current.readEntryBody ?? readSharedEntryBody)(e),
    [],
  );

  // 署名の一覧を読み直す（エントリ一覧・自分・対象の版が変わったとき）
  useEffect(() => {
    setNotice(null);
    if (!enabled) {
      setSummaries([]);
      setInks({});
      return;
    }
    const seq = ++seqRef.current;
    void (async () => {
      try {
        let currentDoc: GraphiumDocument | null = null;
        // 署名後に変わったかは、対象の hash が署名時と違う署名があるときだけ本文を読む
        try {
          const { body } = await readBody(entry);
          currentDoc = JSON.parse(new TextDecoder().decode(body)) as GraphiumDocument;
        } catch {
          currentDoc = null;
        }
        // 署名の封筒は控えに溜めない読み方（既定）で読む。DI があるときだけ差し替える
        const res = await summarizeSharedSignatures({
          target: entry,
          entries,
          currentDoc,
          identity,
          read: optsRef.current.readEntryBody,
        });
        if (seq !== seqRef.current) return;
        setSummaries(res.summaries);
        setInks(res.inks);
        setOmittedCount(res.omitted);
      } catch (e) {
        console.error("共有の署名の読み込みに失敗:", e);
      }
    })();
  }, [enabled, entry, entries, identity, readBody]);

  // 開いたとき: 自分の署名で受領書の無いものを 1 回だけ付け直す（変わったら一覧を読み直してもらう）
  useEffect(() => {
    if (!enabled || !identity) return;
    let cancelled = false;
    void (async () => {
      try {
        const changed = await retrySharedSignatureProofs({
          root: optsRef.current.root,
          author: identity,
          targetId: entry.id,
          entries,
          post: optsRef.current.post,
          __provider: optsRef.current.__provider,
        });
        if (changed && !cancelled) notifySharedLibraryChanged();
      } catch (e) {
        console.error("共有の署名の時刻証明の付け直しに失敗:", e);
      }
    })();
    return () => {
      cancelled = true;
    };
    // 開いたとき（対象が替わったとき）だけ。一覧の更新ごとには走らせない
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, entry.id, identity?.email]);

  const openDialog = useCallback(() => {
    if (!optsRef.current.identity?.email || !optsRef.current.identity.name) {
      setNotice(t("signature.identityRequired"));
      return;
    }
    setNotice(null);
    setDialogOpen(true);
  }, []);

  const sign = useCallback(async (input: SignNoteSubmit) => {
    const { entry: target, identity: me, root, title, post, __provider } = optsRef.current;
    if (!me) return;
    setBusy(true);
    try {
      // 署名する内容は、いま読めている共有ノートの本文（検証を通ったものだけ）
      const { body, verified } = await readBody(target);
      if (!verified) {
        setDialogOpen(false);
        setNotice(t("signature.sharedFailedToast", { error: t("signature.state.problemShared") }));
        return;
      }
      const doc = JSON.parse(new TextDecoder().decode(body)) as GraphiumDocument;
      const res = await signSharedEntry({
        root,
        author: me,
        target,
        doc,
        title,
        role: input.role,
        strokes: input.strokes,
        inkSize: input.inkSize,
        post,
        __provider,
      });
      setDialogOpen(false);
      if (!res.ok) {
        setNotice(t("signature.sharedFailedToast", { error: res.error }));
        return;
      }
      setNotice(
        res.proof.status === "pending" ? t("signature.signedToastPending") : t("signature.signedToast"),
      );
      notifySharedLibraryChanged();
    } catch (e) {
      console.error("共有ノートへの署名に失敗:", e);
      setDialogOpen(false);
      setNotice(t("signature.sharedFailedToast", { error: e instanceof Error ? e.message : String(e) }));
    } finally {
      setBusy(false);
    }
  }, [readBody]);

  const withdraw = useCallback(async (row: SignatureSummary) => {
    const { identity: me, root, __provider } = optsRef.current;
    if (!me || !row.entryId) return;
    if (!(await confirmAction(t("signature.withdrawConfirm"), { destructive: true }))) return;
    const res = await withdrawSharedSignature({ root, author: me, id: row.entryId, __provider });
    if (!res.ok) {
      setNotice(t("signature.sharedFailedToast", { error: res.error }));
      return;
    }
    notifySharedLibraryChanged();
  }, []);

  const live = summaries.filter((s) => !s.withdrawnAt);
  return {
    summaries,
    inks,
    omittedCount,
    count: live.length,
    anyChanged: live.some((s) => s.changed),
    dialogOpen,
    openDialog,
    closeDialog: useCallback(() => setDialogOpen(false), []),
    panelOpen,
    openPanel: useCallback(() => setPanelOpen(true), []),
    closePanel: useCallback(() => setPanelOpen(false), []),
    busy,
    sign,
    withdraw,
    notice,
    clearNotice: useCallback(() => setNotice(null), []),
  };
}
