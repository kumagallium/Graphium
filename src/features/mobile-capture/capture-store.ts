// 付箋キャプチャの軽量インデックス（.graphium-captures.json）
// メディアインデックスと同じパターンで、Google Drive / Local / Filesystem に対応

import { readAppDataFileStrict } from "../../lib/storage/app-data-file";
import { getActiveProvider } from "../../lib/storage/registry";
import { normalizeNoteContexts } from "../note-context/context-tags";
import { repairCaptureIndex } from "./capture-shape";
import type { MediaType } from "../asset-browser/media-index";

const DRIVE_API = "https://www.googleapis.com/drive/v3";
const UPLOAD_API = "https://www.googleapis.com/upload/drive/v3";
const INDEX_FILE_NAME = ".graphium-captures.json";

// ── 型定義 ──

/** メモが挿入されたノートの情報 */
export type MemoUsage = {
  noteId: string;
  noteTitle: string;
  insertedAt: string;
};

/**
 * メモがナレッジ化されて生成されたノートの情報
 *
 * メモ一覧の「ナレッジ化」操作で新規ノートに変換された際、その生成先ノートを
 * 元メモに逆リンクとして記録する。これにより ①どのメモがナレッジ化済みか
 * （一覧のバッジ）②ナレッジ化してどのノートになったか（詳細から辿れる）を可能にする。
 * usedIn（本文への挿入）とは意味が異なるため別フィールドにする。
 */
export type MemoKnowledged = {
  noteId: string;
  noteTitle: string;
  knowledgedAt: string;
};

/** 編集履歴エントリ */
export type MemoEditRecord = {
  /** 編集日時 */
  editedAt: string;
  /** 編集前のテキスト */
  previousText: string;
};

/**
 * メモの出典素材（PR3-a で追加）
 *
 * Quote→Memo 経由で作られたメモが「どの素材のどの位置から派生したか」を
 * 構造化して保持するためのフィールド。
 * - fileId: 素材の MediaIndexEntry.fileId
 * - type: PDF / image / url 等の媒体種別
 * - pageNumber: PDF のページ番号（あれば）
 * - quote: 選んだ文そのもの（あれば）。メモの本文は書き換えられるので、どの文から
 *   取ったかは本文と別に持つ。出典を開いたときにその文へ飛ぶのと、PROV 書き出しの
 *   TextQuoteSelector に使う
 *
 * optional なので未設定の旧メモも従来通り動く。後方互換のためフィルタは
 * sourceAsset 一致 OR テキスト一致 の OR で両対応する。
 */
export type MemoSourceAsset = {
  fileId: string;
  type: MediaType;
  pageNumber?: number;
  quote?: TextQuoteAnchor;
};

/**
 * 素材の中の 1 か所を文で指す（W3C Web Annotation の TextQuoteSelector と同じ考え方）。
 * - exact: 選んだ文。素材のテキストのまま（空白は 1 つに畳む。メモ本文のような整形はしない）
 * - prefix / suffix: 前後の数十文字。同じ文が何度も出てくるときに見分ける
 */
export type TextQuoteAnchor = {
  exact: string;
  prefix?: string;
  suffix?: string;
};

/**
 * メモの出典ノート
 *
 * ノート編集画面の右パネル「Memos」タブから作成されたメモが
 * 「どのノートを開いていた時に書かれたか」を保持する。
 * - fileId: ノートの fileId（GraphiumDocument.fileId 相当）
 * - title: 作成時点のノートタイトル（表示用スナップショット）
 *
 * `sourceAsset` と排他ではなく、両方のフィルタ経路を許す。素材経由 / ノート経由
 * のどちらでも CaptureIndex に流れ込み、メモ一覧では横断的に見える。
 *
 * ブロック紐付け（optional）:
 * - blockId: ブロックメニュー「メモ」から作成された場合の紐付け先ブロック。
 *   ノート単位（fileId のみ）より一段強いアンカー。ブロックが後から削除された
 *   場合はノート単位の出典として degrade する（フィルタは fileId のみで判定）。
 * - blockText: 作成時点のブロックテキスト抜粋（表示用スナップショット兼、
 *   ブロック消失時の復旧手がかり。InlineHighlight.text と同じ発想）。
 */
export type MemoSourceNote = {
  fileId: string;
  title?: string;
  blockId?: string;
  blockText?: string;
};

