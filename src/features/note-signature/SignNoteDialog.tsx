// 「署名する」ダイアログ。名前・役割・手書きの欄を入れて署名する。
// 触る端末でも 1 タップで効くよう、ボタンは普通の button を使う。

import { useEffect, useRef, useState } from "react";
import { Modal, ModalBody, ModalFooter, ModalHeader } from "../../ui/modal";
import { useT } from "../../i18n";
import { cn } from "@/lib/utils";
import { InkSurface, type InkSurfaceHandle } from "../ink/InkSurface";
import type { InkStroke } from "../ink/ink-model";
import { SIGNATURE_ROLES, type SignatureRole } from "./types";

// 署名の筆の色と太さ（手書きの欄の既定と同じ: 黒・細）
const SIGN_COLOR = "#1f2328";
const SIGN_PEN_WIDTH = 2.2;
const SIGN_HEIGHT = 160;

export type SignNoteSubmit = {
  name: string;
  role: SignatureRole;
  strokes: InkStroke[];
  inkSize: { width: number; height: number };
};

export function SignNoteDialog({
  open,
  onClose,
  onSubmit,
  defaultName = "",
  busy = false,
  nameLocked = false,
  notice,
}: {
  open: boolean;
  onClose: () => void;
  onSubmit: (input: SignNoteSubmit) => void;
  /** 名前の初期値（loadAuthorIdentity() の名前） */
  defaultName?: string;
  /** 署名中（ボタンを押せなくする） */
  busy?: boolean;
  /** 名前を変えられなくする（共有ノートへの署名は、設定の名前で署名する） */
  nameLocked?: boolean;
  /** 注意書きを差し替える（省略時は既定の文言） */
  notice?: string;
}) {
  const t = useT();
  const [name, setName] = useState(defaultName);
  const [role, setRole] = useState<SignatureRole>("author");
  const [strokes, setStrokes] = useState<readonly InkStroke[]>([]);
  const surfaceRef = useRef<InkSurfaceHandle | null>(null);

  // 開くたびに初期状態へ戻す
  useEffect(() => {
    if (!open) return;
    setName(defaultName);
    setRole("author");
    setStrokes([]);
  }, [open, defaultName]);

  const canSubmit = !busy && name.trim().length > 0 && strokes.length > 0;

  return (
    <Modal open={open} onClose={busy ? () => undefined : onClose} className="w-[440px] max-w-[92vw]">
      <ModalHeader onClose={busy ? undefined : onClose}>{t("signature.dialog.title")}</ModalHeader>
      <ModalBody className="flex flex-col gap-4" data-testid="sign-note-dialog">
        <label className="flex flex-col gap-1.5 text-xs font-semibold text-foreground">
          {t("signature.name")}
          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={t("signature.namePlaceholder")}
            readOnly={nameLocked}
            data-testid="sign-note-name"
            className="px-2.5 py-1.5 text-sm font-normal rounded-md border border-border bg-background text-foreground"
          />
        </label>

        <div className="flex flex-col gap-1.5" role="radiogroup" aria-label={t("signature.role")}>
          <span className="text-xs font-semibold text-foreground">{t("signature.role")}</span>
          <div className="flex gap-2">
            {SIGNATURE_ROLES.map((r) => (
              <button
                key={r}
                type="button"
                role="radio"
                aria-checked={role === r}
                onClick={() => setRole(r)}
                data-testid={`sign-note-role-${r}`}
                className={cn(
                  "px-3 py-1.5 text-xs rounded-md border transition-colors cursor-pointer",
                  role === r
                    ? "border-primary bg-primary/10 text-primary font-semibold"
                    : "border-border text-muted-foreground hover:text-foreground",
                )}
              >
                {t(`signature.role.${r}`)}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-foreground">{t("signature.ink")}</span>
            <button
              type="button"
              onClick={() => {
                // 空の筆跡を渡して紙を消す（書き直す）
                setStrokes([]);
              }}
              disabled={strokes.length === 0}
              data-testid="sign-note-clear"
              className="px-2 py-0.5 text-xs rounded border border-border text-muted-foreground hover:text-foreground cursor-pointer disabled:opacity-40 disabled:cursor-default"
            >
              {t("signature.clear")}
            </button>
          </div>
          <div className="relative rounded-lg border border-border overflow-hidden" data-testid="sign-note-ink">
            <InkSurface
              ref={surfaceRef}
              strokes={strokes}
              height={SIGN_HEIGHT}
              tool="pen"
              color={SIGN_COLOR}
              penWidth={SIGN_PEN_WIDTH}
              onChange={(state) => setStrokes(state.strokes)}
            />
            {strokes.length === 0 && (
              <span className="pointer-events-none absolute inset-0 flex items-center justify-center text-xs text-neutral-400">
                {t("signature.inkHint")}
              </span>
            )}
          </div>
        </div>

        <p className="text-xs text-muted-foreground">{notice ?? t("signature.notice")}</p>
      </ModalBody>
      <ModalFooter>
        <button
          type="button"
          onClick={onClose}
          disabled={busy}
          className="px-3 py-1.5 text-xs rounded-md border border-border text-foreground cursor-pointer hover:bg-muted disabled:opacity-50"
        >
          {t("common.cancel")}
        </button>
        <button
          type="button"
          disabled={!canSubmit}
          data-testid="sign-note-submit"
          onClick={() => {
            const size = surfaceRef.current?.getSize() ?? { width: 0, height: SIGN_HEIGHT };
            onSubmit({ name: name.trim(), role, strokes: [...strokes], inkSize: size });
          }}
          className="px-3 py-1.5 text-xs font-semibold rounded-md border border-primary bg-primary text-primary-foreground cursor-pointer hover:opacity-90 disabled:opacity-40 disabled:cursor-default"
        >
          {busy ? t("signature.signing") : t("signature.submit")}
        </button>
      </ModalFooter>
    </Modal>
  );
}
