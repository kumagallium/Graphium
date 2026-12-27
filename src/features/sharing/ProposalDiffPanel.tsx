// 「変更の提案」の差分パネル（§25 D-3）。全画面表示の右レール「差分」タブの中身。
//
// ここは表示だけ。何が変わったかの判断は純関数（proposal-diff.ts）が済ませてあり、
// このファイルは並べ方と色の割り当てしか持たない。
//
// 見せ方の約束:
//   - 「誰が変えたか」（by）を色で出す。提案者だけが変えたもの＝取り込みの候補が
//     いちばん目に入るようにする。両方が変えたもの（競合）は注意の色にする
//   - 基準版が無いときは色を付けない（分けられないものを分かったように見せない）
//   - 項目をクリックすると本文プレビューの該当ブロックへ飛ぶ（一時ハイライト）
//
// 2 つのモード（§25b B-2）:
//   - 読み取り専用（既定）… 全画面の「差分」レール。提案者・第三者が読む場所
//   - 選択可能（selectable）… 元の作者のノート編集画面の「提案」タブ。各項目に
//     チェックが付き、選んだものだけを取り込む。取り込みそのものは呼び出し側の仕事
//
// 向きの約束（§25b B-5）:
//   差分は提案側から見た向き（提案に無いものが「削除」）で作られている。
//   `by: "mine"`（元の作者だけが変えた）の項目をその向きのまま出すと、元の作者が
//   足した行が「削除」と読めてしまう。作者側の項目だけ、作者から見た動詞に直す。

import { createContext, useContext } from "react";
import { useT } from "../../i18n";
import { cn } from "../../lib/utils";
import { blockedProposalIds, isChangeSelectable } from "./proposal-selection";
import type { CellLink } from "../table-meta/table-cells";
import { blockKindNameKey } from "./block-kind-name";
import type {
  BlockChange,
  ProposalChangeBy,
  ProposalDiff,
  ProposalDiffSummary,
  TableCellChange,
} from "./proposal-diff";
import { ownGet } from "../../lib/own-table";

/**
 * 文言の差し替え（i18n のキー → 出す文）。同じ差分の部品を「AI の改訂案」でも使うため。
 * 共有の提案は「提案者」「作者」「複製した時点」と言うが、AI の改訂案では「AI」「このノート」
 * 「案を出した時点」と言う。差し替えたいキーだけを渡す
 */
export const ProposalDiffTextContext = createContext<Readonly<Record<string, string>> | null>(null);

/** 差し替えがあればそれを、無ければ i18n の文を返す t */
function useDiffT(): (key: string, params?: Record<string, string>) => string {
  const t = useT();
  const overrides = useContext(ProposalDiffTextContext);
  if (!overrides) return t;
  return (key, params) => {
    const own = ownGet(overrides, key);
    if (own === undefined) return t(key, params);
    return own.replace(/\{(\w+)\}/g, (whole, name) => ownGet(params ?? {}, name) ?? whole);
  };
}

/** 「誰が変えたか」の色。基準版が無い（unknown）ときは色を付けない */
const BY_CLASS: Record<ProposalChangeBy, string> = {
  theirs: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400",
  mine: "bg-sky-500/10 text-sky-700 dark:text-sky-400",
  both: "bg-amber-500/10 text-amber-700 dark:text-amber-400",
  unknown: "text-muted-foreground",
};

export type ProposalDiffPanelProps = {
  diff: ProposalDiff | null;
  summary: ProposalDiffSummary | null;
  /** 基準版を挟んだ 3 者比較か */
  hasBase: boolean;
  loading?: boolean;
  /** 元エントリの本文が読めなかった（差分は出せない） */
  error?: string | null;
  /** 元エントリが共有ライブラリに無い */
  targetMissing?: boolean;
  /** 項目のクリックで本文プレビューの該当ブロックへ飛ぶ */
  onJumpToBlock?: (blockId: string) => void;
  /**
   * 取り込みの選択を出すモード（元の作者のノート編集画面）。
   * false / 未指定なら 8a と同じ読み取り専用（全画面の「差分」レール）。
   */
  selectable?: boolean;
  /** 選ばれている項目 id（selectable のときだけ見る） */
  selected?: ReadonlySet<string>;
  /** チェックの入れ外し。親子の排他は呼び出し側（proposal-selection）が決める */
  onToggleSelect?: (id: string) => void;
  /**
   * この画面のどこかに取り込みの入口（「このノートに取り込む」）が出ているか。
   * 読み取り専用でも入口があるなら「ここは読むだけです」で終わらせず、
   * どこから取り込めるのかを言う（§25b B-6）。
   */
  hasAdoptEntry?: boolean;
};

