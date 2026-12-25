// ノートを team-shared storage に書き出す（Phase 2a + 2c-1）。
//
// Phase 2a の設計判断:
// - personal 側のノートは消さない（コピー扱い）
// - Share 済みノートを再 Share した場合は **同じ id に上書き**（minor 改訂）
// - shared 側の body は GraphiumDocument の JSON シリアライズ（他の Graphium で
//   開けば完全復元できる）。markdown 変換は v2 で検討
//
// Phase 2c-1（自動 blob 化）:
// - ノート内 image/video/audio/file/pdf ブロックの実体を BlobStorageProvider に
//   put し、shared 側 doc では props.url を `shared-blob:<hash>` に置換する
// - extra.blobs に BlobRef[] を載せる（後の resolver / GC が引ける）
// - personal 側 doc は無変更
//
// 共有コピーの中身（§24）:
// - 既定では AI チャット（chats）と編集来歴（documentProvenance）を共有コピーに
//   載せない。共有は本文を見せる操作であって、作業の過程を見せる操作ではない
// - 含めたい人は options.includePrivateHistory（設定のスイッチ）で残せる
// - 剥がすのはこの 2 つだけ。provLinks / labels / noteContexts / forkedFrom /
//   templateFrom / sharedRef / wikiMeta は共有側の投影・逆引きが使うので残す
// - 共有フォーマットの版は変えない（フィールドが無いだけ。読む側は optional）
// - メモをたどれる値（メモの id・メモから写した抜粋）は、上のスイッチに関係なく常に載せない
//   （strip-memo-traces.ts）。本文の引用ブロックはノートの本文なので、そのまま出る
//
// 設計: docs/internal/team-shared-storage-design.md §3 / §12 Phase 2c / §24

import { repairDocumentShape } from "../../lib/document-shape";
import { stampDocumentVersion } from "../../lib/document-version";
import type { GraphiumDocument } from "../../lib/document-types";
import { withoutUnknownFields } from "../../lib/document-unknown-fields";
import type { AuthorIdentity } from "../document-provenance/types";
import {
  LocalFolderSharedProvider,
  LocalFolderBlobProvider,
  SharedConflictError,
  newSharedId,
  computeSharedEntryHash,
  computeBlobHash,
  type SharedEntry,
  type BlobRef,
} from "../../lib/storage/shared";
import {
  autoUploadMediaBlobs,
  collectMcpAppFileRefs,
  collectMediaRefs,
  type FetchMediaBytes,
} from "./auto-blob";
import { appendHistory } from "./share-history";
import type { HideSourcesChoice } from "./unshared-sources";
import { droppedBlobHashes, releaseBlobs, withRetiredBlobs } from "./unshare-entry";
import { getBlobRootForCleanup } from "../../lib/storage/shared/config";
import { forgetOwnSharedBody, rememberOwnSharedBody } from "../../lib/storage/shared/own-body";
import { updateOwnCopyRoot } from "../../lib/storage/shared/own-copy-root";
import { stripMemoTraces, stripUnsharedSources } from "./strip-memo-traces";
import { collectAdoptedProposals } from "./proposal-apply";
import { parsePlanRowRef, type PlanRowRef } from "./plan-row-ref";
import { buildChecklistMirror } from "./checklist-count";
import {
  carrySharedBodyUnknownFields,
  carryUnknownEntryFields,
  mergeCarriedBlobs,
} from "./entry-unknown-fields";
import { getActiveProvider } from "../../lib/storage/registry";
import {
  isNewerDocumentVersion,
  isNewerSharedBody,
  NEWER_SHARED_COPY_ERROR,
  NEWER_VERSION_SHARE_ERROR,
} from "../../lib/document-version-gate";
import { invoke } from "@tauri-apps/api/core";
import { computeSharedContentHash } from "./shared-content";
import {
  syncReadableCopy,
  type ReadableCopyContext,
  type ReadableCopyStatus,
} from "./readable-copy";

export type ShareNoteResult =
  | {
      ok: true;
      doc: GraphiumDocument;
      entry: SharedEntry;
      isUpdate: boolean;
      /** 読める写しの結果（ノートの共有だけ付く） */
      readableCopy?: ReadableCopyStatus;
    }
  | { ok: false; error: string; conflict?: false }
  /**
   * 受け付け中のノートを、読んだ版のあとに別の人が更新していた（何も書いていない）。
   * currentHash は今の共有の版（無くなっていたときは空）
   */
  | { ok: false; error: string; conflict: true; currentHash: string };

