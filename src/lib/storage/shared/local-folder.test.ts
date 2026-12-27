// LocalFolderSharedProvider / LocalFolderBlobProvider のテスト。
// Tauri の invoke をモックしてインメモリ FS をシミュレートする。

import { describe, it, expect, beforeEach, vi } from "vitest";

// invoke モック（vi.hoisted で先に評価し、@tauri-apps/api/core の mock 内から参照する）
const invokeMock = vi.hoisted(() => vi.fn());

vi.mock("@tauri-apps/api/core", () => ({
  invoke: invokeMock,
}));

import {
  LocalFolderSharedProvider,
  LocalFolderBlobProvider,
  AuthorMismatchError,
  SharedConflictError,
} from "./local-folder";
import type { SharedEntry } from "./types";
import { newSharedId } from "./id";
import { computeSharedEntryHash, computeBlobHash } from "./hash";
import type { AuthorIdentity } from "../../../features/document-provenance/types";

const author: AuthorIdentity = { name: "Ada", email: "a@b.co" };

/** インメモリ FS シミュレーション。各 invoke 呼び出しをハンドルする。 */
class FakeFs {
  /** key = `${entryType}/${id}` → JSON 文字列 */
  entries = new Map<string, string>();
  /** key = hash → base64 */
  blobs = new Map<string, string>();
  /** key = id → JSON 文字列 */
  tombstones = new Map<string, string>();

  install() {
    invokeMock.mockReset();
    invokeMock.mockImplementation(async (cmd: string, args: any) => {
      switch (cmd) {
        case "shared_list": {
          const prefix = `${args.entryType}/`;
          const out: string[] = [];
          for (const [k, v] of this.entries) {
            if (k.startsWith(prefix)) out.push(v);
          }
          return out;
        }
        case "shared_read": {
          const key = `${args.entryType}/${args.id}`;
          const v = this.entries.get(key);
          if (!v) throw new Error(`not found: ${key}`);
          return v;
        }
        case "shared_write": {
          const key = `${args.entryType}/${args.id}`;
          if (args.expectedHash !== undefined) {
            const existing = this.entries.get(key);
            const current = existing ? JSON.parse(existing).entry.hash : "";
            if (current !== args.expectedHash) throw `SHARED_CONFLICT:${current}`;
          }
          this.entries.set(key, args.content);
          return null;
        }
        case "shared_versions_list":
          return [`1700000000002-${"b".repeat(16)}.json`, `1700000000001-${"a".repeat(16)}.json`];
        case "shared_version_read":
          return [...this.entries.values()][0];
        case "shared_conflict_copies":
          return [`${args.id} (conflicted copy).json`];
        case "shared_delete": {
          this.entries.delete(`${args.entryType}/${args.id}`);
          this.tombstones.set(args.id, args.tombstoneContent);
          return null;
        }
        case "shared_blob_read": {
          const v = this.blobs.get(args.hash);
          if (!v) throw new Error(`blob not found: ${args.hash}`);
          return v;
        }
        case "shared_blob_write": {
          this.blobs.set(args.hash, args.contentBase64);
          return null;
        }
        case "shared_blob_exists": {
          return this.blobs.has(args.hash);
        }
        default:
          throw new Error(`unmocked invoke: ${cmd}`);
      }
    });
  }
}

let fs: FakeFs;

beforeEach(() => {
  fs = new FakeFs();
  fs.install();
});

function makeEntry(overrides: Partial<SharedEntry> = {}): SharedEntry {
  return {
    id: newSharedId(),
    type: "note",
    author,
    created_at: "2026-05-04T00:00:00Z",
    updated_at: "2026-05-04T00:00:00Z",
    hash: "",
    prov: { derived_from: [] },
    ...overrides,
  };
}

