// ストレージ API（Docker / セルフホスト Web 用）
//
// クライアント（ServerFilesystemProvider）が叩く REST エンドポイント。
// Vercel モードではディスクが永続化されないため capabilities=false を返す。
//
// レイアウト:
//   <DATA_DIR>/notes/*.json
//   <DATA_DIR>/wiki/*.json
//   <DATA_DIR>/skills/*.json
//   <DATA_DIR>/media/<id>.<ext>   (バイナリ)
//   <DATA_DIR>/media/<id>.meta.json (name, mimeType, createdTime)
//   <DATA_DIR>/appdata/<key>.json  （`:` → %3A、`%` → %25 に符号化したファイル名）
//
// 認証: 環境変数 GRAPHIUM_AUTH_TOKEN がセットされていれば、
//       X-Graphium-Token ヘッダーが一致するリクエストのみ許可する。

import { Hono } from "hono";
import {
  readFileSync,
  writeFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  statSync,
  renameSync,
  unlinkSync,
} from "node:fs";
import { join, extname, basename } from "node:path";
import type { Context, Next } from "hono";
import { getServerMode } from "../config/models.js";
import { writePrivateFileSync } from "../host/node.js";
import { getAuthToken, isRequestAuthorized } from "../auth-token.js";
import { safeMediaType } from "../../lib/safe-media-type.js";
import { isValidAppDataKey } from "../../lib/storage/app-data-key.js";
import {
  appDataFileName,
  appDataKeyFromFileName,
  legacyAppDataFileName,
} from "../app-data-file-name.js";

type FileInfo = {
  id: string;
  name: string;
  modifiedTime: string;
  createdTime: string;
};

type MediaInfo = {
  id: string;
  name: string;
  mimeType: string;
  createdTime: string;
};

type MediaMeta = {
  name: string;
  mimeType: string;
  createdTime: string;
};

const UNKNOWN_MEDIA_TYPE = "application/octet-stream";

function resolveDataDir(): string {
  return process.env.DATA_DIR ?? join(process.cwd(), "data");
}

function ensureDir(path: string): void {
  // DATA_DIR そのものを新しく作るときは本人だけが入れる権限で作る（config/models.ts の ensureDataDir と同じ）。
  // 既存のフォルダの権限は変えない
  if (existsSync(path)) return;
  // 子フォルダの recursive mkdir に巻き込まれて 755 で作られないよう、DATA_DIR を先に 0o700 で作る
  const root = resolveDataDir();
  if (!existsSync(root)) mkdirSync(root, { recursive: true, mode: 0o700 });
  if (path !== root) mkdirSync(path, { recursive: true });
}

function subdir(name: string): string {
  const dir = join(resolveDataDir(), name);
  ensureDir(dir);
  return dir;
}

// Windows の予約名（拡張子付きでも同じ。CON.txt は CON として扱われ、開くと固まる）
const WINDOWS_RESERVED_NAME_RE = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i;

function safeId(id: string, allowColon = false, platform: NodeJS.Platform = process.platform): string {
  // パストラバーサル防止: スラッシュ・バックスラッシュ・ヌル文字を拒否。
  // ':' は Windows の代替データストリーム（file.json:stream）になり、予約名（CON / PRN / AUX / NUL /
  // COM1-9 / LPT1-9、拡張子付きも）は開くと固まる。どちらも Windows でだけ起きるので、Windows でだけ拒否する。
  // macOS / Linux では 1 要素のままで外へ出ず、既存のデータに `wiki:<id>.json` のような名前が
  // 残っていることがあるので、拒否すると開くことも消すこともできなくなる
  // （Windows では ':' は代替データストリームの指定になり、"wiki:<id>.json" という名前のファイルにはならない）。
  // appdata のキーは ":" を含む正規のキー（appDataFileName が符号化して保存する）なので allowColon で通す
  const windows = platform === "win32";
  if (
    !id ||
    id.includes("/") ||
    id.includes("\\") ||
    id.includes("\0") ||
    (windows && !allowColon && id.includes(":")) ||
    id.startsWith(".") ||
    (windows && WINDOWS_RESERVED_NAME_RE.test(id))
  ) {
    throw new Error("Invalid file ID");
  }
  return id;
}

function listJsonFiles(dir: string): FileInfo[] {
  if (!existsSync(dir)) return [];
  const entries = readdirSync(dir);
  const files: FileInfo[] = [];
  for (const name of entries) {
    if (!name.endsWith(".json")) continue;
    const path = join(dir, name);
    const st = statSync(path);
    if (!st.isFile()) continue;
    files.push({
      id: name.slice(0, -".json".length),
      name,
      modifiedTime: st.mtime.toISOString(),
      createdTime: (st.birthtime ?? st.ctime).toISOString(),
    });
  }
  files.sort((a, b) => b.modifiedTime.localeCompare(a.modifiedTime));
  return files;
}

