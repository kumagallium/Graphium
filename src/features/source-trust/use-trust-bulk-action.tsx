// 一覧の複数選択のバーに足す「AI の扱い…」と、その小窓。
//
// ノート一覧と素材の一覧で同じ動きにするため、1 つのフックにまとめる。
// 呼び出し側は action を BulkActionBar の more に足し、menu をどこかに描くだけ。
// 付けたあとも選択は残す（続けてフォルダ分けなどができるように）。
// 素材の一覧は版を 1 行にまとめて見せるので、素材の印は、その素材のすべての版に付け外しする。

import { useCallback, useMemo, useState, type MouseEvent, type ReactNode } from "react";
import { BadgeCheck } from "lucide-react";
import type { BulkAction } from "@/ui/bulk-action-bar";
import type { Rect } from "@/ui/floating-position";
import { t as tStatic, useT } from "../../i18n";
import { TrustBulkMenu } from "./TrustBulkMenu";
import { directMediaTrust, useAiExcluded, withLinkedMediaVersions } from "./ai-gate";
import { commonTrust, type SourceTrust } from "./trust";
import { setMediaTrust, setNotesTrust, useTrustFile } from "./trust-store";
import { ownGet } from "../../lib/own-table";

type MenuState = { top: number; left: number; anchorRect: Rect };

/** 小窓の幅（TrustBulkMenu の minWidth と合わせる） */
const MENU_WIDTH = 200;

/**
 * 小窓を開く位置。「その他」のメニューの項目は押すと消えるので、
 * バーの「その他」のボタン（無ければ押したボタン）の下に開く。
 */
function menuPositionFrom(e: MouseEvent<HTMLButtonElement>): MenuState {
  // メニューの項目はバーの外（body のポータル）に描かれるので、開いている「その他」のボタンも探す
  const more =
    e.currentTarget.closest('[role="toolbar"]')?.querySelector<HTMLElement>('[aria-haspopup="menu"]') ??
    document.querySelector<HTMLElement>('[role="toolbar"] [aria-haspopup="menu"][aria-expanded="true"]');
  const rect = (more ?? e.currentTarget).getBoundingClientRect();
  const left = Math.max(8, rect.right - MENU_WIDTH);
  return { top: rect.bottom + 4, left, anchorRect: { top: rect.top, bottom: rect.bottom, left, right: left } };
}

export function useTrustBulkAction(
  /** 選んでいる ID（ノートは noteId、素材は fileId） */
  ids: readonly string[],
  kind: "notes" | "media",
): { action: BulkAction; menu: ReactNode } {
  const t = useT();
  const file = useTrustFile();
  // 版のつながりは素材の索引で決まるので、索引が変わったときも計算し直す
  const excluded = useAiExcluded();
  const [menu, setMenu] = useState<MenuState | null>(null);
  // 選んだ全部が同じ印のときだけチェックを出す（そのファイル自身の印。フォルダから効いている分は数えない）
  const trust = useMemo(
    () => commonTrust(ids.map((id) => (kind === "notes" ? (ownGet(file.notes, id) ?? null) : directMediaTrust(id)))),
    [ids, kind, file, excluded],
  );

  const apply = useCallback(
    (next: SourceTrust | null) => {
      const saved = kind === "notes" ? setNotesTrust(ids, next) : setMediaTrust(withLinkedMediaVersions(ids), next);
      // 保存できなかったら黙って流さず知らせる（付けたつもりで AI に渡るのを防ぐ）
      void saved.catch(() => window.alert(tStatic("trust.saveFailed")));
    },
    [ids, kind],
  );

  const action: BulkAction = {
    id: "trust",
    label: t("trust.bulk"),
    icon: <BadgeCheck size={12} />,
    onClick: (e) => setMenu(menuPositionFrom(e)),
  };

  return {
    action,
    menu: menu ? (
      <TrustBulkMenu
        trust={trust}
        position={{ top: menu.top, left: menu.left }}
        anchorRect={menu.anchorRect}
        onChange={apply}
        onClose={() => setMenu(null)}
      />
    ) : null,
  };
}
