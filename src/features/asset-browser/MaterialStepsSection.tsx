// 素材の詳細に出す「ステップ」の一覧。
//
// 画像などを開いた場所で、それを置いたステップと、そこへ至るステップの条件を読めるようにする。
// ノートを読むだけで、何も保存しない。ステップの外にある素材では何も出さない。

import { useEffect, useMemo, useRef, useState } from "react";
import { FileText } from "lucide-react";
import { cn } from "@/lib/utils";
import { useT } from "../../i18n";
import type { GraphiumDocument } from "../../lib/document-types";
import { migrateToLatest } from "../../lib/document-migration";
import type { MediaIndex, MediaIndexEntry } from "./media-index";
import { canHaveSteps, collectMaterialSteps, foldRun, MAX_OPEN_STEPS, type MaterialStep, type StepPage, type StepRun } from "./material-steps";

/** 一度に読むノートの数。多くのノートで使う素材（ロゴなど）で、開くたびに全部を読まない */
export const MAX_STEP_NOTES = 10;

export type MaterialStepSource = {
  loadDoc: (noteId: string) => Promise<GraphiumDocument | null>;
  /** 索引のノート。無い・ゴミ箱なら undefined（一覧に出さない） */
  noteOf: (noteId: string) => { title: string; modifiedAt: string } | undefined;
  /** ステップを押したとき。そのノートを、ステップの位置で開く */
  onOpenStep: (noteId: string, stepId: string) => void;
};

export type MaterialStepNote = { noteId: string; title: string; runs: StepRun[] };
export type MaterialSteps = { notes: MaterialStepNote[]; unread: number };

const NONE: MaterialSteps = { notes: [], unread: 0 };

/** 素材のあるステップを読む。読んでいる間は null */
export function useMaterialSteps(
  entry: MediaIndexEntry,
  mediaIndex: MediaIndex | null | undefined,
  source: MaterialStepSource | undefined,
): MaterialSteps | null {
  // 開いたときの entry は写しなので、使っているノートは索引から引き直す
  const usedIn = (mediaIndex?.media.find((m) => m.fileId === entry.fileId) ?? entry).usedIn;
  const wanted = useMemo(() => {
    if (!source || !canHaveSteps(entry)) return [];
    const byNote = new Map<string, string[]>();
    for (const u of usedIn) byNote.set(u.noteId, [...(byNote.get(u.noteId) ?? []), u.blockId]);
    return [...byNote].flatMap(([noteId, blockIds]) => {
      const note = source.noteOf(noteId);
      return note ? [{ noteId, blockIds, ...note }] : [];
    });
  }, [entry, usedIn, source]);
  // ノートを直して保存すると modifiedAt が変わるので、読み直す
  const version = JSON.stringify([entry.fileId, entry.url, wanted]);
  const [loaded, setLoaded] = useState<{ fileId: string; steps: MaterialSteps } | null>(null);

  const latest = useRef({ entry, wanted, source });
  latest.current = { entry, wanted, source };
  useEffect(() => {
    const { entry, wanted, source } = latest.current;
    if (!source || wanted.length === 0) return;
    let cancelled = false;
    const reading = wanted.slice(0, MAX_STEP_NOTES);
    void Promise.all(
      reading.map(async ({ noteId, title, blockIds }): Promise<MaterialStepNote> => {
        try {
          const doc = await source.loadDoc(noteId);
          // 古い形で保存されたノートも、開いたときと同じ移行をかけてから読む（保存はしない）
          const page = doc ? (migrateToLatest(structuredClone(doc)).pages?.[0] as StepPage | undefined) : undefined;
          return { noteId, title, runs: page ? collectMaterialSteps(noteId, page, entry, new Set(blockIds)) : [] };
        } catch {
          return { noteId, title, runs: [] };
        }
      }),
    ).then((notes) => {
      if (cancelled) return;
      setLoaded({
        fileId: entry.fileId,
        steps: { notes: notes.filter((n) => n.runs.length > 0), unread: wanted.length - reading.length },
      });
    });
    return () => {
      cancelled = true;
    };
  }, [version]);

  if (wanted.length === 0) return NONE;
  // 前の素材の一覧を、次の素材に出さない
  return loaded?.fileId === entry.fileId ? loaded.steps : null;
}

