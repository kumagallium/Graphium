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
import type { SignatureRecord } from "./types";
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

/**
 * 共有フォルダの署名とのつなぎ（段 2）。手元のノートが共有済みのとき、共有の署名を
 * 端末の署名と 1 つの一覧にまとめ、署名を共有先にも置く。実装は sharing 側にある。
 */
export interface SharedSignaturesBridge {
  /** 共有フォルダの署名（検証つき）。このノートが共有されていない・読めないなら null */
  load(): Promise<{
    summaries: SignatureSummary[];
    inks: Record<string, SignatureInk | null>;
    /** 件数の上限で表示していない数 */
    omitted: number;
  } | null>;
  /**
   * 端末で署名した内容を、同じ署名として共有フォルダにも置く。
   * placed = 置いた / not-shared = 共有されていない / not-same = 共有されている内容と違うので置かない /
   * failed = 置けなかった（error に理由）
   */
  place(input: {
    record: SignatureRecord;
    doc: GraphiumDocument;
    title: string;
    strokes: SignNoteSubmit["strokes"];
    inkSize: SignNoteSubmit["inkSize"];
    signerName: string;
  }): Promise<{ status: "placed" | "not-shared" | "not-same" } | { status: "failed"; error: string }>;
  /** 共有の署名（封筒の id）を取り下げる。失敗したら理由を返す */
  withdraw(entryId: string): Promise<{ ok: true } | { ok: false; error: string }>;
  /**
   * 手元の署名（id）の共有側の写しを取り下げる。この端末が置いた対応エントリを優先し、無ければ
   * 署名 id が同じで自分のメールのものを全部。1 件でも失敗したら理由を返す
   */
  withdrawCopies(localId: string, sharedRows: readonly SignatureSummary[]): Promise<{ ok: true } | { ok: false; error: string }>;
  /** 自分の共有の署名に、まだ無い時刻証明を付け直す。変わったら true */
  retry(): Promise<boolean>;
  /** 共有フォルダの一覧が変わったときの通知（他の人の署名が届いたとき一覧を読み直す）。解除関数を返す */
  subscribe?(listener: () => void): () => void;
}

/** 端末の署名と共有の署名を 1 つの一覧にまとめる。同じ署名（封筒の署名 id が同じ）は端末の側を残す */
export function mergeSignatureRows(
  local: readonly SignatureSummary[],
  shared: readonly SignatureSummary[] | null,
): SignatureSummary[] {
  if (!shared) return local.map((l) => ({ ...l, origin: "local" as const }));
  // 検証を通った自分の写しだけを「共有先にある」と数える（他人が同じ id を名乗っても、印は消さない）
  const ownCopies = shared.filter((s) => s.mine && !s.problem && !!s.dedupeId);
  const sharedByDedupe = new Set(ownCopies.map((s) => s.dedupeId as string));
  const localIds = new Set(local.map((l) => l.id));
  const rows: SignatureSummary[] = local.map((l) => ({
    ...l,
    origin: "local" as const,
    // 共有済みなのに、この署名の写しが共有先に無い（取り下げた署名には添えない）
    ...(!l.withdrawnAt && !sharedByDedupe.has(l.id) ? { notOnShared: true } : {}),
  }));
  for (const s of shared) {
    if (s.mine && !s.problem && s.dedupeId && localIds.has(s.dedupeId)) continue;
    rows.push(s);
  }
  return rows.sort((a, b) => a.signedAt.localeCompare(b.signedAt));
}

export interface UseNoteSignaturesOptions {
  /** 手元のノートが共有済みのときのつなぎ。無ければ端末の署名だけ */
  shared?: SharedSignaturesBridge;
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
  // 共有フォルダの署名の行と筆跡（端末の署名の取り下げで、同じ署名の共有の写しも取り下げるために持つ）
  const sharedRowsRef = useRef<SignatureSummary[]>([]);
  const [sharedInks, setSharedInks] = useState<Record<string, SignatureInk | null>>({});
  const [omittedCount, setOmittedCount] = useState(0);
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
      const local = await summarizeSignatures(provider, id, await loadSavedDoc());
      // 共有フォルダの署名。読めなくても端末の署名の表示は止めない
      let shared: Awaited<ReturnType<SharedSignaturesBridge["load"]>> = null;
      try {
        shared = (await optsRef.current.shared?.load()) ?? null;
      } catch (e) {
        console.error("共有の署名の読み込みに失敗:", e);
      }
      if (seq !== seqRef.current) return;
      sharedRowsRef.current = shared?.summaries ?? [];
      setSharedInks(shared?.inks ?? {});
      setOmittedCount(shared?.omitted ?? 0);
      setSummaries(mergeSignatureRows(local, shared ? shared.summaries : null));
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
        const changedLocal = await retryPendingSignatureProofs(provider, noteId);
        const changedShared = (await optsRef.current.shared?.retry()) ?? false;
        const changed = changedLocal || changedShared;
        if (changed && !cancelled) await refresh();
      } catch (e) {
        console.error("署名の時刻証明の付け直しに失敗:", e);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [active, noteId, refresh]);

  // 共有フォルダの一覧が変わったとき（他の人の署名が届いた・自分の署名を置いた）: 読み直す。
  // 続けて通知が来ても 1 回にまとめる
  const hasShared = !!options.shared;
  useEffect(() => {
    if (!active || !hasShared) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const off = optsRef.current.shared?.subscribe?.(() => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => void refresh(), 400);
    });
    return () => {
      if (timer) clearTimeout(timer);
      off?.();
    };
  }, [active, hasShared, noteId, refresh]);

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
        if (s.origin === "shared") continue; // 共有の署名の筆跡は読み込み時に検証済みのものを使う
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
        // 共有済みのノートなら、同じ署名を共有フォルダにも置く（共有されている内容と同じときだけ）
        let sharedNote: "none" | "not-same" | "failed" = "none";
        let sharedError = "";
        try {
          const placed = await optsRef.current.shared?.place({
            record: res.record,
            doc,
            title,
            strokes: input.strokes,
            inkSize: input.inkSize,
            signerName: input.name,
          });
          if (placed?.status === "not-same") sharedNote = "not-same";
          if (placed?.status === "failed") {
            sharedNote = "failed";
            sharedError = placed.error;
          }
        } catch (e) {
          sharedNote = "failed";
          sharedError = e instanceof Error ? e.message : String(e);
        }
        onToast(
          sharedNote === "failed"
            ? t("signature.sharedFailedToast", { error: sharedError })
            : sharedNote === "not-same"
              ? t("signature.signedToastNotShared")
              : res.proof.status === "pending"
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
    async (row: SignatureSummary) => {
      const { noteId: id, getProvider, onToast, shared } = optsRef.current;
      if (!id) return;
      if (!(await confirmAction(t("signature.withdrawConfirm"), { destructive: true }))) return;
      try {
        if (row.origin === "shared" && row.entryId) {
          // 共有の署名（自分のもの）だけを取り下げる
          const res = await shared?.withdraw(row.entryId);
          if (res && !res.ok) throw new Error(res.error);
        } else {
          await withdrawSignature(getProvider(), id, row.id);
          // 同じ署名が共有フォルダにもあれば、そちらも取り下げる（失敗したら一覧の上に出す）
          const res = await shared?.withdrawCopies(row.id, sharedRowsRef.current);
          if (res && !res.ok) onToast(t("signature.sharedFailedToast", { error: res.error }));
        }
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
    inks: { ...sharedInks, ...inks },
    /** 件数の上限で表示していない共有の署名の数 */
    omittedCount,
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
