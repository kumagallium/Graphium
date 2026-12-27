// ──────────────────────────────────────────────
// 保存で「アプリが知らない欄」を消さないための部品（純関数）
//
// メインエディタの保存（note-app.tsx の captureDocument）は、ノートを画面の状態から
// 毎回組み立て直す。組み立てに書いていない欄は、保存のたびに消える。このアプリが知っている
// 欄はすべて組み立てに入っているので、いまのノートでは何も失わない。失うのは、この版より
// 新しい版のアプリや、ほかの道具が足した欄 — 古い版で開いて保存しただけで、黙って消える。
//
// ここでは、読み込んだノートが持っていた「知らない欄」を、組み立て直したノートへ写す。
//   - ノートの直下の、知らない欄
//   - 先頭ページの直下の、知らない欄
//   - 2 ページ目以降（エディタが読み書きするのは先頭ページだけ）。このときは先頭ページの ID も
//     読み込んだまま保つ（ほかのページが、先頭ページを ID で指していることがある）
//   - この版より新しい版の番号（`version`）。番号を自分の版に下げると、新しい版のアプリが
//     「古い形のノート」と取り違えて、移行をもう一度かける
// 知っている欄には触れない。値を省いて消す（undefined を書く）今の動きも、廃止した欄を
// 書かない今の動きも、そのまま保つ。
//
// 守れるのは、ノートとページの直下まで。ブロックの中（知らないブロックの種類や文字の書式）は
// エディタの部品が読み込むときに落とすので、ここでは守れない。
//
// 手元の外へ出す写し（共有コピー）には、逆に載せない（withoutUnknownFields）。知らない欄の
// 中身を共有先へ出してよいかを、この版のアプリは判断できないため。残すのは手元のファイルだけ。
//
// エディタのほかにも、既存のファイルを作り直して書く経路がある。同梱のスキルを既定の本文で
// 置き換える経路（features/skill/system-skill-replace.ts）は、同じ部品で知らない欄を残す。
// skillMeta は既定から作り直すので、その直下の知らない欄は carryUnknownSkillMetaFields で写す。
//
// 「この版に戻す」と保守の「取り消す」も、版（控え）から文書を組み直して書く。このとき今のファイルに
// だけある知らない欄と 2 ページ目以降は、overlayUnknownFields で版から組んだ文書へ上から重ねて残す
// （同じ名前の欄は今のファイルの値が勝つ。呼び出しは version-snapshots/snapshot-store.ts）。
// ──────────────────────────────────────────────

import { MAX_DOCUMENT_VERSION } from "./document-version";
import type { GraphiumDocument, GraphiumPage, SkillMeta, WikiMeta } from "./document-types";
import { ownGet, ownSet } from "./own-table";

/**
 * このアプリが知っている、ノートの直下の欄。
 * 型に欄を足したら、ここにも足す（足し忘れると型エラーになる）。ここに無い欄が「知らない欄」。
 *
 * ここに足した欄は、共有コピーにも載るようになる（共有コピーは「知っている欄から、決まった
 * ものを外す」方式 — features/sharing/shared-scope.ts の sharedScopeOf）。欄を足すときに、
 * 共有先へ出してよい中身かを決め、出さないならそこで外す。
 */
const KNOWN_DOCUMENT_KEYS: Record<keyof GraphiumDocument, true> = {
  version: true,
  title: true,
  pages: true,
  noteLinks: true,
  derivedFromNoteId: true,
  derivedFromBlockId: true,
  generatedBy: true,
  chats: true,
  documentProvenance: true,
  source: true,
  wikiMeta: true,
  sharedRef: true,
  forkedFrom: true,
  templateFrom: true,
  skillMeta: true,
  fullWidth: true,
  paperSize: true,
  sourceUrl: true,
  sourceFetchedAt: true,
  sourceTitle: true,
  sourceTextFileId: true,
  sourcePdfFileId: true,
  sourcePdfName: true,
  sourceDocumentFileId: true,
  sourceDocumentName: true,
  citedAssetFileIds: true,
  noteContexts: true,
  kind: true,
  partOfPlanNoteId: true,
  importSource: true,
  sourceDate: true,
  sourceDateKind: true,
  createdAt: true,
  modifiedAt: true,
};

