// 素材・ノート・ナレッジの種類を示す線の印。
//
// 画面の印に絵文字は使わない（OS ごとに絵が変わり、ほかの線の印から浮く）。種類ごとの形は
// 素材の一覧（MaterialListItem）とそろえる。

import {
  Bot,
  FileText,
  FilePlus,
  Files,
  Heading1,
  Heading2,
  Heading3,
  Image as ImageIcon,
  Link as LinkIcon,
  MessagesSquare,
  Paperclip,
  StickyNote,
  Table,
  Video,
  Volume2,
  type LucideIcon,
} from "lucide-react";
import { ownGet } from "../../lib/own-table";

const ICONS: Record<string, LucideIcon> = {
  note: FileText,
  knowledge: Bot,
  image: ImageIcon,
  video: Video,
  audio: Volume2,
  pdf: FileText,
  url: LinkIcon,
  document: Files,
  data: Table,
  memo: StickyNote,
  conversation: MessagesSquare,
  heading1: Heading1,
  heading2: Heading2,
  heading3: Heading3,
  create: FilePlus,
};

/** 種類の印だけ。知らない種類はクリップ */
export function KindIcon({ kind, size = 14, className }: { kind: string; size?: number; className?: string }) {
  const Icon = ownGet(ICONS, kind) ?? Paperclip;
  return <Icon size={size} className={className} aria-hidden />;
}

/** 素材の種類の印（サムネイルを出さない行の行頭。薄い地つき） */
export function MediaTypeIcon({ type, size = 32 }: { type: string; size?: number }) {
  return (
    <span
      aria-hidden
      style={{
        width: size,
        height: size,
        flexShrink: 0,
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        color: "var(--ink-3)",
        borderRadius: "var(--r-1)",
        background: "var(--paper-2)",
      }}
    >
      <KindIcon kind={type} size={size / 2} />
    </span>
  );
}
