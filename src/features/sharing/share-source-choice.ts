// 共有の前に「共有先に無い資料の扱い」を決める層。1 件の共有・移動・まとめて共有・提案・
// 受け付け中ノートへの更新が、同じ判定と同じ外し方を使う。数え方は unshared-sources.ts。
// 前の回に外したかは見ない。あとで共有先に入った資料は、次の共有でつながりが戻る。

import { repairDocumentShape } from "../../lib/document-shape";
import type { GraphiumDocument } from "../../lib/document-types";
import { LocalFolderSharedProvider } from "../../lib/storage/shared";
import { getActiveProvider } from "../../lib/storage/registry";
import type { ChoiceAnswer } from "../../ui/confirm-dialog";
import { confirmCrossFolderCitations, findCrossFolderCitations } from "./cross-folder";
import { ensureSharedEntryRoots, getSharedLibrarySnapshot, reloadSharedLibrary } from "./shared-library-store";
import {
  collectReferencedSourceIds,
  confirmUnsharedSources,
  resolveUnsharedSourceIds,
} from "./unshared-sources";

type Translate = (key: string, vars?: Record<string, string>) => string;

export type SourceLookupOptions = {
  /** この文書自身の id（数えない） */
  selfIds: readonly string[];
  /** 手元のノート・ナレッジを id で開く（省くと使っている保存先から） */
  loadDoc?: (id: string) => Promise<GraphiumDocument | null>;
  /** 同じ回に同じ共有先へ出すもの（まとめて共有）。共有先にあるとみなす */
  peerIds?: ReadonlySet<string>;
  /** その共有エントリの本文がすでに指している資料は、新しく出るものではないので数えない */
  alreadySharedFrom?: { root: string; id: string };
  /**
   * 共有フォルダの読み直し（共有の記録はあるのに写しが見当たらない資料があったときだけ使う）。
   * 省くと、その判定の中で 1 回読み直す。何件も続けて確かめる所は reloadEntryRootsOnce() を作って渡す
   */
  reloadEntryRoots?: () => Promise<Record<string, string>>;
};

/**
 * 共有フォルダを読み直して、共有エントリ id → 共有フォルダを返すもの。何回呼んでも読み直すのは 1 回だけ
 * （まとめて共有のように何件も続けて確かめる所で、件数ぶん読み直さないため）
 */
export function reloadEntryRootsOnce(): () => Promise<Record<string, string>> {
  let once: Promise<Record<string, string>> | null = null;
  return () => (once ??= reloadSharedLibrary().then((snapshot) => snapshot.entryRoots));
}

async function loadFromActiveProvider(id: string): Promise<GraphiumDocument | null> {
  const provider = getActiveProvider();
  try {
    return await provider.loadFile(id);
  } catch {
    return (await provider.loadWikiFile?.(id).catch(() => null)) ?? null;
  }
}

/** 共有の本文が指している資料の id。読めなければ空（すべて新しく出るものとして扱う） */
async function sharedBodySourceIds(root: string, id: string): Promise<string[]> {
  try {
    const { body } = await new LocalFolderSharedProvider(root).read(id);
    return collectReferencedSourceIds(
      repairDocumentShape(JSON.parse(new TextDecoder().decode(body)) as GraphiumDocument),
    );
  } catch {
    return [];
  }
}

/** 外す候補: 文書が指している資料のうち、共有先に無いもの */
export async function findSourcesToHide(
  doc: GraphiumDocument,
  targetRoot: string,
  opts: SourceLookupOptions,
): Promise<Set<string>> {
  const ids = collectReferencedSourceIds(doc, opts.selfIds);
  if (ids.length === 0) return new Set();
  const already = new Set(
    opts.alreadySharedFrom
      ? await sharedBodySourceIds(opts.alreadySharedFrom.root, opts.alreadySharedFrom.id)
      : [],
  );
  const toCheck = ids.filter((id) => !already.has(id) && !opts.peerIds?.has(id));
  if (toCheck.length === 0) return new Set();
  await ensureSharedEntryRoots();
  return resolveUnsharedSourceIds(toCheck, targetRoot, {
    loadDoc: opts.loadDoc ?? loadFromActiveProvider,
    entryRoots: getSharedLibrarySnapshot().entryRoots,
    reloadEntryRoots: opts.reloadEntryRoots ?? reloadEntryRootsOnce(),
  });
}

export type AskSourcesOptions = SourceLookupOptions & {
  isKnowledge: boolean;
  t: Translate;
  /** テスト用（省くとアプリ内の 3 択） */
  ask?: (message: string) => ChoiceAnswer | Promise<ChoiceAnswer>;
};

/** 外す候補があれば聞く。戻り値: 外す id（そのまま・候補なしは空）。共有をやめたときは null */
export async function askSourcesToHide(
  doc: GraphiumDocument,
  targetRoot: string,
  opts: AskSourcesOptions,
): Promise<Set<string> | null> {
  const found = await findSourcesToHide(doc, targetRoot, opts);
  const decision = await confirmUnsharedSources(found, opts.isKnowledge, opts.t, opts.ask);
  if (decision === "cancel") return null;
  return decision === "strip" ? found : new Set();
}

/** 別の共有フォルダへの引用の確認と、共有先に無い資料の確認を続けて行う。やめたら null */
export async function askShareChoices(
  doc: GraphiumDocument,
  targetRoot: string,
  opts: AskSourcesOptions,
): Promise<Set<string> | null> {
  if (!(await confirmCrossFolderCitations(findCrossFolderCitations(doc, targetRoot), targetRoot, opts.t))) {
    return null;
  }
  return askSourcesToHide(doc, targetRoot, opts);
}