/**
 * メモの出典（つながり＝辺）
 *
 * 作業手順グラフ・工程グラフの「線」についてのメモ。付け先は描画の線の ID ではなく
 * 両端（渡す側 → 受け取る側）で指す — 線の ID は種類の切り替え・併合で変わるため。
 * - graph: "steps" = 作業手順グラフ（ノート内）/ "plan" = 工程グラフ（計画ノート。ノートをまたぐ）
 * - from / to: steps = 手順ブロックの blockId / plan = 工程ノートの noteId
 * - fromLabel / toLabel: 作成時点の名前（表示用スナップショット。端点の名前が変わっても読めるように）
 *
 * 辺のメモは同時に `sourceNote`（辺を含むノート）も持つ。ノートの「Memos」タブや
 * PROV 書き出しの既存の経路にそのまま乗るため。
 */
export type MemoSourceEdge = {
  graph: "steps" | "plan";
  from: string;
  to: string;
  fromLabel?: string;
  toLabel?: string;
};

/**
 * メモの作り方（PROV の wasGeneratedBy）。人が書いたメモには無い。
 * 付け先（sourceAsset / sourceNote / sourceEdge）とは別の軸 — 付け先は「何についてのメモか」、
 * これは「どうやって作られたか」。
 * - activity: "paper-read" = 紙の写真の書き込みを AI が読んで作った（紙の書き込みの小窓）
 * - sourceFileId: 読んだ写真（素材・画像）の fileId（PROV の used / wasDerivedFrom）。
 *   写真はメモの付け先ではないので sourceAsset には入れない
 * - model: 読んだ AI のモデル名（wasAssociatedWith）
 * - edited: 利用者が AI の読みを直してから保存した
 * 本文側の紙の記録（RevisionSummary.paperInputs の PaperInputRecord）と同じ項目名に揃える。
 */
export type MemoGeneratedBy = {
  activity: "paper-read";
  sourceFileId?: string;
  model?: string;
  edited?: true;
};

/** 付箋キャプチャ1件 */
export type CaptureEntry = {
  /** 一意 ID */
  id: string;
  /** テキスト内容 */
  text: string;
  /** 作成日時 */
  createdAt: string;
  /** 最終編集日時 */
  modifiedAt?: string;
  /** 作成者メールアドレス */
  createdBy?: string;
  /** 挿入されたノート一覧 */
  usedIn?: MemoUsage[];
  /** 編集履歴（変更前テキストを保持） */
  editHistory?: MemoEditRecord[];
  /** 出典素材（Quote→Memo で保存された場合のみ） */
  sourceAsset?: MemoSourceAsset;
  /** 出典ノート（ノート右パネルの Memos タブから作成された場合のみ） */
  sourceNote?: MemoSourceNote;
  /** 出典のつながり（作業手順・工程グラフの線に付けたメモ。sourceNote も併せて持つ） */
  sourceEdge?: MemoSourceEdge;
  /** 作り方（紙の写真から AI が読んだメモなど）。人が書いたメモには無い */
  generatedBy?: MemoGeneratedBy;
  /** ナレッジ化して生成されたノート（ナレッジ化済みの記録・逆リンク） */
  knowledgedInto?: MemoKnowledged[];
  /** アーカイブ日時（ISO 文字列）。存在すれば一覧から退避するが参照・履歴は保持 */
  archivedAt?: string;
  /** ゴミ箱送り日時（ISO 文字列）。存在すれば一覧・アーカイブから除外。完全削除は removeCapture */
  deletedAt?: string;
  /**
   * メモが入っているフォルダ。ノート・素材と同じ noteContexts の体系を共有する。
   * 素材と違って導出は無い — メモは特定のノートに属さないので、手で入れた分だけが値になる。
   */
  noteContexts?: string[];
};

/** キャプチャインデックス全体 */
export type CaptureIndex = {
  version: 1;
  updatedAt: string;
  captures: CaptureEntry[];
};

// ── 空インデックス ──

export function createEmptyCaptureIndex(): CaptureIndex {
  return {
    version: 1,
    updatedAt: new Date().toISOString(),
    captures: [],
  };
}

// ── Drive API（Google Drive プロバイダー用） ──

function authedFetch(url: string, options: RequestInit = {}): Promise<Response> {
  return getActiveProvider().authedFetch(url, options);
}

let cachedFolderId: string | null = null;
async function getFolderId(): Promise<string> {
  if (cachedFolderId) return cachedFolderId;
  // Graphium フォルダ（旧名 ProvNote からの互換性は google-drive.ts 側で処理済み）
  const query = `(name='Graphium' or name='ProvNote') and mimeType='application/vnd.google-apps.folder' and trashed=false`;
  const res = await authedFetch(
    `${DRIVE_API}/files?q=${encodeURIComponent(query)}&fields=files(id,name)&spaces=drive`
  );
  const data = await res.json();
  if (data.files?.[0]?.id) {
    cachedFolderId = data.files[0].id;
    return cachedFolderId!;
  }
  throw new Error("Graphium フォルダが見つかりません");
}