const docTypes: Array<{ slug: string; sub: string }> = [
  { slug: "notes", sub: "notes" },
  { slug: "wiki", sub: "wiki" },
  { slug: "skills", sub: "skills" },
];

const app = new Hono();

// capabilities のルートそのものだけ（/api/storage/<何か>/capabilities は含めない）。
// 単体でマウントされた場合（/capabilities）と app.ts の /api/storage 配下の両方を見る
function isCapabilitiesRequest(c: Context): boolean {
  if (c.req.method !== "GET" && c.req.method !== "HEAD") return false;
  const p = c.req.path.replace(/(?<!\/)\/+$/, "");
  return p === "/capabilities" || p === "/api/storage/capabilities";
}

// 認証ミドルウェア（app.ts の共通ミドルウェアと同じ照合。単体でマウントされても守れるよう残す）
async function authMiddleware(c: Context, next: Next) {
  // 機能検出は合言葉が要るかを知らせる口なので素通し（app.ts と同じ）
  if (isCapabilitiesRequest(c)) {
    await next();
    return;
  }
  if (!isRequestAuthorized(c)) {
    return c.json({ error: "Authentication failed" }, 401);
  }
  await next();
}

// Vercel モードはディスクが永続しない公開 API。capabilities（serverStorage:false を返す）以外は
// 提供しない（書き込み可能なファイルシステムで動くと、保存した中身をこのオリジンで配ってしまう）
app.use("*", async (c, next) => {
  if (getServerMode() === "vercel" && !isCapabilitiesRequest(c)) {
    return c.json({ error: "Storage is not available" }, 404);
  }
  await next();
});

app.use("*", authMiddleware);

// 機能検出
app.get("/capabilities", (c) => {
  const serverStorage = getServerMode() !== "vercel";
  return c.json({
    serverStorage,
    // デスクトップ版の合言葉はアプリが自動で付ける（画面に入力欄は出さない）ので「要る」と返さない
    requiresAuth: !!getAuthToken() && process.env.GRAPHIUM_DESKTOP !== "1",
  });
});

// --- ドキュメント CRUD（notes / wiki / skills） ---

for (const { slug, sub } of docTypes) {
  app.get(`/${slug}`, (c) => {
    return c.json(listJsonFiles(subdir(sub)));
  });

  app.get(`/${slug}/:id`, (c) => {
    try {
      const id = safeId(c.req.param("id"));
      const path = join(subdir(sub), `${id}.json`);
      if (!existsSync(path)) return c.json({ error: "File not found" }, 404);
      return c.body(readFileSync(path, "utf-8"), 200, {
        "content-type": "application/json",
      });
    } catch (e) {
      return c.json({ error: String(e) }, 400);
    }
  });

  app.put(`/${slug}/:id`, async (c) => {
    try {
      const id = safeId(c.req.param("id"));
      const body = await c.req.text();
      // バリデーション: JSON として有効か
      JSON.parse(body);
      writeFileSync(join(subdir(sub), `${id}.json`), body, "utf-8");
      return c.json({ ok: true });
    } catch (e) {
      return c.json({ error: String(e) }, 400);
    }
  });

  app.delete(`/${slug}/:id`, (c) => {
    try {
      const id = safeId(c.req.param("id"));
      const path = join(subdir(sub), `${id}.json`);
      if (existsSync(path)) unlinkSync(path);
      return c.json({ ok: true });
    } catch (e) {
      return c.json({ error: String(e) }, 400);
    }
  });
}

// --- メディア ---

function mediaMetaPath(id: string): string {
  return join(subdir("media"), `${id}.meta.json`);
}

/**
 * media/ から id の本体を探す。
 *
 * `<id>.txt` は二通りある: デスクトップ（Rust）が同じフォルダに置く抽出テキストと、
 * このサーバーがアップロードを拡張子のまま保存した `.txt` のデータ素材そのもの
 * （サーバー自身の抽出テキストは media-text/ に置くので media/ には書かない）。
 * 本体として `.txt` 以外を優先し、それが無く、メタデータがテキストの素材を指すときだけ
 * `<id>.txt` を本体とみなす（以前は一律に除外していて、.txt のデータ素材が 404 になった）。
 */