/**
 * このアプリが知っている、ページの直下の欄（廃止して書かなくなった欄も含む。
 * 廃止した欄は「知っていて、意図して書かない」ので、写さない）。
 */
const KNOWN_PAGE_KEYS: Record<keyof GraphiumPage, true> = {
  id: true,
  title: true,
  blocks: true,
  labels: true,
  provLinks: true,
  knowledgeLinks: true,
  links: true,
  tableMeta: true,
  indexTables: true,
  logTables: true,
  highlights: true,
  mediaInlineLabels: true,
  blockAlignments: true,
  mediaOcr: true,
  memoQuotes: true,
  imageAnnotations: true,
  derivedFromPageId: true,
  derivedFromBlockId: true,
};

/**
 * このアプリが知っている、skillMeta の直下の欄。
 * 型に欄を足したら、ここにも足す（足し忘れると型エラーになる）。ここに無い欄が「知らない欄」。
 *
 * 同梱のスキルを既定の本文で置き換える経路のうち、既定に戻す・言語の切り替えは、skillMeta を
 * 既定から作り直す。ここに挙げた欄は既定の値になり（既定が持たない欄は無くなり）、挙げていない
 * 欄だけが、置き換える前のファイルから残る。欄を足すときに、置き換えで既定に戻す欄か、残す欄かを
 * 決め、残すなら features/skill/system-skill-replace.ts で引き継ぐ。
 */
const KNOWN_SKILL_META_KEYS: Record<keyof SkillMeta, true> = {
  description: true,
  availableForIngest: true,
  createdAt: true,
  systemSkillId: true,
  language: true,
  systemSkillVersion: true,
  defaultPromptHash: true,
  purposes: true,
};

/**
 * このアプリが知っている、wikiMeta の直下の欄。
 * 型に欄を足したら、ここにも足す（足し忘れると型エラーになる）。ここに無い欄が「知らない欄」。
 *
 * ナレッジの再生成（features/wiki/regenerate-document.ts）は、wikiMeta を作り直す。
 * 知っている欄の扱いは再生成の側が決め、ここに無い欄だけが、再生成の前のファイルから残る。
 */
const KNOWN_WIKI_META_KEYS: Record<keyof WikiMeta, true> = {
  kind: true,
  derivedFromNotes: true,
  derivedFromChats: true,
  generatedAt: true,
  generatedBy: true,
  lastIngestedAt: true,
  skillsUsed: true,
  editedSections: true,
  sectionEmbeddings: true,
  language: true,
  level: true,
  status: true,
  evidenceSpan: true,
  derivedFromClaims: true,
  topicIds: true,
  topicMarkdown: true,
  passageContexts: true,
  topicType: true,
  citedKnowledgeIds: true,
  confidence: true,
  claimRole: true,
  atomType: true,
  shape: true,
  shapeFamily: true,
  transfer: true,
  synthesisMode: true,
  hypothesisStatus: true,
  theme: true,
  epistemicStatus: true,
  procedureContext: true,
  rebuttalConditions: true,
  backing: true,
  modalQualifier: true,
  relatedAtoms: true,
  conflictsWith: true,
  reconciledWith: true,
  grounding: true,
  sourceCheck: true,
  statementForm: true,
  decisionFrame: true,
  ruleFrame: true,
  observationFrame: true,
  asterism: true,
};

const hasOwn = (obj: object, key: string): boolean => Object.prototype.hasOwnProperty.call(obj, key);

