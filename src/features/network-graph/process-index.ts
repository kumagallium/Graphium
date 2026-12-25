// ──────────────────────────────────────────────
// プロセスインデックス（.graphium-process-index.json）
//
// 各ノートの PROV グラフ（右パネルに出る手順フロー）を、ノートを開かずに
// 引けるようにした投影キャッシュ。プロセス一覧と、step 再利用の
// パラメータ候補がこれを土台にする。
//
// 設計は docs/internal/process-index-design.md。要点だけ再掲する:
//
//   P-1  graph は必ず provDocToFlowGraph(generateProvDocument(...)) の戻り値。
//        一覧のために別経路で構造を組み立てない（二つの真実を作らない）。
//   P-2  URL は保存しない。腐るので、表示時に media-index から引き直す。
//   P-3  編集経路はノート本文ただ一つ。一覧から graph を書き換えない。
//
// プロセスは素材と違い「ノートから導出されるもの」で、依存の向きが逆である点に
// 注意する（素材はノートが外の実体を参照する。プロセスはノートが正典）。
// ──────────────────────────────────────────────

import type { GraphiumDocument, GraphiumFile } from "../../lib/document-types";
import { generateProvDocument } from "../prov-generator/generator";
import { pageToGeneratorInput } from "../prov-generator/page-input";
import {
  provDocToFlowGraph,
  splitAttrLabel,
  type FlowEntity,
  type FlowGraphData,
} from "./activity-graph-adapter";
import { t } from "../../i18n";
import { readAppDataFile, writeAppDataFile } from "../../lib/storage/app-data-file";
import { getActiveProvider } from "../../lib/storage/registry";
import type { StorageProvider } from "../../lib/storage/types";
import { isProvLink, type BlockLink } from "../block-link/link-types";
import { PROCESS_INDEX_VERSION } from "./process-index-version";
import { shapeProcessEntry, shapeProcessIndex } from "./process-index-shape";

// 投影ロジックの版。定義は process-index-version.ts（書き出しと固定の記録も同じ値を読むので 1 か所に置く）
export { PROCESS_INDEX_VERSION };

const APP_DATA_KEY = "process-index";
const DRIVE_FILE_NAME = ".graphium-process-index.json";

/** 一覧の行に出すサマリ。graph から導出できるが、毎回数え直さないための非正規化 */
export type ProcessSummary = {
  stepCount: number;
  materialCount: number;
  toolCount: number;
  outputCount: number;
  /**
   * グラフが枝分かれしているか（同じ素材が複数手順へ渡る／順序依存が分かれる）。
   * 直線の手順書と区別して一覧のアイコンを変える。
   */
  branching: boolean;
};

/** 写した瞬間のスナップショット。元ノートが後から変わっても追随しない */
export type ProcessForkOrigin = {
  noteId: string;
  /** フォーク時点の元ノートタイトル。元が改名・削除されても系譜が読める */
  title: string;
  forkedAt: string;
};

export type ProcessIndexEntry = {
  /**
   * プロセスのキー。v1 は 1ノート = 1プロセスなので noteId をそのまま使う。
   * ノート内を弱連結成分で分割するようになったら `${noteId}#${localId}` へ広げる
   * （そのときは PROCESS_INDEX_VERSION を上げて全再投影する）。
   */
  noteId: string;
  /** 一覧の表示名。v1 はノートタイトルを写す（プロセス独自の名前は持たせない） */
  title: string;
  /**
   * 投影元ノートに記録された更新日時（doc.modifiedAt。読めないときだけファイルの時刻）。
   * 一覧の日付・並びと、ステップの外部リンクが持つ targetSourceModifiedAt の出どころ。
   * ファイルの時刻にしないのは、幅だけの一括書き換え・コピー・同期でも動くため
   * （リンク元ノートを開くだけでリンクが書き換わり、更新日時が進んでしまう）
   */
  sourceModifiedAt: string;
  /** 投影元ファイルの modifiedTime。索引が古くなったかの判定にだけ使う（v5 で追加） */
  fileModifiedAt?: string;
  /** 投影を実行した時刻 */
  projectedAt: string;
  /** P-1 の産物。ただし URL は落としてある（P-2） */
  graph: FlowGraphData;
  /** 表示時に参照元プロセスを1段だけ重ねるためのノート横断リンク */
  crossNoteLinks?: BlockLink[];
  summary: ProcessSummary;
  forkedFrom?: ProcessForkOrigin;
};

export type ProcessIndex = {
  version: number;
  updatedAt: string;
  processes: ProcessIndexEntry[];
};

export function createEmptyProcessIndex(): ProcessIndex {
  return {
    version: PROCESS_INDEX_VERSION,
    updatedAt: new Date().toISOString(),
    processes: [],
  };
}

// ── 投影 ──

/** 日時として読める文字列か（doc.modifiedAt が無い・壊れているときの判定） */
function isReadableDate(value: unknown): value is string {
  return typeof value === "string" && value !== "" && !Number.isNaN(new Date(value).getTime());
}

/**
 * URL を落とす（P-2）。署名付き URL は時間で腐り、素材の差し替えでも変わる。
 * 表示に必要なら media-index から entityId / label で引き直す。
 */
