// 個人テンプレートの保存（StorageProvider の appData）。
//
// 設計判断:
// - 公式（TemplateDef）・チーム共有（共有ライブラリ）とは別に、「自分だけの雛形」を持つ。
//   保存先は今使っている保存先の appData なので、共有フォルダ設定が無くても使える。
// - 1 テンプレート = 1 キー（`user-template-<id>`）。一覧は listAppDataKeys で引く。
//   なぜ 1 本の配列にしないか: 2 つの端末・タブが同時に保存したとき、配列だと片方が消える。
// - 本文は PageTemplate をそのまま持つ。メディアは auto-blob せず URL のまま
//   （同じ保存先の中なので、チーム共有のように外へ持ち出す必要がない）。
// - 一覧の変化は小さな購読ストアで通知する。ピッカーを開き直さなくても、
//   保存・改名・削除の直後に表へ反映されるようにするため。

import type { BlockLink } from "../block-link/link-types";
import { clearReceivedRowColors } from "../derivation/received-row-color";
import { useCallback, useSyncExternalStore } from "react";
import type { GraphiumPage } from "../../lib/document-types";
import type { StorageProvider } from "../../lib/storage/types";
import { getActiveProvider } from "../../lib/storage/registry";
import type { StepAttributes } from "../context-label/label-attributes";
import { extractMediaFromBlocks } from "../asset-browser/media-index";
import { createTemplate } from "./save";
import type { PageTemplate } from "./types";
import { templateVersionFor, type TemplateVersion } from "./template-version";

export const USER_TEMPLATE_KEY_PREFIX = "user-template-";

/**
 * 記録の版（template-version.ts）。ふつうは 1、新しい形を含むときだけ 2。
 * 古い版（v0.217.1 まで）は版 1 の記録しか読まない。読めない記録は一覧に出ず、
 * 改名・上書きも書く前の読み直しで止まる。版 1 のままだと、古い版の編集画面で開いて
 * 保存したときに、その版が知らない形が黙って消える
 */
export type UserTemplateRecordVersion = TemplateVersion;

/** この本文を書くのに要る記録の版（新しい形を含めば 2・それ以外は 1） */
export const userTemplateRecordVersionFor = templateVersionFor;

/**
 * 本文を作り直さずに書き戻すとき（改名・連動属性・戻す）の版。読んだ版より下げない。
 * この版の表に無い形（後の版が足したもの）で 2 になった記録を、1 に戻さないため
 */
function keepRecordVersion(read: UserTemplateRecordVersion, template: Pick<PageTemplate, "blocks">): UserTemplateRecordVersion {
  return read === 2 ? 2 : userTemplateRecordVersionFor(template);
}

export type UserTemplateRecord = {
  version: UserTemplateRecordVersion;
  id: string;
  title: string;
  description?: string;
  createdAt: string;
  updatedAt: string;
  template: PageTemplate;
  /**
   * 「テンプレートとして保存」した元のノート。これから作る分だけ持つ（古い記録には無い）。
   * ファイルから読み込んだテンプレートは id を持たない（題名だけ。id は書き出した人の手元でしか通じない）
   */
  sourceNote?: SourceNoteRef;
};

/** 元のノート。id が無いものは題名だけを見せる */
export type SourceNoteRef = { id?: string; title: string };

/** ストアが使う appData の 4 メソッドだけを要求する（テストで偽物を渡しやすくする） */
export type UserTemplateProvider = Pick<
  StorageProvider,
  "readAppData" | "readAppDataStrict" | "writeAppData" | "listAppDataKeys" | "deleteAppData"
>;

/** appData の 4 メソッドがすべてそろっているか。欠けた保存先では機能ごと隠す */
export function isUserTemplateSupported(
  provider: Partial<UserTemplateProvider> | null | undefined,
): provider is UserTemplateProvider {
  return (
    !!provider &&
    typeof provider.readAppData === "function" &&
    typeof provider.writeAppData === "function" &&
    typeof provider.listAppDataKeys === "function" &&
    typeof provider.deleteAppData === "function"
  );
}

// テストやストーリーが保存先を差し替えるための上書き
let providerOverride: UserTemplateProvider | null = null;

/** テスト・Storybook 用。null で既定（アクティブな保存先）に戻す */
export function __setUserTemplateProviderForTest(provider: UserTemplateProvider | null): void {
  providerOverride = provider;
  resetSnapshot();
}