export function MaterialStepsSection({
  entry,
  steps,
  onOpenStep,
  className,
}: {
  entry: MediaIndexEntry;
  steps: MaterialSteps | null;
  onOpenStep: MaterialStepSource["onOpenStep"];
  className?: string;
}) {
  const t = useT();
  if (!steps || steps.notes.length === 0) return null;
  return (
    <div data-testid="material-steps" className={cn("overflow-y-auto bg-card px-4 py-2.5", className)}>
      <div className="mb-1.5 text-xs font-semibold text-muted-foreground">{t("asset.steps.title")}</div>
      <div className="flex flex-col gap-4">
        {steps.notes.map((note) => (
          <NoteSteps key={`${entry.fileId}:${note.noteId}`} entry={entry} note={note} onOpenStep={onOpenStep} />
        ))}
      </div>
      {steps.unread > 0 && (
        <div className="mt-2 text-xs text-muted-foreground">{t("asset.steps.unread", { count: String(steps.unread) })}</div>
      )}
    </div>
  );
}

function NoteSteps({
  entry,
  note,
  onOpenStep,
}: {
  entry: MediaIndexEntry;
  note: MaterialStepNote;
  onOpenStep: MaterialStepSource["onOpenStep"];
}) {
  const t = useT();
  const [expanded, setExpanded] = useState(false);
  const fold = !expanded && note.runs.reduce((n, run) => n + run.length, 0) > MAX_OPEN_STEPS;
  return (
    <div>
      <div className="mb-1.5 flex items-center gap-1.5 text-xs text-muted-foreground">
        <FileText size={13} className="shrink-0" aria-hidden />
        <span className="min-w-0 truncate" title={note.title}>{note.title || t("nav.untitled")}</span>
      </div>
      <div className="flex flex-col gap-2.5">
        {note.runs.map((run) => (
          <div key={run[0].key}>
            {foldRun(run, fold).map((row) =>
              "hidden" in row ? (
                <button
                  key={`hidden:${row.hidden[0].key}`}
                  type="button"
                  onClick={() => setExpanded(true)}
                  className="block w-full border-l-2 border-border py-1 pl-3 text-left text-xs text-muted-foreground hover:bg-muted/50 hover:text-foreground"
                >
                  {t("asset.steps.hidden", { count: String(row.hidden.length) })}
                </button>
              ) : (
                <StepLine key={row.step.key} entry={entry} step={row.step} onOpenStep={onOpenStep} />
              ),
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

function StepLine({
  entry,
  step,
  onOpenStep,
}: {
  entry: MediaIndexEntry;
  step: MaterialStep;
  onOpenStep: MaterialStepSource["onOpenStep"];
}) {
  const t = useT();
  const nameOf = (title: string) => title || t("compare.unnamedStep");
  const from = step.from.map((title) => t("asset.steps.quoted", { step: nameOf(title) })).join(t("asset.steps.and"));
  return (
    <button
      type="button"
      data-testid="material-step"
      onClick={() => onOpenStep(step.noteId, step.stepId)}
      className={cn(
        "block w-full border-l-2 py-1 pl-3 pr-1 text-left",
        step.hasMaterial ? "border-primary bg-primary/5 hover:bg-primary/10" : "border-border hover:bg-muted/50",
      )}
    >
      {from && <span className="block text-xs text-muted-foreground">{t("asset.steps.from", { steps: from })}</span>}
      <span className="block break-words text-[13px] font-medium text-foreground">
        {nameOf(step.title)}
        {step.hasMaterial && (
          <span className="ml-1.5 text-xs font-normal text-primary">
            {t(entry.type === "image" ? "asset.steps.thisImage" : "asset.steps.thisMaterial")}
          </span>
        )}
      </span>
      {step.otherNoteTitle !== undefined && (
        <span className="block break-words text-xs text-muted-foreground">
          {t("asset.steps.otherNote", { note: step.otherNoteTitle || t("nav.untitled") })}
        </span>
      )}
      {step.conditions.length > 0 && (
        <span className="flex flex-wrap gap-x-3 text-xs">
          {step.conditions.map((c, i) => (
            <span key={i} className="min-w-0 break-words">
              {c.name && <span className="text-muted-foreground">{c.name} </span>}
              <span className="tabular-nums text-foreground">{c.value}</span>
            </span>
          ))}
        </span>
      )}
    </button>
  );
}