describe("LocalFolderSharedProvider — write / read", () => {
  it("write した entry を read で取り戻せる、hash は自動計算される", async () => {
    const provider = new LocalFolderSharedProvider("/tmp/shared", { email: author.email });
    const entry = makeEntry();
    const body = new TextEncoder().encode("hello");

    await provider.write(entry, body);
    const got = await provider.read(entry.id);

    expect(got.entry.id).toBe(entry.id);
    expect(got.entry.hash).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(new TextDecoder().decode(got.body)).toBe("hello");
  });

  it("write 時に呼び出し側の hash 値は無視され、再計算される", async () => {
    const provider = new LocalFolderSharedProvider("/tmp/shared", { email: author.email });
    const entry = makeEntry({ hash: "sha256:fake" });
    const body = new TextEncoder().encode("payload");

    await provider.write(entry, body);
    const got = await provider.read(entry.id);
    const expected = await computeSharedEntryHash(
      { ...entry, hash: expect.anything() as unknown as string },
      body,
    );
    // entry.hash は再計算後の値、 "sha256:fake" ではない
    expect(got.entry.hash).not.toBe("sha256:fake");
    expect(got.entry.hash).toBe(expected);
  });

  it("題が絵文字の途中で切れていても、殻が読める JSON を書く（指紋も合う）", async () => {
    const provider = new LocalFolderSharedProvider("/tmp/shared", { email: author.email });
    const entry = makeEntry({ extra: { title: "焼き色\uD83C" } });
    await provider.write(entry, new TextEncoder().encode("body"));
    // Rust の serde_json は、片方だけの \\ud8xx〜\\udfxx があると、その封筒を読めない
    expect(fs.entries.get(`notes/${entry.id}`)).not.toMatch(/\\ud[89a-f]/i);
    expect((await provider.read(entry.id)).entry.extra).toEqual({ title: "焼き色\uFFFD" });
    expect(await provider.verifyHash(entry.id)).toBe(true);
  });

  it("verifyHash は書き込み時に成功する", async () => {
    const provider = new LocalFolderSharedProvider("/tmp/shared", { email: author.email });
    const entry = makeEntry();
    await provider.write(entry, new TextEncoder().encode("body"));
    expect(await provider.verifyHash(entry.id)).toBe(true);
  });

  it("verifyHash は本体改ざん時に失敗する", async () => {
    const provider = new LocalFolderSharedProvider("/tmp/shared", { email: author.email });
    const entry = makeEntry();
    await provider.write(entry, new TextEncoder().encode("body"));
    // ファイル本体を不正に書き換え（hash は元のまま、body だけ変える）
    const key = `notes/${entry.id}`;
    const stored = JSON.parse(fs.entries.get(key)!);
    stored.body_base64 = btoa("tampered");
    fs.entries.set(key, JSON.stringify(stored));

    expect(await provider.verifyHash(entry.id)).toBe(false);
  });

  it("不正な id は弾く", async () => {
    const provider = new LocalFolderSharedProvider("/tmp/shared", { email: author.email });
    await expect(provider.read("not-a-uuid")).rejects.toThrow(/Invalid shared id/);
  });
});

describe("LocalFolderSharedProvider — 読んだ版の確認", () => {
  const body = (s: string) => new TextEncoder().encode(s);

  it("読んだ版のままなら書ける", async () => {
    const provider = new LocalFolderSharedProvider("/shared", { email: author.email });
    const entry = makeEntry();
    await provider.write(entry, body("one"));
    const { entry: read } = await provider.read(entry.id);
    await provider.write(entry, body("two"), { expectedHash: read.hash });
    expect(new TextDecoder().decode((await provider.read(entry.id)).body)).toBe("two");
  });

  it("先に更新されていたら SharedConflictError で、本体は変わらない", async () => {
    const provider = new LocalFolderSharedProvider("/shared", { email: author.email });
    const entry = makeEntry();
    await provider.write(entry, body("one"));
    const { entry: first } = await provider.read(entry.id);
    await provider.write(entry, body("two"));
    const { entry: current } = await provider.read(entry.id);
    const err = await provider.write(entry, body("three"), { expectedHash: first.hash }).catch((e) => e);
    expect(err).toBeInstanceOf(SharedConflictError);
    expect(err.currentHash).toBe(current.hash);
    expect(new TextDecoder().decode((await provider.read(entry.id)).body)).toBe("two");
  });
});