/** obj の直下の欄のうち、known に無いものの名前（`__proto__` という名前の欄も含む） */
function unknownKeys(obj: unknown, known: Record<string, true>): string[] {
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) return [];
  return Object.keys(obj).filter((key) => !hasOwn(known, key));
}

/** obj の直下の欄のうち、known に無いものだけを取り出す（無ければ空のオブジェクト） */
function pickUnknown(obj: unknown, known: Record<string, true>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of unknownKeys(obj, known)) {
    // 素のオブジェクトに書けない名前は写さない（table-meta の store と同じ扱い）
    if (key === "__proto__") continue;
    ownSet(out, key, ownGet((obj as Record<string, unknown>), key));
  }
  return out;
}

/** ノートの直下の「知らない欄」 */
export function unknownDocumentFields(doc: unknown): Record<string, unknown> {
  return pickUnknown(doc, KNOWN_DOCUMENT_KEYS);
}

/** ページの直下の「知らない欄」 */
export function unknownPageFields(page: unknown): Record<string, unknown> {
  return pickUnknown(page, KNOWN_PAGE_KEYS);
}

/** skillMeta の直下の「知らない欄」 */
export function unknownSkillMetaFields(meta: unknown): Record<string, unknown> {
  return pickUnknown(meta, KNOWN_SKILL_META_KEYS);
}

/**
 * 作り直した skillMeta（built）に、置き換える前の skillMeta（loaded）が持っていた「知らない欄」を
 * 写して返す。写すものが無ければ、built をそのまま返す（同じ参照）。
 * built が持っている欄は上書きしない（作り直した値が正）。
 */
export function carryUnknownSkillMetaFields(built: SkillMeta, loaded: SkillMeta | null | undefined): SkillMeta {
  const builtRecord = built as unknown as Record<string, unknown>;
  const extra: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(unknownSkillMetaFields(loaded))) {
    if (!hasOwn(builtRecord, key)) ownSet(extra, key, value);
  }
  return Object.keys(extra).length > 0 ? ({ ...built, ...extra } as SkillMeta) : built;
}

/** wikiMeta の直下の「知らない欄」 */
export function unknownWikiMetaFields(meta: unknown): Record<string, unknown> {
  return pickUnknown(meta, KNOWN_WIKI_META_KEYS);
}

/**
 * 作り直した wikiMeta（built）に、作り直す前の wikiMeta（loaded）が持っていた「知らない欄」を
 * 写して返す。写すものが無ければ、built をそのまま返す（同じ参照）。
 * built が持っている欄は上書きしない（作り直した値が正）。
 */
export function carryUnknownWikiMetaFields(built: WikiMeta, loaded: WikiMeta | null | undefined): WikiMeta {
  const builtRecord = built as unknown as Record<string, unknown>;
  const extra: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(unknownWikiMetaFields(loaded))) {
    if (!hasOwn(builtRecord, key)) ownSet(extra, key, value);
  }
  return Object.keys(extra).length > 0 ? ({ ...built, ...extra } as WikiMeta) : built;
}

/**
 * loaded の版の番号が、このアプリの読み書きできる上限より新しく、built より新しければ、その番号。そうでなければ null。
 * 上限以下の番号（6 と 7）は本文から計算する番号なので、読み込んだ番号を持ち越さない（足した形を消せば 6 に戻る）
 */
function newerVersion(loaded: unknown, built: unknown): number | null {
  return typeof loaded === "number" &&
    Number.isFinite(loaded) &&
    loaded > MAX_DOCUMENT_VERSION &&
    typeof built === "number" &&
    loaded > built
    ? loaded
    : null;
}

/**
 * 組み立て直したノート（built）に、読み込んだノート（loaded）が持っていた「知らない欄」と
 * 2 ページ目以降を写して返す。写すものが無ければ、built をそのまま返す（同じ参照）。
 *
 * - built が持っている欄は上書きしない（組み立てた値が正）。例外は 2 つで、どちらも
 *   この版が知らない形の印を書き換えないため:
 *     - 版の番号が loaded のほうが新しいときは、loaded の番号を保つ
 *     - 2 ページ目以降を写すときは、先頭ページの ID も loaded のものを保つ
 * - loaded が無い・形が違う（新規ノートなど）ときは何もしない
 */