export type ShareNoteOptions = {
  /** Settings から渡される shared root path */
  root: string;
  /** Settings 登録済みの AuthorIdentity（必須） */
  author: AuthorIdentity;
  /**
   * Settings から渡される blob root path（Phase 2c-1）。
   * ノート内 media block の実体を blob として書き出すために使う。
   * media を含むノートでは必須。テキストのみのノートは未指定でも動く。
   */
  blobRoot?: string | null;
  /**
   * true のときだけ chats と documentProvenance を共有コピーに残す。既定 false。
   * 設定（Settings → 共有ストレージ）の値を呼び出し側が渡す。
   */
  includePrivateHistory?: boolean;
  /**
   * 読める写し（共有フォルダの readable/）を組むための材料（ノートの共有だけが使う）。
   * 渡さない（Wiki ページなど）と、写しは置かず、その id の古い写しだけ消す。
   */
  readable?: ReadableCopyContext;
  /**
   * 共有先に無い資料（ノート・ナレッジ・素材）の扱い。必ず渡す（無ければ共有しない）。
   * 共有コピーと読める写しから外す id の集合か、確かめたうえでそのまま載せる "keep"
   * （share-source-choice.ts）。手元に保存し直す doc の本文は変えない
   */
  hideSourceIds: HideSourcesChoice;
  /**
   * このノートが共有の計画のどの行の記録か（plan-row-ref.ts。ノートの共有だけが使う）。
   * 呼び出し側が手元の計画ノートの表から組んで渡す。組めなかったときは渡さない
   * （再共有なら、前に付けた対応がそのまま残る）
   */
  planRow?: PlanRowRef | null;
  /**
   * テスト用フック（本番では未指定）。
   * - extractFileId: 既定で active StorageProvider のものを使う
   * - fetchBytes: 既定で Tauri の `read_media_file` を使う
   */
  __test?: {
    extractFileId?: (url: string) => string | null;
    fetchBytes?: FetchMediaBytes;
  };
};

const defaultFetchBytes: FetchMediaBytes = async (fileId: string) => {
  const b64 = await invoke<string>("read_media_file", { fileId });
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
};

/** 型を通らない呼び出しで扱いが決まっていないときは、共有しない */
const NO_SOURCE_CHOICE_ERROR = "How to handle sources outside the shared folder was not decided.";

/**
 * 共有コピー用に、AI チャット（`chats`）と編集来歴（`documentProvenance`）を
 * 落とした浅いコピーを返す。元の doc は変更しない。
 *
 * 浅いコピーで足りるのは、剥がす 2 つがどちらもトップレベルの独立したフィールドで、
 * pages / labels などの他の枝から参照されていないため。
 */
export function stripPrivateHistory(doc: GraphiumDocument): GraphiumDocument {
  if (doc.chats === undefined && doc.documentProvenance === undefined) return doc;
  const stripped = { ...doc };
  delete stripped.chats;
  delete stripped.documentProvenance;
  return stripped;
}

/**
 * 共有コピーから「使ったスキルの題」（generatedBy.skills）を落とす。
 * スキルは手元だけの文書で共有されない。題には所属やプロジェクトの名前が入りうるので、
 * 共有先へは出さない（常に落とす。includePrivateHistory が真でも載せない）。
 * 無ければ同じ参照を返す。
 */
export function stripAppliedSkillTitles(doc: GraphiumDocument): GraphiumDocument {
  if (!doc.generatedBy || doc.generatedBy.skills === undefined) return doc;
  const { skills: _skills, ...generatedBy } = doc.generatedBy;
  return { ...doc, generatedBy };
}

/**
 * ノートを shared に書き出し、`sharedRef` 付きの新しい GraphiumDocument を返す。
 * 既に共有済みのノート（doc.sharedRef がある）は同じ id に上書きされる。
 *
 * 注意: 呼び出し側で「現在のドキュメント状態」を保存しておくこと。
 *       本関数は doc を編集せず、新しい sharedRef を載せた document を返すだけ。
 */