describe("LocalFolderSharedProvider — list", () => {
  it("type ごとに分離して列挙する", async () => {
    const provider = new LocalFolderSharedProvider("/tmp/shared", { email: author.email });
    const note = makeEntry({ type: "note" });
    const ref = makeEntry({ type: "reference" });
    await provider.write(note, new TextEncoder().encode("n"));
    await provider.write(ref, new TextEncoder().encode("r"));

    const notes = await provider.list("note");
    const refs = await provider.list("reference");
    expect(notes.map((e) => e.id)).toEqual([note.id]);
    expect(refs.map((e) => e.id)).toEqual([ref.id]);
  });

  it("status='unshared' (tombstone) は list から除外される", async () => {
    const provider = new LocalFolderSharedProvider("/tmp/shared", { email: author.email });
    const a = makeEntry();
    const b = makeEntry();
    await provider.write(a, new TextEncoder().encode("a"));
    await provider.write(b, new TextEncoder().encode("b"));
    await provider.delete(a.id);

    const listed = await provider.list("note");
    expect(listed.map((e) => e.id)).toEqual([b.id]);
  });
});

describe("LocalFolderSharedProvider — delete (tombstone)", () => {
  it("delete で本体は消え、tombstone が作られる", async () => {
    const provider = new LocalFolderSharedProvider("/tmp/shared", { email: author.email });
    const entry = makeEntry();
    await provider.write(entry, new TextEncoder().encode("x"));
    await provider.delete(entry.id);

    expect(fs.entries.has(`notes/${entry.id}`)).toBe(false);
    expect(fs.tombstones.has(entry.id)).toBe(true);
    const tomb = JSON.parse(fs.tombstones.get(entry.id)!);
    expect(tomb.entry.status).toBe("unshared");
    expect(tomb.entry.unshared_at).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(tomb.body_base64).toBe("");
  });
});

describe("constructor validation", () => {
  it("空 root は弾く", () => {
    expect(() => new LocalFolderSharedProvider("")).toThrow();
    expect(() => new LocalFolderSharedProvider("   ")).toThrow();
    expect(() => new LocalFolderBlobProvider("")).toThrow();
  });
});

describe("LocalFolderBlobProvider", () => {
  it("put → get で同一 bytes を返す", async () => {
    const blobProv = new LocalFolderBlobProvider("/tmp/blobs");
    const bytes = new TextEncoder().encode("blob payload");
    const ref = await blobProv.put(bytes, { filename: "x.txt" });

    expect(ref.hash).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(ref.filename).toBe("x.txt");
    expect(ref.size).toBe(bytes.length);
    expect(ref.uri).toBe(`local-folder://${ref.hash}`);

    const got = await blobProv.get(ref);
    expect(new TextDecoder().decode(got)).toBe("blob payload");
  });

  it("verifyHash は成功する", async () => {
    const blobProv = new LocalFolderBlobProvider("/tmp/blobs");
    const ref = await blobProv.put(new TextEncoder().encode("x"));
    expect(await blobProv.verifyHash(ref)).toBe(true);
  });

  it("verifyHash は改ざんを検知する", async () => {
    const blobProv = new LocalFolderBlobProvider("/tmp/blobs");
    const ref = await blobProv.put(new TextEncoder().encode("original"));
    // 同じ hash key で別 base64 を上書き（実環境ではコンテンツアドレッシングで起きないが防御確認）
    fs.blobs.set(ref.hash, btoa("tampered"));
    expect(await blobProv.verifyHash(ref)).toBe(false);
  });

  it("exists は put 後に true", async () => {
    const blobProv = new LocalFolderBlobProvider("/tmp/blobs");
    const bytes = new TextEncoder().encode("y");
    const hash = await computeBlobHash(bytes);
    expect(await blobProv.exists(hash)).toBe(false);
    await blobProv.put(bytes);
    expect(await blobProv.exists(hash)).toBe(true);
  });
});

