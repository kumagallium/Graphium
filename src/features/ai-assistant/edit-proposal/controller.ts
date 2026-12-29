// チャットの修正案の反映・やめる・元に戻す（アプリに 1 つ）
//
// 書き込み先は 2 つ。どちらに書くかは対象を開いているかで決める（後勝ちで巻き戻らないため）
// - 開いているノート・スキル: そのエディタ（registerLiveEditor。NoteEditorInner が docKey で登録する）
// - 閉じているもの: ファイル（registerEditFileHost。NoteApp が fm の保存関数で登録する）
// 状態（反映した・やめた）は appData の edit-proposal-status に変更 ID ごとに残す。
// 元に戻すはこの起動の中だけ（反映前の配列を覚えておき、反映後から誰も触っていなければ戻す）。

import { useEffect, useState } from "react";
import type { ChatEditProposal } from "../../../lib/document-types";
import { getActiveProvider } from "../../../lib/storage/registry";
import { applyEditChange, findBlockMarkdown, normalizeForCompare } from "./edit-ops";
import type { EditProposalStatus } from "./EditProposalCard";
import { ownGet, ownSet } from "../../../lib/own-table";

export type EditTarget = ChatEditProposal["target"];

const isTextOp = (op: string) => op === "replace" || op === "insert" || op === "delete";

/** ファイルとして読み書きする口（NoteApp が登録する） */
export type EditFileHost = {
  /** 題（または "this note"）から対象を決める。書き換えてはいけないものは error */
  resolveTarget(
    ref: string,
    ctx: { currentNoteId?: string | null; onlyIds?: ReadonlySet<string>; onlyListed?: boolean },
  ): EditTarget | { error: string };
  /** 書き換えてよいスキルの一覧 */
  listSkills(): { id: string; title: string }[];
  /** 本文のブロック（pages[0].blocks）。読めなければ null */
  readFile(target: EditTarget): Promise<any[] | null>;
  /** 表のキャプション（pages[0].tableMeta の caption。ブロック ID → 名前）。計算ブロックが引く表の名前を揃えるのに使う */
  readCaptions?(target: EditTarget): Promise<Record<string, string>>;
  /**
   * 本文のブロックを差し替えて保存する（来歴に AI の編集として残す）。
   * サイドピーク・別ウィンドウの未保存の編集を書き出せない（書くと後勝ちで巻き戻る）ときは書かずに "busy"
   */
  writeFile(target: EditTarget, blocks: any[]): Promise<boolean | "busy">;
  /** 反映の直前に対象を確かめ直す（保存された案が書き換えてはいけないものを指していないか）。問題があれば理由 */
  checkTarget(target: EditTarget): string | null;
  /** 対象を開く */
  openTarget(target: EditTarget): void;
};

/** 開いているエディタの口（NoteEditorInner が登録する） */
export type LiveEditorWriter = {
  read(): any[];
  /** 表のキャプション（ブロック ID → 名前）。開いているノートでは注釈のストアが正 */
  captions?(): Record<string, string>;
  write(blocks: any[]): void;
};

let fileHost: EditFileHost | null = null;
const liveEditors = new Map<string, LiveEditorWriter>();

export function registerEditFileHost(host: EditFileHost): () => void {
  fileHost = host;
  return () => {
    if (fileHost === host) fileHost = null;
  };
}

/** docKey はノートなら ID、スキルなら `skill:<id>`（fm.activeFileId と同じ形） */
export function registerLiveEditor(docKey: string, writer: LiveEditorWriter): () => void {
  liveEditors.set(docKey, writer);
  return () => {
    if (liveEditors.get(docKey) === writer) liveEditors.delete(docKey);
  };
}

export function getEditFileHost(): EditFileHost | null {
  return fileHost;
}

export function docKeyOf(target: EditTarget): string {
  return target.kind === "skill" ? `skill:${target.id}` : target.id;
}

/** 今の本文（開いていればエディタ、閉じていればファイル） */
export async function readTargetBlocks(target: EditTarget): Promise<any[] | null> {
  const live = liveEditors.get(docKeyOf(target));
  if (live) return live.read();
  return fileHost ? fileHost.readFile(target) : null;
}

/** 対象の表のキャプション（ブロック ID → 名前）。読めなければ空 */
export async function readTargetCaptions(target: EditTarget): Promise<Record<string, string>> {
  const live = liveEditors.get(docKeyOf(target));
  if (live) return live.captions?.() ?? {};
  try {
    return (await fileHost?.readCaptions?.(target)) ?? {};
  } catch {
    return {};
  }
}