let cachedIndexFileId: string | null = null;

async function findIndexFileId(): Promise<string | null> {
  if (cachedIndexFileId) return cachedIndexFileId;
  const folderId = await getFolderId();
  const query = `name='${INDEX_FILE_NAME}' and '${folderId}' in parents and trashed=false`;
  const res = await authedFetch(
    `${DRIVE_API}/files?q=${encodeURIComponent(query)}&fields=files(id)&spaces=drive`
  );
  const data = await res.json();
  if (data.files?.[0]?.id) {
    cachedIndexFileId = data.files[0].id;
    return cachedIndexFileId;
  }
  return null;
}

// ── 読み書き ──

/** キャプチャインデックスを読み込み */
export async function readCaptureIndex(): Promise<CaptureIndex | null> {
  return repairCaptureIndex(await readStoredCaptures());
}

/** 保存されている中身をそのまま読む */
async function readStoredCaptures(): Promise<CaptureIndex | null> {
  const provider = getActiveProvider();
  if (provider.readAppData) {
    return (await provider.readAppData("captures")) as CaptureIndex | null;
  }
  // Google Drive
  const fileId = await findIndexFileId();
  if (!fileId) return null;
  const res = await authedFetch(`${DRIVE_API}/files/${fileId}?alt=media`);
  return res.json();
}

/** readCaptureIndex と同じだが、「無い」と「読めない」を分ける: 無ければ null、読めなければ例外 */
export async function readCaptureIndexChecked(): Promise<CaptureIndex | null> {
  const raw = await readAppDataFileStrict<unknown>("captures", INDEX_FILE_NAME);
  const index = repairCaptureIndex(raw);
  // オブジェクトでない中身は「無い」でなく「読めない」（上書きさせない）
  if (raw != null && !index) throw new Error("captures index is not an object");
  return index;
}

/**
 * 手元の索引が空のときに、そのまま書いてよいか。
 * 読み込みの失敗も「ファイルなし」と同じ null になる（provider.readAppData）ので、空のまま書くと
 * 読めなかっただけの索引を上書きしてしまう。保存先をもう一度見て、中身がある・ファイルはあるのに
 * 読めないときは false（確かめられないときは投げる）
 */
export async function isCaptureStoreEmpty(): Promise<boolean> {
  // 直す前の中身で数える（型の合わない索引を「空」と見て上書きしない）
  const stored = await readStoredCaptures();
  if (stored) return stored.captures.length === 0;
  const keys = await getActiveProvider().listAppDataKeys?.("captures");
  return !keys?.includes("captures");
}

/**
 * 書き込みの直列化（media-index の saveMediaIndex と同じ考え方）。
 * 保存は索引まるごとの上書きなので、続けて頼んだ 2 回の保存が並行に飛ぶと、
 * 先に頼んだ古い版が後から着いて新しい版を上書きすることがある（メモのフォルダを
 * 付けてすぐ外すと、外したはずのフォルダがディスクに残った）。前の書き込みを
 * 待ってから次を投げ、頼んだ順に書く。
 */
let writeChain: Promise<void> = Promise.resolve();

/** キャプチャインデックスを保存 */
export async function saveCaptureIndex(index: CaptureIndex): Promise<void> {
  index.updatedAt = new Date().toISOString();
  const run = writeChain.then(() => writeCaptureIndexNow(index));
  // 失敗しても鎖は切らない（次の保存が永久に待たされないように）
  writeChain = run.catch(() => {});
  return run;
}