describe("LocalFolderSharedProvider — author-owned enforcement", () => {
  const ada: AuthorIdentity = author; // 既に { name: "Ada", email: "a@b.co" }
  const mallory: AuthorIdentity = { name: "Mallory", email: "m@x.co" };

  it("identity 未指定で write を呼ぶと拒否される", async () => {
    const provider = new LocalFolderSharedProvider("/tmp/shared");
    const entry = makeEntry({ author: ada });
    await expect(
      provider.write(entry, new TextEncoder().encode("x")),
    ).rejects.toThrow(/identity for write/);
  });

  it("identity 未指定で delete を呼ぶと拒否される", async () => {
    // 先に Ada として書き込んでおく
    const provider = new LocalFolderSharedProvider("/tmp/shared", { email: ada.email });
    const entry = makeEntry({ author: ada });
    await provider.write(entry, new TextEncoder().encode("x"));
    // identity なしで delete
    const noIdentity = new LocalFolderSharedProvider("/tmp/shared");
    await expect(noIdentity.delete(entry.id)).rejects.toThrow(/identity for write/);
  });

  it("自分の shared を更新（同 author）するのは成功する", async () => {
    const provider = new LocalFolderSharedProvider("/tmp/shared", { email: ada.email });
    const entry = makeEntry({ author: ada });
    await provider.write(entry, new TextEncoder().encode("v1"));
    await provider.write(entry, new TextEncoder().encode("v2")); // 上書き OK
    const got = await provider.read(entry.id);
    expect(new TextDecoder().decode(got.body)).toBe("v2");
  });

  it("他人の shared を上書きしようとすると AuthorMismatchError", async () => {
    // Ada が書いた shared を Mallory が上書きしようとする
    const adaProv = new LocalFolderSharedProvider("/tmp/shared", { email: ada.email });
    const entry = makeEntry({ author: ada });
    await adaProv.write(entry, new TextEncoder().encode("ada-version"));

    const malloryProv = new LocalFolderSharedProvider("/tmp/shared", { email: mallory.email });
    await expect(
      malloryProv.write(
        { ...entry, author: mallory },
        new TextEncoder().encode("mallory-version"),
      ),
    ).rejects.toThrow(/Read-only/);

    // 中身が書き換わっていないことも確認
    const after = await adaProv.read(entry.id);
    expect(new TextDecoder().decode(after.body)).toBe("ada-version");
  });

  it("asContributor のときは手元の作者チェックをせず、判定は Rust に任せる", async () => {
    const adaProv = new LocalFolderSharedProvider("/tmp/shared", { email: ada.email });
    const entry = makeEntry({ author: ada });
    await adaProv.write(entry, new TextEncoder().encode("v1"));
    const malloryProv = new LocalFolderSharedProvider("/tmp/shared", { email: mallory.email });
    // 作者のままの entry を、作者でない identity で書ける（FakeFs は Rust の判定をしない）
    await malloryProv.write(entry, new TextEncoder().encode("v2"), { asContributor: true });
    expect(new TextDecoder().decode((await adaProv.read(entry.id)).body)).toBe("v2");
    // identity なしは asContributor でも拒否
    const none = new LocalFolderSharedProvider("/tmp/shared");
    await expect(none.write(entry, new TextEncoder().encode("x"), { asContributor: true })).rejects.toThrow(/identity/);
  });

  it("前の版・競合コピーの一覧を Rust のコマンドから取れる", async () => {
    const provider = new LocalFolderSharedProvider("/tmp/shared", { email: ada.email });
    const entry = makeEntry({ author: ada });
    await provider.write(entry, new TextEncoder().encode("v1"));
    expect(await provider.listVersions(entry.id)).toHaveLength(2);
    const v = await provider.readVersion(entry.id, `1700000000002-${"b".repeat(16)}.json`);
    expect(v.entry.id).toBe(entry.id);
    expect(await provider.conflictCopies("note", entry.id)).toEqual([`${entry.id} (conflicted copy).json`]);
    await expect(provider.listVersions("bad")).rejects.toThrow(/Invalid shared id/);
  });

  it("entry.author と identity が一致しないと write できない（自分名義以外で書けない）", async () => {
    const provider = new LocalFolderSharedProvider("/tmp/shared", { email: ada.email });
    const entry = makeEntry({ author: mallory }); // identity=ada だが entry author は mallory
    await expect(
      provider.write(entry, new TextEncoder().encode("x")),
    ).rejects.toThrow(/does not match the current identity/);
  });

  it("他人の shared を delete しようとすると AuthorMismatchError", async () => {
    const adaProv = new LocalFolderSharedProvider("/tmp/shared", { email: ada.email });
    const entry = makeEntry({ author: ada });
    await adaProv.write(entry, new TextEncoder().encode("x"));

    const malloryProv = new LocalFolderSharedProvider("/tmp/shared", { email: mallory.email });
    await expect(malloryProv.delete(entry.id)).rejects.toThrow(/Read-only/);
    // tombstone は作られず、本体も残っている
    expect(fs.tombstones.has(entry.id)).toBe(false);
    expect(fs.entries.has(`notes/${entry.id}`)).toBe(true);
  });

  it("AuthorMismatchError は entryId / 両者の email を持つ", async () => {
    const adaProv = new LocalFolderSharedProvider("/tmp/shared", { email: ada.email });
    const entry = makeEntry({ author: ada });
    await adaProv.write(entry, new TextEncoder().encode("x"));

    const malloryProv = new LocalFolderSharedProvider("/tmp/shared", { email: mallory.email });
    try {
      await malloryProv.delete(entry.id);
      expect.fail("Should have thrown");
    } catch (e) {
      expect(e).toBeInstanceOf(AuthorMismatchError);
      const ame = e as AuthorMismatchError;
      expect(ame.entryId).toBe(entry.id);
      expect(ame.entryAuthorEmail).toBe(ada.email);
      expect(ame.callerEmail).toBe(mallory.email);
    }
  });
});

