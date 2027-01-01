// ノートを並べて比べる画面（メイン領域に開く）。
//
// 論文の表の形: 1 行が 1 つのノートで、列はノートの間で違う値だけ。どのノートでも同じ値は
// 表の下に 1 か所でまとめる。表にできる値が無いノートでも比べられるように、本文を横に並べる
// 見方もある。ノートは読むだけで、比べた結果は保存しない。

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Plus, X } from "lucide-react";
import { Dropdown, type DropdownPosition } from "@ui/dropdown";
import { MenuItem } from "@ui/menu-item";
import { cn } from "@/lib/utils";
import { shouldOverlaySidePeek } from "../../hooks/use-resizable-width";
import { ListBackTitle } from "../../components/ListBackTitle";
import { useT } from "../../i18n";
import type { GraphiumDocument } from "../../lib/document-types";
import { migrateToLatest } from "../../lib/document-migration";
import { normalizeNfkc } from "../../lib/normalize-text";
import { CompareBodies, type CompareBody } from "./CompareBodies";
import { collectNoteValues, compareNotes, isNumericColumn, MAX_COMPARE_NOTES, type CompareColumn, type CompareNote } from "./compare-notes";

/** 「ノートを足す」に一度に出す候補の数 */
const MAX_CANDIDATES = 50;

/** 索引から使う項目だけ */
export type CompareIndexNote = {
  noteId: string;
  title: string;
  createdAt: string;
  modifiedAt: string;
};

export type CompareNotesViewProps = {
  noteIds: readonly string[];
  /** 自分のノート（ゴミ箱・アーカイブ・AI のページを除いたもの） */
  notes: readonly CompareIndexNote[];
  loadDoc: (noteId: string) => Promise<GraphiumDocument | null>;
  onBack: () => void;
  onChangeNoteIds: (ids: string[]) => void;
  onOpenNote: (noteId: string) => void;
  /** 値を押したとき。値のあるステップを横に開く */
  onOpenStep: (noteId: string, stepId: string) => void;
  /**
   * 横に開いたノート。押した値とそのステップを見比べられるように、表に重ねず隣に並べる。
   * 並ばない幅では floating=true で呼び、重ねて出す
   */
  sidePeek?: (opts: { floating: boolean }) => ReactNode;
};

/** 古いものを上に置く。上から順に「前のノートから何を変えたか」と読めるようにするため */
export function orderForCompare(ids: readonly string[], notes: readonly CompareIndexNote[]): CompareIndexNote[] {
  const byId = new Map(notes.map((n) => [n.noteId, n]));
  return [...new Set(ids)]
    .flatMap((id) => byId.get(id) ?? [])
    .sort((a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0));
}

