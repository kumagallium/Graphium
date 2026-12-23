// ノートの署名の状態をまとめる hook。note-app からは、これの呼び出しと
// 入口・印・ダイアログの描画だけにするため、状態と処理はここに寄せる。
//
// 「署名後に変更あり」の判定は、保存のたびに重い計算をしないよう、次のときだけ行う:
// ノートを開いたとき・署名したとき・一覧を開いたとき・保存が終わったあと（署名が 1 件以上あるときだけ）。

import { useCallback, useEffect, useRef, useState } from "react";
import type { GraphiumDocument } from "../../lib/document-types";
import type { StorageProvider } from "../../lib/storage/types";
import { t } from "../../i18n";
import { confirmAction } from "../../ui/confirm-dialog";
import {
  loadSignatureInk,
  retryPendingSignatureProofs,
  signNote,
  summarizeSignatures,
  type SignatureSummary,
} from "./signature-actions";
import { supportsSignatures, withdrawSignature } from "./signature-store";
import type { SignNoteSubmit } from "./SignNoteDialog";
import type { SignatureInk } from "./NoteSignaturesPanel";

export interface UseNoteSignaturesOptions {
  getProvider: () => StorageProvider;
  /** 保存前のノート・読み取り専用・対象外のノートでは undefined / false にする */
  noteId: string | undefined;
  enabled: boolean;
  title: string;
  /** 署名する直前に使う。いまの編集を保存してから、保存済みの全文を返す */
  saveAndLoadDoc: () => Promise<GraphiumDocument>;
  /** 保存済みの全文を読むだけ（変更の判定用。保存はしない） */
  loadSavedDoc: () => Promise<GraphiumDocument | null>;
  /** 保存中か（true → false になったら、署名があるときだけ判定し直す） */
  saving: boolean;
  onToast: (message: string) => void;
  /** 署名で版が増えたとき（履歴の一覧を読み直してもらう） */
  onSnapshotsChanged?: () => void;
}

export function useNoteSignatures(options: UseNoteSignaturesOptions) {
  const { noteId, enabled, saving } = options;
  const optsRef = useRef(options);
  optsRef.current = options;

  const [summaries, setSummaries] = useState<SignatureSummary[]>([]);
  const [inks, setInks] = useState<Record<string, SignatureInk | null>>({});
  const [dialogOpen, setDialogOpen] = useState(false);
  const [panelOpen, setPanelOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const summariesRef = useRef(summaries);
  summariesRef.current = summaries;
  // 古い問い合わせの結果が新しいノートの表示を上書きしないための札
  const seqRef = useRef(0);

  const active = enabled && !!noteId;

  const refresh = useCallback(async () => {
    const { noteId: id, getProvider, loadSavedDoc } = optsRef.current;
    if (!id) return;
    const seq = ++seqRef.current;
    try {
      const provider = getProvider();
      if (!supportsSignatures(provider)) return;
      const next = await summarizeSignatures(provider, id, await loadSavedDoc());
      if (seq === seqRef.current) setSummaries(next);
    } catch (e) {
      console.error("署名の状態の読み込みに失敗:", e);
    }
  }, []);

  // ノートを開いたとき: 状態を読み、確定待ちの時刻証明を裏で 1 回付け直す
  useEffect(() => {
    setSummaries([]);
    setInks({});
    setPanelOpen(false);
    setDialogOpen(false);
    if (!active || !noteId) return;
    let cancelled = false;
    const provider = optsRef.current.getProvider();
    if (!supportsSignatures(provider)) return;
    void (async () => {
      await refresh();
      try {
        const changed = await retryPendingSignatureProofs(provider, noteId);
        if (changed && !cancelled) await refresh();
      } catch (e) {
        console.error("署名の時刻証明の付け直しに失敗:", e);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [active, noteId, refresh]);

  // 保存が終わったあと: 署名が 1 件以上あるときだけ判定し直す
  const prevSavingRef = useRef(saving);
  useEffect(() => {
    const was = prevSavingRef.current;
    prevSavingRef.current = saving;
    if (was && !saving && active && summariesRef.current.length > 0) void refresh();
  }, [saving, active, refresh]);

  // 一覧を開いたとき: 判定し直し、手書きの絵を読む
  const openPanel = useCallback(() => {
    setPanelOpen(true);
    void (async () => {
      await refresh();
      const provider = optsRef.current.getProvider();
      const loaded: Record<string, SignatureInk | null> = {};
      for (const s of summariesRef.current) {
        loaded[s.id] = (await loadSignatureInk(provider, s.id)) as SignatureInk | null;
      }
      setInks(loaded);
    })();
  }, [refresh]);

  const sign = useCallback(
    async (input: SignNoteSubmit) => {
      const { noteId: id, getProvider, title, saveAndLoadDoc, onToast, onSnapshotsChanged } = optsRef.current;
      if (!id) return;
      setBusy(true);
      try {
        const doc = await saveAndLoadDoc();
        const res = await signNote(getProvider(), {
          noteId: id,
          doc,
          title,
          role: input.role,
          signerName: input.name,
          strokes: input.strokes,
          inkSize: input.inkSize,
        });
        if (res.status === "unsupported") {
          onToast(t("signature.unsupportedToast"));
          return;
        }
        setDialogOpen(false);
        onToast(
          res.proof.status === "pending"
            ? t("signature.signedToastPending")
            : t("signature.signedToast"),
        );
        onSnapshotsChanged?.();
        await refresh();
      } catch (e) {
        console.error("署名に失敗:", e);
        onToast(t("signature.failedToast"));
      } finally {
        setBusy(false);
      }
    },
    [refresh],
  );

  const withdraw = useCallback(
    async (signatureId: string) => {
      const { noteId: id, getProvider, onToast } = optsRef.current;
      if (!id) return;
      if (!(await confirmAction(t("signature.withdrawConfirm"), { destructive: true }))) return;
      try {
        await withdrawSignature(getProvider(), id, signatureId);
        await refresh();
      } catch (e) {
        console.error("署名の取り下げに失敗:", e);
        onToast(t("signature.withdrawFailed"));
      }
    },
    [refresh],
  );

  const live = summaries.filter((s) => !s.withdrawnAt);
  return {
    summaries,
    inks,
    /** 取り下げていない署名の数 */
    count: live.length,
    /** 取り下げていない署名のうち、署名後に変わっているものがある */
    anyChanged: live.some((s) => s.changed),
    dialogOpen,
    openDialog: useCallback(() => setDialogOpen(true), []),
    closeDialog: useCallback(() => setDialogOpen(false), []),
    panelOpen,
    openPanel,
    closePanel: useCallback(() => setPanelOpen(false), []),
    busy,
    sign,
    withdraw,
  };
}