/** 既定の保存先。未設定（起動直後など）は null として扱い、例外にしない */
export function getUserTemplateProvider(): UserTemplateProvider | null {
  if (providerOverride) return providerOverride;
  try {
    const p = getActiveProvider();
    return isUserTemplateSupported(p) ? p : null;
  } catch {
    return null;
  }
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** 壊れたレコード・形の違うレコードは null（一覧から静かに外す） */
function parseRecord(raw: unknown, key: string): UserTemplateRecord | null {
  // 知らない版（3 以上）は読まない（書き戻しで落とさないため）
  if (!isObject(raw) || (raw.version !== 1 && raw.version !== 2)) return null;
  if (typeof raw.id !== "string" || `${USER_TEMPLATE_KEY_PREFIX}${raw.id}` !== key) return null;
  if (typeof raw.title !== "string") return null;
  if (typeof raw.createdAt !== "string" || typeof raw.updatedAt !== "string") return null;
  const tpl = raw.template;
  if (!isObject(tpl) || !Array.isArray(tpl.blocks)) return null;
  return {
    version: raw.version,
    id: raw.id,
    title: raw.title,
    ...(typeof raw.description === "string" && raw.description ? { description: raw.description } : {}),
    createdAt: raw.createdAt,
    updatedAt: raw.updatedAt,
    template: tpl as unknown as PageTemplate,
    ...(isObject(raw.sourceNote) && typeof raw.sourceNote.title === "string"
      ? {
          sourceNote: {
            ...(typeof raw.sourceNote.id === "string" && raw.sourceNote.id ? { id: raw.sourceNote.id } : {}),
            title: raw.sourceNote.title,
          },
        }
      : {}),
  };
}

/** 保存済みの個人テンプレート（更新日時の新しい順）。壊れたレコードは飛ばす */
export async function listUserTemplates(
  provider: UserTemplateProvider,
): Promise<UserTemplateRecord[]> {
  const keys = await provider.listAppDataKeys!(USER_TEMPLATE_KEY_PREFIX);
  const records = await Promise.all(
    keys.map(async (key) => {
      try {
        return parseRecord(await provider.readAppData!(key), key);
      } catch {
        return null;
      }
    }),
  );
  return records
    .filter((r): r is UserTemplateRecord => r !== null)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

/** 1 件だけ読む（挿入時）。無い・壊れているときは null */
export async function getUserTemplate(
  id: string,
  provider: UserTemplateProvider | null = getUserTemplateProvider(),
): Promise<UserTemplateRecord | null> {
  if (!provider) return null;
  const key = `${USER_TEMPLATE_KEY_PREFIX}${id}`;
  try {
    return parseRecord(await provider.readAppData!(key), key);
  } catch {
    return null;
  }
}

export type SaveUserTemplateParams = {
  title: string;
  description?: string;
  page: GraphiumPage;
  /** 連動属性（blockId → StepAttributes）。ラベルストアにしか無いので呼び出し側が渡す */
  attributes?: [string, StepAttributes][];
  /** 保存元のノート（一覧で「元のノート」を辿るため） */
  sourceNote?: SourceNoteRef;
  provider?: UserTemplateProvider | null;
};

/**
 * ページの中身をテンプレート本文（PageTemplate）にする。新規保存と編集の上書きで共通。
 * 連動属性はラベル付きブロックにしか意味がないので、ラベルの無いブロックの分は落とす
 * （チーム共有と同じ絞り込み）
 */
function pageToTemplate(
  title: string,
  page: GraphiumPage,
  attributes: [string, StepAttributes][] = [],
): PageTemplate {
  const labels = Object.entries(page.labels ?? {});
  const labeledIds = new Set(labels.map(([blockId]) => blockId));
  return createTemplate({
    name: title,
    pageTitle: page.title,
    // テンプレートは受け取りの線を持たないので、線が付けた色も持たない
    blocks: clearReceivedRowColors(page.blocks, page.provLinks as BlockLink[] | undefined),
    labels,
    attributes: attributes.filter(([blockId]) => labeledIds.has(blockId)),
    tableMeta: page.tableMeta,
    mediaInlineLabels: page.mediaInlineLabels,
  });
}

/** ページを個人テンプレートとして保存する。毎回新しい id */
export async function saveUserTemplate(params: SaveUserTemplateParams): Promise<UserTemplateRecord> {
  const provider = params.provider ?? getUserTemplateProvider();
  if (!provider) throw new Error("This storage does not support personal templates.");
  const { page } = params;
  const title = params.title.trim() || page.title || "Untitled";
  const template = pageToTemplate(title, page, params.attributes);
  const now = new Date().toISOString();
  const id = crypto.randomUUID();
  const description = params.description?.trim();
  const record: UserTemplateRecord = {
    version: userTemplateRecordVersionFor(template),
    id,
    title,
    ...(description ? { description } : {}),
    createdAt: now,
    updatedAt: now,
    template,
    ...(params.sourceNote?.id || params.sourceNote?.title ? { sourceNote: params.sourceNote } : {}),
  };
  await provider.writeAppData!(`${USER_TEMPLATE_KEY_PREFIX}${id}`, record);
  await refreshUserTemplates(provider);
  return record;
}

/**
 * 出来上がった PageTemplate をそのまま個人テンプレートとして保存する（ファイルからの読み込み用）。
 * saveUserTemplate と違い、ページから組み立て直さない。毎回新しい id
 */
export async function saveImportedUserTemplate(params: {
  title: string;
  description?: string;
  template: PageTemplate;
  sourceNote?: SourceNoteRef;
  provider?: UserTemplateProvider | null;
}): Promise<UserTemplateRecord> {
  const provider = params.provider ?? getUserTemplateProvider();
  if (!provider) throw new Error("This storage does not support personal templates.");
  const now = new Date().toISOString();
  const id = crypto.randomUUID();
  const description = params.description?.trim();
  const record: UserTemplateRecord = {
    version: userTemplateRecordVersionFor(params.template),
    id,
    title: params.title.trim() || params.template.name || "Untitled",
    ...(description ? { description } : {}),
    createdAt: now,
    updatedAt: now,
    template: params.template,
    ...(params.sourceNote?.title ? { sourceNote: { title: params.sourceNote.title } } : {}),
  };
  await provider.writeAppData!(`${USER_TEMPLATE_KEY_PREFIX}${id}`, record);
  await refreshUserTemplates(provider);
  return record;
}

/** 題名を変える。空の題名は受け付けない。見つからなければ false */
export async function renameUserTemplate(
  id: string,
  title: string,
  provider: UserTemplateProvider | null = getUserTemplateProvider(),
): Promise<boolean> {
  const next = title.trim();
  if (!provider || !next) return false;
  const current = await getUserTemplate(id, provider);
  if (!current) return false;
  await provider.writeAppData!(`${USER_TEMPLATE_KEY_PREFIX}${id}`, {
    ...current,
    version: keepRecordVersion(current.version, current.template),
    title: next,
    updatedAt: new Date().toISOString(),
  } satisfies UserTemplateRecord);
  await refreshUserTemplates(provider);
  return true;
}

export type UpdateUserTemplateParams = {
  /** 新しい題名。空なら今の題名のまま */
  title: string;
  page: GraphiumPage;
  attributes?: [string, StepAttributes][];
  provider?: UserTemplateProvider | null;
};

/**
 * 編集画面で直した中身で、既存の個人テンプレートを上書きする。
 * id・作成日時・説明は元のレコードから引き継ぐ（編集画面はこれらを持たない）。
 * 見つからない（別の場所で削除された）ときは書かずに false。消えたテンプレートを
 * 編集の保存で生き返らせない
 */
export async function updateUserTemplate(
  id: string,
  params: UpdateUserTemplateParams,
): Promise<boolean> {
  const provider = params.provider ?? getUserTemplateProvider();
  if (!provider) return false;
  const current = await getUserTemplate(id, provider);
  if (!current) return false;
  const title = params.title.trim() || current.title;
  const template = pageToTemplate(title, params.page, params.attributes);
  // 本文を作り直すので、版も本文から決め直す（形を消せば 1 に戻る）
  await provider.writeAppData!(`${USER_TEMPLATE_KEY_PREFIX}${id}`, {
    ...current,
    version: userTemplateRecordVersionFor(template),
    title,
    updatedAt: new Date().toISOString(),
    template,
  } satisfies UserTemplateRecord);
  await refreshUserTemplates(provider);
  return true;
}

/**
 * 手順の連動属性だけを書き換える（編集画面の「完了」で呼ぶ）。
 * なぜ別に要るか: 連動属性の変更はエディタの自動保存の契機にならない（ノートでも
 * 保存しない実行時の状態）。属性だけ直して閉じたときに、その変更を落とさないため。
 * 今の本文でラベルの付いたブロックの分だけ残す。中身が同じなら書かない。見つからなければ false
 */
export async function updateUserTemplateAttributes(
  id: string,
  attributes: [string, StepAttributes][],
  provider: UserTemplateProvider | null = getUserTemplateProvider(),
): Promise<boolean> {
  if (!provider) return false;
  const current = await getUserTemplate(id, provider);
  if (!current) return false;
  const labeledIds = new Set((current.template.labels ?? []).map(([blockId]) => blockId));
  const next = attributes.filter(([blockId]) => labeledIds.has(blockId));
  if (JSON.stringify(next) === JSON.stringify(current.template.attributes ?? [])) return true;
  await provider.writeAppData!(`${USER_TEMPLATE_KEY_PREFIX}${id}`, {
    ...current,
    version: keepRecordVersion(current.version, current.template),
    updatedAt: new Date().toISOString(),
    template: { ...current.template, attributes: structuredClone(next) },
  } satisfies UserTemplateRecord);
  await refreshUserTemplates(provider);
  return true;
}

/**
 * 編集を始める前のレコードに戻す（編集画面の「編集前に戻す」）。
 * 中身と題名を開いた時点のものにし、更新日時だけ今にする（一覧の並びは「最後に触った順」）。
 * 見つからなければ false
 */
export async function revertUserTemplate(
  original: UserTemplateRecord,
  provider: UserTemplateProvider | null = getUserTemplateProvider(),
): Promise<boolean> {
  if (!provider) return false;
  const current = await getUserTemplate(original.id, provider);
  if (!current) return false;
  await provider.writeAppData!(`${USER_TEMPLATE_KEY_PREFIX}${original.id}`, {
    ...current,
    version: keepRecordVersion(original.version, original.template),
    title: original.title,
    template: original.template,
    updatedAt: new Date().toISOString(),
  } satisfies UserTemplateRecord);
  await refreshUserTemplates(provider);
  return true;
}

/**
 * 素材（の URL）を本文に持つ個人テンプレートを調べ、使われている URL を返す。素材の削除用。
 * 一覧（listUserTemplates）と違い、読めないテンプレートがあれば例外にする
 * （飛ばすと「使われていない」になり、確かめずに素材を消す）。
 */
export async function findAssetUrlsInUserTemplates(
  urls: string[],
  provider: UserTemplateProvider | null = getUserTemplateProvider(),
): Promise<Map<string, number>> {
  const counts = new Map<string, number>();
  const wanted = urls.filter(Boolean);
  if (!provider || wanted.length === 0) return counts;
  const keys = await provider.listAppDataKeys!(USER_TEMPLATE_KEY_PREFIX);
  const records = await Promise.all(
    keys.map(async (key) =>
      parseRecord(
        provider.readAppDataStrict ? await provider.readAppDataStrict(key) : await provider.readAppData!(key),
        key,
      ),
    ),
  );
  for (const record of records) {
    if (!record) continue;
    const used = extractMediaFromBlocks(record.template.blocks ?? []);
    for (const url of wanted) {
      if (used.has(url)) counts.set(url, (counts.get(url) ?? 0) + 1);
    }
  }
  return counts;
}

/**
 * 素材（の URL）を本文に持つ個人テンプレートの数。素材の削除ダイアログ用。
 * なぜ要るか: 個人テンプレートは素材の URL をそのまま持つが、usedIn の走査は
 * ノートしか見ないので、素材を消すと差し込んだときに参照切れになる。
 * 照合は usedIn・版スナップショットと同じ extractMediaFromBlocks（props.url とインラインリンク）。
 */
export async function countUserTemplatesReferencingAsset(
  asset: { url: string },
  provider: UserTemplateProvider | null = getUserTemplateProvider(),
): Promise<number> {
  return (await findAssetUrlsInUserTemplates([asset.url], provider)).get(asset.url) ?? 0;
}

export async function deleteUserTemplate(
  id: string,
  provider: UserTemplateProvider | null = getUserTemplateProvider(),
): Promise<void> {
  if (!provider) return;
  await provider.deleteAppData!(`${USER_TEMPLATE_KEY_PREFIX}${id}`);
  await refreshUserTemplates(provider);
}

// ── 購読ストア ──

type Snapshot = { items: UserTemplateRecord[]; loading: boolean };

const EMPTY: Snapshot = { items: [], loading: false };
let snapshot: Snapshot = EMPTY;
const listeners = new Set<() => void>();
// 読み出しの世代。古い読みが新しい結果を上書きしないようにする
let generation = 0;

function emit(next: Snapshot): void {
  snapshot = next;
  listeners.forEach((l) => l());
}

function resetSnapshot(): void {
  generation++;
  emit(EMPTY);
}

/** 一覧を読み直す。保存先が非対応なら空にする */
export async function refreshUserTemplates(
  provider: UserTemplateProvider | null = getUserTemplateProvider(),
): Promise<void> {
  const mine = ++generation;
  if (!provider) {
    emit(EMPTY);
    return;
  }
  emit({ items: snapshot.items, loading: true });
  try {
    const items = await listUserTemplates(provider);
    if (mine === generation) emit({ items, loading: false });
  } catch {
    // 一覧が読めないときは空として扱う（ピッカーを壊さない）
    if (mine === generation) emit({ items: [], loading: false });
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getUserTemplatesSnapshot(): Snapshot {
  return snapshot;
}

/** 個人テンプレート一覧。読み込みは refresh を呼んだとき（ピッカーを開いたとき）に走る */
export function useUserTemplates(): Snapshot & { refresh: () => Promise<void> } {
  const snap = useSyncExternalStore(subscribe, getUserTemplatesSnapshot, getUserTemplatesSnapshot);
  const refresh = useCallback(() => refreshUserTemplates(), []);
  return { items: snap.items, loading: snap.loading, refresh };
}
