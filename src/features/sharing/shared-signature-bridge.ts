// 手元のノート（持ち主の画面）と共有フォルダの署名のつなぎ。
// useNoteSignatures の SharedSignaturesBridge を、共有ストアと shared-signatures で実装する。
//
// 守っていること:
//   - 署名を共有先にも置くのは、写しが最新だと分かるときだけ。分かる根拠は、共有したときに記録している
//     ① sharedRef.contentHash（共有した手元の本文のハッシュ）が、署名した内容と同じ
//     ② sharedRef.bodyHash（共有した本文のバイト列のハッシュ）が、共有フォルダの今の本文と同じ
//     の 2 つ。手元と共有の本文は画像の URL などが書き換わるので、本文どうしは直接比べない。
//     どちらかが欠ける（古い共有）・合わないときは置かない（「共有先には出ていません」）
//   - 置く封筒は、共有されている本文を document にして作る（contentHash もその本文のもの。id・時刻は
//     手元の署名と同じ）
//   - 署名者名が設定の名前と違うときも置かない（封筒の署名者名とエントリの author.name が一致しないと
//     読む側で「問題あり」になる）
//   - 同じ署名かどうかは、封筒の署名 id（端末の署名 id を引き継ぐ）で照合する。
//     「共有先には出ていません」の印は、検証を通った自分の写しがあるときだけ消す

import type { AuthorIdentity } from "../document-provenance/types";
import type { GraphiumDocument } from "../../lib/document-types";
import { LocalFolderSharedProvider, type SharedEntry } from "../../lib/storage/shared";
import { computeBlobHash } from "../../lib/storage/shared/hash";
import type { SignatureSummary } from "../note-signature/signature-actions";
import type { SharedSignaturesBridge } from "../note-signature/useNoteSignatures";
import type { PostJson } from "../version-seal/receipts";
import { isPlacedHere } from "./placed-signatures";
import {
  retrySharedSignatureProofs,
  signSharedEntry,
  summarizeSharedSignatures,
  withdrawSharedSignature,
  type SharedSignatureBodyReader,
  type SharedSignatureProvider,
} from "./shared-signatures";
import {
  getSharedEntryRoot,
  getSharedLibrarySnapshot,
  notifySharedLibraryChanged,
  readSharedEntryBody,
  subscribeSharedLibrary,
} from "./shared-library-store";

/** 手元のノートの sharedRef（通常の共有 = type が note のものだけ使う） */
export type LocalSharedRef = {
  id: string;
  type: string;
  bodyHash?: string;
  contentHash?: string;
};

export interface SharedSignatureBridgeDeps {
  /** 手元のノートの sharedRef（未共有は undefined） */
  getSharedRef: () => LocalSharedRef | undefined;
  getIdentity: () => AuthorIdentity | null;
  /** DI（テスト用） */
  getEntries?: () => readonly SharedEntry[];
  getRoot?: (id: string) => string | null;
  /** 対象の本文を読む（既定は共有ストア）。署名の封筒の読み取りにも使われる（既定は控えに溜めない読み方） */
  read?: SharedSignatureBodyReader;
  post?: PostJson;
  __provider?: SharedSignatureProvider;
  /** DI: 共有エントリを新しく読む（既定は共有フォルダから直接） */
  readFresh?: (root: string, id: string) => Promise<{ entry: SharedEntry; body: Uint8Array }>;
}