async function writeCaptureIndexNow(index: CaptureIndex): Promise<void> {
  const provider = getActiveProvider();
  if (provider.writeAppData) {
    await provider.writeAppData("captures", index);
    return;
  }
  // Google Drive
  const fileId = await findIndexFileId();
  const body = JSON.stringify(index);

  if (fileId) {
    await authedFetch(`${UPLOAD_API}/files/${fileId}?uploadType=media`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body,
    });
  } else {
    const folderId = await getFolderId();
    const boundary = "graphium_captures_boundary";
    const metadata = JSON.stringify({ name: INDEX_FILE_NAME, parents: [folderId] });
    const multipart =
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${metadata}\r\n` +
      `--${boundary}\r\nContent-Type: application/json\r\n\r\n${body}\r\n` +
      `--${boundary}--`;

    const res = await authedFetch(`${UPLOAD_API}/files?uploadType=multipart&fields=id`, {
      method: "POST",
      headers: { "Content-Type": `multipart/related; boundary=${boundary}` },
      body: multipart,
    });
    const data = await res.json();
    cachedIndexFileId = data.id;
  }
}

// ── CRUD 操作 ──

/** 付箋を追加 */
export function addCapture(index: CaptureIndex, entry: CaptureEntry): CaptureIndex {
  return {
    ...index,
    updatedAt: new Date().toISOString(),
    captures: [entry, ...index.captures],
  };
}

/** 付箋を削除 */
export function removeCapture(index: CaptureIndex, captureId: string): CaptureIndex {
  return {
    ...index,
    updatedAt: new Date().toISOString(),
    captures: index.captures.filter((c) => c.id !== captureId),
  };
}

/** メモのテキストを編集 */
export function editCapture(index: CaptureIndex, captureId: string, newText: string): CaptureIndex {
  const now = new Date().toISOString();
  return {
    ...index,
    updatedAt: now,
    captures: index.captures.map((c) => {
      if (c.id !== captureId || c.text === newText) return c;
      const history = c.editHistory ?? [];
      return {
        ...c,
        text: newText,
        modifiedAt: now,
        editHistory: [...history, { editedAt: now, previousText: c.text }],
      };
    }),
  };
}

/**
 * メモのフォルダを差し替える。ノート側の updateNoteContexts / 素材側の
 * setMediaEntryContexts に相当する。
 */
export function setCaptureContexts(
  index: CaptureIndex,
  captureId: string,
  contexts: string[],
): CaptureIndex {
  // 空になったら欄ごと落とす — ノート・素材と共通の規約（normalizeNoteContexts が undefined を返す）
  const next = normalizeNoteContexts(contexts);
  const target = index.captures.find((c) => c.id === captureId);
  if (!target) return index;
  // 中身が同じなら updatedAt も動かさない（無駄な保存と再描画を避ける）
  const key = (v?: string[]) => (v ?? []).join("\u0000");
  if (key(target.noteContexts) === key(next)) return index;
  const now = new Date().toISOString();
  return {
    ...index,
    updatedAt: now,
    captures: index.captures.map((c) =>
      c.id === captureId ? { ...c, noteContexts: next, modifiedAt: now } : c,
    ),
  };
}

/** メモのフォルダを、いまの値から組み直す（付ける・外す）。空なら undefined を返してよい */
export type CaptureContextsEdit = (prev: readonly string[] | undefined) => string[] | undefined;

/**
 * 複数のメモのフォルダを、それぞれの**いまの値**から組み直す（素材の editMediaEntriesContexts と同じ形）。
 *
 * 画面に描いた時点の値を握ったまま「付けた結果」を渡すと、ピッカーで続けて付け外し
 * したときに直前の変更を古い値で上書きしてしまう。だから値ではなく編集（関数）を受け取り、
 * 最新のインデックスに当てる。変わった件数も返すので、変化なしなら保存を省ける。
 */
export function editCapturesContexts(
  index: CaptureIndex,
  captureIds: readonly string[],
  edit: CaptureContextsEdit,
): { index: CaptureIndex; changed: number } {
  const targets = new Set(captureIds);
  const key = (v?: readonly string[]) => (v ?? []).join("\u0000");
  const now = new Date().toISOString();
  let changed = 0;
  const captures = index.captures.map((c) => {
    if (!targets.has(c.id)) return c;
    const next = normalizeNoteContexts(edit(c.noteContexts));
    if (key(c.noteContexts) === key(next)) return c;
    changed++;
    return { ...c, noteContexts: next, modifiedAt: now };
  });
  if (changed === 0) return { index, changed };
  return { index: { ...index, updatedAt: now, captures }, changed };
}

/**
 * フォルダの名前を変える / 消すときに、そのフォルダを持つメモをまとめて直す。
 * `to` が null なら取り除く。親を動かしたときは子（"親/子"）も連れて動く —
 * ツリー上は親の下にぶら下がって見えているので、取り残すと別フォルダに割れる。
 *
 * 直した件数も返す。呼び出し側が「何も変わっていないなら保存しない」を判断できる。
 */
export function remapCaptureContexts(
  index: CaptureIndex,
  from: string,
  to: string | null,
): { index: CaptureIndex; changed: number } {
  const fromKey = from.trim().toLowerCase();
  if (!fromKey) return { index, changed: 0 };
  const matches = (c: string): boolean => {
    const k = c.trim().toLowerCase();
    return k === fromKey || k.startsWith(`${fromKey}/`);
  };
  const nextValue = to?.trim();
  let changed = 0;
  const captures = index.captures.map((c) => {
    const contexts = c.noteContexts ?? [];
    if (!contexts.some(matches)) return c;
    const remapped = contexts.flatMap((value) => {
      if (!matches(value)) return [value];
      if (!nextValue) return [];
      // "親" → "新しい親" のとき、"親/子" は "新しい親/子" になる
      return [nextValue + value.slice(from.trim().length)];
    });
    changed += 1;
    return { ...c, noteContexts: normalizeNoteContexts(remapped) };
  });
  if (changed === 0) return { index, changed: 0 };
  return { index: { ...index, updatedAt: new Date().toISOString(), captures }, changed };
}

/** メモの usedIn に挿入記録を追加 */
export function recordMemoUsage(
  index: CaptureIndex,
  captureId: string,
  noteId: string,
  noteTitle: string,
): CaptureIndex {
  return {
    ...index,
    updatedAt: new Date().toISOString(),
    captures: index.captures.map((c) => {
      if (c.id !== captureId) return c;
      const usedIn = c.usedIn ?? [];
      // 同じノートへの重複記録を防ぐ
      if (usedIn.some((u) => u.noteId === noteId)) return c;
      return {
        ...c,
        usedIn: [...usedIn, { noteId, noteTitle, insertedAt: new Date().toISOString() }],
      };
    }),
  };
}

// recordMemoKnowledged は Node（MCP）からも使えるよう memo-knowledged.ts に置いている
export { recordMemoKnowledged } from "./memo-knowledged";

/** メモをアーカイブ（archivedAt をセット。ゴミ箱送りとは区別し参照は保持） */
export function archiveCapture(index: CaptureIndex, captureId: string): CaptureIndex {
  const now = new Date().toISOString();
  return {
    ...index,
    updatedAt: now,
    captures: index.captures.map((c) => (c.id === captureId ? { ...c, archivedAt: now } : c)),
  };
}

/** メモをアーカイブから復元（archivedAt を解除して active に戻す） */
export function restoreCaptureFromArchive(index: CaptureIndex, captureId: string): CaptureIndex {
  return {
    ...index,
    updatedAt: new Date().toISOString(),
    captures: index.captures.map((c) => {
      if (c.id !== captureId) return c;
      const next = { ...c };
      delete next.archivedAt;
      return next;
    }),
  };
}

/** メモをゴミ箱に送る（deletedAt をセット。物理削除は removeCapture） */
export function trashCapture(index: CaptureIndex, captureId: string): CaptureIndex {
  const now = new Date().toISOString();
  return {
    ...index,
    updatedAt: now,
    captures: index.captures.map((c) => (c.id === captureId ? { ...c, deletedAt: now } : c)),
  };
}

/** メモをゴミ箱から復元（deletedAt を解除して active に戻す） */
export function restoreCaptureFromTrash(index: CaptureIndex, captureId: string): CaptureIndex {
  return {
    ...index,
    updatedAt: new Date().toISOString(),
    captures: index.captures.map((c) => {
      if (c.id !== captureId) return c;
      const next = { ...c };
      delete next.deletedAt;
      return next;
    }),
  };
}

/** アーカイブ済みメモをゴミ箱に送る（archivedAt を解除し deletedAt へ付け替え） */
export function sendCaptureArchiveToTrash(index: CaptureIndex, captureId: string): CaptureIndex {
  const now = new Date().toISOString();
  return {
    ...index,
    updatedAt: now,
    captures: index.captures.map((c) => {
      if (c.id !== captureId) return c;
      const next = { ...c };
      delete next.archivedAt;
      next.deletedAt = now;
      return next;
    }),
  };
}

/** アクティブなメモ（アーカイブ・ゴミ箱を除く） */
export function getActiveCaptures(index: CaptureIndex): CaptureEntry[] {
  return index.captures.filter((c) => !c.archivedAt && !c.deletedAt);
}

/** アーカイブ済みメモ（ゴミ箱を除く） */
export function getArchivedCaptures(index: CaptureIndex): CaptureEntry[] {
  return index.captures.filter((c) => c.archivedAt && !c.deletedAt);
}

/** ゴミ箱のメモ */
export function getTrashedCaptures(index: CaptureIndex): CaptureEntry[] {
  return index.captures.filter((c) => c.deletedAt);
}

/** ID 生成 */
export function generateCaptureId(): string {
  return `cap_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
}

/** キャッシュリセット（認証切り替え時） */
export function clearCaptureCache(): void {
  cachedFolderId = null;
  cachedIndexFileId = null;
}