function stripVolatileFields(graph: FlowGraphData): FlowGraphData {
  return {
    steps: graph.steps,
    edges: graph.edges,
    entities: graph.entities.map(({ mediaUrl: _url, mediaType: _type, ...rest }) => rest),
  };
}

function isCrossNoteLink(value: unknown): value is BlockLink {
  if (!value || typeof value !== "object") return false;
  const link = value as Partial<BlockLink>;
  return (
    typeof link.id === "string" &&
    typeof link.sourceBlockId === "string" &&
    typeof link.targetBlockId === "string" &&
    typeof link.type === "string" &&
    isProvLink(link.type) &&
    link.layer === "prov" &&
    (link.createdBy === "human" || link.createdBy === "ai" || link.createdBy === "system") &&
    typeof link.targetNoteId === "string"
  );
}

/**
 * グラフが直線か、枝分かれしているか。
 *
 * 注意: 同じ名前でも material と output は別の Entity ノードになる
 * （インライン span は entityId 単位で、テキスト一致では merge されない）。
 * したがって「generates と used を繋いで step 間の連鎖を作る」ことはできない。
 * 実データ上、枝分かれは次の 2 通りで現れる:
 *
 *   - ある Entity が 2 つ以上の手順に used される（同じものが複数の工程へ渡る）
 *   - orderOnly（物質を特定しない順序依存）が 1 手順から複数へ分かれる／集まる
 */
function hasBranching(graph: FlowGraphData): boolean {
  const stepIds = new Set(graph.steps.map((s) => s.id));

  const consumersByEntity = new Map<string, Set<string>>();
  const orderOut = new Map<string, Set<string>>();
  const orderIn = new Map<string, Set<string>>();
  const add = (map: Map<string, Set<string>>, key: string, value: string) => {
    if (!map.has(key)) map.set(key, new Set());
    map.get(key)!.add(value);
  };

  for (const e of graph.edges) {
    if (e.kind === "used" && stepIds.has(e.target)) {
      add(consumersByEntity, e.source, e.target);
    } else if (e.kind === "orderOnly" && stepIds.has(e.source) && stepIds.has(e.target)) {
      add(orderOut, e.source, e.target);
      add(orderIn, e.target, e.source);
    }
  }

  for (const set of consumersByEntity.values()) if (set.size >= 2) return true;
  for (const set of orderOut.values()) if (set.size >= 2) return true;
  for (const set of orderIn.values()) if (set.size >= 2) return true;
  return false;
}

/** a の次に b が続くとつないであるか（順番の線、または a のできたものを b が使う） */
export function areStepsConnected(graph: FlowGraphData, a: string, b: string): boolean {
  const made = new Set<string>();
  for (const e of graph.edges) {
    if (e.kind === "orderOnly" && e.source === a && e.target === b) return true;
    if (e.kind === "generates" && e.source === a) made.add(e.target);
  }
  return graph.edges.some((e) => e.kind === "used" && e.target === b && made.has(e.source));
}

function summarize(graph: FlowGraphData): ProcessSummary {
  let materialCount = 0;
  let toolCount = 0;
  let outputCount = 0;
  for (const e of graph.entities) {
    if (e.kind === "material") materialCount++;
    else if (e.kind === "tool") toolCount++;
    else if (e.kind === "output") outputCount++;
  }
  return {
    stepCount: graph.steps.length,
    materialCount,
    toolCount,
    outputCount,
    branching: hasBranching(graph),
  };
}

/**
 * ノート 1 件を投影する。手順を持たないノートは null（一覧に出さない）。
 *
 * ページは表示の単位であってプロセスの境界ではないので、全ページ分を連結する。
 * ノード id は blockId 由来なのでページを跨いでも衝突しない。
 */
export function buildProcessEntry(
  noteId: string,
  doc: GraphiumDocument,
  file: Pick<GraphiumFile, "modifiedTime">,
  prior?: ProcessIndexEntry,
): ProcessIndexEntry | null {
  const merged: FlowGraphData = { steps: [], entities: [], edges: [] };
  for (const page of doc.pages ?? []) {
    try {
      const graph = provDocToFlowGraph(generateProvDocument(pageToGeneratorInput(page)));
      merged.steps.push(...graph.steps);
      merged.entities.push(...graph.entities);
      merged.edges.push(...graph.edges);
    } catch {
      // 1 ページの投影に失敗しても他のページは拾う（note-prov-summary と同じ方針）
      continue;
    }
  }
  if (merged.steps.length === 0) return null;

  const graph = stripVolatileFields(merged);
  const crossNoteLinks = doc.pages.flatMap((page) =>
    (Array.isArray(page.provLinks) ? page.provLinks : []).filter(isCrossNoteLink),
  );
  // ノートの欄を写すので、型の合わない値はここで落とす
  return shapeProcessEntry({
    noteId,
    title: doc.title || "",
    sourceModifiedAt: isReadableDate(doc.modifiedAt) ? doc.modifiedAt : file.modifiedTime,
    fileModifiedAt: file.modifiedTime,
    projectedAt: new Date().toISOString(),
    graph,
    crossNoteLinks,
    summary: summarize(graph),
    // フォーク元は投影で作られる情報ではないので、既存エントリから引き継ぐ
    ...(prior?.forkedFrom ? { forkedFrom: prior.forkedFrom } : {}),
  });
}

