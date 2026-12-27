// Python ブロックの「AI に頼む」の札。入力欄には利用者の望みだけを書いてもらい、
// 一緒に送る中身（動く条件・今のコード・表の名前と列名）は札 1 つにまとめる。押すと読める

import { useId, useState } from "react";
import { ChevronDown, ChevronUp, Terminal, X } from "lucide-react";
import type { PythonAskPreview } from "../../blocks/python/draft";
import { useT } from "../../i18n";

export type PythonAskTarget = {
  blockId: string;
  /** 頼んだときにコードがあったか（「書く」か「直す」かの言い分け） */
  hasCode: boolean;
  /** いまのノートから、送る中身を読む。ブロックが無ければ null */
  read: (blockId: string) => PythonAskPreview | null;
  onRemove: () => void;
};

const CHIP = "inline-flex items-center rounded text-xs bg-primary/10 text-primary";
const FULL = "mt-1 max-h-48 overflow-y-auto whitespace-pre-wrap break-words font-mono text-xs text-foreground/80";

/** 入力欄の上に付く札（送る前） */
export function PythonAskChip({ target }: { target: PythonAskTarget }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [showFull, setShowFull] = useState(false);
  const panelId = useId();
  const preview = open ? target.read(target.blockId) : null;
  const Chevron = open ? ChevronUp : ChevronDown;
  return (
    <div className="mb-2" data-test="python-ask-chip">
      <span className={CHIP}>
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          aria-controls={open ? panelId : undefined}
          data-tooltip={t("python.askAi.preview.title")}
          className="inline-flex items-center gap-1 rounded py-1 pl-2 pr-1 hover:bg-primary/10"
        >
          <Terminal size={11} className="shrink-0" />
          {t(target.hasCode ? "python.askAi.chip.fix" : "python.askAi.chip.write")}
          <Chevron size={11} className="shrink-0" />
        </button>
        <button
          type="button"
          onClick={target.onRemove}
          aria-label={t("python.askAi.chip.remove")}
          data-tooltip={t("python.askAi.chip.remove")}
          className="rounded px-1.5 py-1 hover:text-destructive"
        >
          <X size={11} />
        </button>
      </span>
      {open && (
        <div id={panelId} className="mt-1 rounded border border-border bg-background px-2 py-1.5 text-xs">
          {preview ? (
            <>
              <div className="font-medium text-foreground">{t("python.askAi.preview.title")}</div>
              <dl className="mt-1 space-y-0.5">
                <Row label={t("python.askAi.preview.code")}>
                  {preview.codeLines > 0 ? t("python.askAi.preview.codeLines", { n: String(preview.codeLines) }) : t("python.askAi.preview.codeNone")}
                </Row>
                <Row label={t("python.askAi.preview.tables")}>
                  {preview.tables.length === 0
                    ? t("python.askAi.preview.tablesNone")
                    : preview.tables.map((table, i) => (
                        <div key={i} className="break-words">{`${table.name}: ${table.columns.join(", ")}`}</div>
                      ))}
                </Row>
                <Row label={t("python.askAi.preview.rules")}>
                  <button type="button" onClick={() => setShowFull((v) => !v)} aria-expanded={showFull} className="text-primary underline underline-offset-2">
                    {t(showFull ? "python.askAi.preview.fullHide" : "python.askAi.preview.full")}
                  </button>
                </Row>
              </dl>
              {showFull && <div className={FULL}>{preview.full}</div>}
              <p className="mt-1 text-muted-foreground">{t("python.askAi.preview.latest")}</p>
            </>
          ) : (
            <p className="text-muted-foreground">{t("python.askAi.preview.gone")}</p>
          )}
        </div>
      )}
    </div>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <dt className="shrink-0 text-muted-foreground">{label}</dt>
      <dd className="min-w-0 text-right">{children}</dd>
    </div>
  );
}

/** 送ったあとの吹き出しの下に付く札。押すと、そのとき一緒に送った中身を読める */
export function PythonAskSent({ context }: { context: string }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const Chevron = open ? ChevronUp : ChevronDown;
  return (
    <div className="mt-1 flex max-w-[90%] flex-col items-end" data-test="python-ask-sent">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        data-tooltip={t("python.askAi.preview.title")}
        className={`${CHIP} gap-1 px-2 py-0.5 hover:bg-primary/20`}
      >
        <Terminal size={11} className="shrink-0" />
        {t("python.askAi.chip.sent")}
        <Chevron size={11} className="shrink-0" />
      </button>
      {open && <div className={`${FULL} w-full rounded border border-border bg-background px-2 py-1.5`}>{context}</div>}
    </div>
  );
}
