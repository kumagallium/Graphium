// ナレッジの一覧の、表（WikiListView）と索引（TopicIndexList）が同じ形で出す部品

import { FileSearch } from "lucide-react";
import type { SourceCheckVerdict } from "../../lib/document-types";
import { useT } from "../../i18n";
import { ReactionButtons } from "../reactions/ReactionButtons";
import { reactionTargetForWiki, useReaction } from "../reactions/reaction-store";
import { sourceCheckPaletteOf } from "../source-check/ui/SourceCheckBadge";

// 出典照合 verdict のセル（Source check, v1.1）。世界照合の WorldVerdictCell と同じ作り。
// dismissed は verdict の色相を落とし、Check ではなく控えめなテキストで「確認済み」と示す
// （バッジ側の DISMISSED_PALETTE と同じ意図。一覧は幅が狭いのでアイコンだけにする）。
export function SourceVerdictCell({
  sourceCheck,
}: {
  sourceCheck?: { verdict: SourceCheckVerdict; dismissed?: boolean };
}) {
  const t = useT();
  if (!sourceCheck) return <span className="text-muted-foreground/40">—</span>;
  const { verdict, dismissed } = sourceCheck;
  const p = sourceCheckPaletteOf(verdict);
  if (!p) return <span className="text-muted-foreground/40">—</span>;
  return (
    <span
      className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[11px] font-medium"
      style={{
        color: dismissed ? "var(--ink-3)" : p.color,
        background: dismissed ? "transparent" : p.bg,
        whiteSpace: "nowrap",
      }}
      data-tooltip={`${t("sourceCheck.title")}: ${t(`sourceCheck.verdict.${verdict}` as never)}${dismissed ? ` (${t("sourceCheck.dismissed")})` : ""}`}
    >
      <FileSearch size={10} />
      {t(`sourceCheck.verdict.${verdict}` as never)}
    </span>
  );
}

/** 行の右端のリアクションのボタン。行ごとに自分のリアクションだけを購読する */
export function WikiRowReactions({ noteId }: { noteId: string }) {
  const [value, toggle] = useReaction(reactionTargetForWiki(noteId), "list");
  return <ReactionButtons value={value} onToggle={toggle} />;
}