/** 既存エントリを最新ドキュメントで再投影し、フォーク元情報を引き継ぐ。 */
export function updateProcessEntry(
  index: ProcessIndex,
  noteId: string,
  doc: GraphiumDocument,
  file: Pick<GraphiumFile, "modifiedTime">,
): ProcessIndex {
  const prior = index.processes.find((process) => process.noteId === noteId);
  const entry = buildProcessEntry(noteId, doc, file, prior);
  if (!entry) {
    return {
      ...index,
      updatedAt: file.modifiedTime,
      processes: index.processes.filter((process) => process.noteId !== noteId),
    };
  }
  return {
    ...index,
    updatedAt: file.modifiedTime,
    processes: [
      ...index.processes.filter((process) => process.noteId !== noteId),
      entry,
    ],
  };
}

/**
 * フォーク直後のプロセスをインデックスへ追加する。
 *
 * プロセスインデックスは投影キャッシュなので、ノート作成の正典にはしない。
 * ただしフォーク元のタイトルは後から変わる可能性があるため、作成時点の
 * スナップショットをここへ保存する。
 */
export function addForkedProcess(
  index: ProcessIndex,
  childNoteId: string,
  childDoc: GraphiumDocument,
  childFile: Pick<GraphiumFile, "modifiedTime">,
  forkedFrom: ProcessForkOrigin,
): ProcessIndex {
  const prior = index.processes.find((process) => process.noteId === childNoteId);
  const entry = buildProcessEntry(childNoteId, childDoc, childFile, prior);
  if (!entry) return index;

  return {
    ...index,
    updatedAt: forkedFrom.forkedAt,
    processes: [
      ...index.processes.filter((process) => process.noteId !== childNoteId),
      { ...entry, forkedFrom },
    ],
  };
}

// ── アプリが知っている最新の投影 ──
//
// step ブロックのパラメータピッカーは BlockNote の render の中から読む。
// Provider を増やすと SidePeek / Storybook で張り忘れが起きるので、
// media-index の latestIndex と同じくモジュール変数で配る。ノート横断 output は
// 改名追随が必要なので、step ブロックから useSyncExternalStore で購読できるようにする。

let latestProcessIndex: ProcessIndex | null = null;
const latestProcessIndexListeners = new Set<() => void>();
let latestProcessIndexRefreshRequester: (() => void) | null = null;

function notifyLatestProcessIndexListeners(): void {
  for (const listener of latestProcessIndexListeners) listener();
}

/** 一覧の投影結果をアプリ全体へ配る */
export function setLatestProcessIndex(index: ProcessIndex | null): void {
  latestProcessIndex = index;
  notifyLatestProcessIndexListeners();
}

/** 直近の投影結果。まだ一度も投影・読み込みをしていなければ null */
export function getLatestProcessIndex(): ProcessIndex | null {
  return latestProcessIndex;
}

/** step ブロックから最新投影を購読する（useSyncExternalStore 用） */
export function subscribeLatestProcessIndex(listener: () => void): () => void {
  latestProcessIndexListeners.add(listener);
  return () => latestProcessIndexListeners.delete(listener);
}

/**
 * step ピッカーなど、プロセス一覧以外の入口から投影の最新化を要求する。
 * 実際の読み書きはファイル一覧と doc cache を持つ useFileManager が登録する。
 */
export function setLatestProcessIndexRefreshRequester(requester: (() => void) | null): void {
  latestProcessIndexRefreshRequester = requester;
}

export function requestLatestProcessIndexRefresh(): void {
  latestProcessIndexRefreshRequester?.();
}

/** サインアウト時に捨てる */
export function clearLatestProcessIndex(): void {
  setLatestProcessIndex(null);
}

// ── ノート横断 output 参照 ──

/** ある step が生成した具体的な output 1 件 */
export type CrossNoteOutputOccurrence = {
  noteId: string;
  noteTitle: string;
  sourceModifiedAt: string;
  /** 投影元ファイルの時刻。v5 より前に張られた旧表リンクの照合にだけ使う */
  fileModifiedAt?: string;
  stepId: string;
  stepName: string;
  /** table row identity、entityId、PROV ノード id の順で採用する */
  entityIdentity: string;
  /** false は永続 identity を持たない legacy 構造化テーブル行 */
  identityStable: boolean;
  label: string;
  /** 同一 step 内の output 順（0 始まり） */
  outputIndex: number;
  outputCount: number;
  /** 参照元 output の属性（投影時点）。key はコロン分解できたときだけ入る */
  attrs: { key: string | null; value: string }[];
};

export type CrossNoteOutputRef = {
  noteId: string;
  sourceModifiedAt?: string;
  stepId: string;
  entityIdentity: string;
  identityStable?: boolean;
  outputIndex?: number;
  outputCount?: number;
};

