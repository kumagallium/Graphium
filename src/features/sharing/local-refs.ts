// 受け取った中身の参照が、この端末のものを指しているかを、手元の索引から調べる。
// 規則そのもの（どの欄を見て、どう替えるか）は blocks/foreign-refs.ts にある。ここは材料を集めるだけ。
//
// 索引は、AI に渡してよいかの判定（source-trust/ai-gate.ts）に差し込まれているものを使う。
// ゴミ箱・アーカイブも含む生の索引なので、しまってあるノートや素材も「手元にある」と数えられる。
//
// 自分が共有したままの中身（isOwnSharedContent）は自分の文書そのものなので、関所で何も外さない。

import {
  collectLocalRefs,
  dropLocalRefsFromDocument,
  dropLocalRefsFromPage,
  localRefJudgeOf,
  UNINDEXED_REF_KINDS,
  type LocalRefKind,
  type LocalRefPolicy,
} from "../../blocks/foreign-refs";
import type { GraphiumDocument } from "../../lib/document-types";
import { hasUnknownParts } from "../../lib/document-unknown-fields";
import { getActiveProvider } from "../../lib/storage/registry";
import { storageIdKey } from "../../lib/storage/safe-id";
import type { SharedEntry } from "../../lib/storage/shared";
import { matchesRecordedShare } from "../../lib/storage/shared/hash";
import { isOwnSharedBody } from "../../lib/storage/shared/own-body";
import { getInjectedIndexes } from "../source-trust/ai-gate";
import type { PageTemplate } from "../template/types";
import { templateToPseudoDocument } from "./shared-template-doc";

/** 候補のノートを読む数の上限（同じ素材を使うノートが多いときに、複製を待たせない） */
const OWN_NOTE_LIMIT = 40;

type Indexes = NonNullable<ReturnType<typeof getInjectedIndexes>>;

let keyCache: { notes: Indexes["notes"]; media: Indexes["media"]; keys: ReadonlySet<string> } | null = null;

/** 手元のノートと素材の id の集合。索引が変わるまで使い回す */
function localKeysOf({ notes, media }: Indexes): ReadonlySet<string> {
  if (keyCache && keyCache.notes === notes && keyCache.media === media) return keyCache.keys;
  const keys = new Set<string>();
  const add = (id: string) => {
    const key = storageIdKey(id);
    if (key !== null) keys.add(key);
  };
  for (const note of notes) add(note.noteId);
  for (const item of media) add(item.fileId);
  keyCache = { notes, media, keys };
  return keys;
}

/** この端末にあるノート・素材の id か。索引をまだ読めていない・比べられない形の id は「ある」と答える */
export function isLocalItemId(id: string): boolean {
  const indexes = getInjectedIndexes();
  const key = storageIdKey(id);
  return !indexes || key === null || localKeysOf(indexes).has(key);
}

/** 利用者のノートと比べずに決めるときの材料（この端末に無いものだけを残す） */
const LOCAL_ONLY: LocalRefPolicy = { isLocalId: isLocalItemId };

/** 共有フォルダから読んだ 1 件（封筒と、そのままの本文） */
export type SharedContent = { entry: SharedEntry; body: Uint8Array };

/** 手元のノートを 1 件読む口。ナレッジのページの id には "wiki:" が付く */
export type LoadLocalDoc = (id: string) => Promise<GraphiumDocument | null | undefined>;

const loadFromStorage: LoadLocalDoc = async (id) => {
  const provider = getActiveProvider();
  return id.startsWith("wiki:") ? provider.loadWikiFile?.(id.slice("wiki:".length)) : provider.loadFile(id);
};

const localDocKey = (note: Indexes["notes"][number]) =>
  note.wikiKind || note.source === "ai" ? `wiki:${note.noteId}` : note.noteId;

/**
 * 共有フォルダから読んだ本文は、利用者が自分の文書だけで作って共有したままか。
 *
 * 共有したときの控え（lib/storage/shared/own-body.ts）が無ければ、元のノートが覚えている共有の記録と比べる。
 * 控えができる前に共有したノートと、ほかの端末で共有したノートは、これで分かる。
 * テンプレートは元のページに記録が残らないので、控えだけで決まる
 */