async function writeTargetBlocks(target: EditTarget, blocks: any[]): Promise<boolean | "busy"> {
  const live = liveEditors.get(docKeyOf(target));
  if (live) {
    live.write(blocks);
    return true;
  }
  return fileHost ? fileHost.writeFile(target, blocks) : false;
}

// ── 状態（appData に残す） ─────────────────────────────

const STATUS_KEY = "edit-proposal-status";
let statuses: Record<string, EditProposalStatus> = {};
/**
 * カードで利用者が選び直したチャートの案の after（変更 ID → after）。反映（ボタン・声とも）はこれを使い、
 * 反映済みのカードもこれで描く（ノートに入った内容と同じ図を出す）。チャートの案だけが持つ
 */
const AFTER_KEY = "edit-proposal-after";
let editedAfters: Record<string, string> = {};
let loaded: Promise<void> | null = null;
const listeners = new Set<() => void>();

function ensureLoaded(): Promise<void> {
  if (!loaded) {
    loaded = (async () => {
      try {
        const raw = await getActiveProvider().readAppData?.(STATUS_KEY);
        if (raw && typeof raw === "object" && !Array.isArray(raw)) {
          const kept: Record<string, EditProposalStatus> = {};
          for (const [id, v] of Object.entries(raw as Record<string, unknown>)) if (typeof v === "string") ownSet(kept, id, v as EditProposalStatus);
          statuses = { ...kept, ...statuses };
        }
        const afters = await getActiveProvider().readAppData?.(AFTER_KEY);
        if (afters && typeof afters === "object" && !Array.isArray(afters)) {
          const kept: Record<string, string> = {};
          for (const [id, v] of Object.entries(afters as Record<string, unknown>)) if (typeof v === "string") ownSet(kept, id, v);
          editedAfters = { ...kept, ...editedAfters };
        }
      } catch {
        // 読めなくても未決として出す（反映の前に本文と照らすので二重には当たらない）
      }
      for (const l of listeners) l();
    })();
  }
  return loaded;
}

function setStatuses(ids: string[], status: EditProposalStatus): void {
  const next = { ...statuses };
  for (const id of ids) {
    if (status === "pending") delete next[id];
    else ownSet(next, id, status);
  }
  statuses = next;
  for (const l of listeners) l();
  void getActiveProvider()
    .writeAppData?.(STATUS_KEY, statuses)
    ?.catch((err: unknown) => console.warn("修正案の状態を保存できませんでした:", err));
}

/** チャートの案の after を、カードで選び直したものに置き換える（未決の変更だけ受け付ける） */
export function setEditedAfter(changeId: string, after: string): void {
  if ((ownGet(statuses, changeId) ?? "pending") !== "pending") return;
  editedAfters = { ...editedAfters, [changeId]: after };
  for (const l of listeners) l();
  void getActiveProvider()
    .writeAppData?.(AFTER_KEY, editedAfters)
    ?.catch((err: unknown) => console.warn("選び直した案を保存できませんでした:", err));
}

/** 案に、選び直した after を当てる（チャートの案だけ。ほかの変更は案のまま） */
export function withEditedAfters(proposal: ChatEditProposal): ChatEditProposal {
  if (!proposal.changes.some((c) => ownGet(editedAfters, c.id) !== undefined)) return proposal;
  return {
    ...proposal,
    changes: proposal.changes.map((c) =>
      (c.op === "chart" || c.op === "block") && ownGet(editedAfters, c.id) !== undefined ? { ...c, after: ownGet(editedAfters, c.id)! } : c,
    ),
  };
}

/** 変更 ID → 選び直した after（読み込み前は空） */
export function useEditedAfters(): Readonly<Record<string, string>> {
  const [snapshot, setSnapshot] = useState(editedAfters);
  useEffect(() => {
    const update = () => setSnapshot(editedAfters);
    listeners.add(update);
    void ensureLoaded().then(update);
    return () => {
      listeners.delete(update);
    };
  }, []);
  return snapshot;
}

/** 変更 1 つの今の状態（画面の外から読む。声での返事が使う）。読み込みを待ってから返す */
export async function readEditProposalStatus(changeId: string): Promise<EditProposalStatus> {
  await ensureLoaded();
  return ownGet(statuses, changeId) ?? "pending";
}

