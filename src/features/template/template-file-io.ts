// テンプレートのファイル書き出し・読み込みの、実行環境につなぐ部分。
// 形式そのものの読み書きは template-file.ts（純関数）。ここは素材のバイト列の取得、
// ダウンロード、手元への保存といった副作用を受け持つ。

import { getActiveProvider } from "../../lib/storage/registry";
import { base64ToBytes } from "../../lib/base64";
import { downloadBlob } from "../../lib/download-file";
import { isTauri } from "../../lib/platform";
import { getBlobRoot, LocalFolderBlobProvider, type BlobRef, type SharedEntry } from "../../lib/storage/shared";
import { getSharedEntryRoot, readSharedEntryBody } from "../sharing/shared-library-store";
import { t as tStatic } from "../../i18n";
import { confirmAction } from "../../ui/confirm-dialog";
import { buildDocumentFromTemplateDef } from "./from-page-template";
import { createTemplate, deserializeTemplate } from "./save";
import type { TemplateDef } from "./templates";
import {
  TEMPLATE_FILE_MAX_MEDIA_BYTES,
  buildTemplateFile,
  parseTemplateFile,
  prepareTemplateImport,
  serializeTemplateFile,
  templateFileName,
} from "./template-file";
import type { PageTemplate } from "./types";
import {
  listUserTemplates,
  getUserTemplateProvider,
  saveImportedUserTemplate,
  type UserTemplateRecord,
} from "./user-template-store";

export type ExportSource =
  | { kind: "official"; def: TemplateDef }
  | { kind: "user"; record: UserTemplateRecord }
  | { kind: "shared"; entry: SharedEntry };

export type ExportOutcome =
  | { status: "saved"; missing: number }
  | { status: "cancelled" }
  | { status: "tooLarge"; totalMb: number; limitMb: number }
  | { status: "failed"; error: string };

const toMb = (bytes: number) => Math.round((bytes / 1024 / 1024) * 10) / 10;

/**
 * 手元の素材のバイト列。デスクトップは Rust 経由。ブラウザ版は保存先の readMediaBytes を使い、
 * 無いときだけ URL の fetch に倒す（local-media:// などのカスタムスキームは fetch で読めない）
 */
async function fetchLocalBytes(ref: { url: string; fileId: string }): Promise<Uint8Array> {
  if (isTauri()) {
    const { invoke } = await import("@tauri-apps/api/core");
    return base64ToBytes(await invoke<string>("read_media_file", { fileId: ref.fileId }));
  }
  const provider = getActiveProvider();
  if (provider.readMediaBytes) {
    const bytes = await provider.readMediaBytes(ref.fileId);
    if (bytes) return bytes;
  }
  const res = await fetch(ref.url);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return new Uint8Array(await res.arrayBuffer());
}

/** [blockId, 値] の組だけを残す（共有の中身は他人が書けるので、形を信用しない） */
function pairsOnly<T>(v: unknown): [string, T][] {
  if (!Array.isArray(v)) return [];
  return v.filter(
    (p): p is [string, T] => Array.isArray(p) && p.length === 2 && typeof p[0] === "string" && p[1] != null,
  );
}

/**
 * 共有テンプレートの形を確かめる。本文（blocks）が配列でなければ読めないものとして投げ、
 * ラベル・連動属性は形の合う組だけ残す。閲覧画面はこれをそのままエディタへ渡すので、
 * 形の崩れた中身で画面全体が落ちないようにする
 */
export function normalizeSharedTemplate(template: PageTemplate): PageTemplate {
  if (!template || typeof template !== "object" || !Array.isArray(template.blocks)) {
    throw new Error("Not a valid template");
  }
  const labels = pairsOnly<unknown>(template.labels).filter(
    (p): p is [string, string] => typeof p[1] === "string",
  );
  const attributes = pairsOnly<PageTemplate["attributes"][number][1]>(template.attributes).filter(
    ([, a]) => typeof a === "object" && !Array.isArray(a),
  );
  const isRecord = (v: unknown) => !!v && typeof v === "object" && !Array.isArray(v);
  return {
    ...template,
    name: typeof template.name === "string" ? template.name : "",
    pageTitle: typeof template.pageTitle === "string" ? template.pageTitle : "",
    labels,
    attributes,
    tableMeta: isRecord(template.tableMeta) ? template.tableMeta : undefined,
    mediaInlineLabels: isRecord(template.mediaInlineLabels) ? template.mediaInlineLabels : undefined,
  };
}