function outputIdentity(entity: FlowEntity): string {
  return entity.rowIdentity ?? entity.entityId ?? entity.id;
}

/**
 * process index の generates 辺から、具体的な output occurrence を列挙する。
 * 同名でも identity と step 内位置を保持するため別候補のまま返す。
 */
export function collectCrossNoteOutputs(
  index: ProcessIndex | null,
  options: { excludeNoteId?: string | null } = {},
): CrossNoteOutputOccurrence[] {
  if (!index) return [];
  const occurrences: CrossNoteOutputOccurrence[] = [];

  for (const process of index.processes) {
    if (options.excludeNoteId && process.noteId === options.excludeNoteId) continue;
    const stepById = new Map(process.graph.steps.map((step) => [step.id, step]));
    const entityById = new Map(process.graph.entities.map((entity) => [entity.id, entity]));
    const outputIdsByStep = new Map<string, string[]>();

    for (const edge of process.graph.edges) {
      if (edge.kind !== "generates" || !stepById.has(edge.source)) continue;
      const entity = entityById.get(edge.target);
      if (!entity || entity.kind !== "output") continue;
      const ids = outputIdsByStep.get(edge.source) ?? [];
      if (!ids.includes(edge.target)) ids.push(edge.target);
      outputIdsByStep.set(edge.source, ids);
    }

    for (const step of process.graph.steps) {
      const outputIds = outputIdsByStep.get(step.id) ?? [];
      const outputCount = outputIds.length;
      outputIds.forEach((id, outputIndex) => {
        const entity = entityById.get(id);
        if (!entity) return;
        occurrences.push({
          noteId: process.noteId,
          noteTitle: process.title,
          sourceModifiedAt: process.sourceModifiedAt,
          fileModifiedAt: process.fileModifiedAt,
          stepId: step.id,
          stepName: step.name,
          entityIdentity: outputIdentity(entity),
          identityStable: !!entity.rowIdentity || !entity.tableRef,
          label: entity.label,
          outputIndex,
          outputCount,
          attrs: (entity.attrs ?? []).map((attr) => splitAttrLabel(attr.label)),
        });
      });
    }
  }

  return occurrences;
}

/**
 * 保存済み参照を最新投影へ解決する。
 * 安定 identity は exact match だけで解決する。永続 identity を持たない legacy
 * 表の行だけは、削除・追加による誤接続を避けるため旧来の鮮度・位置照合を続ける。
 */
function resolveAmong(
  outputs: CrossNoteOutputOccurrence[],
  ref: CrossNoteOutputRef,
): CrossNoteOutputOccurrence | null {
  if (ref.identityStable !== false) {
    return outputs.find((output) => output.entityIdentity === ref.entityIdentity) ?? null;
  }

  if (!ref.sourceModifiedAt) return null;
  return outputs.find(
    (output) =>
      // v5 より前のリンクはファイルの時刻を持っているので、そちらとの一致も認める
      (output.sourceModifiedAt === ref.sourceModifiedAt ||
        output.fileModifiedAt === ref.sourceModifiedAt) &&
      output.entityIdentity === ref.entityIdentity &&
      output.outputIndex === ref.outputIndex &&
      output.outputCount === ref.outputCount,
  ) ?? null;
}

export function resolveCrossNoteOutput(
  index: ProcessIndex | null,
  ref: CrossNoteOutputRef,
): CrossNoteOutputOccurrence | null {
  return createCrossNoteOutputResolver(index)(ref);
}

/**
 * 索引から 1 度だけ output を列挙し、note+step で引ける解決関数を返す。
 * 多数のリンクを続けて解決する呼び出し側用（resolveCrossNoteOutput と同じ判定）。
 */
export function createCrossNoteOutputResolver(
  index: ProcessIndex | null,
): (ref: CrossNoteOutputRef) => CrossNoteOutputOccurrence | null {
  const byKey = new Map<string, CrossNoteOutputOccurrence[]>();
  for (const o of collectCrossNoteOutputs(index)) {
    const k = `${o.noteId}\u0000${o.stepId}`;
    const list = byKey.get(k);
    if (list) list.push(o);
    else byKey.set(k, [o]);
  }
  return (ref) => resolveAmong(byKey.get(`${ref.noteId}\u0000${ref.stepId}`) ?? [], ref);
}

/** 外部リンクの同期が見るリンク側の項目（BlockLink の部分集合） */
export type ExternalLinkSnapshot = Pick<
  BlockLink,
  | "targetEntityId"
  | "targetEntityIndex"
  | "targetEntityCount"
  | "targetEntityStable"
  | "targetSourceModifiedAt"
  | "targetEntityLabel"
  | "targetNoteTitle"
  | "targetStepTitle"
>;

export type ExternalLinkSyncDiff = {
  /** 日時以外の項目（行・ラベル・題名など、同期が写す中身）がずれている */
  content: boolean;
  /** 中身は同じで、覚えている日時だけがずれている */
  dateOnly: boolean;
  /** リンクを書き換えるべきか（= ノートの変更として保存される） */
  shouldWrite: boolean;
};