/** 変更 ID → 状態（読み込み前は空） */
export function useEditProposalStatuses(): Readonly<Record<string, EditProposalStatus>> {
  const [snapshot, setSnapshot] = useState(statuses);
  useEffect(() => {
    const update = () => setSnapshot(statuses);
    listeners.add(update);
    void ensureLoaded().then(update);
    return () => {
      listeners.delete(update);
    };
  }, []);
  return snapshot;
}

// ── 元に戻す（この起動の中だけ） ───────────────────────

type UndoEntry = {
  target: EditTarget;
  changeIds: string[];
  beforeBlocks: any[];
  beforePrint: string;
  afterPrint: string;
  /** 「元に戻す」かエディタの ⌘Z で、反映の前に戻っている。⌘Z で反映の後へ進めるので、控えは残す */
  undone?: boolean;
};
const undoStack: UndoEntry[] = [];

/**
 * 誰かが触ったかを見るための指紋（ID・種別・props・中身。表のセルや文字色の変更も拾う）。
 * エディタは既定の props を足すことがあるので、反映後の指紋は書いた配列ではなく読み直した配列から取る
 */
function fingerprint(blocks: any[]): string {
  const parts: string[] = [];
  const walk = (list: any[]) => {
    for (const b of list ?? []) {
      parts.push(JSON.stringify([b?.id ?? null, b?.type ?? null, b?.props ?? {}, b?.content ?? null]));
      if (Array.isArray(b?.children)) walk(b.children);
    }
  };
  walk(blocks);
  return parts.join("\u0002");
}

export function canUndo(changeIds: string[]): boolean {
  return undoStack.some((e) => !e.undone && e.changeIds.some((id) => changeIds.includes(id)));
}

/** この文書に、⌘Z・やり直しと合わせる控えがあるか */
export function hasProposalHistory(docKey: string): boolean {
  return undoStack.some((e) => docKeyOf(e.target) === docKey);
}

/**
 * エディタの ⌘Z / やり直しで、本文が反映の前・後とまったく同じ中身に戻ったら、状態も合わせる。
 * 開いているあいだ、本文が変わるたびに呼ぶ（バーを閉じていても）
 */
export function syncProposalHistory(docKey: string, blocks: any[]): void {
  const entries = undoStack.filter((e) => docKeyOf(e.target) === docKey);
  if (entries.length === 0) return;
  const now = fingerprint(blocks);
  // 控えどおりの姿なら何もしない（別の反映で、たまたま前と同じ中身になったときに取り違えない）
  const lastIndex = (match: (e: UndoEntry) => boolean) => entries.map(match).lastIndexOf(true);
  if (entries[lastIndex((e) => !e.undone)]?.afterPrint === now) return;
  const back = lastIndex((e) => !e.undone && e.beforePrint === now);
  if (back >= 0) {
    // 続けて反映したものは ⌘Z 1 回でまとめて戻ることがある。その反映より後のものも戻っている
    const undone = entries.slice(back).filter((e) => !e.undone);
    for (const e of undone) e.undone = true;
    setStatuses(undone.flatMap((e) => e.changeIds), "pending");
    return;
  }
  const forward = lastIndex((e) => !!e.undone && e.afterPrint === now);
  if (forward < 0) return;
  const redone = [entries[forward]];
  for (let i = forward - 1; i >= 0 && entries[i].undone && entries[i].afterPrint === redone[0].beforePrint; i--) redone.unshift(entries[i]);
  for (const e of redone) e.undone = false;
  setStatuses(redone.flatMap((e) => e.changeIds), "applied");
}

// ── 操作 ──────────────────────────────────────────

/**
 * 選んだ変更を順に当てて 1 回で保存する。当てられなかった変更は stale / failed にする。
 * opts.seen は、本文に重ねて見せたときの今の本文（変更 ID → Markdown）。案を出したときの本文の代わりに
 * これと照らす（自分でも直した所で「AI の案にする」を選んだとき。見たあとに変わっていれば当てない）
 */
