// データ素材（.csv / .txt / .dat）の下見: 中身の線の形と「列: A, B · N 行」。
// 素材の一覧（ギャラリー・リスト）と、ノートに挿入するときのピッカーで同じものを出す
// （一覧で見覚えた形のまま、挿入のときも探せるように）。

import { Table } from "lucide-react";
import { useT } from "../../i18n";
import { useDataPreview } from "../../blocks/chart/data-preview-store";
import { DataSummary, Sparkline } from "../../blocks/chart/data-preview-parts";
import type { MediaIndexEntry } from "./media-index";
import { useInView } from "./thumbnail-source";

/** compact: 一覧の行の 40px 角 / card: ギャラリーのカード / picker: 挿入ピッカーのカード */
export type DataThumbnailVariant = "compact" | "card" | "picker";

const VARIANTS: Record<DataThumbnailVariant, { cls: string; width: number; height: number; icon: number }> = {
  compact: {
    cls: "w-10 h-10 flex items-center justify-center rounded bg-muted overflow-hidden shrink-0",
    width: 40,
    height: 40,
    icon: 16,
  },
  card: {
    cls: "w-full h-40 flex items-center justify-center bg-muted px-4 py-6",
    width: 240,
    height: 112,
    icon: 32,
  },
  picker: {
    cls: "w-full h-20 flex items-center justify-center rounded bg-muted px-3 py-3",
    width: 160,
    height: 56,
    icon: 20,
  },
};

// 画面に入ってから読む。数値列が無い・読めない・読み込み中は表アイコンのまま
export function DataThumbnail({
  entry,
  variant = "card",
}: {
  entry: MediaIndexEntry;
  variant?: DataThumbnailVariant;
}) {
  const [ref, inView] = useInView<HTMLDivElement>();
  const state = useDataPreview(entry.fileId, inView);
  const series = state.kind === "ready" ? state.preview.sparkline : [];
  const v = VARIANTS[variant];
  return (
    <div ref={ref} className={v.cls} data-testid="data-thumbnail">
      {series.length > 0 ? (
        <Sparkline series={series} width={v.width} height={v.height} className="w-full h-full" />
      ) : (
        <Table size={v.icon} className="text-muted-foreground" />
      )}
    </div>
  );
}

// 名前の下に出す「列: A, B · N 行」。読み込みは DataThumbnail が始めるので、ここは見るだけ
export function DataSummaryLine({ entry, className = "text-[10px]" }: { entry: MediaIndexEntry; className?: string }) {
  const t = useT();
  const state = useDataPreview(entry.fileId, false);
  if (state.kind === "idle") return null;
  return (
    <div className={`${className} text-muted-foreground truncate`} data-testid="data-summary-line">
      {state.kind === "ready" ? (
        <DataSummary preview={state.preview} />
      ) : state.kind === "failed" ? (
        t("chart.pickerReadFailed")
      ) : (
        t("chart.pickerLoading")
      )}
    </div>
  );
}