export async function isOwnSharedContent(
  { entry, body }: SharedContent,
  loadDoc: LoadLocalDoc = loadFromStorage,
): Promise<boolean> {
  if (await isOwnSharedBody(entry.id, body)) return true;
  for (const note of getInjectedIndexes()?.notes ?? []) {
    if (note.sharedEntryId !== entry.id) continue;
    const ref = (await loadDoc(localDocKey(note)).catch(() => null))?.sharedRef;
    if (ref?.id !== entry.id || !(await matchesRecordedShare(ref, entry, body))) continue;
    // 共有側にしか無かった欄やページを写した本文は、自分の文書だけで作ったとは言えない
    return !hasUnknownParts(JSON.parse(new TextDecoder().decode(body)));
  }
  return false;
}

/**
 * 共有エントリの中身 doc を手元に写すときの、判定の材料。
 * 自分が共有したままの中身なら、中身そのものを own にする（何も外れない）。
 * それ以外は、利用者自身のノート（そのエントリの元のノート・そのエントリの前の複製）を読んで渡す。
 * 手元のものを指しうる参照が 1 つも無ければ、ノートは読みに行かない（ふつうの受け取りはこれ）
 */
export async function localRefPolicyFor(
  doc: GraphiumDocument,
  shared: SharedContent,
  loadDoc: LoadLocalDoc = loadFromStorage,
): Promise<LocalRefPolicy> {
  const hits = collectLocalRefs(doc).filter(({ kind, id }) => UNINDEXED_REF_KINDS.has(kind) || isLocalItemId(id));
  if (hits.length === 0) return LOCAL_ONLY;
  if (await isOwnSharedContent(shared, loadDoc)) return { own: [doc] };
  const indexes = getInjectedIndexes();
  if (!indexes) return LOCAL_ONLY;
  const sharedId = shared.entry.id;

  const candidates = new Set<string>();
  const addNote = (note: Indexes["notes"][number]) => candidates.add(localDocKey(note));
  for (const note of indexes.notes) if (note.sharedEntryId === sharedId) addNote(note);
  // 前の複製は索引からは分からないので、当たった素材を使っているノートと、当たったノートへつながる
  // ノートの中から探す
  const keys = new Set(hits.map(({ id }) => storageIdKey(id)));
  const isHit = (id: string) => {
    const key = storageIdKey(id);
    return key !== null && keys.has(key);
  };
  for (const item of indexes.media) {
    if (isHit(item.fileId)) for (const { noteId } of item.usedIn ?? []) candidates.add(noteId);
  }
  for (const note of indexes.notes) if (note.outgoingLinks?.some((link) => isHit(link.targetNoteId))) addNote(note);

  const own: GraphiumDocument[] = [];
  for (const noteId of [...candidates].slice(0, OWN_NOTE_LIMIT)) {
    const note = await loadDoc(noteId).catch(() => null);
    if (note && (note.sharedRef?.id === sharedId || note.forkedFrom?.sharedId === sharedId)) own.push(note);
  }
  return { ...LOCAL_ONLY, own };
}

/** 外れると、画面で「見つからない」になる種類。つながりや添付の控えは、見た目が変わらないので数えない */
const SHOWN_KINDS: ReadonlySet<LocalRefKind> = new Set([
  "media",
  "html",
  "snapshot",
  "figure",
  "table",
  "chart",
  "recording",
]);

/** policy の関所に通すと、画面から外れる素材の数。利用者に知らせる件数に使う */
export function countDroppedMaterials(doc: GraphiumDocument, policy: LocalRefPolicy | undefined): number {
  const judge = localRefJudgeOf(policy);
  const dropped = new Set<string>();
  for (const { kind, id } of collectLocalRefs(doc)) {
    if (SHOWN_KINDS.has(kind) && !judge.keep(kind, id)) dropped.add(id);
  }
  return dropped.size;
}

/**
 * 他人が作ったテンプレートから、この端末のものを指す参照を外した写しと、画面から外れる素材の数。
 * 同梱の素材を手元の素材に替える（materializeSharedBlobs）前に通す。替えたあとでは見分けがつかない
 */
export function gateTemplateLocalRefs(
  template: PageTemplate,
  policy: LocalRefPolicy = LOCAL_ONLY,
): { template: PageTemplate; dropped: number } {
  return {
    template: dropLocalRefsFromPage(template, localRefJudgeOf(policy)),
    dropped: countDroppedMaterials(templateToPseudoDocument(template), policy),
  };
}

/**
 * 提案の本文（基準版にも同じものを当てる）から、手元の本文 mine に無い、この端末のものを指す参照を外す。
 * 差分の表示と取り込みの両方で通す（見せた差分と、入る中身をそろえる）
 */
export function dropProposalLocalRefs(doc: GraphiumDocument, mine: GraphiumDocument): GraphiumDocument {
  return dropLocalRefsFromDocument(doc, { ...LOCAL_ONLY, own: [mine] });
}