export function carryUnknownFields(
  built: GraphiumDocument,
  loaded: GraphiumDocument | null | undefined,
): GraphiumDocument {
  if (!loaded || typeof loaded !== "object") return built;

  const builtRecord = built as unknown as Record<string, unknown>;
  const extraDocFields: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(unknownDocumentFields(loaded))) {
    if (!hasOwn(builtRecord, key)) ownSet(extraDocFields, key, value);
  }
  const keptVersion = newerVersion((loaded as { version?: unknown }).version, builtRecord.version);

  const loadedPages: unknown[] = Array.isArray(loaded.pages) ? loaded.pages : [];
  const builtFirst = built.pages[0];
  const extraPageFields: Record<string, unknown> = {};
  if (builtFirst) {
    const builtFirstRecord = builtFirst as unknown as Record<string, unknown>;
    for (const [key, value] of Object.entries(unknownPageFields(loadedPages[0]))) {
      if (!hasOwn(builtFirstRecord, key)) ownSet(extraPageFields, key, value);
    }
  }
  // エディタが組み立てるのは先頭ページだけ。2 ページ目以降は、あればそのまま残す
  const restPages =
    built.pages.length === 1 && loadedPages.length > 1 ? (loadedPages.slice(1) as GraphiumPage[]) : [];
  // 2 ページ目以降を残すなら、先頭ページの ID も読み込んだまま保つ（メインエディタは先頭ページを
  // 決まった ID で組み立てる。書き換えると、ほかのページからの参照が宙に浮き、ID が重なることもある）
  const loadedFirstId = (loadedPages[0] as { id?: unknown } | null | undefined)?.id;
  const keptFirstId =
    restPages.length > 0 && builtFirst && typeof loadedFirstId === "string" && loadedFirstId !== builtFirst.id
      ? loadedFirstId
      : null;

  const hasDocFields = Object.keys(extraDocFields).length > 0;
  const hasPageFields = Object.keys(extraPageFields).length > 0;
  if (!hasDocFields && !hasPageFields && restPages.length === 0 && keptVersion === null) return built;

  const firstPage: GraphiumPage | undefined =
    builtFirst && (hasPageFields || keptFirstId !== null)
      ? ({ ...builtFirst, ...extraPageFields, ...(keptFirstId !== null ? { id: keptFirstId } : {}) } as GraphiumPage)
      : builtFirst;
  const pages: GraphiumPage[] = firstPage ? [firstPage, ...built.pages.slice(1)] : [...built.pages];
  return {
    ...built,
    ...extraDocFields,
    ...(keptVersion !== null ? { version: keptVersion } : {}),
    pages: [...pages, ...restPages],
  } as GraphiumDocument;
}

/**
 * 手元の外へ出す写し（共有コピー）のために、この版のアプリが知らない欄と 2 ページ目以降を
 * 外したノートを返す。外すものが無ければ、doc をそのまま返す（同じ参照）。doc は書き換えない。
 *
 * 保存では残すもの（carryUnknownFields）を、ここでは外す。
 *   - 知らない欄は、新しい版のアプリやほかの道具が足したもの。中身を共有先へ出してよいかを、
 *     この版は判断できない（足した版は、その欄を共有コピーに載せるかを自分で決めている）
 *   - 2 ページ目以降はエディタに出ない。載せると、利用者が中身を見ないまま共有することになる
 */