describe("共有フォルダの読み込みの検証（すり替え・なりすまし）", () => {
  it("blob の get は、中身が ref.hash と違えば例外（すり替え）", async () => {
    const blobProv = new LocalFolderBlobProvider("/tmp/blobs");
    const ref = await blobProv.put(new TextEncoder().encode("original"));
    fs.blobs.set(ref.hash, btoa("tampered"));
    await expect(blobProv.get(ref)).rejects.toThrow(/hash mismatch/);
    await expect(blobProv.url(ref)).rejects.toThrow(/hash mismatch/);
  });

  it("list は競合コピー（同じ中身の複製）があっても本物を 1 件だけ返す", async () => {
    const provider = new LocalFolderSharedProvider("/tmp/shared", { email: author.email });
    const entry = makeEntry();
    await provider.write(entry, new TextEncoder().encode("本物"));
    const key = [...fs.entries.keys()].find((k) => k.endsWith(entry.id))!;
    // 別名のファイル（競合コピー）に同じ中身を置く
    fs.entries.set(key.replace(entry.id, "0194aaaa-0000-7000-8000-000000000000"), fs.entries.get(key)!);
    const other = makeEntry();
    await provider.write(other, new TextEncoder().encode("無関係"));
    const ids = (await provider.list("note")).map((e) => e.id).sort();
    expect(ids).toEqual([entry.id, other.id].sort());
  });

  it("list は同じ id を名乗る別内容の影を捨て、ファイル名が id の本物を残す", async () => {
    const provider = new LocalFolderSharedProvider("/tmp/shared", { email: author.email });
    const entry = makeEntry();
    await provider.write(entry, new TextEncoder().encode("本物"));
    const key = [...fs.entries.keys()].find((k) => k.endsWith(entry.id))!;
    const shadow = JSON.parse(fs.entries.get(key)!);
    shadow.body_base64 = btoa("tampered");
    fs.entries.set(key.replace(entry.id, "0194aaaa-0000-7000-8000-000000000000"), JSON.stringify(shadow));
    const list = await provider.list("note");
    expect(list.map((e) => e.id)).toEqual([entry.id]);
  });

  it("list は本物が unshared（tombstone）のとき、同じ id を名乗る active な影を出さない", async () => {
    const provider = new LocalFolderSharedProvider("/tmp/shared", { email: author.email });
    const entry = makeEntry();
    await provider.write(entry, new TextEncoder().encode("本物"));
    const key = [...fs.entries.keys()].find((k) => k.endsWith(entry.id))!;
    const active = fs.entries.get(key)!;
    const tomb = JSON.parse(active);
    tomb.entry.status = "unshared";
    fs.entries.set(key, JSON.stringify(tomb));
    fs.entries.set(key.replace(entry.id, "0194aaaa-0000-7000-8000-000000000000"), active);
    expect(await provider.list("note")).toEqual([]);
  });

  it("list は本物のファイルが無いまま同じ id が並ぶものを全部捨てる", async () => {
    const provider = new LocalFolderSharedProvider("/tmp/shared", { email: author.email });
    const entry = makeEntry();
    await provider.write(entry, new TextEncoder().encode("x"));
    const key = [...fs.entries.keys()].find((k) => k.endsWith(entry.id))!;
    const json = fs.entries.get(key)!;
    fs.entries.delete(key);
    fs.entries.set(key.replace(entry.id, "0194aaaa-0000-7000-8000-000000000000"), json);
    fs.entries.set(key.replace(entry.id, "0194bbbb-0000-7000-8000-000000000000"), json);
    expect(await provider.list("note")).toEqual([]);
  });

  it("list は uuidv7 でない id の entry を捨てる", async () => {
    const provider = new LocalFolderSharedProvider("/tmp/shared", { email: author.email });
    const entry = makeEntry();
    await provider.write(entry, new TextEncoder().encode("x"));
    const key = [...fs.entries.keys()].find((k) => k.endsWith(entry.id))!;
    const stored = JSON.parse(fs.entries.get(key)!);
    stored.entry.id = "../../etc/passwd";
    fs.entries.set(key, JSON.stringify(stored));
    expect(await provider.list("note")).toEqual([]);
  });

  it("read は、ファイル名の id と中身の id が違うものを断る", async () => {
    const provider = new LocalFolderSharedProvider("/tmp/shared", { email: author.email });
    const entry = makeEntry();
    await provider.write(entry, new TextEncoder().encode("x"));
    const key = [...fs.entries.keys()].find((k) => k.endsWith(entry.id))!;
    const stored = JSON.parse(fs.entries.get(key)!);
    stored.entry.id = makeEntry().id;
    fs.entries.set(key, JSON.stringify(stored));
    await expect(provider.read(entry.id)).rejects.toThrow(/id mismatch/);
  });
});

