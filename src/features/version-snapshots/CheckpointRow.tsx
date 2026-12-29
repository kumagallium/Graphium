// 版タイムラインの 1 行（自動で残った控え）。版（緑）より控えめに、日時と「戻す」だけを持つ。
// SnapshotRow と同じく i18n 非依存（表示文字列は labels で受け取る）。

import { formatDateTime } from "./SnapshotRow";

export type CheckpointRowLabels = {
  today: string;
  yesterday: string;
  beforeRemoval: string;
  restore: string;
};

/** 今日・昨日は言葉で、それより前は日付で（端末の時刻） */
export function formatCheckpointTime(iso: string, labels: Pick<CheckpointRowLabels, "today" | "yesterday">, now = new Date()): string {
  const full = formatDateTime(iso);
  const [date, time] = full.split(" ");
  const dayOf = (d: Date) => formatDateTime(d.toISOString()).split(" ")[0];
  if (date === dayOf(now)) return `${labels.today} ${time}`;
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1, 12);
  return date === dayOf(yesterday) ? `${labels.yesterday} ${time}` : full;
}

type Props = {
  contentAt: string;
  beforeRemoval?: boolean;
  selected?: boolean;
  onOpen?: () => void;
  onRestore?: () => void;
  labels: CheckpointRowLabels;
};

export function CheckpointRow({ contentAt, beforeRemoval, selected, onOpen, onRestore, labels }: Props) {
  return (
    <div
      className={[
        "flex flex-wrap items-center gap-x-1.5 rounded border px-2.5 py-1 text-xs transition-colors",
        selected ? "border-primary bg-primary/5" : "border-border bg-background",
        onOpen ? "cursor-pointer hover:border-primary/50" : "",
      ].join(" ")}
      onClick={onOpen}
    >
      <button type="button" className="whitespace-nowrap text-left text-muted-foreground">
        {formatCheckpointTime(contentAt, labels)}
      </button>
      {beforeRemoval && <span className="whitespace-nowrap text-muted-foreground/70">{labels.beforeRemoval}</span>}
      {onRestore && (
        <button
          type="button"
          className="ml-auto whitespace-nowrap rounded px-1.5 py-1 text-muted-foreground transition-colors hover:bg-surface-hover hover:text-foreground"
          onClick={(e) => {
            e.stopPropagation();
            onRestore();
          }}
        >
          {labels.restore}
        </button>
      )}
    </div>
  );
}