function findMediaFile(id: string): string | null {
  const dir = subdir("media");
  if (!existsSync(dir)) return null;
  const entries = readdirSync(dir);
  // 点を含む古い id（拡張子なしで保存したもの）は、その id のメタデータがあるときだけ名前そのものを本体とみなす。
  // （別の素材の本体のファイル名と取り違えないため）
  const dottedId = entries.includes(`${id}.meta.json`);
  let txt: string | null = null;
  for (const name of entries) {
    if (name.endsWith(".meta.json") || name.endsWith(".transcript.json") || name.endsWith(".cleanup.json") || name.endsWith(".summary.json") || name.endsWith(".tmp")) continue;
    // 最後の拡張子を外した残りが id と同じものだけ（`<id>.<別の語>.<拡張子>` は別の素材）
    if (name.slice(0, name.length - extname(name).length) !== id && !(name === id && dottedId)) continue;
    if (name === `${id}.txt`) {
      txt = name;
      continue;
    }
    return join(dir, name);
  }
  if (txt && isTextMediaMeta(readMediaMeta(id))) return join(dir, txt);
  return null;
}

/** メタデータがテキストの素材（.txt のデータ素材）を指すか */
function isTextMediaMeta(meta: MediaMeta | null): boolean {
  if (!meta) return false;
  // 名前も種類も読めないときは、本体を失わないようにテキストの素材とみなす
  if (!meta.name && meta.mimeType === UNKNOWN_MEDIA_TYPE) return true;
  return meta.mimeType.startsWith("text/") || extname(meta.name).toLowerCase() === ".txt";
}

/** 大文字小文字だけが違う別の素材があるか（区別しないファイルシステムでは同じファイルになる） */
function hasCaseVariant(id: string): boolean {
  const lower = id.toLowerCase();
  return readdirSync(subdir("media")).some((name) => {
    const other = name.endsWith(".meta.json")
      ? name.slice(0, -".meta.json".length)
      : name.slice(0, name.length - extname(name).length);
    return other !== id && other.toLowerCase() === lower;
  });
}

/** その id のメタデータが、大文字小文字まで同じ名前で置かれているか（区別しないファイルシステム向け） */
function hasExactMediaMeta(id: string): boolean {
  const dir = subdir("media");
  return existsSync(dir) && readdirSync(dir).includes(`${id}.meta.json`);
}

function readMediaMeta(id: string): MediaMeta | null {
  const p = mediaMetaPath(id);
  if (!existsSync(p)) return null;
  try {
    const parsed = JSON.parse(readFileSync(p, "utf-8")) as Partial<Record<keyof MediaMeta, unknown>> | null;
    // 文字列でない欄は補う（1 件の壊れたメタデータで一覧全体を失敗させない）。ファイルは書き換えない。
    // 名前は空にして返し、一覧が本体のファイル名で埋める
    const text = (v: unknown) => (typeof v === "string" ? v : null);
    return {
      name: text(parsed?.name) ?? "",
      mimeType: text(parsed?.mimeType) ?? UNKNOWN_MEDIA_TYPE,
      createdTime: text(parsed?.createdTime) ?? statSync(p).mtime.toISOString(),
    };
  } catch {
    return null;
  }
}

