// 設定に出すフォルダのパス。デスクトップ版はパスをそのまま、iPad 版は「iCloud Drive › Graphium」のように
// 場所の名前で見せる（iPad のパスは仕組みの内側の長い名前で読めない）。iPad ではホバーが無く、
// title を付けると読み上げが元の長いパスになるので付けない。

import { useT } from "../../i18n";
import { ipadFolderLabel } from "../../lib/storage/ipad-folder-label";
import { isIpadBuild } from "../../lib/storage/shared/picker";

export function FolderPathText({
  path,
  defaultRoot,
  className = "",
  oneLine = false,
}: {
  path: string;
  /** アプリの中の既定の保存先（iPad で同じなら「この iPad の Graphium の中」と見せる） */
  defaultRoot?: string;
  className?: string;
  /** 1 行に収めて、はみ出しは … にする（一覧の見出しなど） */
  oneLine?: boolean;
}) {
  const t = useT();
  const wrap = oneLine ? "truncate" : "";
  if (!isIpadBuild()) {
    return (
      <span className={`font-mono ${oneLine ? "truncate" : "break-all"} ${className}`} title={oneLine ? path : undefined}>
        {path}
      </span>
    );
  }
  const label = ipadFolderLabel(path, defaultRoot);
  const head = label.place === "other" ? null : t(`ipad.folderPlace.${label.place}`);
  const text = [head, ...label.parts].filter((s): s is string => !!s).join(" › ");
  return (
    <span className={`${wrap || "break-words"} ${className}`}>
      {text}
    </span>
  );
}