export function withoutUnknownFields(doc: GraphiumDocument): GraphiumDocument {
  if (!doc || typeof doc !== "object") return doc;
  const docKeys = unknownKeys(doc, KNOWN_DOCUMENT_KEYS);
  const pages: unknown[] = Array.isArray(doc.pages) ? doc.pages : [];
  const pageKeys = unknownKeys(pages[0], KNOWN_PAGE_KEYS);
  if (docKeys.length === 0 && pageKeys.length === 0 && pages.length <= 1) return doc;

  const next = { ...doc } as unknown as Record<string, unknown>;
  for (const key of docKeys) delete next[key];
  if (pages.length > 0) {
    let first = pages[0];
    if (pageKeys.length > 0) {
      const copy = { ...(first as Record<string, unknown>) };
      for (const key of pageKeys) delete copy[key];
      first = copy;
    }
    next.pages = [first];
  }
  return next as unknown as GraphiumDocument;
}

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/**
 * doc が「この版のアプリが知らないもの」を持っているか。次のどれかがあれば true:
 * 文書の直下の知らない欄／先頭ページの直下の知らない欄／2 ページ目以降／
 * wikiMeta の直下の知らない欄／skillMeta の直下の知らない欄。
 */
export function hasUnknownParts(doc: unknown): boolean {
  if (!isRecord(doc)) return false;
  if (unknownKeys(doc, KNOWN_DOCUMENT_KEYS).length > 0) return true;
  const pages: unknown[] = Array.isArray(doc.pages) ? doc.pages : [];
  if (pages.length > 1) return true;
  if (unknownKeys(pages[0], KNOWN_PAGE_KEYS).length > 0) return true;
  if (unknownKeys(doc.wikiMeta, KNOWN_WIKI_META_KEYS).length > 0) return true;
  return unknownKeys(doc.skillMeta, KNOWN_SKILL_META_KEYS).length > 0;
}

/**
 * 版から組んだ文書（base）に、今のファイル（current）の知らないものを上から重ねて返す。
 * carryUnknownFields と違い、同じ名前の知らない欄は current の値が勝つ（今のファイルのものを変えない）。
 * base にだけある知らない欄・base の 2 ページ目以降は、そのまま残す。
 *
 * - current に 2 ページ目以降があれば、それを使う（base のものは使わない）。先頭ページの ID も
 *   current のものにする（ほかのページが先頭ページを ID で指していることがある。文字列のときだけ）
 * - wikiMeta・skillMeta は、base と current の両方にあるときだけ重ねる
 * - version は触らない（呼び出し側が決める）
 * - 重ねるものが無ければ（current が知らないものを持たない・形が違う）、base をそのまま返す（同じ参照）
 */
export function overlayUnknownFields(base: GraphiumDocument, current: GraphiumDocument | null | undefined): GraphiumDocument {
  if (!isRecord(current) || !hasUnknownParts(current)) return base;

  const next: Record<string, unknown> = { ...(base as unknown as Record<string, unknown>), ...unknownDocumentFields(current) };

  const basePages: unknown[] = Array.isArray(base.pages) ? base.pages : [];
  const currentPages: unknown[] = Array.isArray(current.pages) ? current.pages : [];
  if (isRecord(basePages[0])) {
    const first: Record<string, unknown> = { ...basePages[0], ...unknownPageFields(currentPages[0]) };
    const currentRest = currentPages.slice(1);
    if (currentRest.length > 0) {
      const currentFirstId = (currentPages[0] as { id?: unknown } | null | undefined)?.id;
      if (typeof currentFirstId === "string") first.id = currentFirstId;
      next.pages = [first, ...currentRest];
    } else {
      next.pages = [first, ...basePages.slice(1)];
    }
  }

  if (isRecord(base.wikiMeta) && isRecord(current.wikiMeta)) {
    next.wikiMeta = { ...base.wikiMeta, ...unknownWikiMetaFields(current.wikiMeta) };
  }
  if (isRecord(base.skillMeta) && isRecord(current.skillMeta)) {
    next.skillMeta = { ...base.skillMeta, ...unknownSkillMetaFields(current.skillMeta) };
  }
  return next as unknown as GraphiumDocument;
}