export async function shareNote(
  doc: GraphiumDocument,
  options: ShareNoteOptions,
): Promise<ShareNoteResult> {
  // 共有した時点のフォルダ（noteContexts）を extra に載せる。
  // なぜ: 共有ライブラリの表でも手元のノート一覧と同じ「フォルダ」列で絞り込める
  //       ようにするため（鏡の原則）。本文にも noteContexts は入っているが、
  //       一覧は本文を読まずに描くのでメタデータ側にも持たせる。
  // 再共有（共有コピーの更新）も同じ経路を通るので、共有側のフォルダは常に上書きされる。
  return shareGraphiumDocument(
    doc,
    "note",
    {
      noteContexts: doc.noteContexts ?? [],
      // 計画の行の記録なら、どの計画のどの行かを封筒に添える（先生の計画の行から辿れる）
      ...(options.planRow ? { planRow: options.planRow } : {}),
    },
    options,
  );
}

/**
 * 他の人の更新を受け付けているノートか（受け付け中で、共有をやめていない）。
 * 受け付け = 作者がノートごとに入れるスイッチ（extra.acceptsUpdates）。権限ではなく事故防止
 */
export function canUpdateSharedNote(entry: SharedEntry): boolean {
  return entry.type === "note" && entry.extra?.acceptsUpdates === true && entry.status !== "unshared";
}

/**
 * 共有コピーの本文を作る前処理（知らない欄を外す → blob 化 → チャットと編集来歴を落とす →
 * メモの痕跡を落とす）。
 * 通常の共有（shareGraphiumDocument）と、受け付け中のノートへの更新
 * （update-shared-note.ts）の両方が通す。doc は変更しない。
 */
export async function prepareEntryDoc(
  rawDoc: GraphiumDocument,
  options: ShareNoteOptions,
): Promise<{ ok: true; entryDoc: GraphiumDocument; blobs: BlobRef[] } | { ok: false; error: string }> {
  const hide = options.hideSourceIds;
  if (hide !== "keep" && !(hide instanceof Set)) return { ok: false, error: NO_SOURCE_CHOICE_ERROR };

  // ── この版のアプリが知らない欄と、エディタに出ない 2 ページ目以降は、共有コピーに載せない ──
  // 手元のファイルには残す（保存で消さない — lib/document-unknown-fields）が、その中身を共有先へ
  // 出してよいかを、この版は判断できない。blob 化より前に外す（見えないページの素材を共有先へ
  // 上げない）。知らない欄の無い 1 ページのノート（いまのノートすべて）では、何も変わらない
  const doc = withoutUnknownFields(rawDoc);

  // ── Phase 2c-1: 自動 blob 化 ──
  const extractFileId =
    options.__test?.extractFileId ??
    ((url: string) => getActiveProvider().extractFileId(url));
  // 置き場が「要る」のは画像などのメディアがあるときだけ。カスタムブロック（mcpApp）の HTML・静止画は
  // 「置き場があれば使う」（置き場が無いときは blob 化せず、今までどおり参照のまま共有を通す）
  const mediaRefCount = collectMediaRefs(doc, extractFileId).length;
  const refCount = mediaRefCount + collectMcpAppFileRefs(doc).length;
  if (mediaRefCount > 0 && !options.blobRoot) {
    return {
      ok: false,
      error:
        "Blob root is not configured. Set it in Settings → Shared storage to share notes that contain media.",
    };
  }

  let entryDoc: GraphiumDocument = doc;
  let blobs: BlobRef[] = [];
  if (refCount > 0 && options.blobRoot) {
    const blobProvider = new LocalFolderBlobProvider(options.blobRoot);
    const fetchBytes = options.__test?.fetchBytes ?? defaultFetchBytes;
    const result = await autoUploadMediaBlobs(doc, {
      extractFileId,
      fetchBytes,
      blobProvider,
    });
    entryDoc = result.doc;
    blobs = result.blobs;
  }

  // ── §24: 共有コピーから AI チャットと編集来歴を落とす（既定） ──
  // blob 置換の後・hash 計算の前に通す。hash は共有コピーの本文から計算するので、
  // 剥がした状態が正になる（受け手が読む JSON と hash が一致する）
  if (!options.includePrivateHistory) {
    entryDoc = stripPrivateHistory(entryDoc);
  }

  // ── メモをたどれる値は常に落とす（includePrivateHistory が真でも載せない） ──
  // これも hash 計算の前。読める写しの Markdown もこの entryDoc から組む
  entryDoc = stripMemoTraces(entryDoc);
  // 使ったスキルの題も常に落とす（スキルは共有されない手元の文書）
  entryDoc = stripAppliedSkillTitles(entryDoc);

  // ── 共有先に無い資料（利用者が外すと選んだときだけ）。これも hash 計算の前 ──
  if (hide !== "keep" && hide.size) {
    entryDoc = stripUnsharedSources(entryDoc, hide);
  }

  // 共有の写しにも、書く番号を本文から付ける（版 7 の形を含めば 7。受け取った古い版で読むだけになる）
  return { ok: true, entryDoc: stampDocumentVersion(entryDoc), blobs };
}

