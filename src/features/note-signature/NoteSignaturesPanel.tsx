// 署名の一覧。1 件ごとに手書きの絵・名前と役割・署名した日時・時刻の証明・今の状態を出す。
// 取り下げた署名は薄く残して「取り下げ済み」と出す。

import { useEffect, useRef } from "react";
import { Modal, ModalBody, ModalHeader } from "../../ui/modal";
import { useT } from "../../i18n";
import { cn } from "@/lib/utils";
import { redrawAll } from "../ink/ink-render";
import type { InkStroke } from "../ink/ink-model";
import type { SignatureSummary } from "./signature-actions";

export type SignatureInk = { strokes: InkStroke[]; width: number; height: number };

const PREVIEW_WIDTH = 160;

/** 手書きの絵を小さな canvas に描く */
function SignatureInkPreview({ ink }: { ink: SignatureInk | null | undefined }) {
  const ref = useRef<HTMLCanvasElement | null>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas || !ink || ink.width <= 0 || ink.height <= 0) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const scale = PREVIEW_WIDTH / ink.width;
    const ratio = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round(PREVIEW_WIDTH * ratio);
    canvas.height = Math.round(ink.height * scale * ratio);
    ctx.setTransform(scale * ratio, 0, 0, scale * ratio, 0, 0);
    redrawAll(ctx, ink.strokes, { width: ink.width, height: ink.height });
  }, [ink]);
  const height = ink && ink.width > 0 ? Math.round((ink.height * PREVIEW_WIDTH) / ink.width) : 60;
  return (
    <canvas
      ref={ref}
      style={{ width: PREVIEW_WIDTH, height }}
      className="shrink-0 rounded border border-border bg-white"
      data-testid="signature-ink-preview"
    />
  );
}

function formatDate(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString();
}

export function NoteSignaturesPanel({
  open,
  onClose,
  signatures,
  inks,
  onOpenVersion,
  canOpenVersion,
  onWithdraw,
}: {
  open: boolean;
  onClose: () => void;
  signatures: readonly SignatureSummary[];
  /** 署名 id → 手書きの筆跡（読めなかったものは null） */
  inks: Record<string, SignatureInk | null>;
  /** 署名した版を開く。渡さなければボタンを出さない */
  onOpenVersion?: (snapshotId: string) => void;
  /** その版がまだ履歴にあるか（消されていれば出さない）。省略時は常にある扱い */
  canOpenVersion?: (snapshotId: string) => boolean;
  onWithdraw: (id: string) => void;
}) {
  const t = useT();
  return (
    <Modal open={open} onClose={onClose} className="w-[520px] max-w-[92vw]">
      <ModalHeader onClose={onClose}>{t("signature.panel.title")}</ModalHeader>
      <ModalBody className="flex flex-col gap-3" data-testid="note-signatures-panel">
        {signatures.length === 0 && (
          <p className="text-xs text-muted-foreground">{t("signature.panel.empty")}</p>
        )}
        {signatures.map((s) => {
          const withdrawn = !!s.withdrawnAt;
          const proof = s.provenAt
            ? t("signature.proof.proven", { date: formatDate(s.provenAt) })
            : s.pending
              ? t("signature.proof.pending")
              : t("signature.proof.unavailable");
          const state = withdrawn
            ? t("signature.state.withdrawn")
            : s.problem
              ? t("signature.state.problem")
              : s.changed
                ? t("signature.state.changed")
                : t("signature.state.unchanged");
          const warn = !withdrawn && (s.problem || s.changed);
          const showOpen =
            !!onOpenVersion && !!s.snapshotId && (canOpenVersion ? canOpenVersion(s.snapshotId) : true);
          return (
            <div
              key={s.id}
              data-testid="signature-row"
              data-state={withdrawn ? "withdrawn" : s.problem ? "problem" : s.changed ? "changed" : "unchanged"}
              className={cn(
                "flex gap-3 rounded-lg border border-border p-3",
                withdrawn && "opacity-50",
              )}
            >
              <SignatureInkPreview ink={inks[s.id]} />
              <div className="flex-1 min-w-0 flex flex-col gap-1">
                <div className="text-sm font-semibold text-foreground truncate">
                  {s.signerName}
                  <span className="ml-1.5 text-xs font-normal text-muted-foreground">
                    {t(`signature.role.${s.role}`)}
                  </span>
                </div>
                <div className="text-xs text-muted-foreground">
                  {t("signature.signedAt", { date: formatDate(s.signedAt) })}
                </div>
                <div className="text-xs text-muted-foreground">{proof}</div>
                <div
                  className={cn(
                    "text-xs",
                    warn ? "text-amber-700 dark:text-amber-400 font-semibold" : "text-muted-foreground",
                  )}
                >
                  {state}
                </div>
                {!withdrawn && (
                  <div className="flex gap-2 mt-1">
                    {showOpen && (
                      <button
                        type="button"
                        onClick={() => onOpenVersion!(s.snapshotId!)}
                        data-testid="signature-open-version"
                        className="px-2 py-0.5 text-xs rounded border border-border text-foreground cursor-pointer hover:bg-muted"
                      >
                        {t("signature.openVersion")}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => onWithdraw(s.id)}
                      data-testid="signature-withdraw"
                      className="px-2 py-0.5 text-xs rounded border border-border text-muted-foreground cursor-pointer hover:text-foreground hover:bg-muted"
                    >
                      {t("signature.withdraw")}
                    </button>
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </ModalBody>
    </Modal>
  );
}