/** 書き出し・複製・閲覧で共通の「テンプレートの中身」 */
export type ResolvedTemplateSource = {
  title: string;
  description?: string;
  template: PageTemplate;
  /** 共有テンプレートの素材（shared-blob:）のバイト列。共有以外は無い */
  fetchBlobBytes?: (hash: string) => Promise<{ bytes: Uint8Array; filename?: string; mime?: string } | null>;
};

/**
 * 公式・自分・共有のテンプレートを、同じ形（PageTemplate と題・説明）にそろえる。
 * 共有の中身が共有された記録と合わないときは、渡してよいかを聞き、断られたら null。
 */
export async function resolveTemplateSource(src: ExportSource): Promise<ResolvedTemplateSource | null> {
  if (src.kind === "official") {
    const title = tStatic(src.def.titleKey);
    const description = tStatic(src.def.descKey);
    const doc = buildDocumentFromTemplateDef(src.def, {
      title,
      templateFrom: { officialTemplateId: src.def.id, title, usedAt: new Date().toISOString() },
    });
    const page = doc.pages[0];
    const template = createTemplate({
      name: title,
      pageTitle: page.title,
      blocks: page.blocks,
      labels: Object.entries(page.labels ?? {}),
      attributes: [],
      tableMeta: page.tableMeta,
    });
    return { title, description, template };
  }
  if (src.kind === "user") {
    return { title: src.record.title, description: src.record.description, template: src.record.template };
  }
  const extra = (src.entry.extra ?? {}) as Record<string, unknown>;
  const { body, verified } = await readSharedEntryBody(src.entry);
  // 共有された記録と中身が合わない。ノートを作るときと同じ文言で、渡してよいか聞く
  if (!verified && !(await confirmAction(tStatic("library.templateHashMismatchConfirm")))) {
    return null;
  }
  const template = normalizeSharedTemplate(deserializeTemplate(new TextDecoder().decode(body)));
  const title = typeof extra.title === "string" && extra.title ? extra.title : template.name;
  const description = typeof extra.description === "string" ? extra.description : undefined;
  let fetchBlobBytes: ResolvedTemplateSource["fetchBlobBytes"];
  const blobs = Array.isArray(extra.blobs) ? (extra.blobs as (BlobRef & { mime?: string })[]) : [];
  const blobRoot = getBlobRoot(getSharedEntryRoot(src.entry.id));
  if (blobRoot && blobs.length > 0) {
    const provider = new LocalFolderBlobProvider(blobRoot);
    fetchBlobBytes = async (hash) => {
      const ref = blobs.find((b) => b.hash === hash);
      return ref ? { bytes: await provider.get(ref), filename: ref.filename, mime: ref.mime } : null;
    };
  }
  return { title, description, template, fetchBlobBytes };
}

/** 素材を同梱したテンプレートのファイル形にする（書き出しと複製で共通） */
function buildFileFrom(resolved: ResolvedTemplateSource) {
  return buildTemplateFile({
    title: resolved.title,
    description: resolved.description,
    template: resolved.template,
    extractFileId: (url) => getActiveProvider().extractFileId(url),
    fetchLocalBytes,
    fetchBlobBytes: resolved.fetchBlobBytes,
  });
}

/** テンプレートをファイルに書き出す（公式・自分・共有のどれでも） */
export async function exportTemplateToFile(src: ExportSource): Promise<ExportOutcome> {
  try {
    const resolved = await resolveTemplateSource(src);
    if (!resolved) return { status: "cancelled" };
    const built = await buildFileFrom(resolved);
    if (!built.ok) {
      return { status: "tooLarge", totalMb: toMb(built.totalBytes), limitMb: toMb(built.limitBytes) };
    }
    const blob = new Blob([serializeTemplateFile(built.file)], { type: "application/json;charset=utf-8" });
    const saved = await downloadBlob(blob, templateFileName(resolved.title));
    return saved ? { status: "saved", missing: built.missing } : { status: "cancelled" };
  } catch (e) {
    return { status: "failed", error: e instanceof Error ? e.message : String(e) };
  }
}

