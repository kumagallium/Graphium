// 他のノートのステップから、物を受け取る。
//
// - receiveCrossNoteOutput: 相手のステップの「できたもの」を、このステップの「使ったもの」の
//   行として受け取り、ノートをまたぐ線を張る。「前のステップ」の選ぶ窓と、続きのページの
//   候補（下）の両方がここを通る
// - 続きのページの候補: ステップから「ここから新しいノートを作る」で作ったページでは、
//   元のステップのできたものを、最初のステップの欄に候補として出す。覚えるのはページを
//   作った直後だけで、保存しない（線の根拠は、足した瞬間の操作だけ）

import type { Node } from "prosemirror-model";
import { blockInDoc, syncLinksWithHistory } from "../../features/network-graph/step-rewire";
import type { BlockLink } from "../../features/block-link/link-types";
import type { LinkStore } from "../../features/block-link/store";
import {
  collectCrossNoteOutputs,
  resolveCrossNoteOutput,
  wouldCreateCrossNoteCycle,
  type CrossNoteOutputOccurrence,
  type ProcessIndex,
} from "../../features/network-graph/process-index";
import { addTableColumn, readTable, setTableCellAt } from "../../features/network-graph/table-row-edit";
import { keepWritingLine } from "./step-fields-actions";
import {
  appendExternalInputRowToStep,
  findLabeledTableInStep,
  removeExternalInputRow,
  setExternalInputRowLinkColor,
} from "./step-io";

export type ReceiveResult = "done" | "cycle" | "failed";

type ReceiveArgs = {
  editor: any;
  stepBlockId: string;
  output: CrossNoteOutputOccurrence;
  processIndex: ProcessIndex | null;
  labels: () => Map<string, string>;
  setLabel: (blockId: string, label: string) => void;
  linkStore: Pick<LinkStore, "noteId" | "links" | "addLink" | "rewriteLinks">;
  /** 表の 1 列目の名前（i18n 済み） */
  nameColumn: string;
};

/** 表に、その行 ID の行があるか */
export function hasRow(doc: Node, tableBlockId: string, rowIdentity: string): boolean {
  return JSON.stringify(blockInDoc(doc, tableBlockId)?.node ?? null).includes(JSON.stringify(rowIdentity));
}

/**
 * 相手のできたもの 1 つを、このステップの「使ったもの」として受け取る。
 * "cycle" は、受け取るとノートどうしが輪になるので何もしなかった
 */
export function receiveCrossNoteOutput(args: ReceiveArgs): ReceiveResult {
  const { editor, stepBlockId, output, linkStore } = args;
  if (wouldCreateCrossNoteCycle(args.processIndex, linkStore.noteId, output.noteId, linkStore.links)) {
    return "cycle";
  }
  // 行を足す・値を写す・色を付ける・書く行を残すを 1 手にまとめる（⌘Z 1 回で全部戻る）
  const appended = editor.transact(() => {
    const row = appendReceivedRow(args);
    if (row) keepWritingLine({ editor, stepId: stepBlockId });
    return row;
  });
  if (!appended) return "failed";
  if (appended.created) args.setLabel(appended.tableBlockId, "material");
  const sourceEntityId = appended.rowIdentity;
  const result = linkStore.addLink({
    sourceBlockId: stepBlockId,
    targetBlockId: output.stepId,
    targetNoteId: output.noteId,
    targetEntityId: output.entityIdentity,
    targetEntityIndex: output.outputIndex,
    targetEntityCount: output.outputCount,
    targetEntityStable: output.identityStable,
    targetSourceModifiedAt: output.sourceModifiedAt,
    sourceEntityId,
    targetEntityLabel: output.label,
    targetNoteTitle: output.noteTitle,
    targetStepTitle: output.stepName,
    type: "informed_by",
    createdBy: "human",
  });
  if (result.error) {
    removeExternalInputRow(editor, sourceEntityId);
    return "failed";
  }
  // リンクは本文の取り消し履歴の外にあるので、⌘Z で行が消えたらリンクも外す
  const link = result.link;
  syncLinksWithHistory(
    editor,
    (doc) => (hasRow(doc, appended.tableBlockId, sourceEntityId) ? "after" : "before"),
    (state) => linkStore.rewriteLinks(state === "before" ? [link.id] : [], state === "after" ? [link] : []),
  );
  return "done";
}