/**
 * 共有フォルダ（root）にあるその id の本文が、新しい版のアプリの書いたものか。
 * 読めない・無い・本文が JSON でないときは false（止めない）。
 * 別の共有フォルダへ移す操作が使う: 移した先には封筒がまだ無いので、shareGraphiumDocument の
 * 関所は元のフォルダの本文を見ない。移すと元の本文は消えるので、先にここで確かめる。
 */
export async function isSharedCopyNewer(sharedId: string, root: string): Promise<boolean> {
  try {
    const { body } = await new LocalFolderSharedProvider(root).read(sharedId);
    return isNewerSharedBody(JSON.parse(new TextDecoder().decode(body)));
  } catch {
    return false;
  }
}

/**
 * ノート / Knowledge / 提案 共通の Share コア。GraphiumDocument を JSON 化して
 * shared に書き出すフローは entry type と extra フィールド以外同一。
 * share-knowledge.ts / share-proposal.ts からも使う（features/sharing 内部専用）。
 *
 * @param derivedFrom `prov.derived_from` に入れる共有エントリ id。既定は空
 *   （ノート / Knowledge は共有側に親を持たない）。提案は元エントリを入れる。
 */
export async function shareGraphiumDocument(
  doc: GraphiumDocument,
  entryType: "note" | "knowledge" | "proposal",
  extraFields: Record<string, unknown>,
  options: ShareNoteOptions,
  derivedFrom: string[] = [],
): Promise<ShareNoteResult> {
  // 新しい版のアプリが保存したページは共有しない（写しは知らない欄を外すので、写しが欠ける）
  if (isNewerDocumentVersion(doc)) return { ok: false, error: NEWER_VERSION_SHARE_ERROR };
  // 提案として共有中のノートを、通常の共有で上書きしない。同じ id に別種別で書くと
  // proposals/ と notes/ に同じ id が並び、受け取り側の一覧から提案が消える。
  // 1 つの手元ノートが指せる封筒は 1 通（§25）。
  if (doc.sharedRef?.type === "proposal" && entryType !== "proposal") {
    return {
      ok: false,
      error:
        "This note is currently shared as a proposal. Withdraw the proposal before sharing it as your own copy.",
    };
  }
  try {
    // ── §25b C-1: 取り込み済みの提案を封筒に載せる ──
    // 手元の来歴（proposal_adopt）から組む。stripPrivateHistory は共有コピーから
    // 来歴を落とすので、**落とす前の doc** から読む。doc には新しいフィールドを
    // 足さない（封筒の extra だけで足りる）。
    // 提案の封筒には載せない（提案への提案は無い）。
    const adoptedProposals =
      entryType === "proposal" ? [] : collectAdoptedProposals(doc);

    const provider = new LocalFolderSharedProvider(options.root, {
      email: options.author.email,
    });
    const isUpdate = !!doc.sharedRef;

    // 再共有なら、上書きの前に共有側の今の版を読む（blob を置く前に読む。下の関所のため）。
    // 旧版の hash を history に積むのに使う。hash 計算の対象外なので、履歴が増えても内容が同じなら
    // hash は変わらない。読めなかったときは履歴なしで書く（履歴のために共有を失敗させない）。
    // 共有側の本文も一緒に受け取る（この版が知らない欄を、書き直しで消さないため）
    let existingEntry: SharedEntry | undefined;
    let existingDoc: unknown;
    if (doc.sharedRef) {
      try {
        const read = await provider.read(doc.sharedRef.id);
        existingEntry = read.entry;
        try {
          existingDoc = repairDocumentShape(JSON.parse(new TextDecoder().decode(read.body)));
        } catch {
          existingDoc = undefined; // 本文が読めなければ、無いものとして扱う
        }
      } catch {
        existingEntry = undefined;
      }
    }
    // 関所: 共有側の本文が、新しい版のアプリの書いたものなら上書きしない（何も書かない・blob も置かない）。
    // この版はその形を知らないので、自分の形の本文で置き換えると、新しい版が足したものを壊す。
    // 手元の文書の版（上の関所）とは別に見る: 手元が古い番号でも、共有側だけ新しいことがある
    if (existingEntry && isNewerSharedBody(existingDoc)) {
      return { ok: false, error: NEWER_SHARED_COPY_ERROR };
    }

    const prepared = await prepareEntryDoc(doc, options);
    if (!prepared.ok) return prepared;
    const { entryDoc } = prepared;
    let blobs = prepared.blobs;

    const id = doc.sharedRef?.id ?? newSharedId();
    const now = new Date().toISOString();

    // 共有側の本文に既にあった知らない欄と 2 ページ目以降を保つ（手元の文書の分は出さない）。
    // 写したページ・欄が指す blob は封筒にも残す（共有をやめるときの掃除に消させない）。
    // 版が違うときは写さない（版の違う形の中身を混ぜない）。何も写さなければ entryDoc のまま
    const sharedDoc = existingEntry ? carrySharedBodyUnknownFields(entryDoc, existingDoc) : entryDoc;

    // body は shared 側で完全復元できるよう、置換後 doc 全体を JSON 化
    const bodyJson = JSON.stringify(sharedDoc);
    // 写した分に加えて、本文がまだ shared-blob: で指している前の実体も封筒に残す（片付けに消させない）
    if (existingEntry) blobs = mergeCarriedBlobs(blobs, existingEntry, bodyJson);
    const body = new TextEncoder().encode(bodyJson);
    const history = isUpdate ? appendHistory(existingEntry) : undefined;
    // 他の人の更新を受け付けている間は、作者の再共有も「読んだ版」を確かめて書く
    // （その間に誰かが更新していたら上書きせず、衝突として返す）。受け付けていないノートは従来どおり
    const accepting = entryType === "note" && existingEntry !== undefined && canUpdateSharedNote(existingEntry);

    // 計画の行との対応は、今回組めなくても前の版のものを残す（計画の写しを片付けたあとの
    // 再共有で、先生の計画から記録が外れないように）。外れるのは共有をやめたとき
    const keptPlanRow =
      entryType === "note" && !("planRow" in extraFields)
        ? parsePlanRowRef(existingEntry?.extra?.planRow)
        : null;

    const bodyHash = await computeBlobHash(body);
    // 受け付け中に渡す「読んだ版」。共有の本文が手元で最後に共有したときのままなら、
    // スイッチの切り替えなどで entry の hash だけが動いていても衝突にしない。
    // 本文が変わっていた（他の人が更新した）なら、従来どおり手元の古い hash を渡して衝突させる
    const sameBody =
      !!existingEntry &&
      typeof existingEntry.extra?.bodyHash === "string" &&
      !!doc.sharedRef?.bodyHash &&
      existingEntry.extra.bodyHash === doc.sharedRef.bodyHash;
    const expectedHash = sameBody ? existingEntry!.hash : (doc.sharedRef?.hash ?? "");
    const checklist = entryType === "note" ? buildChecklistMirror(sharedDoc, bodyHash) : undefined;

    const builtEntry: SharedEntry = {
      id,
      type: entryType,
      author: options.author,
      created_at: doc.sharedRef?.sharedAt ?? now,
      updated_at: now,
      hash: "", // provider.write が再計算する
      prov: { derived_from: derivedFrom },
      ...(history ? { history } : {}),
      extra: {
        title: doc.title,
        ...extraFields,
        ...(keptPlanRow ? { planRow: keptPlanRow } : {}),
        // §25b C-1: 取り込んだ提案の id（提案側の状態バッジが "adopted" になる）
        ...(adoptedProposals.length > 0 ? { adoptedProposals } : {}),
        // Phase 2c-1: 埋め込まれた媒体の BlobRef 一覧（dedup 済み）
        ...(blobs.length > 0 ? { blobs } : {}),
        // 再共有で受け付けのスイッチを落とさない（切り替えは setAcceptsUpdates だけ）
        ...(accepting ? { acceptsUpdates: true } : {}),
        // 本文だけの指紋（スイッチの切り替えで entry の hash が動いても、本文が同じかを見分ける）
        bodyHash,
        // 共有した時点のチェックの件数（ノートだけ）。行の記録の一覧が本文を読まずに出せるよう、
        // 本文と同じ版の写しを添える。チェックリストが無ければ載せない
        ...(checklist ? { checklist } : {}),
      },
    };

    // 共有側の封筒に既にあった知らない欄（封筒の直下・prov・extra）を保つ
    let baseEntry = carryUnknownEntryFields(builtEntry, existingEntry);
    // 前の版の封筒が指していて今回指さない blob は、書いたあとに片付ける。片付けきれなかった分を
    // 次の機会に試せるよう、封筒にも残す（置き場にもう無いものは落とす）
    let dropped: string[] = [];
    if (existingEntry) {
      dropped = droppedBlobHashes(existingEntry, baseEntry).filter((h) => !bodyJson.includes(h));
      if (dropped.length > 0 && options.blobRoot) {
        const blobProvider = new LocalFolderBlobProvider(options.blobRoot);
        const present = await Promise.all(dropped.map((h) => blobProvider.exists(h).catch(() => true)));
        dropped = dropped.filter((_, i) => present[i] !== false);
      }
      baseEntry = withRetiredBlobs(baseEntry, dropped);
    }

    // hash 値を sharedRef に持たせるためにここで先に計算する
    const hash = await computeSharedEntryHash(baseEntry, body);
    try {
      await provider.write(
        baseEntry,
        body,
        accepting ? { expectedHash } : undefined,
      );
    } catch (e) {
      if (e instanceof SharedConflictError) {
        return { ok: false, error: e.message, conflict: true, currentHash: e.currentHash };
      }
      throw e;
    }
    // 出し先を選び直して書いたときは、控えもそこに合わせる
    if (isUpdate) updateOwnCopyRoot(id, options.root);
    // 手元の文書だけで作った本文なら控える。共有側にしか無かった欄やページを写した本文は、自分のものとは言えない
    if (sharedDoc === entryDoc) rememberOwnSharedBody(id, bodyHash);
    else forgetOwnSharedBody(id);

    // ── 外れた blob の片付け（失敗しても共有は成功のまま）──
    // 置き場をほかの共有フォルダと分け合っているときは、数えきれないので消さない
    if (dropped.length > 0 && options.blobRoot && getBlobRootForCleanup(options.root) === options.blobRoot) {
      await releaseBlobs(provider, options.blobRoot, dropped).catch(() => {});
    }

    // ── 読める写し（ノートだけ）──
    // 来歴は素材の名前を索引から引くので、URL を shared-blob: に置き換える前の doc を使う。
    // チャットと編集の履歴は常に落とす（includePrivateHistory が真でも写しには載せない。
    // 履歴には編集者のメールアドレスが入り、誰でも開ける平文の写しには置かない）。
    // 写しの失敗で共有は失敗にしない（結果として返す）
    let readableCopy: ReadableCopyStatus | undefined;
    if (entryType === "note") {
      // 来歴の書き出しも共有先に置くので、共有コピーと同じく、知らない欄と 2 ページ目以降は外す
      const memoFree = stripMemoTraces(stripPrivateHistory(withoutUnknownFields(doc)));
      // 来歴はつながりの相手の題を索引から引くので、外すと選んだ相手は noteLinks ごと落とす
      const provDoc =
        options.hideSourceIds !== "keep" ? stripUnsharedSources(memoFree, options.hideSourceIds) : memoFree;
      readableCopy = (
        await syncReadableCopy({
          root: options.root,
          authorEmail: options.author.email,
          sharedId: id,
          title: doc.title,
          entryDoc,
          provDoc,
          author: options.author,
          context: options.readable,
          sharedAt: now,
        })
      ).status;
    }

    // 手元に保存し直す doc は「剥がしていない元の doc」がベース。
    // ここで entryDoc を使うと、共有した瞬間に手元のチャット・編集来歴・メモの紐づけが消える
    const updatedDoc: GraphiumDocument = {
      ...doc,
      sharedRef: {
        id,
        type: entryType,
        sharedAt: now,
        hash,
        bodyHash,
        // 手元の中身（共有で外したものを戻した元の doc）の指紋。あとで変わったかを見分ける
        contentHash: await computeSharedContentHash(doc),
      },
    };

    return {
      ok: true,
      doc: updatedDoc,
      entry: { ...baseEntry, hash },
      isUpdate,
      ...(readableCopy ? { readableCopy } : {}),
    };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}
