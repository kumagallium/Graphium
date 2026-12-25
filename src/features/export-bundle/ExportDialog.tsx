// 書き出しの中身を選ぶ画面。
// ノート一覧の選択バー「その他」→「書き出す…」と、設定 → ストレージ →「全ノートを書き出す…」から開く。
// Markdown・来歴（PROV-JSON-LD）・素材のファイルを選び、1 つの ZIP（1 ファイルで済むときはそのファイル）で落とす。
// 実行と見込みの計算は props で受ける（Storybook では差し替える）。選んだ組み合わせは次回のために覚える。

import { useEffect, useRef, useState } from "react";
import { Loader2, CheckCircle, AlertCircle } from "lucide-react";
import { Modal, ModalHeader, ModalBody, ModalFooter } from "../../ui/modal";
import { Button } from "../../ui/button";
import { useT } from "../../i18n";
import type { BundleOptions, BundleProgress, BundleResult } from "./download";
import { loadExportOptions, saveExportOptions } from "./options";

export type ExportDialogProps = {
  open: boolean;
  onClose: () => void;
  /** 選んだノートの数。全ノートなら "all" */
  count: number | "all";
  /** 素材の数の見込み（素材の索引から数える） */
  estimateMaterials: () => Promise<number>;
  /** 対象のうち「参照しない」の件数。渡さない・0 のときは選択を出さない */
  countExcluded?: () => Promise<number>;
  /** 書き出す */
  onExport: (options: BundleOptions, onProgress: (p: BundleProgress) => void) => Promise<BundleResult>;
  /** フォルダへ書き出せるか（デスクトップ版だけ）。true のとき「保存の形」を選べる */
  canWriteFolder?: boolean;
};