/** 受け取る行を表に足す。リンクは張らない */
function appendReceivedRow({ editor, stepBlockId, output, labels, nameColumn }: ReceiveArgs) {
  // 受け取りは [インプット] 表の行にする（D-1 / 2026-08-23 合意）。
  // 行は tableRowIdentity で追跡し、それをリンクの sourceEntityId に持つ
  const appended = appendExternalInputRowToStep(
    editor,
    stepBlockId,
    output.label,
    (stepId) => findLabeledTableInStep(editor.document ?? [], labels(), stepId, "material"),
    nameColumn,
  );
  if (!appended) return null;
  // 参照元 output の属性を、選択時点のスナップショットとして列にコピーする
  // （2026-08-24 合意）。以後このノートで自由に編集でき、参照元は変わらない。
  // 参照元の「現在値」はフローパネル側に読み取り専用で並記される。
  const keyedAttrs = output.attrs.filter((attr) => attr.key);
  if (keyedAttrs.length > 0) {
    let table = readTable(editor, appended.tableBlockId);
    const rowIdx = table ? table.rows.findIndex((r) => r[0] === output.label) : -1;
    if (table && rowIdx >= 0) {
      for (const attr of keyedAttrs) {
        let colIdx = table!.headers.indexOf(attr.key!);
        if (colIdx < 0) {
          addTableColumn(editor, appended.tableBlockId, attr.key!);
          colIdx = table!.headers.length;
          table = readTable(editor, appended.tableBlockId) ?? table;
        }
        setTableCellAt(editor, appended.tableBlockId, rowIdx, colIdx, attr.value);
      }
    }
  }
  // @ノートリンクと同じ「青 = リンク」の表現。クリック解決は
  // note-app / side-peek の @ハンドラが data-row-identity で行う
  setExternalInputRowLinkColor(editor, appended.rowIdentity, "blue");
  return appended;
}

/** このノートのリンクのうち、他のノートから受け取った行（表の行 ID）の一覧 */
export function receivedRowIdentities(links: readonly BlockLink[]): ReadonlySet<string> {
  const known = receivedByLinks.get(links);
  if (known) return known;
  const rows = new Set<string>();
  for (const link of links) {
    if (link.type === "informed_by" && link.targetNoteId && link.sourceEntityId) rows.add(link.sourceEntityId);
  }
  receivedByLinks.set(links, rows);
  return rows;
}

// 一覧はノートで 1 つ。ステップの数だけ作り直さないように、リンクの配列ごとに覚える
const receivedByLinks = new WeakMap<readonly BlockLink[], ReadonlySet<string>>();
const keyByReceived = new WeakMap<ReadonlySet<string>, string>();

/** 受け取った行の一覧の鍵（中身が同じなら同じ文字列） */
export function receivedRowsKey(received: ReadonlySet<string>): string {
  let key = keyByReceived.get(received);
  if (key === undefined) keyByReceived.set(received, (key = [...received].sort().join("\n")));
  return key;
}

// ── 続きのページの候補 ──

/** このページは、どのノートのどのステップから作られたか */
export type PageOrigin = { noteId: string; stepId: string };

const origins = new Map<string, PageOrigin>();
const listeners = new Set<() => void>();

/** ステップから作ったページを覚える（origin が null なら忘れる）。保存はしない */
export function setPageOrigin(noteId: string, origin: PageOrigin | null): void {
  if (origin) origins.set(noteId, origin);
  else if (!origins.delete(noteId)) return;
  for (const listener of listeners) listener();
}

export function getPageOrigin(noteId: string | null | undefined): PageOrigin | null {
  return (noteId && origins.get(noteId)) || null;
}