export function ProposalDiffPanel({
  diff,
  summary,
  hasBase,
  loading,
  error,
  targetMissing,
  onJumpToBlock,
  selectable,
  selected,
  onToggleSelect,
  hasAdoptEntry,
}: ProposalDiffPanelProps) {
  const t = useDiffT();

  if (targetMissing) {
    return (
      <PanelMessage>{t("proposal.status.missingHint")}</PanelMessage>
    );
  }
  if (loading) {
    return <PanelMessage>{t("proposal.diff.loading")}</PanelMessage>;
  }
  if (error) {
    return <PanelMessage>{t("proposal.diff.failed", { error })}</PanelMessage>;
  }
  if (!diff) {
    return <PanelMessage>{t("proposal.diff.loading")}</PanelMessage>;
  }

  const changeCount = (summary?.total ?? diff.blocks.length) + (diff.title ? 1 : 0);
  // 親の追加を外している間は、下の段の追加は押せない
  const blocked = selectable ? blockedProposalIds(diff, selected ?? new Set<string>()) : null;

  return (
    <div className="flex-1 overflow-auto px-4 py-3 space-y-3" data-testid="proposal-diff-panel">
      {/* 何と何を比べているかを最初に言う（色の意味がここで決まる） */}
      <p className="text-[11px] text-muted-foreground leading-relaxed">
        {hasBase ? t("proposal.diff.withBase") : t("proposal.diff.noBase")}
      </p>
      <p className="text-[11px] text-muted-foreground leading-relaxed">
        {selectable
          ? t("proposal.adopt.selectHint")
          : hasAdoptEntry
            ? t("proposal.diff.adoptFromHere")
            : t("proposal.diff.readOnly")}
      </p>

      {diff.unsupported.length > 0 && (
        <ul className="text-[11px] text-amber-700 dark:text-amber-400 space-y-0.5">
          {diff.unsupported.map((reason) => (
            <li key={reason}>{t(`proposal.diff.unsupported.${reason}`)}</li>
          ))}
        </ul>
      )}

      {changeCount === 0 ? (
        <p className="text-xs text-muted-foreground py-4">{t("proposal.diff.empty")}</p>
      ) : (
        <>
          <div className="text-[11px] font-semibold text-foreground">
            {t("proposal.diff.summary", { count: String(changeCount) })}
          </div>

          {diff.title && (
            <section className="rounded-md border border-border bg-background px-3 py-2 space-y-1">
              <div className="flex items-center gap-1.5">
                {selectable && isChangeSelectable(diff.title.by) && (
                  <SelectBox
                    id={diff.title.id}
                    checked={!!selected?.has(diff.title.id)}
                    onToggle={onToggleSelect}
                  />
                )}
                <KindBadge label={t("proposal.diff.titleChanged")} />
                <ByBadge by={diff.title.by} hasBase={hasBase} />
              </div>
              <TextPair
                before={diff.title.before}
                after={diff.title.after}
                base={hasBase ? diff.title.base : undefined}
              />
            </section>
          )}

          <ul className="space-y-1.5">
            {diff.blocks.map((change) => (
              <li key={change.id}>
                <BlockChangeCard
                  change={change}
                  blocked={!!blocked?.has(change.id)}
                  keptBelow={keptBelowCount(change, diff, selected)}
                  hasBase={hasBase}
                  onJumpToBlock={onJumpToBlock}
                  selectable={selectable}
                  selected={selected}
                  onToggleSelect={onToggleSelect}
                />
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

/**
 * 削除の項目を取り込んでも残る、下の段のブロックの数（一緒に削除を選んでいるものは除く）。
 * 作者側の項目（選べない）には出さない
 */
function keptBelowCount(change: BlockChange, diff: ProposalDiff, selected?: ReadonlySet<string>): number {
  if (change.kind !== "removed" || change.by === "mine" || !change.descendantIds) return 0;
  const removing = new Set(
    diff.blocks.filter((c) => c.kind === "removed" && selected?.has(c.id)).map((c) => c.id),
  );
  return change.descendantIds.filter((id) => !removing.has(id)).length;
}

function PanelMessage({ children }: { children: React.ReactNode }) {
  return (
    <div
      className="flex-1 overflow-auto px-4 py-6 text-xs text-muted-foreground leading-relaxed"
      data-testid="proposal-diff-panel"
    >
      {children}
    </div>
  );
}

function KindBadge({ label }: { label: string }) {
  return (
    <span className="px-1 py-0.5 rounded bg-muted text-[9px] text-muted-foreground shrink-0">
      {label}
    </span>
  );
}

function ByBadge({ by, hasBase }: { by: ProposalChangeBy; hasBase: boolean }) {
  const t = useDiffT();
  // 基準版が無いときは「誰が」を出さない（分けられないものを分かったように見せない）
  if (!hasBase || by === "unknown") return null;
  return (
    <span
      className={cn("px-1 py-0.5 rounded text-[9px] shrink-0", BY_CLASS[by])}
      data-tooltip={t(`proposal.diff.by.${by}Hint`)}
      data-testid={`proposal-diff-by-${by}`}
    >
      {t(`proposal.diff.by.${by}`)}
    </span>
  );
}

/**
 * 取り込みのチェックボックス。カード全体のクリック（本文へ飛ぶ）と競合するので
 * ここで伝播を止める。
 */
function SelectBox({
  id,
  checked,
  disabled,
  onToggle,
  title,
}: {
  id: string;
  checked: boolean;
  disabled?: boolean;
  onToggle?: (id: string) => void;
  title?: string;
}) {
  return (
    <input
      type="checkbox"
      className="shrink-0 accent-primary cursor-pointer disabled:cursor-default"
      checked={checked}
      disabled={disabled}
      data-tooltip={title}
      aria-label={id}
      data-testid={`proposal-select-${id}`}
      onClick={(e) => e.stopPropagation()}
      onChange={(e) => {
        e.stopPropagation();
        onToggle?.(id);
      }}
    />
  );
}

/** 作者側（by: "mine"）の項目だけ、元の作者から見た向きの文言に差し替える */
function kindLabelKey(kind: string, by: ProposalChangeBy): string {
  return by === "mine" ? `proposal.diff.kindMine.${kind}` : `proposal.diff.kind.${kind}`;
}

function cellLabelKey(kind: string, by: ProposalChangeBy): string {
  return by === "mine" ? `proposal.diff.cellMine.${kind}` : `proposal.diff.cell.${kind}`;
}

function BlockChangeCard({
  change,
  blocked,
  keptBelow,
  hasBase,
  onJumpToBlock,
  selectable,
  selected,
  onToggleSelect,
}: {
  change: BlockChange;
  blocked: boolean;
  keptBelow: number;
  hasBase: boolean;
  onJumpToBlock?: (blockId: string) => void;
  selectable?: boolean;
  selected?: ReadonlySet<string>;
  onToggleSelect?: (id: string) => void;
}) {
  const t = useDiffT();
  const jumpId = change.kind === "removed" ? change.mineBlockId ?? change.blockId : change.blockId;
  const hasCells = !!change.cells && change.cells.length > 0;
  const clickable = !!onJumpToBlock && change.kind !== "removed";
  const wholeSelected = !!selected?.has(change.id);
  const showSelect = !!selectable && isChangeSelectable(change.by);
  return (
    <div
      className={cn(
        "rounded-md border border-border bg-background px-3 py-2 space-y-1",
        clickable && "cursor-pointer hover:border-primary/40 transition-colors",
      )}
      onClick={clickable ? () => onJumpToBlock?.(jumpId) : undefined}
      data-tooltip={clickable ? t("proposal.diff.jumpToBlock") : undefined}
      data-testid={`proposal-diff-block-${change.blockId}`}
    >
      <div className="flex items-center gap-1.5 flex-wrap">
        {showSelect && (
          <SelectBox
            id={change.id}
            checked={wholeSelected}
            disabled={blocked}
            onToggle={onToggleSelect}
            title={hasCells ? t("proposal.adopt.wholeTableHint") : undefined}
          />
        )}
        <KindBadge label={t(kindLabelKey(change.kind, change.by))} />
        <ByBadge by={change.by} hasBase={hasBase} />
        {change.moved && (
          <span className="text-[9px] text-muted-foreground">
            {t("proposal.diff.movedNote")}
          </span>
        )}
        <span className="text-[9px] text-muted-foreground/70 ml-auto">{t(blockKindNameKey(change.blockType))}</span>
      </div>

      {change.propsOnly ? (
        <p className="text-[11px] text-muted-foreground">{t("proposal.diff.propsOnly")}</p>
      ) : change.kind === "moved" ? (
        <TextLine label={t("proposal.diff.after")} value={change.after || change.before} />
      ) : hasCells ? (
        // 表はセル単位の内訳だけを出す。表全体の Markdown も並べると、
        // 同じ内容を 3 回（基準版・元・提案）読ませたうえで内訳が続く形になり、
        // 行が増えるほど「どこが変わったのか」が埋もれる
        null
      ) : (
        <TextPair
          before={change.kind === "added" ? undefined : change.before}
          after={change.kind === "removed" ? undefined : change.after}
          base={hasBase ? change.base : undefined}
        />
      )}

      {keptBelow > 0 && (
        <p className="text-[11px] text-muted-foreground" data-testid="proposal-diff-kept-below">
          {t("proposal.diff.keptBelow", { count: String(keptBelow) })}
        </p>
      )}

      {hasCells && (
        <ul className="space-y-1 pt-0.5">
          {change.cells!.map((cell) => (
            <li key={cell.id}>
              <TableCellRow
                cell={cell}
                hasBase={hasBase}
                selectable={selectable}
                // 丸ごと置き換えを選んでいる間は、セル項目はそれに飲み込まれている。
                // チェック済み・操作不可で出して「選んだつもりの取りこぼし」を作らない
                checked={wholeSelected || !!selected?.has(cell.id)}
                disabled={wholeSelected}
                onToggleSelect={onToggleSelect}
              />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function TableCellRow({
  cell,
  hasBase,
  selectable,
  checked,
  disabled,
  onToggleSelect,
}: {
  cell: TableCellChange;
  hasBase: boolean;
  selectable?: boolean;
  checked?: boolean;
  disabled?: boolean;
  onToggleSelect?: (id: string) => void;
}) {
  const t = useDiffT();
  const row =
    "rowLabel" in cell
      ? cell.rowIndex < 0
        ? t("proposal.diff.headerRow")
        : cell.rowLabel || t("proposal.diff.rowIndex", { n: String(cell.rowIndex + 1) })
      : "";
  const column =
    "column" in cell
      ? cell.column || t("proposal.diff.columnIndex", { n: String(cell.columnIndex + 1) })
      : "";
  return (
    <div className="pl-2 border-l border-border/70 space-y-0.5">
      <div className="flex items-center gap-1.5">
        {selectable && isChangeSelectable(cell.by) && (
          <SelectBox
            id={cell.id}
            checked={!!checked}
            disabled={disabled}
            onToggle={onToggleSelect}
            title={disabled ? t("proposal.adopt.coveredByWholeHint") : undefined}
          />
        )}
        <span className="text-[10px] text-muted-foreground truncate">
          {t(cellLabelKey(cell.kind, cell.by), { row, column })}
        </span>
        <ByBadge by={cell.by} hasBase={hasBase} />
      </div>
      {cell.kind === "cellModified" ? (
        <TextPair
          before={cell.before}
          after={cell.after}
          beforeLinks={cell.beforeLinks}
          afterLinks={cell.afterLinks}
          note={cell.imageFileOnly ? t("proposal.diff.otherImage") : undefined}
        />
      ) : (
        <TextLine
          label={
            cell.kind === "rowRemoved" || cell.kind === "columnRemoved"
              ? t("proposal.diff.before")
              : t("proposal.diff.after")
          }
          value={
            <CellsValue
              cells={cell.cells}
              cellLinks={cell.cellLinks}
              headerLinks={cell.kind === "columnAdded" || cell.kind === "columnRemoved" ? cell.headerLinks : undefined}
              headerText={cell.kind === "columnAdded" || cell.kind === "columnRemoved" ? cell.column : ""}
            />
          }
        />
      )}
    </div>
  );
}

/** リンクの行き先を文字のそばに出す（押せる形にはしない）。リンクの文字がセル全体でないときは文字も添える */
function LinkTargets({ text, links }: { text: string; links?: CellLink[] }) {
  return (
    <>
      {links?.map((link, i) => (
        <span key={i} className="break-all text-muted-foreground" data-testid="proposal-diff-link">
          {" ("}
          {link.text.trim() === text ? "" : `${link.text} `}
          {"→ "}
          {link.href}
          {")"}
        </span>
      ))}
    </>
  );
}

/** 追加・削除の行 / 列の値を「 / 」で並べる。何も無ければ「—」 */
function CellsValue({
  cells,
  cellLinks,
  headerLinks,
  headerText,
}: {
  cells: string[];
  cellLinks?: CellLink[][];
  headerLinks?: CellLink[];
  headerText: string;
}) {
  const items = cells
    .map((text, i) => ({ text, links: cellLinks?.[i] ?? [] }))
    .filter((item) => item.text || item.links.length > 0);
  // 見出しのリンクは、追加する列と削除する列のときだけ先頭に出す
  if (headerLinks?.length) items.unshift({ text: headerText, links: headerLinks });
  if (items.length === 0) return <>—</>;
  return (
    <>
      {items.map((item, i) => (
        <span key={i}>
          {i > 0 && " / "}
          {item.text}
          <LinkTargets text={item.text} links={item.links} />
        </span>
      ))}
    </>
  );
}

/** 基準版 → 元のノート → 提案の順に並べる（読む向きを揃える） */
function TextPair({
  base,
  before,
  after,
  beforeLinks,
  afterLinks,
  note,
}: {
  base?: string;
  before?: string;
  after?: string;
  beforeLinks?: CellLink[];
  afterLinks?: CellLink[];
  /** 前と後の両方に添える印（文字では違いが分からないとき） */
  note?: string;
}) {
  const t = useDiffT();
  const withLinks = (value: string, links?: CellLink[]) =>
    links?.length || note ? (
      <>
        {value}
        <LinkTargets text={value} links={links} />
        {note && ` ${note}`}
      </>
    ) : (
      value
    );
  return (
    <div className="space-y-0.5">
      {base !== undefined && <TextLine label={t("proposal.diff.base")} value={base} muted />}
      {before !== undefined && (
        <TextLine label={t("proposal.diff.before")} value={withLinks(before, beforeLinks)} />
      )}
      {after !== undefined && (
        <TextLine label={t("proposal.diff.after")} value={withLinks(after, afterLinks)} strong />
      )}
    </div>
  );
}

function TextLine({
  label,
  value,
  muted,
  strong,
}: {
  label: string;
  value: React.ReactNode;
  muted?: boolean;
  strong?: boolean;
}) {
  return (
    <div className="flex items-start gap-2 text-[11px]">
      <span className="text-muted-foreground/70 w-14 shrink-0">{label}</span>
      <span
        className={cn(
          "flex-1 min-w-0 whitespace-pre-wrap break-words",
          muted ? "text-muted-foreground/70" : strong ? "text-foreground" : "text-muted-foreground",
        )}
      >
        {value || "—"}
      </span>
    </div>
  );
}
