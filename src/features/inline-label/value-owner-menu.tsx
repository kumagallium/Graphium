// 値（量・時間など）の付き先を見せて、選び直すための小さなメニュー。
// 本文の値にカーソルがあるあいだ、値の上に「付き先: BaCO3」と出し、押すと同じ段落の候補が並ぶ。

import { useState } from "react";
import { ChevronDown } from "lucide-react";
import { Dropdown, DropdownDivider, DropdownSectionHeader, type DropdownPosition } from "../../ui/dropdown";
import { MenuItem } from "../../ui/menu-item";
import { INLINE_LABEL_COLORS } from "./colors";
import { PARENT_ACTIVITY_MARKER } from "./attribute-binding";
import type { InlineLabel } from "./style-label-map";

export type ValueOwnerOption = { entityId: string; text: string; label: InlineLabel };

export type ValueOwnerLabels = {
  /** 例: 「付き先」 */
  title: string;
  /** 例: 「条件（物に付けない）」 */
  condition: string;
  /** 例: 「条件」 */
  conditionShort: string;
  /** 例: 「ほかのステップから選ぶ…」 */
  more: string;
};

export function ValueOwnerMenu({
  owner,
  options,
  labels,
  onSelect,
  onMore,
}: {
  /** 付き先の entityId か "activity" */
  owner: string;
  options: ValueOwnerOption[];
  labels: ValueOwnerLabels;
  onSelect: (owner: string) => void;
  onMore?: () => void;
}) {
  const [position, setPosition] = useState<DropdownPosition | null>(null);
  const current = options.find((o) => o.entityId === owner);
  const choose = (next: string) => {
    setPosition(null);
    onSelect(next);
  };
  return (
    <>
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={position !== null}
        // 本文のカーソルを奪わない
        onMouseDown={(e) => e.preventDefault()}
        onClick={(e) => {
          const rect = e.currentTarget.getBoundingClientRect();
          setPosition(position ? null : { top: rect.bottom, left: rect.left, anchorRect: rect });
        }}
        className="inline-flex items-center gap-1 px-2 py-1 text-xs rounded-full bg-background border border-border shadow-md hover:bg-accent cursor-pointer whitespace-nowrap"
      >
        <span className="text-muted-foreground">{labels.title}</span>
        <span className="font-medium text-foreground">{current?.text ?? labels.conditionShort}</span>
        <ChevronDown size={12} aria-hidden />
      </button>
      {position && (
        <Dropdown position={position} onClose={() => setPosition(null)} minWidth={220}>
          <div className="py-1" role="menu" aria-label={labels.title}>
            <DropdownSectionHeader>{labels.title}</DropdownSectionHeader>
            {options.map((o) => (
              <MenuItem
                key={o.entityId}
                role="menuitemradio"
                aria-checked={o.entityId === owner}
                active={o.entityId === owner}
                dotColor={INLINE_LABEL_COLORS[o.label].border}
                onClick={() => choose(o.entityId)}
              >
                {o.text}
              </MenuItem>
            ))}
            <MenuItem
              role="menuitemradio"
              aria-checked={!current}
              active={!current}
              dotColor={INLINE_LABEL_COLORS.attribute.border}
              onClick={() => choose(PARENT_ACTIVITY_MARKER)}
            >
              {labels.condition}
            </MenuItem>
            {onMore && (
              <>
                <DropdownDivider />
                <MenuItem role="menuitem" onClick={() => { setPosition(null); onMore(); }}>
                  {labels.more}
                </MenuItem>
              </>
            )}
          </div>
        </Dropdown>
      )}
    </>
  );
}