export function subscribePageOrigin(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * 名前の無い「できたもの」か。行の無い表や空の段落に印が付いていると、来歴の生成は
 * ブロックの ID を名前の代わりにする（generator の getBlockText）。渡す物にはしない
 */
function isUnnamed(output: CrossNoteOutputOccurrence): boolean {
  const label = output.label.trim();
  return !label || output.entityIdentity === label || output.entityIdentity.startsWith(`result_${label}`);
}

/**
 * 元のステップのできたもののうち、このステップがまだ受け取っていないもの。
 * 元のステップが索引に無い・できたものが無いときは空
 */
export function handoffCandidates(
  index: ProcessIndex | null,
  origin: PageOrigin | null,
  links: readonly BlockLink[],
  stepBlockId: string,
): CrossNoteOutputOccurrence[] {
  if (!index || !origin) return [];
  const taken = new Set<string>();
  for (const link of links) {
    if (link.sourceBlockId !== stepBlockId || link.targetNoteId !== origin.noteId) continue;
    if (link.targetBlockId !== origin.stepId || !link.targetEntityId) continue;
    const resolved = resolveCrossNoteOutput(index, {
      noteId: link.targetNoteId,
      sourceModifiedAt: link.targetSourceModifiedAt,
      stepId: link.targetBlockId,
      entityIdentity: link.targetEntityId,
      identityStable: link.targetEntityStable,
      outputIndex: link.targetEntityIndex,
      outputCount: link.targetEntityCount,
    });
    taken.add(resolved?.entityIdentity ?? link.targetEntityId);
  }
  return collectCrossNoteOutputs(index).filter(
    (output) =>
      output.noteId === origin.noteId &&
      output.stepId === origin.stepId &&
      !taken.has(output.entityIdentity) &&
      !isUnnamed(output),
  );
}

// ── 続きのノート ──

/** このステップの物を受け取っているノート（このステップの「続き」） */
export type StepContinuation = { noteId: string; title: string };

/**
 * このステップのできたものを受け取っている、ほかのノートを集める。
 * 並びは索引の並びのまま。同じノートは 1 回だけ出す
 */
export function collectStepContinuations(
  index: ProcessIndex | null,
  noteId: string | null | undefined,
  stepBlockId: string,
): StepContinuation[] {
  if (!index || !noteId) return [];
  const out: StepContinuation[] = [];
  for (const process of index.processes) {
    if (process.noteId === noteId) continue;
    const receives = (process.crossNoteLinks ?? []).some(
      (link) =>
        link.type === "informed_by" &&
        link.targetNoteId === noteId &&
        link.targetBlockId === stepBlockId,
    );
    if (receives) out.push({ noteId: process.noteId, title: process.title });
  }
  return out;
}

// ── ノートを分ける・続きを新しいノートで書く（提案・試作） ──
// 受け口は、開いているノートごとに登録する（横に開いたノートの中の入口が、主のノートに
// 効かないようにするため）。登録の無いノートでは入口を出さない。"*" は見本（Storybook）用

export type StepNoteAction = (sourceBlockId: string) => void;

/**
 * 登録した面。同じノートを主と横の両方で開いているときは、主を使う。
 * 横の処理は主のエディタの未保存を書き出せないので、横で分けると主の編集が消えるため
 */
export type StepSurface = "main" | "peek";

/** ノートごと・面ごとに 1 つ持つ入れ物。引くときは主が先 */
function createSurfaceMap<T>() {
  const maps = { main: new Map<string, T>(), peek: new Map<string, T>() };
  return {
    /** 変わったら true */
    set(noteId: string, value: T | null, surface: StepSurface): boolean {
      if (value === null) return maps[surface].delete(noteId);
      maps[surface].set(noteId, value);
      return true;
    },
    get: (noteId: string): T | undefined => maps.main.get(noteId) ?? maps.peek.get(noteId),
  };
}

function createActionRegistry() {
  const actions = createSurfaceMap<StepNoteAction>();
  const listeners = new Set<() => void>();
  return {
    set(noteId: string, fn: StepNoteAction | null, surface: StepSurface = "main"): void {
      if (!actions.set(noteId, fn, surface)) return;
      for (const listener of listeners) listener();
    },
    get: (noteId: string | null | undefined): StepNoteAction | null =>
      (noteId && actions.get(noteId)) || actions.get("*") || null,
    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

const splitNote = createActionRegistry();
/** 「ここでノートを分ける」の受け口 */
export const setSplitNoteFn = splitNote.set;
export const getSplitNoteFn = splitNote.get;
export const subscribeSplitNoteFn = splitNote.subscribe;

const continueInNewNote = createActionRegistry();
/** 「続きを新しいノートで書く」の受け口。中身は「ここから新しいノートを作る」と同じ（下のステップは動かさない） */
export const setContinueInNewNoteFn = continueInNewNote.set;
export const getContinueInNewNoteFn = continueInNewNote.get;
export const subscribeContinueInNewNoteFn = continueInNewNote.subscribe;

/** 切り口にできるか: いちばん外側のステップで、それより上にステップが 1 つ以上ある */
export function canSplitNoteAt(document: readonly any[], blockId: string): boolean {
  const index = document.findIndex((block) => block?.id === blockId);
  if (index <= 0 || document[index]?.type !== "step") return false;
  return document.slice(0, index).some((block) => block?.type === "step");
}

// ── このノートのステップから作ったノート ──
// 開いているノートのエディタが知らせる（ノートの noteLinks と一覧の派生元から）。
// 作ったばかりで何も受け取っていないノートも、元のステップの「続き」に出すために使う

export type NoteDerivation = StepContinuation & { stepId: string };

const EMPTY_DERIVATIONS: readonly NoteDerivation[] = [];
const derivations = createSurfaceMap<readonly NoteDerivation[]>();
const derivationListeners = new Set<() => void>();

export function setNoteDerivations(
  noteId: string,
  rows: readonly NoteDerivation[] | null,
  surface: StepSurface = "main",
): void {
  if (!derivations.set(noteId, rows && rows.length > 0 ? rows : null, surface)) return;
  for (const listener of derivationListeners) listener();
}

export function getNoteDerivations(noteId: string | null | undefined): readonly NoteDerivation[] {
  return (noteId && derivations.get(noteId)) || EMPTY_DERIVATIONS;
}

export function subscribeNoteDerivations(listener: () => void): () => void {
  derivationListeners.add(listener);
  return () => {
    derivationListeners.delete(listener);
  };
}

/** 受け渡しの線から分かる続きと、派生元から分かる続きを合わせる（同じノートは 1 回） */
export function mergeStepContinuations(
  fromLinks: readonly StepContinuation[],
  fromDerivations: readonly NoteDerivation[],
  stepBlockId: string,
): StepContinuation[] {
  const out: StepContinuation[] = [];
  const seen = new Set<string>();
  for (const row of [...fromDerivations.filter((d) => d.stepId === stepBlockId), ...fromLinks]) {
    if (seen.has(row.noteId)) continue;
    seen.add(row.noteId);
    out.push({ noteId: row.noteId, title: row.title });
  }
  return out;
}

// ── エディタを作り直したあとに、横に開くノート ──
// ノートを分けると元のノートのエディタは作り直される。作り直されたエディタが、
// 最初に横に開くノート（null は「閉じる」）をここから 1 回だけ受け取る

const pendingPeeks = new Map<string, string | null>();

export function setPendingPeek(noteId: string, peekNoteId: string | null): void {
  pendingPeeks.set(noteId, peekNoteId);
}

/**
 * 預かっていれば返す。預かっていなければ undefined。
 * 消すのは少しあと（開発時の React は、状態の初期化を同じ描画の中で 2 回呼ぶ。
 * その場で消すと 2 回目が受け取れない）
 */
export function takePendingPeek(noteId: string | null | undefined): string | null | undefined {
  if (!noteId || !pendingPeeks.has(noteId)) return undefined;
  const peek = pendingPeeks.get(noteId) ?? null;
  setTimeout(() => {
    if (pendingPeeks.get(noteId) === peek) pendingPeeks.delete(noteId);
  }, 0);
  return peek;
}