describe("LocalFolderSharedProvider.list の読み落としの伝え方", () => {
  const id = "0192a000-0000-7000-8000-000000000001";
  const bad = "0192a000-0000-7000-8000-000000000002";
  const json = JSON.stringify({
    entry: {
      id,
      type: "note",
      author,
      created_at: "2026-01-01T00:00:00.000Z",
      updated_at: "2026-01-01T00:00:00.000Z",
      hash: "sha256:x",
      prov: { derived_from: [] },
    },
    body_base64: "",
  });

  function respond(value: unknown) {
    invokeMock.mockReset();
    invokeMock.mockImplementation(async () => value);
  }

  it("読めなかった id と打ち切りを onSkipped で返し、読めたものは一覧に出す", async () => {
    respond({ entries: [json], skipped: [bad], truncated: true });
    const onUnreadable = vi.fn();
    const onSkipped = vi.fn();
    const list = await new LocalFolderSharedProvider("/r").list("note", onUnreadable, onSkipped);
    expect(list.map((e) => e.id)).toEqual([id]);
    expect(onSkipped).toHaveBeenCalledWith({ skippedIds: [bad], truncated: true });
    expect(onUnreadable).not.toHaveBeenCalled();
  });

  it("onSkipped を渡さない呼び出し元には onUnreadable で伝える", async () => {
    respond({ entries: [], skipped: [bad], truncated: false });
    const onUnreadable = vi.fn();
    await new LocalFolderSharedProvider("/r").list("note", onUnreadable);
    expect(onUnreadable).toHaveBeenCalledTimes(1);
  });

  it("配列だけの形でも読める", async () => {
    respond([json]);
    const onSkipped = vi.fn();
    const list = await new LocalFolderSharedProvider("/r").list("note", undefined, onSkipped);
    expect(list.map((e) => e.id)).toEqual([id]);
    expect(onSkipped).not.toHaveBeenCalled();
  });

  it("どちらの形でもない応答は、空の一覧にせず失敗にする", async () => {
    respond(null);
    await expect(new LocalFolderSharedProvider("/r").list("note")).rejects.toThrow();
  });
});