/**
 * 外部リンクの同期で、リンクを書き換える必要があるかを決める。
 * 日時だけのずれでは書き換えない: 書くとリンクを持つ側のノートの modifiedAt が進み、
 * 「開いただけで書き込まない」「まとめて変えても更新日時は変わらない」の約束に反する。
 * 安定 identity のリンクは日時が解決にも表示にも効かない（スナップショットにすぎない）。
 * 例外は永続 identity を持たない旧表の行（identityStable === false）: 日時が解決の鍵なので、
 * 覚えている日時が古いままだと次にリンク先のファイルの時刻が動いたとき（A4 一括など）に
 * 解決できなくなる。この組だけは日時を合わせるため一度書く。
 */
export function diffExternalLinkSync(
  link: ExternalLinkSnapshot,
  resolved: CrossNoteOutputOccurrence,
): ExternalLinkSyncDiff {
  const content =
    link.targetEntityId !== resolved.entityIdentity ||
    link.targetEntityIndex !== resolved.outputIndex ||
    link.targetEntityCount !== resolved.outputCount ||
    link.targetEntityStable !== resolved.identityStable ||
    link.targetEntityLabel !== resolved.label ||
    link.targetNoteTitle !== resolved.noteTitle ||
    link.targetStepTitle !== resolved.stepName;
  const dateOnly = !content && link.targetSourceModifiedAt !== resolved.sourceModifiedAt;
  return {
    content,
    dateOnly,
    shouldWrite: content || (dateOnly && resolved.identityStable === false),
  };
}

/**
 * ノート横断の依存をノート単位の DAG として検査する。
 * 現在ノートだけは保存済み index より live links を優先し、連続操作も取りこぼさない。
 */
export function wouldCreateCrossNoteCycle(
  index: ProcessIndex | null,
  currentNoteId: string | null,
  targetNoteId: string,
  currentLinks: BlockLink[],
): boolean {
  if (!currentNoteId) return false;
  if (currentNoteId === targetNoteId) return true;

  const adjacency = new Map<string, Set<string>>();
  const add = (source: string, target: string) => {
    if (!adjacency.has(source)) adjacency.set(source, new Set());
    adjacency.get(source)!.add(target);
  };

  for (const process of index?.processes ?? []) {
    const links =
      process.noteId === currentNoteId
        ? currentLinks
        : (process.crossNoteLinks ?? []);
    for (const link of links) {
      if (link.type === "informed_by" && link.targetNoteId) {
        add(process.noteId, link.targetNoteId);
      }
    }
  }
  if (!(index?.processes ?? []).some((process) => process.noteId === currentNoteId)) {
    for (const link of currentLinks) {
      if (link.type === "informed_by" && link.targetNoteId) {
        add(currentNoteId, link.targetNoteId);
      }
    }
  }
  add(currentNoteId, targetNoteId);

  const visited = new Set<string>();
  const queue = [targetNoteId];
  while (queue.length > 0) {
    const noteId = queue.shift()!;
    if (noteId === currentNoteId) return true;
    if (visited.has(noteId)) continue;
    visited.add(noteId);
    for (const next of adjacency.get(noteId) ?? []) {
      if (!visited.has(next)) queue.push(next);
    }
  }
  return false;
}

// ── 読み書き ──

export async function readProcessIndex(
  provider: StorageProvider = getActiveProvider(),
): Promise<ProcessIndex | null> {
  // 控えは型どおりに整えて渡す（型の合わない欄が画面を落とさないように）
  return shapeProcessIndex(await readAppDataFile<unknown>(APP_DATA_KEY, DRIVE_FILE_NAME, provider));
}

let processIndexSaveChain: Promise<void> = Promise.resolve();

export function saveProcessIndex(
  index: ProcessIndex,
  shouldSave: () => boolean = () => true,
  provider: StorageProvider = getActiveProvider(),
): Promise<void> {
  const operation = processIndexSaveChain.then(async () => {
    if (!shouldSave()) return;
    await writeAppDataFile(APP_DATA_KEY, DRIVE_FILE_NAME, index, provider);
  });
  // 個々の呼び出しには operation の失敗を返しつつ、内部キューは失敗後も継続する。
  processIndexSaveChain = operation.then(
    () => undefined,
    () => undefined,
  );
  return operation;
}

// ── 鮮度判定と再投影 ──

/** ミリ秒の丸め差でループしないための許容幅（note-index と同じ） */
const MTIME_TOLERANCE_MS = 1000;

function isStale(entry: ProcessIndexEntry | undefined, file: GraphiumFile): boolean {
  if (!entry) return true;
  return (
    new Date(file.modifiedTime).getTime() >
    new Date(entry.fileModifiedAt ?? entry.sourceModifiedAt).getTime() + MTIME_TOLERANCE_MS
  );
}

/**
 * 投影が要るノートを洗い出す。UI 側はこの結果を見て、
 * 一覧を開いたときやアイドル時に少しずつ投影する（起動時に同期実行しない）。
 */
export function findStaleProcessFiles(
  index: ProcessIndex | null,
  files: GraphiumFile[],
): GraphiumFile[] {
  if (!index || index.version !== PROCESS_INDEX_VERSION) return [...files];
  const byId = new Map(index.processes.map((p) => [p.noteId, p]));
  return files.filter((f) => isStale(byId.get(f.id), f));
}