/** バイト数を読みやすく */
function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB`;
  return `${(n / 1024 / 1024 / 1024).toFixed(2)} GB`;
}

const PROGRESS_KEYS = {
  notes: "exportBundle.progressNotes",
  knowledge: "exportBundle.progressKnowledge",
  materials: "exportBundle.progressMaterials",
  writing: "exportBundle.progressWriting",
} as const;

export function ExportDialog({ open, onClose, count, estimateMaterials, onExport, canWriteFolder = false, countExcluded }: ExportDialogProps) {
  const t = useT();
  const [options, setOptions] = useState<BundleOptions>(() => loadExportOptions());
  const [materialCount, setMaterialCount] = useState<number | null>(null);
  const [progress, setProgress] = useState<BundleProgress | null>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<BundleResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const estimateRef = useRef(estimateMaterials);
  estimateRef.current = estimateMaterials;
  // 「参照しない」を含めないか。開くたびにオンへ戻す（前回オフにした選びは持ち越さない）
  const [excludeUntrusted, setExcludeUntrusted] = useState(true);
  // 件数。"unknown" は数えられなかった（選択は出したままにする）
  const [excludedCount, setExcludedCount] = useState<number | "unknown">(0);
  const countExcludedRef = useRef(countExcluded);
  countExcludedRef.current = countExcluded;

  // 開くたびに前回の選択から始め、結果を消す
  useEffect(() => {
    if (!open) return;
    setOptions(loadExportOptions());
    setResult(null);
    setError(null);
    setProgress(null);
    setMaterialCount(null);
    setExcludeUntrusted(true);
    setExcludedCount(0);
    let alive = true;
    countExcludedRef
      .current?.()
      .then((n) => alive && setExcludedCount(n))
      .catch(() => alive && setExcludedCount("unknown"));
    estimateRef.current()
      .then((n) => alive && setMaterialCount(n))
      .catch(() => alive && setMaterialCount(null));
    return () => {
      alive = false;
    };
  }, [open]);

  // フォルダを選べない環境では、覚えていた選択に関わらず ZIP
  const folder = canWriteFolder && options.output === "folder";
  const nothing = !options.markdown && !options.prov && !options.materials;

  const run = async () => {
    setBusy(true);
    setResult(null);
    setError(null);
    const effective: BundleOptions = { ...options, output: folder ? "folder" : "zip" };
    saveExportOptions(effective);
    try {
      const r = await onExport({ ...effective, excludeAiExcluded: excludeUntrusted }, setProgress);
      // フォルダ選択をやめたときは何も出さない
      if (!r.cancelled) setResult(r);
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      setError(message.includes("EXPORT_DEST_INSIDE_ROOT") ? t("exportBundle.errorInsideRoot") : message);
    } finally {
      setBusy(false);
      setProgress(null);
    }
  };

  const close = () => {
    if (!busy) onClose();
  };

  const toggle = (key: "markdown" | "prov" | "knowledge" | "materials") => (e: React.ChangeEvent<HTMLInputElement>) =>
    setOptions((o) => ({ ...o, [key]: e.target.checked }));

  const rows: { key: "markdown" | "prov" | "knowledge" | "materials"; label: string; hint: string }[] = [
    { key: "markdown", label: t("exportBundle.markdown"), hint: t("exportBundle.markdownHint") },
    { key: "prov", label: t("exportBundle.prov"), hint: t("exportBundle.provHint") },
    { key: "knowledge", label: t("exportBundle.knowledge"), hint: t("exportBundle.knowledgeHint") },
    {
      key: "materials",
      label:
        materialCount == null
          ? t("exportBundle.materials")
          : t("exportBundle.materialsCount", { count: String(materialCount) }),
      hint: t(folder ? "exportBundle.materialsHintFolder" : "exportBundle.materialsHint"),
    },
  ];

  return (
    <Modal open={open} onClose={close} className="w-[min(480px,calc(100vw-32px))]">
      <ModalHeader onClose={busy ? undefined : close}>{t("exportBundle.title")}</ModalHeader>
      <ModalBody className="space-y-3">
        <p className="text-xs text-muted-foreground">
          {count === "all" ? t("exportBundle.targetAll") : t("exportBundle.targetSelected", { count: String(count) })}
        </p>
        <div className="space-y-2">
          {rows.map((r) => (
            <label key={r.key} className="flex items-start gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={options[r.key]}
                onChange={toggle(r.key)}
                disabled={busy}
                className="mt-0.5 accent-primary"
              />
              <span className="text-sm text-foreground">
                <span className="block">{r.label}</span>
                <span className="block text-xs text-muted-foreground">{r.hint}</span>
              </span>
            </label>
          ))}
        </div>
        {excludedCount !== 0 && (
          <label className="flex items-start gap-2 cursor-pointer">
            <input
              type="checkbox"
              data-testid="export-exclude-untrusted"
              checked={excludeUntrusted}
              onChange={(e) => setExcludeUntrusted(e.target.checked)}
              disabled={busy}
              className="mt-0.5 accent-primary"
            />
            <span className="text-sm text-foreground">
              {excludedCount === "unknown"
                ? t("exportBundle.excludeUntrustedUnknown")
                : t("exportBundle.excludeUntrusted", { count: String(excludedCount) })}
            </span>
          </label>
        )}
        {canWriteFolder && (
          <fieldset className="space-y-1" disabled={busy}>
            <legend className="text-xs text-muted-foreground mb-1">{t("exportBundle.outputLabel")}</legend>
            {(["zip", "folder"] as const).map((v) => (
              <label key={v} className="flex items-start gap-2 cursor-pointer">
                <input
                  type="radio"
                  name="export-output"
                  checked={(folder ? "folder" : "zip") === v}
                  onChange={() => setOptions((o) => ({ ...o, output: v }))}
                  className="mt-0.5 accent-primary"
                />
                <span className="text-sm text-foreground">
                  <span className="block">{t(v === "zip" ? "exportBundle.outputZip" : "exportBundle.outputFolder")}</span>
                  {v === "folder" && <span className="block text-xs text-muted-foreground">{t("exportBundle.outputFolderHint")}</span>}
                </span>
              </label>
            ))}
          </fieldset>
        )}
        <p className="text-xs text-muted-foreground">{t(folder ? "exportBundle.indexNoteFolder" : "exportBundle.indexNote")}</p>
        {busy && (
          <p role="status" className="text-xs text-muted-foreground flex items-center gap-1">
            <Loader2 size={12} className="animate-spin" />
            {progress
              ? t(PROGRESS_KEYS[progress.phase], {
                  done: String(progress.done),
                  total: String(progress.total),
                })
              : t("nav.exportingMarkdown")}
          </p>
        )}
        {result && (
          <p role="status" className="text-xs text-muted-foreground flex items-start gap-1">
            <CheckCircle size={12} className="mt-0.5 shrink-0 text-green-600" />
            <span>
              {result.folderName && t("exportBundle.doneFolder", { folder: result.folderName }) + " "}
              {result.knowledge > 0
                ? t("exportBundle.doneWithKnowledge", { count: String(result.notes), knowledge: String(result.knowledge) })
                : t("exportBundle.done", { count: String(result.notes) })}
              {result.materials > 0 &&
                " " + t("exportBundle.doneMaterials", { count: String(result.materials), size: formatBytes(result.materialBytes) })}
              {result.skippedMaterials > 0 && " " + t("exportBundle.doneSkipped", { count: String(result.skippedMaterials) })}
              {result.failed > 0 && " " + t("exportBundle.doneFailed", { failed: String(result.failed) })}
            </span>
          </p>
        )}
        {error && (
          <p role="alert" className="text-xs text-destructive flex items-center gap-1">
            <AlertCircle size={12} /> {t("settings.export.failed")}: {error}
          </p>
        )}
      </ModalBody>
      <ModalFooter>
        <Button size="sm" variant="ghost" onClick={close} disabled={busy}>
          {result ? t("common.close") : t("common.cancel")}
        </Button>
        <Button size="sm" onClick={() => void run()} disabled={busy || nothing}>
          {busy ? <Loader2 size={12} className="animate-spin" /> : t("exportBundle.run")}
        </Button>
      </ModalFooter>
    </Modal>
  );
}