export async function applyProposal(
  stored: ChatEditProposal,
  changeIds: string[],
  opts: { seen?: Readonly<Record<string, string>> } = {},
): Promise<void> {
  await ensureLoaded();
  // カードで選び直したチャートの案は、その内容で反映する（声での反映も同じ。検証は案のときと同じく今の文書と照らす）
  const proposal = withEditedAfters(stored);
  // 保存された案（共有・取り込んだチャットも含む）が、書き換えてはいけないものを指していないかを反映の前に確かめる
  const problem = fileHost ? fileHost.checkTarget(proposal.target) : "editing is not available";
  if (problem) {
    console.warn("修正案を反映できません:", problem);
    setStatuses(changeIds, "failed");
    return;
  }
  const current = await readTargetBlocks(proposal.target);
  if (!current) {
    setStatuses(changeIds, "failed");
    return;
  }
  let blocks = current;
  const applied: string[] = [];
  const stale: string[] = [];
  const failed: string[] = [];
  // 削除は最後に当てる（同じ段落の後ろへの追加が、相手を失って入らなくなるため）
  const ordered = [...proposal.changes.filter((c) => c.op !== "delete"), ...proposal.changes.filter((c) => c.op === "delete")];
  for (const change of ordered) {
    if (!changeIds.includes(change.id)) continue;
    const seen = isTextOp(change.op) ? ownGet(opts.seen ?? {}, change.id) : undefined;
    const checked = seen === undefined ? change : { ...change, before: seen };
    // 同じ案の書き換えで直前のブロックが先に変わっていても、その後ろへの追加は当てる
    // （照らす相手は、案を当て始める前の本文）
    const anchor = change.op === "insert" ? findBlockMarkdown(current, change.blockId) : null;
    const rebased =
      anchor !== null && typeof checked.before === "string" && normalizeForCompare(anchor) === normalizeForCompare(checked.before)
        ? { ...checked, before: findBlockMarkdown(blocks, change.blockId) ?? checked.before }
        : checked;
    const r = applyEditChange(blocks, rebased);
    if (r.ok) {
      blocks = r.blocks;
      applied.push(change.id);
    } else if (r.reason === "stale" || r.reason === "missing") {
      stale.push(change.id);
    } else {
      failed.push(change.id);
    }
  }
  if (applied.length > 0) {
    let ok: boolean | "busy";
    try {
      ok = await writeTargetBlocks(proposal.target, blocks);
    } catch (err) {
      console.error("修正案の書き込みに失敗:", err);
      ok = false;
    }
    if (ok === "busy") {
      // ピーク・別ウィンドウの未保存を書き出せなかった: 何も書いていないので、もう一度押せるようにする
      setStatuses(applied, "busy");
      return;
    }
    if (!ok) {
      setStatuses([...applied, ...failed], "failed");
      if (stale.length > 0) setStatuses(stale, "stale");
      return;
    }
    const written = (await readTargetBlocks(proposal.target)) ?? blocks;
    undoStack.push({
      target: proposal.target,
      changeIds: applied,
      beforeBlocks: current,
      beforePrint: fingerprint(current),
      afterPrint: fingerprint(written),
    });
    setStatuses(applied, "applied");
  }
  if (stale.length > 0) setStatuses(stale, "stale");
  if (failed.length > 0) setStatuses(failed, "failed");
}

export function declineProposal(changeIds: string[]): void {
  void ensureLoaded().then(() => setStatuses(changeIds, "declined"));
}

/**
 * 反映を取り消す。反映した後に本文が変わっていれば戻さない（人の編集を消さないため）。
 * 戻せたら true。
 */
export async function undoProposal(changeIds: string[]): Promise<boolean> {
  for (let i = undoStack.length - 1; i >= 0; i--) {
    const entry = undoStack[i];
    if (entry.undone || !entry.changeIds.some((id) => changeIds.includes(id))) continue;
    const now = await readTargetBlocks(entry.target);
    if (!now || fingerprint(now) !== entry.afterPrint) return false;
    let ok: boolean | "busy";
    try {
      ok = await writeTargetBlocks(entry.target, entry.beforeBlocks);
    } catch (err) {
      console.error("修正案の取り消しに失敗:", err);
      ok = false;
    }
    if (ok !== true) return false;
    entry.undone = true;
    setStatuses(entry.changeIds, "pending");
    return true;
  }
  return false;
}

/** 対象がこの画面のエディタで開いているか（開いていれば、そのまま本文に重ねられる） */
export function isEditTargetOpen(target: EditTarget): boolean {
  return liveEditors.has(docKeyOf(target));
}

export function openEditTarget(target: EditTarget): void {
  fileHost?.openTarget(target);
}

/** テスト用: 状態をまっさらにする */
export function __resetEditProposalControllerForTest(): void {
  fileHost = null;
  liveEditors.clear();
  statuses = {};
  loaded = null;
  undoStack.length = 0;
  listeners.clear();
}