/**
 * インデックスを files に合わせて作り直す。
 *
 * - version 不一致 → 全件再投影（forkedFrom は引き継ぐ）
 * - 更新されたノート → そのノートだけ再投影
 * - 消えたノート → エントリ除去
 *
 * doc の読み込みは呼び出し側の docCache に委ねる（note-index の ensureIndex と同じ）。
 * 保存は fire-and-forget にせず await する — 投影は重いので取りこぼしたくない。
 */
export async function ensureProcessIndex(
  files: GraphiumFile[],
  docCache: Map<string, GraphiumDocument>,
  loadDoc: (fileId: string) => Promise<GraphiumDocument>,
  prefetched?: ProcessIndex | null,
  isCurrent: () => boolean = () => true,
  provider: StorageProvider = getActiveProvider(),
): Promise<ProcessIndex> {
  const empty = (): ProcessIndex => ({
    version: PROCESS_INDEX_VERSION,
    updatedAt: new Date().toISOString(),
    processes: [],
  });
  if (!isCurrent()) return prefetched ?? empty();
  const existing = prefetched !== undefined ? prefetched : await readProcessIndex(provider);
  if (!isCurrent()) return existing ?? empty();
  const versionMatches = existing?.version === PROCESS_INDEX_VERSION;
  const prior = new Map((existing?.processes ?? []).map((p) => [p.noteId, p]));

  const targets = versionMatches ? findStaleProcessFiles(existing!, files) : [...files];
  if (targets.length === 0 && versionMatches) {
    // 消えたノートの掃除だけ済ませる
    const fileIds = new Set(files.map((f) => f.id));
    const kept = existing!.processes.filter((p) => fileIds.has(p.noteId));
    if (kept.length === existing!.processes.length) return existing!;
    const pruned = { ...existing!, updatedAt: new Date().toISOString(), processes: kept };
    await saveProcessIndex(pruned, isCurrent, provider);
    return pruned;
  }

  await Promise.allSettled(
    targets
      .filter((f) => !docCache.has(f.id))
      .map(async (f) => {
        const doc = await loadDoc(f.id);
        if (isCurrent()) docCache.set(f.id, doc);
      }),
  );
  if (!isCurrent()) return existing ?? empty();

  const processes: ProcessIndexEntry[] = [];
  for (const file of files) {
    const needsRebuild = !versionMatches || targets.some((t) => t.id === file.id);
    if (!needsRebuild) {
      const kept = prior.get(file.id);
      if (kept) processes.push(kept);
      continue;
    }
    const doc = docCache.get(file.id);
    if (!doc) {
      // 読めなかったノートは古いエントリを残す（消すと一覧から突然消えて見える）
      const kept = prior.get(file.id);
      if (kept) processes.push(kept);
      continue;
    }
    // Wiki は人が書いた手順ではないので対象外
    if (doc.source === "ai") continue;
    const entry = buildProcessEntry(file.id, doc, file, prior.get(file.id));
    if (entry) processes.push(entry);
  }

  const index: ProcessIndex = {
    version: PROCESS_INDEX_VERSION,
    updatedAt: new Date().toISOString(),
    processes,
  };
  await saveProcessIndex(index, isCurrent, provider);
  return index;
}

// ── パラメータ辞書（step 再利用の候補） ──

/** パラメータ key がどこに書かれていたか。同じ「温度」でも装置の設定か素材の条件かで意味が違う */
export type ParamOrigin = "step" | "material" | "tool" | "output";

export type ParamKeyStat = {
  key: string;
  /** この key を使っているノート数 */
  noteCount: number;
  /** 直近に使われた値の例（そのまま入れるためではなく、何の欄か思い出すため） */
  sampleValue?: string;
  /** 代表的な書かれ方（最も多い由来）。同じ key が複数の由来に跨ることもある */
  origin?: ParamOrigin;
};

/**
 * step 名で横断検索し、その手順で使われたパラメータの key を件数順に返す。
 *
 * 集める先が 2 つあることに注意する。実データでは手順の条件が step 直結の
 * パラメータではなく、**その手順に入る素材や使う装置の属性**として書かれている
 * ことのほうが多い（「圧力: 100 MPa」が焼結装置ではなく投入する粉末に付く、など）。
 * step.params だけを見ると、実際に使われているノートで候補が 1 つも出ない。
 *
 *   - step 直結のパラメータ（`@activity` 束縛の attribute span）
 *   - その step が used / generates する Entity の属性
 *
 * 表記ゆれ（「温度」「焼成温度」「Temperature」）は正規化しない。意味の違うものを
 * まとめるほうが害が大きいので、全部出して件数順に並べ、選ぶのはユーザーに委ねる。
 * 集計結果はインデックスに保存しない（非正規化を増やすと鮮度のズレ先が増える）。
 */