export function CompareNotesView({
  noteIds,
  notes,
  loadDoc,
  onBack,
  onChangeNoteIds,
  onOpenNote,
  onOpenStep,
  sidePeek,
}: CompareNotesViewProps) {
  const t = useT();
  const rows = useMemo(() => orderForCompare(noteIds, notes), [noteIds, notes]);
  // 横に開いたノートを直して保存すると modifiedAt が変わるので、読み直して表に反映する
  const version = JSON.stringify(rows.map((r) => [r.noteId, r.modifiedAt]));
  const [loaded, setLoaded] = useState<{
    notes: CompareNote[];
    bodies: CompareBody[];
    empty: string[];
    failed: string[];
  } | null>(null);
  // 表と本文のどちらを見るか。開くたびに表から始める（保存しない）
  const [view, setView] = useState<"table" | "body">("table");
  const [selected, setSelected] = useState<string | null>(null);

  const rowRef = useRef<HTMLDivElement>(null);
  const selectedRef = useRef<HTMLButtonElement>(null);
  const [rowWidth, setRowWidth] = useState(0);
  useLayoutEffect(() => {
    const el = rowRef.current;
    if (!el) return;
    const measure = () => setRowWidth(Math.round(el.getBoundingClientRect().width));
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const peek = sidePeek?.({ floating: shouldOverlaySidePeek(rowWidth, false) });
  const peekOpen = !!peek;
  // 隣に開くと表の幅が縮むので、押した値が見える位置まで送る
  useEffect(() => {
    if (peekOpen) selectedRef.current?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [peekOpen, selected]);

  const latest = useRef({ rows, loadDoc });
  latest.current = { rows, loadDoc };
  useEffect(() => {
    let cancelled = false;
    const { rows, loadDoc } = latest.current;
    void Promise.all(rows.map((r) => loadDoc(r.noteId).catch(() => null))).then((docs) => {
      if (cancelled) return;
      const next: CompareNote[] = [];
      const bodies: CompareBody[] = [];
      const empty: string[] = [];
      const failed: string[] = [];
      docs.forEach((doc, i) => {
        const { noteId, title, createdAt, modifiedAt } = rows[i];
        if (!doc) {
          failed.push(title);
          return;
        }
        // 古い形で保存されたノートも、開いたときと同じ移行をかけてから読む（写しに対して。保存はしない）
        const migrated = migrateToLatest(structuredClone(doc));
        bodies.push({ noteId, title, createdAt, version: modifiedAt, doc: migrated });
        const note: CompareNote = { noteId, title, page: (migrated.pages?.[0] ?? {}) as CompareNote["page"] };
        // 値の無いノートを並べると、行が空になるだけでなく、ほかで同じ値まで「違う値」の列になる
        if (collectNoteValues(note).length > 0) next.push(note);
        else empty.push(title);
      });
      setLoaded({ notes: next, bodies, empty, failed });
    });
    return () => {
      cancelled = true;
    };
  }, [version]);

  const comparison = useMemo(() => (loaded ? compareNotes(loaded.notes) : null), [loaded]);
  const untitled = t("nav.untitled");
  // 値のあるノートが 2 件そろわなければ表にならないので、本文を並べる
  const hasTable = !!loaded && loaded.notes.length >= 2;
  const showBodies = !!loaded && loaded.bodies.length >= 2 && (!hasTable || view === "body");
  const count = showBodies ? loaded.bodies.length : (loaded?.notes.length ?? rows.length);
  const remove = (noteId: string) => onChangeNoteIds(rows.map((r) => r.noteId).filter((id) => id !== noteId));
  const failedNotice = loaded && loaded.failed.length > 0 && (
    <p role="status" className="m-0 mb-4 text-muted-foreground">
      {t("compare.failed", { titles: loaded.failed.map((x) => x || untitled).join(", ") })}
    </p>
  );

  const itemName = (c: CompareColumn) => {
    if (c.kind === "used") return t("stepFields.used");
    if (c.kind === "made") return t("stepFields.made");
    if (!c.unnamedCondition) return c.item || t("compare.value");
    // 単位だけでは何の列か分からない。「°C・12 時間」のような値の残りは単位として出さない
    return c.item && !/[・、,]|\s\d/.test(c.item)
      ? t("compare.conditionWithUnit", { unit: c.item })
      : t("stepFields.conditions");
  };
  const stepName = (c: CompareColumn) => c.step || t("compare.unnamedStep");

  // 同じステップの列に、見出しを 1 つだけ出す
  const groups: { step: string; span: number }[] = [];
  for (const c of comparison?.different ?? []) {
    const last = groups[groups.length - 1];
    if (last && last.step === c.step) last.span += 1;
    else groups.push({ step: c.step, span: 1 });
  }
  const sameByStep = new Map<string, CompareColumn[]>();
  for (const c of comparison?.same ?? []) sameByStep.set(c.step, [...(sameByStep.get(c.step) ?? []), c]);

  return (
    <div ref={rowRef} className="flex h-full min-w-0 bg-background" data-testid="compare-notes-view">
    <div className="flex min-w-0 flex-1 flex-col">
      <div className="flex items-center gap-3 px-4 py-3 border-b border-border max-sm:flex-wrap">
        <ListBackTitle onBack={onBack} title={t("compare.title")} />
        <span className="text-xs text-muted-foreground whitespace-nowrap">{t("compare.count", { count: String(count) })}</span>
        <div className="flex-1" />
        {hasTable && (
          <div className="inline-flex overflow-hidden rounded border border-border text-xs whitespace-nowrap">
            {(["table", "body"] as const).map((v) => (
              <button
                key={v}
                type="button"
                aria-pressed={view === v}
                onClick={() => setView(v)}
                className={cn(
                  "px-2.5 py-1 transition-colors hover:bg-muted",
                  view === v ? "bg-muted font-semibold" : "bg-background text-muted-foreground",
                )}
              >
                {t(v === "table" ? "compare.viewTable" : "compare.viewBodies")}
              </button>
            ))}
          </div>
        )}
        <AddNote
          notes={notes}
          current={rows.map((r) => r.noteId)}
          onAdd={(id) => onChangeNoteIds([...rows.map((r) => r.noteId), id])}
        />
      </div>

      {showBodies ? (
        <>
          {(!hasTable || loaded.failed.length > 0) && (
            <div className="border-b border-border px-6 pt-3 text-sm">
              {failedNotice}
              {!hasTable && <p className="m-0 mb-3 text-muted-foreground">{t("compare.bodiesOnly")}</p>}
            </div>
          )}
          <CompareBodies bodies={loaded.bodies} onOpenNote={onOpenNote} onRemove={remove} />
        </>
      ) : (
      <div className="flex-1 overflow-auto px-6 py-6 text-sm text-foreground">
        {failedNotice}
        {loaded && loaded.notes.length > 0 && loaded.empty.length > 0 && (
          <p role="status" className="m-0 mb-4 text-muted-foreground">
            {t("compare.leftOut", { titles: loaded.empty.map((x) => x || untitled).join(", ") })}
          </p>
        )}
        {!comparison || !loaded ? (
          <p className="m-0 text-muted-foreground">{t("common.loading")}</p>
        ) : loaded.notes.length < 2 ? (
          <p className="m-0 text-muted-foreground">{t("compare.needTwo")}</p>
        ) : (
          <>
            {comparison.different.length === 0 && (
              <p className="m-0 mb-4">{t("compare.sameInSteps")}</p>
            )}
            <div className="overflow-x-auto">
              <table className="w-max border-collapse border-y-2 border-foreground" data-testid="compare-table">
                <thead>
                  {groups.length > 0 && (
                    <tr>
                      <td className="sticky left-0 z-10 bg-background" />
                      {groups.map((g, i) => (
                        <th
                          key={i}
                          scope="colgroup"
                          colSpan={g.span}
                          className="px-4 pt-2 pb-1 text-xs font-semibold text-muted-foreground whitespace-nowrap text-left"
                        >
                          <span className="block border-b border-border pb-1">{g.step || t("compare.unnamedStep")}</span>
                        </th>
                      ))}
                    </tr>
                  )}
                  <tr className="border-b border-foreground">
                    <th scope="col" className="sticky left-0 z-10 bg-background px-4 py-2 text-left align-bottom font-semibold">
                      {t("compare.note")}
                    </th>
                    {comparison.different.map((c) => (
                      <th
                        key={c.key}
                        scope="col"
                        className={cn("px-4 py-2 align-bottom font-semibold", isNumericColumn(c) ? "text-right" : "text-left")}
                      >
                        {c.owner && <span className="block text-xs font-normal text-muted-foreground">{c.owner}</span>}
                        {itemName(c)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {loaded.notes.map((note, row) => (
                    <tr key={note.noteId} className="group border-b border-border last:border-b-0">
                      <th scope="row" className="sticky left-0 z-10 bg-background px-4 py-2 text-left align-top font-normal">
                        <span className="flex items-start gap-1.5">
                          <button
                            type="button"
                            onClick={() => onOpenNote(note.noteId)}
                            className="max-w-64 max-sm:max-w-32 text-left text-primary hover:underline [overflow-wrap:anywhere]"
                          >
                            {note.title || untitled}
                          </button>
                          {loaded.notes.length > 2 && (
                            <button
                              type="button"
                              aria-label={t("compare.remove", { title: note.title || untitled })}
                              data-tooltip={t("compare.remove", { title: note.title || untitled })}
                              onClick={() => remove(note.noteId)}
                              className="mt-0.5 rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                            >
                              <X size={12} />
                            </button>
                          )}
                        </span>
                      </th>
                      {comparison.different.map((c) => {
                        const cell = c.cells[row];
                        const id = `${note.noteId}/${c.key}`;
                        const align = isNumericColumn(c) ? "text-right" : "text-left";
                        if (!cell) {
                          return (
                            <td key={c.key} className={cn("px-4 py-2 align-top text-xs text-muted-foreground whitespace-nowrap", align)}>
                              {t("compare.emptyCell")}
                            </td>
                          );
                        }
                        const value = cell.value.replace(/\n/g, ", ");
                        // 強調した値は、比べた元（上に向かって最初に値があるノート）を添える
                        let changedFrom: string | undefined;
                        if (cell.changed) {
                          let from = row - 1;
                          while (from >= 0 && !c.cells[from]) from -= 1;
                          changedFrom = t("compare.changedFrom", {
                            value,
                            note: loaded.notes[from].title || untitled,
                            from: c.cells[from]!.value.replace(/\n/g, ", "),
                          });
                        }
                        return (
                          <td key={c.key} className={cn("p-0 align-top", cell.changed && "bg-primary/10")} data-changed={cell.changed || undefined}>
                            <button
                              type="button"
                              ref={selected === id ? selectedRef : undefined}
                              onClick={() => {
                                setSelected(id);
                                onOpenStep(note.noteId, cell.stepId);
                              }}
                              aria-label={changedFrom}
                              data-tooltip={changedFrom}
                              className={cn(
                                "block w-full max-w-72 px-4 py-2 whitespace-pre-line tabular-nums [overflow-wrap:anywhere] hover:bg-primary/15",
                                align,
                                cell.changed && "font-semibold",
                                peekOpen && selected === id && "outline outline-2 -outline-offset-2 outline-primary",
                              )}
                            >
                              {cell.value}
                            </button>
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="m-0 mt-3 text-xs text-muted-foreground">{t("compare.scope")}</p>
            {comparison.different.some((c) => c.cells.some((x) => x?.changed)) && (
              <p className="m-0 mt-3 text-xs text-muted-foreground">
                <span aria-hidden="true" className="mr-1.5 inline-block h-3 w-3 rounded-sm bg-primary/20 align-[-2px]" />
                {t("compare.legend")}
              </p>
            )}
            {sameByStep.size > 0 && (
              <section className="mt-8" data-testid="compare-same">
                <h2 className="m-0 mb-2 text-sm font-semibold">{t("compare.same", { count: String(count) })}</h2>
                <dl className="m-0 grid grid-cols-[max-content_1fr] gap-x-6 gap-y-1.5">
                  {[...sameByStep].map(([step, cols]) => (
                    <div key={step} className="contents">
                      <dt className="max-w-56 font-medium text-muted-foreground">{stepName(cols[0])}</dt>
                      <dd className="m-0 flex flex-wrap gap-x-5 gap-y-1">
                        {cols.map((c) => (
                          <span key={c.key}>
                            <span className="mr-1.5 text-muted-foreground">
                              {[c.owner, c.kind === "value" && !c.item && !c.unnamedCondition ? "" : itemName(c)].filter(Boolean).join(" ")}
                            </span>
                            {c.cells[0]?.value.replace(/\n/g, ", ")}
                          </span>
                        ))}
                      </dd>
                    </div>
                  ))}
                </dl>
              </section>
            )}
          </>
        )}
      </div>
      )}
    </div>
    {peek}
    </div>
  );
}

function AddNote({
  notes,
  current,
  onAdd,
}: {
  notes: readonly CompareIndexNote[];
  current: readonly string[];
  onAdd: (id: string) => void;
}) {
  const t = useT();
  const ref = useRef<HTMLButtonElement>(null);
  const [pos, setPos] = useState<DropdownPosition | null>(null);
  const [query, setQuery] = useState("");
  const candidates = useMemo(() => {
    if (!pos) return [];
    const taken = new Set(current);
    const q = normalizeNfkc(query).trim().toLowerCase();
    return notes
      .filter((n) => !taken.has(n.noteId) && normalizeNfkc(n.title).toLowerCase().includes(q))
      .sort((a, b) => (a.modifiedAt < b.modifiedAt ? 1 : -1))
      .slice(0, MAX_CANDIDATES);
  }, [pos, notes, current, query]);
  const close = () => {
    setPos(null);
    setQuery("");
  };

  return (
    <>
      <button
        ref={ref}
        type="button"
        disabled={current.length >= MAX_COMPARE_NOTES}
        onClick={() => {
          const r = ref.current!.getBoundingClientRect();
          setPos({ top: r.bottom + 4, left: r.left, anchorRect: { top: r.top, bottom: r.bottom, left: r.left, right: r.right } });
        }}
        className="inline-flex items-center gap-1 px-2.5 py-1 text-xs rounded border border-border bg-background whitespace-nowrap hover:bg-muted transition-colors disabled:opacity-50"
      >
        <Plus size={12} />
        {t("compare.add")}
      </button>
      {pos && (
        <Dropdown position={pos} placement="bottom-end" onClose={close} minWidth={280} maxHeight="60vh">
          <div className="p-2">
            <input
              autoFocus
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t("compare.search")}
              aria-label={t("compare.search")}
              className="w-full rounded border border-border bg-background px-2 py-1 text-sm text-foreground"
            />
          </div>
          {candidates.length === 0 && <p className="m-0 px-3 py-2 text-xs text-muted-foreground">{t("compare.noCandidates")}</p>}
          {candidates.map((n) => (
            <MenuItem
              key={n.noteId}
              onClick={() => {
                close();
                onAdd(n.noteId);
              }}
            >
              {n.title || t("nav.untitled")}
            </MenuItem>
          ))}
        </Dropdown>
      )}
    </>
  );
}