export type DuplicateOutcome =
  | { status: "duplicated"; record: UserTemplateRecord; missing: number }
  | { status: "cancelled" }
  | { status: "unsupported" }
  | { status: "tooLarge"; totalMb: number; limitMb: number }
  | { status: "failed"; error: string };

/**
 * 公式・共有のテンプレートを「自分のテンプレート」に複製する（直して使うため）。
 * 書き出し → 読み込みと同じ道を通す。共有の素材は手元の素材として登録し直し、
 * 題名は自分のテンプレートと重ならないようにする（ファイルの読み込みと同じ規則）。
 */
export async function duplicateTemplateToUser(
  src: ExportSource,
  deps: { uploadMedia: (file: File) => Promise<string> },
): Promise<DuplicateOutcome> {
  try {
    const provider = getUserTemplateProvider();
    if (!provider) return { status: "unsupported" };
    const resolved = await resolveTemplateSource(src);
    if (!resolved) return { status: "cancelled" };
    const built = await buildFileFrom(resolved);
    if (!built.ok) {
      return { status: "tooLarge", totalMb: toMb(built.totalBytes), limitMb: toMb(built.limitBytes) };
    }
    const existing = (await listUserTemplates(provider)).map((r) => r.title);
    const prepared = await prepareTemplateImport(built.file, {
      uploadMedia: async (f) => ({ url: await deps.uploadMedia(f) }),
      existingTitles: existing,
    });
    if (!prepared.ok) return { status: "failed", error: prepared.detail };
    const record = await saveImportedUserTemplate({
      title: prepared.title,
      description: prepared.description,
      template: prepared.template,
      provider,
    });
    return { status: "duplicated", record, missing: built.missing + prepared.missing };
  } catch (e) {
    return { status: "failed", error: e instanceof Error ? e.message : String(e) };
  }
}

export type ImportOutcome =
  | { status: "imported"; record: UserTemplateRecord; missing: number }
  | {
      status: "rejected";
      /** i18n キー（templateList.import.error.*） */
      messageKey: string;
      detail?: string;
    }
  | { status: "failed"; error: string };

/** 読み込むファイルの大きさの上限（同梱素材の上限 + base64 の増え分と本文の余裕） */
const MAX_FILE_BYTES = Math.ceil(TEMPLATE_FILE_MAX_MEDIA_BYTES * 1.4) + 2 * 1024 * 1024;

/** ファイルを検証して「自分のテンプレート」として保存する */
export async function importTemplateFromFile(
  file: File,
  deps: { uploadMedia: (file: File) => Promise<string> },
): Promise<ImportOutcome> {
  try {
    if (file.size > MAX_FILE_BYTES) {
      return { status: "rejected", messageKey: "templateList.import.error.tooLarge" };
    }
    const parsed = parseTemplateFile(await file.text());
    if (!parsed.ok) {
      return {
        status: "rejected",
        messageKey: `templateList.import.error.${parsed.reason}`,
        detail: parsed.detail,
      };
    }
    const provider = getUserTemplateProvider();
    if (!provider) return { status: "rejected", messageKey: "templateList.import.error.unsupported" };
    const existing = (await listUserTemplates(provider)).map((r) => r.title);
    const prepared = await prepareTemplateImport(parsed.file, {
      uploadMedia: async (f) => ({ url: await deps.uploadMedia(f) }),
      existingTitles: existing,
    });
    if (!prepared.ok) {
      return { status: "rejected", messageKey: "templateList.import.error.corrupt" };
    }
    const record = await saveImportedUserTemplate({
      title: prepared.title,
      description: prepared.description,
      template: prepared.template,
      provider,
    });
    return { status: "imported", record, missing: prepared.missing };
  } catch (e) {
    return { status: "failed", error: e instanceof Error ? e.message : String(e) };
  }
}