export function collectParamKeysForStep(
  index: ProcessIndex | null,
  stepName: string,
  splitLabel: (label: string) => { key: string | null; value: string },
): ParamKeyStat[] {
  const target = stepName.trim();
  if (!index || !target) return [];
  const stats = new Map<
    string,
    { notes: Set<string>; sample?: string; origins: Map<ParamOrigin, number> }
  >();

  const record = (label: string, noteId: string, origin: ParamOrigin) => {
    const { key, value } = splitLabel(label);
    if (!key) return;
    const stat = stats.get(key) ?? {
      notes: new Set<string>(),
      sample: undefined as string | undefined,
      origins: new Map<ParamOrigin, number>(),
    };
    stat.notes.add(noteId);
    if (!stat.sample && value) stat.sample = value;
    stat.origins.set(origin, (stat.origins.get(origin) ?? 0) + 1);
    stats.set(key, stat);
  };

  for (const process of index.processes) {
    const matchedStepIds = new Set(
      process.graph.steps.filter((s) => s.name.trim() === target).map((s) => s.id),
    );
    if (matchedStepIds.size === 0) continue;

    for (const step of process.graph.steps) {
      if (!matchedStepIds.has(step.id)) continue;
      // 段階（stage）を畳んだ手順は同じ key が複数回並ぶ（例: 段階ごとの温度）。
      // 同じ step 内では key ごとに 1 回だけ record する（段階数の多いノートが多重投票しない）
      const recordedKeys = new Set<string>();
      for (const param of step.params ?? []) {
        const { key } = splitLabel(param.label);
        if (!key || recordedKeys.has(key)) continue;
        recordedKeys.add(key);
        record(param.label, process.noteId, "step");
      }
    }

    // この手順に繋がる Entity の属性も、その手順で記録した項目として扱う
    const entityById = new Map(process.graph.entities.map((e) => [e.id, e]));
    const related = new Set<string>();
    for (const edge of process.graph.edges) {
      if (edge.kind === "used" && matchedStepIds.has(edge.target)) related.add(edge.source);
      else if (edge.kind === "generates" && matchedStepIds.has(edge.source)) related.add(edge.target);
    }
    for (const entityId of related) {
      const entity = entityById.get(entityId);
      if (!entity) continue;
      const origin: ParamOrigin =
        entity.kind === "tool" ? "tool" : entity.kind === "output" ? "output" : "material";
      for (const attr of entity.attrs ?? []) record(attr.label, process.noteId, origin);
    }
  }

  return [...stats.entries()]
    .map(([key, stat]) => {
      let origin: ParamOrigin | undefined;
      let best = 0;
      for (const [o, n] of stat.origins) {
        if (n > best) {
          best = n;
          origin = o;
        }
      }
      return {
        key,
        noteCount: stat.notes.size,
        ...(stat.sample ? { sampleValue: stat.sample } : {}),
        ...(origin ? { origin } : {}),
      };
    })
    .sort((a, b) => b.noteCount - a.noteCount || a.key.localeCompare(b.key));
}

/** 過去の手順から引き継げるものを、書かれていた場所ごとにまとめたもの */
export type StepInheritance = {
  /** step 直結のパラメータ（`@activity` 束縛の attribute span / パラメータ表の列） */
  stepParams: ParamKeyStat[];
  /** その手順が使った・生んだ Entity と、そこに付いていた属性 */
  entities: InheritableEntity[];
};

export type InheritableEntity = {
  label: string;
  kind: "material" | "tool" | "output";
  /** この Entity を書いたノート数 */
  noteCount: number;
  /** この Entity に付いていた属性の key */
  attrs: ParamKeyStat[];
};

/**
 * 同名の手順から引き継げるものを、書かれていた場所ごとに分けて返す。
 *
 * 場所を混ぜてはいけない。実データでは「圧力: 100 MPa」は手順にではなく
 * 投入する素材に付いている。まとめて手順のパラメータとして引き継ぐと、
 * 元のノートと書き方が変わってしまい、同じ実験の記録なのに構造が揃わなくなる。
 * 引き継ぎ先も、素材の属性は素材表の列、手順のパラメータは手順の表の列と分ける。
 *
 * 表記ゆれは正規化しない（[[collectParamKeysForStep]] と同じ理由）。
 */