export function createSharedSignatureBridge(deps: SharedSignatureBridgeDeps): SharedSignaturesBridge {
  const entries = () => deps.getEntries?.() ?? getSharedLibrarySnapshot().entries;
  const rootOf = (id: string) => (deps.getRoot ?? getSharedEntryRoot)(id);
  const noteRef = (): LocalSharedRef | undefined => {
    const ref = deps.getSharedRef();
    return ref && ref.type === "note" ? ref : undefined;
  };
  const targetOf = (): SharedEntry | null => {
    const ref = noteRef();
    if (!ref) return null;
    return entries().find((e) => e.id === ref.id) ?? null;
  };

  return {
    async load() {
      const target = targetOf();
      if (!target) return null;
      // 「署名後に変更あり」は、共有されている今の内容で見る
      let currentDoc: GraphiumDocument | null = null;
      try {
        const { body } = await (deps.read ?? readSharedEntryBody)(target);
        currentDoc = JSON.parse(new TextDecoder().decode(body)) as GraphiumDocument;
      } catch {
        currentDoc = null;
      }
      return summarizeSharedSignatures({
        target,
        entries: entries(),
        currentDoc,
        identity: deps.getIdentity(),
        read: deps.read,
      });
    },

    async place({ record, title, strokes, inkSize, signerName }) {
      const ref = noteRef();
      const target = targetOf();
      const identity = deps.getIdentity();
      if (!ref || !target) return { status: "not-shared" };
      const root = rootOf(target.id);
      if (!root) return { status: "not-shared" };
      // 写しが最新だと分かる根拠（共有したときの記録）が無い・合わないときは置かない
      if (!ref.contentHash || !ref.bodyHash || ref.contentHash !== record.contentHash) {
        return { status: "not-same" };
      }
      if (!identity || identity.name.trim() !== signerName.trim()) return { status: "not-same" };
      // 共有フォルダの今の本文を読み直して、共有したときのままか確かめる（一覧の控えではなく実物）
      let fresh: { entry: SharedEntry; body: Uint8Array };
      try {
        fresh = await (deps.readFresh
          ? deps.readFresh(root, target.id)
          : new LocalFolderSharedProvider(root).read(target.id));
      } catch (e) {
        return { status: "failed", error: e instanceof Error ? e.message : String(e) };
      }
      if (fresh.entry.author?.email !== identity.email) return { status: "not-same" };
      if ((await computeBlobHash(fresh.body)) !== ref.bodyHash) return { status: "not-same" };
      let sharedDoc: GraphiumDocument;
      try {
        sharedDoc = JSON.parse(new TextDecoder().decode(fresh.body)) as GraphiumDocument;
      } catch {
        return { status: "not-same" };
      }
      const res = await signSharedEntry({
        root,
        author: identity,
        target: fresh.entry,
        doc: sharedDoc,
        title,
        role: record.role,
        strokes,
        inkSize,
        manifestId: record.id,
        signedAt: record.signedAt,
        post: deps.post,
        __provider: deps.__provider,
      });
      if (!res.ok) return { status: "failed", error: res.error };
      notifySharedLibraryChanged();
      return { status: "placed" };
    },

    async withdraw(entryId) {
      const identity = deps.getIdentity();
      const root = rootOf(entryId) ?? (targetOf() ? rootOf(targetOf()!.id) : null);
      if (!identity || !root) return { ok: false, error: "Author identity is not configured." };
      const res = await withdrawSharedSignature({ root, author: identity, id: entryId, __provider: deps.__provider });
      if (res.ok) notifySharedLibraryChanged();
      return res;
    },

    async withdrawCopies(localId: string, sharedRows: readonly SignatureSummary[]) {
      const copies = sharedRows.filter((s) => s.dedupeId === localId && s.mine && !s.problem && !s.withdrawnAt && s.entryId);
      // この端末が置いた対応エントリを優先し、無ければ自分のメールの同じ署名 id を全部
      const here = copies.filter((s) => isPlacedHere(s.entryId!));
      const targets = here.length > 0 ? here : copies;
      const errors: string[] = [];
      for (const c of targets) {
        const res = await this.withdraw(c.entryId!);
        if (!res.ok) errors.push(res.error);
      }
      return errors.length > 0 ? { ok: false as const, error: errors.join(" / ") } : { ok: true as const };
    },

    subscribe: (listener) => subscribeSharedLibrary(listener),

    async retry() {
      const target = targetOf();
      const identity = deps.getIdentity();
      if (!target || !identity) return false;
      const root = rootOf(target.id);
      if (!root) return false;
      const changed = await retrySharedSignatureProofs({
        root,
        author: identity,
        targetId: target.id,
        entries: entries(),
        post: deps.post,
        __provider: deps.__provider,
      });
      if (changed) notifySharedLibraryChanged();
      return changed;
    },
  };
}
