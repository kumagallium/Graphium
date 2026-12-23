// チャットの回答に出る出典 1 件（押すとその資料を開く）。
//
// panel.tsx の replaceSourceLinks から切り出した。見た目は切り出す前と同じで、
// 「信頼できる」の印が付いた資料のときだけ、題の右に印を足す。

import { BadgeCheck } from "lucide-react";
import { t as tStatic } from "../../i18n";

/** 参照先の種類を示す絵文字（素材・ノート・共有・ナレッジ） */
export function sourceGlyph(ref: string): string {
  return ref.startsWith("asset:") ? "📄" : ref.startsWith("note:") ? "📝" : ref.startsWith("shared:") ? "🤝" : "📎";
}

export type SourceLinkButtonProps = {
  title: string;
  /** `note:<id>` / `asset:<id>` / `shared:<id>` / ナレッジのノート ID */
  sourceRef: string;
  onOpen: () => void;
  /** 「信頼できる」の印が付いたフォルダの資料 */
  trusted?: boolean;
};

export function SourceLinkButton({ title, sourceRef, onOpen, trusted = false }: SourceLinkButtonProps) {
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        onOpen();
      }}
      data-tooltip={tStatic("aiChat.openSource", { title })}
      className="inline-flex items-center gap-0.5 px-1 mx-0.5 text-xs text-violet-700 hover:text-violet-900 underline decoration-dotted underline-offset-2 hover:bg-violet-50 rounded transition-colors align-baseline"
    >
      {sourceGlyph(sourceRef)}
      {title}
      {trusted && (
        <span
          role="img"
          aria-label={tStatic("trust.trustedSource")}
          data-tooltip={tStatic("trust.trustedSource")}
          data-testid="source-link-trusted"
          className="inline-flex shrink-0 text-primary"
        >
          <BadgeCheck size={11} aria-hidden />
        </span>
      )}
    </button>
  );
}