export function collectStepInheritance(
  index: ProcessIndex | null,
  stepName: string,
  splitLabel: (label: string) => { key: string | null; value: string },
  options: {
    /**
     * 除外する step のブロック ID。いま書いている step 自身を指す。
     * 自分の記録が自分の候補に出ても選ぶ意味が無いうえ、引き継ぎで入った内容が
     * 次の投影で候補として戻り、同じものが増え続ける。
     */
    excludeStepId?: string;
  } = {},
): StepInheritance {
  const target = stepName.trim();
  const empty: StepInheritance = { stepParams: [], entities: [] };
  if (!index || !target) return empty;

  type Acc = { notes: Set<string>; sample?: string; origins: Map<ParamOrigin, number> };
  const stepAcc = new Map<string, Acc>();
  // Entity は「名前 + 種類」で同一視する。同じ名前でも素材と道具は別物
  const entityAcc = new Map<
    string,
    { label: string; kind: "material" | "tool" | "output"; notes: Set<string>; attrs: Map<string, Acc> }
  >();

  const record = (acc: Map<string, Acc>, label: string, noteId: string, origin: ParamOrigin) => {
    const { key, value } = splitLabel(label);
    if (!key) return;
    const stat = acc.get(key) ?? {
      notes: new Set<string>(),
      sample: undefined as string | undefined,
      origins: new Map<ParamOrigin, number>(),
    };
    stat.notes.add(noteId);
    if (!stat.sample && value) stat.sample = value;
    stat.origins.set(origin, (stat.origins.get(origin) ?? 0) + 1);
    acc.set(key, stat);
  };

  for (const process of index.processes) {
    const matched = new Set(
      process.graph.steps
        .filter((s) => s.name.trim() === target && s.id !== options.excludeStepId)
        .map((s) => s.id),
    );
    if (matched.size === 0) continue;

    for (const step of process.graph.steps) {
      if (!matched.has(step.id)) continue;
      // collectParamKeysForStep と同じ理由: 段階の畳み込みで同じ key が複数回
      // 並んでも、この step からは 1 回だけ record する
      const recordedKeys = new Set<string>();
      for (const param of step.params ?? []) {
        const { key } = splitLabel(param.label);
        if (!key || recordedKeys.has(key)) continue;
        recordedKeys.add(key);
        record(stepAcc, param.label, process.noteId, "step");
      }
    }

    const entityById = new Map(process.graph.entities.map((e) => [e.id, e]));
    const related = new Set<string>();
    for (const edge of process.graph.edges) {
      if (edge.kind === "used" && matched.has(edge.target)) related.add(edge.source);
      else if (edge.kind === "generates" && matched.has(edge.source)) related.add(edge.target);
    }
    for (const entityId of related) {
      const entity = entityById.get(entityId);
      if (!entity) continue;
      const label = entity.label.trim();
      if (!label) continue;
      const kind: "material" | "tool" | "output" =
        entity.kind === "tool" ? "tool" : entity.kind === "output" ? "output" : "material";
      const acc =
        entityAcc.get(`${kind}:${label}`) ??
        { label, kind, notes: new Set<string>(), attrs: new Map<string, Acc>() };
      acc.notes.add(process.noteId);
      for (const attr of entity.attrs ?? []) record(acc.attrs, attr.label, process.noteId, kind);
      entityAcc.set(`${kind}:${label}`, acc);
    }
  }

  const toStats = (acc: Map<string, Acc>): ParamKeyStat[] =>
    [...acc.entries()]
      .map(([key, stat]) => {
        let origin: ParamOrigin | undefined;
        let best = 0;
        for (const [o, n] of stat.origins) {
          if (n > best) {
            best = n;
            origin = o;
          }
        }
        return {
          key,
          noteCount: stat.notes.size,
          ...(stat.sample ? { sampleValue: stat.sample } : {}),
          ...(origin ? { origin } : {}),
        };
      })
      .sort((a, b) => b.noteCount - a.noteCount || a.key.localeCompare(b.key));

  return {
    stepParams: toStats(stepAcc),
    entities: [...entityAcc.values()]
      .map((e) => ({
        label: e.label,
        kind: e.kind,
        noteCount: e.notes.size,
        attrs: toStats(e.attrs),
      }))
      // 引き継げるものが多い順。道具は設定が多く、素材は名前だけのことも多い
      .sort(
        (a, b) => b.attrs.length - a.attrs.length || b.noteCount - a.noteCount ||
          a.label.localeCompare(b.label),
      ),
  };
}

export type StepNameStat = {
  name: string;
  /** この名前の手順を書いたノート数 */
  noteCount: number;
  /** 引き継げるパラメータ key の数。0 なら名前だけ選べる */
  paramCount: number;
};

/**
 * 過去に書いた手順の名前を、引き継げるパラメータの数とともに返す。
 *
 * パラメータの無い手順も落とさない。名前だけでも選べることに意味がある —
 * 「SPS」と打つ前に「放電プラズマ焼結」が目に入れば表記ゆれが起きない。
 * 並びはパラメータを持つものが先、次に記録の多い順。
 */
export function collectStepNames(
  index: ProcessIndex | null,
  splitLabel?: (label: string) => { key: string | null; value: string },
): StepNameStat[] {
  if (!index) return [];
  const byName = new Map<string, Set<string>>();
  // 題を付けていない手順は投影の時点で「(無題)」という名前になる。
  // 引き継ぎ先の名前としては意味を持たないので候補から外す
  const untitled = t("nav.untitled").trim();
  for (const process of index.processes) {
    for (const step of process.graph.steps) {
      const name = step.name.trim();
      if (!name || name === untitled) continue;
      if (!byName.has(name)) byName.set(name, new Set());
      byName.get(name)!.add(process.noteId);
    }
  }
  return [...byName.entries()]
    .map(([name, notes]) => ({
      name,
      noteCount: notes.size,
      paramCount: splitLabel ? collectParamKeysForStep(index, name, splitLabel).length : 0,
    }))
    .sort(
      (a, b) =>
        b.paramCount - a.paramCount || b.noteCount - a.noteCount || a.name.localeCompare(b.name),
    );
}