/** 保存してあるメタデータを、書いてあるとおりに読む（オブジェクトでなければ null）。書き戻すとき用 */
function readStoredMediaMeta(id: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(readFileSync(mediaMetaPath(id), "utf-8"));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function fallbackMediaName(id: string): string {
  const path = findMediaFile(id);
  return path ? basename(path) : id;
}

// 新しく受ける素材の id の形（画面は UUID を送る）。既にあるファイルを扱う口には当てない
const NEW_MEDIA_ID_RE = /^[A-Za-z0-9_-]{1,128}$/;

/** 本体のファイルに付ける拡張子。.tmp は本体とみなされないので別の拡張子にする（表示の名前は meta の name） */
function storedExtension(name: string): string {
  const ext = extname(name);
  if (!/^\.[A-Za-z0-9]{1,16}$/.test(ext)) return "";
  return ext.toLowerCase() === ".tmp" ? ".bin" : ext;
}

// 素材の一時ファイル名を重ねないための通し番号
let mediaTmpSeq = 0;

app.get("/media", (c) => {
  const dir = subdir("media");
  if (!existsSync(dir)) return c.json([]);
  const entries = readdirSync(dir);
  const items: MediaInfo[] = [];
  for (const name of entries) {
    if (!name.endsWith(".meta.json")) continue;
    const id = name.slice(0, -".meta.json".length);
    const meta = readMediaMeta(id);
    if (!meta) continue;
    items.push({
      id,
      name: meta.name || fallbackMediaName(id),
      mimeType: meta.mimeType,
      createdTime: meta.createdTime,
    });
  }
  items.sort((a, b) => b.createdTime.localeCompare(a.createdTime));
  return c.json(items);
});

// アップロード: multipart/form-data または application/octet-stream + クエリ
app.post("/media", async (c) => {
  try {
    const id = c.req.query("id") ?? crypto.randomUUID();
    safeId(id);
    // 点を含む id は別の素材のメタデータや本体の名前に重なる
    if (!NEW_MEDIA_ID_RE.test(id) || hasCaseVariant(id)) throw new Error("Invalid file ID");
    const ct = c.req.header("content-type") ?? "";
    let bytes: Uint8Array;
    let name: string;
    let mimeType: string;
    if (ct.startsWith("multipart/form-data")) {
      const form = await c.req.formData();
      const file = form.get("file");
      if (!(file instanceof File)) {
        return c.json({ error: "The file field is required" }, 400);
      }
      const buffer = await file.arrayBuffer();
      bytes = new Uint8Array(buffer);
      name = file.name;
      mimeType = file.type || "application/octet-stream";
    } else {
      const buffer = await c.req.arrayBuffer();
      bytes = new Uint8Array(buffer);
      name = c.req.query("name") ?? id;
      mimeType = ct || "application/octet-stream";
    }
    const filename = `${id}${storedExtension(name)}`;
    // 新しい本体を一時名で書けてから、古い本体を消して置き換える（書けなければ古い本体が残る）。
    // 拡張子が変わる可能性があるので、置き換える前に今の本体を探して消す
    const tmp = join(subdir("media"), `${id}.upload-${process.pid}-${mediaTmpSeq++}.tmp`);
    try {
      writeFileSync(tmp, bytes);
      const existing = findMediaFile(id);
      if (existing) unlinkSync(existing);
      renameSync(tmp, join(subdir("media"), filename));
    } finally {
      if (existsSync(tmp)) unlinkSync(tmp);
    }
    const meta: MediaMeta = {
      name,
      mimeType,
      createdTime: new Date().toISOString(),
    };
    writeFileSync(mediaMetaPath(id), JSON.stringify(meta), "utf-8");
    return c.json({ id, name, mimeType, url: `media-server://${id}` });
  } catch (e) {
    return c.json({ error: String(e) }, 400);
  }
});

app.get("/media/:id", (c) => {
  try {
    const id = safeId(c.req.param("id"));
    const path = findMediaFile(id);
    if (!path) return c.json({ error: "Media not found" }, 404);
    const meta = readMediaMeta(id);
    const data = readFileSync(path);
    return c.body(new Uint8Array(data), 200, {
      // 保存してある種類は取り込んだ側の申告。文書やスクリプトとして解釈されない形にして返す
      "content-type": safeMediaType(meta?.mimeType),
      "cache-control": "private, max-age=86400",
    });
  } catch (e) {
    return c.json({ error: String(e) }, 400);
  }
});

app.patch("/media/:id", async (c) => {
  try {
    const id = safeId(c.req.param("id"));
    const meta = hasExactMediaMeta(id) ? readMediaMeta(id) : null;
    if (!meta) return c.json({ error: "Media not found" }, 404);
    const body = await c.req.json<{ name?: string } | null>();
    if (typeof body?.name === "string" && body.name.trim()) {
      // 名前だけを書き換える。ほかの欄（デスクトップ版や MCP が書いた id・録音のトラックや無音の区間など）は残す
      const stored = readStoredMediaMeta(id);
      const next = stored ? { ...stored, name: body.name.trim() } : { ...meta, name: body.name.trim() };
      writeFileSync(mediaMetaPath(id), JSON.stringify(next), "utf-8");
    }
    return c.json({ ok: true });
  } catch (e) {
    return c.json({ error: String(e) }, 400);
  }
});

app.delete("/media/:id", (c) => {
  try {
    const id = safeId(c.req.param("id"));
    const file = findMediaFile(id);
    if (file) unlinkSync(file);
    if (hasExactMediaMeta(id)) unlinkSync(mediaMetaPath(id));
    return c.json({ ok: true });
  } catch (e) {
    return c.json({ error: String(e) }, 400);
  }
});

// --- メディア原文テキスト（B-persist: URL Reader 原文などの永続保存） ---
// バイナリメディア（media/）とは別チャネルで <DATA_DIR>/media-text/<id>.txt に置く。
// ノート内参照 grounding で URL 引用時に LLM 加工前の原語原文をオフラインでも参照するため。

app.get("/media-text/:id", (c) => {
  try {
    const id = safeId(c.req.param("id"));
    const path = join(subdir("media-text"), `${id}.txt`);
    if (!existsSync(path)) return c.json({ error: "Text not found" }, 404);
    return c.body(readFileSync(path, "utf-8"), 200, {
      "content-type": "text/plain; charset=utf-8",
    });
  } catch (e) {
    return c.json({ error: String(e) }, 400);
  }
});

app.put("/media-text/:id", async (c) => {
  try {
    const id = safeId(c.req.param("id"));
    const body = await c.req.text();
    writeFileSync(join(subdir("media-text"), `${id}.txt`), body, "utf-8");
    return c.json({ ok: true });
  } catch (e) {
    return c.json({ error: String(e) }, 400);
  }
});

// 素材の削除に追随して原文テキスト・プレビューキャッシュを消す。存在しなくても 200。
app.delete("/media-text/:id", (c) => {
  try {
    const id = safeId(c.req.param("id"));
    const path = join(subdir("media-text"), `${id}.txt`);
    if (existsSync(path)) unlinkSync(path);
    return c.json({ ok: true });
  } catch (e) {
    return c.json({ error: String(e) }, 400);
  }
});

// --- アプリデータ（インデックスファイル等の内部メタデータ） ---

// prefix で始まるキーの一覧（拡張子 .json を外す。.json 以外・ディレクトリは無視）
app.get("/appdata", (c) => {
  const prefix = c.req.query("prefix");
  if (!isValidAppDataKey(prefix)) return c.json({ error: "Invalid prefix" }, 400);
  try {
    const keys = readdirSync(subdir("appdata"), { withFileTypes: true })
      .filter((e) => e.isFile() && e.name.endsWith(".json"))
      .map((e) => appDataKeyFromFileName(e.name.slice(0, -".json".length)))
      .filter((k) => k.startsWith(prefix) && isValidAppDataKey(k));
    return c.json({ keys });
  } catch (e) {
    return c.json({ error: String(e) }, 500);
  }
});

// 実ファイルを削除する。無ければ成功扱い
app.delete("/appdata/:key", (c) => {
  const key = c.req.param("key");
  if (!isValidAppDataKey(key)) return c.json({ error: "Invalid key" }, 400);
  try {
    const dir = subdir("appdata");
    const names = [appDataFileName(key)];
    // `:` を含むキーは旧来の名前も消す
    if (key.includes(":")) names.push(`${key}.json`);
    for (const name of names) {
      const path = join(dir, name);
      if (existsSync(path)) unlinkSync(path);
    }
    return c.json({ ok: true });
  } catch (e) {
    return c.json({ error: String(e) }, 500);
  }
});

app.get("/appdata/:key", (c) => {
  try {
    const key = safeId(c.req.param("key"), true);
    const dir = subdir("appdata");
    const path = join(dir, appDataFileName(key));
    let text: string;
    if (existsSync(path)) {
      text = readFileSync(path, "utf-8");
    } else {
      // 旧来の名前（Windows では ADS）から読み、見つかれば新しい名前へ移す。旧ファイルは消さない
      const legacy = legacyAppDataFileName(key);
      if (!legacy) return c.json(null);
      try {
        text = readFileSync(join(dir, legacy), "utf-8");
      } catch {
        return c.json(null);
      }
      writeFileSync(path, text, "utf-8");
    }
    return c.body(text, 200, {
      "content-type": "application/json",
    });
  } catch (e) {
    return c.json({ error: String(e) }, 400);
  }
});

// appData の一時ファイル名を重ねないための通し番号
let appDataTmpSeq = 0;

app.put("/appdata/:key", async (c) => {
  try {
    const key = safeId(c.req.param("key"), true);
    const body = await c.req.text();
    JSON.parse(body); // バリデーション
    // 一時ファイルに書いてから置き換える（書いている間に空のファイルを読ませない）。
    // 一時ファイルは .json で終わらないので一覧に出ない
    const path = join(subdir("appdata"), appDataFileName(key));
    const tmp = `${path}.tmp-${process.pid}-${appDataTmpSeq++}`;
    try {
      writePrivateFileSync(tmp, body);
      renameSync(tmp, path);
    } catch (e) {
      if (existsSync(tmp)) unlinkSync(tmp);
      throw e;
    }
    return c.json({ ok: true });
  } catch (e) {
    return c.json({ error: String(e) }, 400);
  }
});

export default app;
