// 装置・ロボットからの書き込み API（装置の制御ソフト → sidecar → アプリ）
//
// 装置が送った 1 回の実行の結果を DATA_DIR/instrument/inbox/<id>.json に置くだけの受け口。
// ノートへの書き込みはアプリ（features/instrument-runs）だけが、利用者が「取り込む」を押したときに行う。
// sidecar とアプリの 2 者がノート・索引を書くと、まるごと上書きの保存で片方が消える（clip と同じ理由）。
// 設計: docs/internal/instrument-write-design-2026-12.md
//
// 認証は 2 系統:
//   - 装置向け（POST /runs・GET /ping）: 装置ごとの合言葉（X-Graphium-Instrument-Token: "<装置 id>.<秘密>"）。
//     秘密はハッシュ（SHA-256）だけを保存し、平文は登録したときに 1 度だけ画面に出す。
//     装置はブラウザではないので Origin を付けない。Web ページからの書き込みは app.ts の
//     isAllowedWriteOrigin（Origin つきは断る）と、CORS の許可ヘッダーにこの合言葉を入れないことで止まる
//   - アプリ向け（/devices・/inbox）: storage API と同じ GRAPHIUM_AUTH_TOKEN（セルフホスト・デスクトップ）
//
// 送ってくる値は信じない: id・受け取り時刻・装置名はここで付ける。重複の鍵は装置ごとに分ける
// （別の装置が同じ鍵で先に送って、正規の結果を潰せないように）。
//
// レイアウト:
//   <DATA_DIR>/instrument/devices.json      登録した装置（合言葉はハッシュ。0600）
//   <DATA_DIR>/instrument/inbox/<id>.json   受け取り待ちの実行（0600）

import { Hono } from "hono";
import type { Context, Next } from "hono";
import { bodyLimit } from "hono/body-limit";
import {
  existsSync,
  mkdirSync,
  rmSync,
  statSync,
  readFileSync,
  readdirSync,
  unlinkSync,
  writeFileSync,
  renameSync,
  chmodSync,
} from "node:fs";
import { join } from "node:path";
import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { getServerMode } from "../config/models.js";
import { isRequestAuthorized } from "../auth-token.js";

/** 登録した装置（保存する形。合言葉の平文は持たない） */
type StoredDevice = {
  id: string;
  name: string;
  /** 秘密の SHA-256（16 進） */
  tokenHash: string;
  createdAt: string;
};

/** 画面に返す装置 */
export type InstrumentDevice = Omit<StoredDevice, "tokenHash">;

/** queued・running は「まだ終わっていない」。同じ idempotencyKey で送り直すと、受け取り待ちの実行が置き換わる */
export type InstrumentRunStatus = "queued" | "running" | "succeeded" | "failed" | "aborted" | "unknown";
export type InstrumentParamValue = string | number | boolean;

/** 受け取り待ちの 1 回の実行（装置から届いた形を整えたもの） */
export type InstrumentRun = {
  id: string;
  deviceId: string;
  /** 受け取った時点の装置名（あとで装置を消しても、取り込みの来歴に名前が残るように） */
  deviceName: string;
  /** まとめ先の名前。装置ごとの名前空間（ほかの装置の同じ名前とは混ざらない） */
  series: string;
  title: string;
  status: InstrumentRunStatus;
  startedAt?: string;
  endedAt?: string;
  parameters: Record<string, InstrumentParamValue>;
  /** 結果の表（CSV / TSV の文字列。表にするのはアプリ）。一覧（GET /inbox）では省き、1 件ずつ読む口で返す */
  table?: string;
  /** 結果の表の文字数（一覧で表を省いたときの目安） */
  tableChars?: number;
  note?: string;
  /** 装置が付けた重複の鍵（装置ごと） */
  idempotencyKey?: string;
  receivedAt: string;
  /** 同じ鍵で送り直して置き換えた時刻（置き換えていなければ無い） */
  updatedAt?: string;
};

// 上限（設計メモ §7 の表と揃える）
export const INSTRUMENT_LIMITS = {
  body: 1024 * 1024,
  name: 100,
  series: 120,
  title: 300,
  note: 10_000,
  table: 500_000,
  idempotencyKey: 128,
  paramCount: 50,
  paramKey: 80,
  paramValue: 500,
  devices: 50,
  /** 装置ごとの受け取り待ちの件数。黙って消さず、超えたら送る側に断りを返す */
  inboxPerDevice: 1000,
  inboxTotal: 5000,
  /** 受け取り待ちの大きさ（バイト）。件数だけでは 1 件 50 万字 × 件数で数 GB 溜められるため */
  inboxBytesPerDevice: 50 * 1024 * 1024,
  inboxBytesTotal: 200 * 1024 * 1024,
} as const;

function dataDir(): string {
  return process.env.DATA_DIR ?? join(process.cwd(), "data");
}

function ensureDir(dir: string): string {
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true, mode: 0o700 });
  return dir;
}

function rootDir(): string {
  return ensureDir(join(dataDir(), "instrument"));
}

function inboxDir(): string {
  return ensureDir(join(rootDir(), "inbox"));
}

/**
 * 受け取り待ちの置き方: inbox/<装置 id>/ に、1 実行あたり
 *   <実行 id>.json      要約（題・シリーズ・状態・時刻。上限つきの短い欄だけなので 1 件は小さい）
 *   <実行 id>.body.json パラメーターとメモ
 *   <実行 id>.csv       結果の表
 * 装置ごとに分けるのは、件数と大きさをディレクトリの一覧と stat だけで数えるため（中身を読まない）。
 * 要約を分けるのは、一覧（10 秒ごとに読まれる）でパラメーター・メモ・表を読まないため。
 */
function deviceInboxDir(deviceId: string): string {
  return join(inboxDir(), deviceId);
}

type InboxUsage = { count: number; bytes: number };

function usageOf(dir: string): InboxUsage {
  if (!existsSync(dir)) return { count: 0, bytes: 0 };
  let count = 0;
  let bytes = 0;
  for (const name of readdirSync(dir)) {
    if (!RUN_FILE_RE.test(name)) continue;
    if (RUN_SUMMARY_RE.test(name)) count++;
    try {
      bytes += statSync(join(dir, name)).size;
    } catch {
      // 消えた直後のファイルは数えない
    }
  }
  return { count, bytes };
}

function deviceDirs(): string[] {
  return readdirSync(inboxDir()).filter((n) => DEVICE_ID_RE.test(n));
}

function devicesPath(): string {
  return join(rootDir(), "devices.json");
}

/** 別名で書いておく（まだ置き換えない）。返すのは別名のパス */
function stagePrivate(path: string, text: string): string {
  const tmp = `${path}.${randomBytes(4).toString("hex")}.tmp`;
  writeFileSync(tmp, text, { encoding: "utf8", mode: 0o600 });
  try {
    chmodSync(tmp, 0o600);
  } catch {
    // Windows 等で失敗しても動作は続ける
  }
  return tmp;
}

function writePrivate(path: string, text: string): void {
  // 書きかけのファイルを読ませないよう、別名で書いてから置き換える
  renameSync(stagePrivate(path, text), path);
}

/**
 * 複数のファイルを、全部書けたときだけ置き換える。
 * 途中で書けなければ（ディスクが満杯など）別名のファイルを消して投げ、前のファイルはそのまま残す。
 */
function writePrivateAll(files: Array<{ path: string; text: string }>): void {
  const staged: Array<{ tmp: string; path: string }> = [];
  try {
    for (const f of files) staged.push({ tmp: stagePrivate(f.path, f.text), path: f.path });
  } catch (e) {
    for (const s of staged) {
      try {
        unlinkSync(s.tmp);
      } catch {
        // 消せなくても、上限の勘定は装置を消せば戻る
      }
    }
    throw e;
  }
  for (const s of staged) renameSync(s.tmp, s.path);
}

function readDevices(): StoredDevice[] {
  const path = devicesPath();
  if (!existsSync(path)) return [];
  try {
    const body = JSON.parse(readFileSync(path, "utf8")) as { devices?: unknown };
    if (!Array.isArray(body.devices)) return [];
    return body.devices.filter(
      (d): d is StoredDevice =>
        !!d && typeof d.id === "string" && typeof d.name === "string" && typeof d.tokenHash === "string",
    );
  } catch {
    return [];
  }
}

function writeDevices(devices: StoredDevice[]): void {
  writePrivate(devicesPath(), JSON.stringify({ version: 1, devices }));
}

function sha256Hex(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

/** 制御文字（改行・タブは残す）を落として長さで切る */
function cleanText(value: unknown, max: number): string {
  if (typeof value !== "string") return "";
  // eslint-disable-next-line no-control-regex
  return value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "").slice(0, max);
}

/** 1 行の文字列（改行・タブも落とす） */
function cleanLine(value: unknown, max: number): string {
  // eslint-disable-next-line no-control-regex
  return cleanText(value, max * 2).replace(/[\t\r\n]+/g, " ").trim().slice(0, max);
}

const DEVICE_ID_RE = /^[0-9a-f]{32}$/;
const RUN_ID_RE = /^[0-9a-f]{32}$/;
/** 受け取り待ちのファイル: 要約（.json）・本文（.body.json: パラメーターとメモ）・結果の表（.csv） */
const RUN_FILE_RE = /^[0-9a-f]{32}\.(json|body\.json|csv)$/;
/** 1 実行に 1 つある要約のファイル（件数はこれで数える） */
const RUN_SUMMARY_RE = /^[0-9a-f]{32}\.json$/;
const KEY_RE = /^[A-Za-z0-9._:-]+$/;

/**
 * 合言葉を照合し、当たった装置を返す。形は "<装置 id>.<秘密>"。
 * 装置 id で引いてから、秘密のハッシュを定数時間で比べる。
 */
export function deviceForToken(token: string | undefined, devices: StoredDevice[] = readDevices()): StoredDevice | null {
  if (!token) return null;
  const dot = token.indexOf(".");
  if (dot <= 0) return null;
  const id = token.slice(0, dot);
  const secret = token.slice(dot + 1);
  if (!DEVICE_ID_RE.test(id) || secret.length < 32 || secret.length > 128) return null;
  const device = devices.find((d) => d.id === id);
  if (!device) return null;
  const given = Buffer.from(sha256Hex(secret), "hex");
  const expected = Buffer.from(device.tokenHash, "hex");
  if (given.length !== expected.length || given.length === 0) return null;
  return timingSafeEqual(given, expected) ? device : null;
}

function cleanParameters(value: unknown): Record<string, InstrumentParamValue> {
  const out: Record<string, InstrumentParamValue> = {};
  if (!value || typeof value !== "object" || Array.isArray(value)) return out;
  for (const [rawKey, raw] of Object.entries(value as Record<string, unknown>)) {
    if (Object.keys(out).length >= INSTRUMENT_LIMITS.paramCount) break;
    const key = cleanLine(rawKey, INSTRUMENT_LIMITS.paramKey);
    // プロトタイプの汚染に使われる名前は受けない
    if (!key || key === "__proto__" || key === "constructor" || key === "prototype") continue;
    if (typeof raw === "number") {
      if (Number.isFinite(raw)) out[key] = raw;
    } else if (typeof raw === "boolean") {
      out[key] = raw;
    } else if (typeof raw === "string") {
      out[key] = cleanLine(raw, INSTRUMENT_LIMITS.paramValue);
    }
    // 入れ子・配列・null は受けない（表の 1 マスに収まらない）
  }
  return out;
}

function cleanIso(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : undefined;
}

/** 重複の鍵から作る実行 id（装置ごとに分ける）。鍵が無ければ毎回新しい id */
export function runIdFor(deviceId: string, idempotencyKey: string | undefined): string {
  if (!idempotencyKey) return randomUUID().replace(/-/g, "");
  return sha256Hex(`${deviceId}\u0000${idempotencyKey}`).slice(0, 32);
}

/**
 * 届いた JSON を 1 回の実行に整える。必須の欄（series）が無ければ文字列で理由を返す。
 * id・受け取り時刻・装置名はここで付ける（装置の値は信用しない）。
 */
export function normalizeIncomingRun(
  body: unknown,
  device: Pick<StoredDevice, "id" | "name">,
  now: Date = new Date(),
): InstrumentRun | string {
  if (!body || typeof body !== "object" || Array.isArray(body)) return "body must be a JSON object";
  const b = body as Record<string, unknown>;
  const series = cleanLine(b.series, INSTRUMENT_LIMITS.series);
  if (!series) return "series is required";
  let idempotencyKey: string | undefined;
  if (b.idempotencyKey !== undefined) {
    if (
      typeof b.idempotencyKey !== "string" ||
      b.idempotencyKey.length === 0 ||
      b.idempotencyKey.length > INSTRUMENT_LIMITS.idempotencyKey ||
      !KEY_RE.test(b.idempotencyKey)
    ) {
      return "idempotencyKey must be 1-128 characters of A-Z a-z 0-9 . _ : -";
    }
    idempotencyKey = b.idempotencyKey;
  }
  let table: string | undefined;
  let note: string | undefined;
  const results = b.results;
  if (results && typeof results === "object" && !Array.isArray(results)) {
    const r = results as Record<string, unknown>;
    if (typeof r.table === "string") {
      if (r.table.length > INSTRUMENT_LIMITS.table) return "results.table is too large";
      table = cleanText(r.table, INSTRUMENT_LIMITS.table) || undefined;
    }
    note = cleanText(r.note, INSTRUMENT_LIMITS.note).trim() || undefined;
  }
  const statusRaw = typeof b.status === "string" ? b.status : "";
  const status: InstrumentRunStatus =
    statusRaw === "queued" ||
    statusRaw === "running" ||
    statusRaw === "succeeded" ||
    statusRaw === "failed" ||
    statusRaw === "aborted"
      ? statusRaw
      : "unknown";
  const startedAt = cleanIso(b.startedAt);
  const endedAt = cleanIso(b.endedAt);
  return {
    id: runIdFor(device.id, idempotencyKey),
    deviceId: device.id,
    deviceName: device.name,
    series,
    title: cleanLine(b.title, INSTRUMENT_LIMITS.title),
    status,
    ...(startedAt ? { startedAt } : {}),
    ...(endedAt ? { endedAt } : {}),
    parameters: cleanParameters(b.parameters),
    ...(table ? { table } : {}),
    ...(note ? { note } : {}),
    ...(idempotencyKey ? { idempotencyKey } : {}),
    receivedAt: now.toISOString(),
  };
}

/** 直前に渡した受け取り時刻（ミリ秒） */
let lastReceiptMs = 0;

/**
 * 受け取り時刻。一覧はこの時刻だけで「届いた順」に並べるので、同じミリ秒に続けて届いたら
 * 1 ミリ秒ずつ進めて重ならないようにする。時計が 1 秒を超えて戻ったときは、戻った時刻に従う
 */
function nextReceiptTime(): Date {
  const now = Date.now();
  const behind = lastReceiptMs - now;
  lastReceiptMs = behind >= 0 && behind <= 1000 ? lastReceiptMs + 1 : now;
  return new Date(lastReceiptMs);
}

/** 受け取り待ちの一覧（要約だけ。結果の表は読まない） */
function listInbox(): InstrumentRun[] {
  const runs: InstrumentRun[] = [];
  for (const deviceId of deviceDirs()) {
    const dir = deviceInboxDir(deviceId);
    for (const name of readdirSync(dir)) {
      if (!RUN_SUMMARY_RE.test(name)) continue;
      try {
        runs.push(JSON.parse(readFileSync(join(dir, name), "utf8")) as InstrumentRun);
      } catch {
        // 壊れたファイルは読み飛ばす（アプリの処理を止めない）
      }
    }
  }
  // 届いた順
  return runs.sort((a, b) => (a.receivedAt < b.receivedAt ? -1 : a.receivedAt > b.receivedAt ? 1 : 0));
}

/** 実行 id から、置かれている装置のフォルダを探す（装置は 50 まで） */
function findRunDir(runId: string): string | null {
  for (const deviceId of deviceDirs()) {
    const dir = deviceInboxDir(deviceId);
    if (existsSync(join(dir, `${runId}.json`))) return dir;
  }
  return null;
}

function removeRunFiles(dir: string, runId: string): void {
  for (const ext of ["json", "body.json", "csv"]) {
    const path = join(dir, `${runId}.${ext}`);
    if (existsSync(path)) unlinkSync(path);
  }
}

const app = new Hono();

// Vercel（ディスクが永続しない公開 API）では受け付けない
app.use("*", async (c, next) => {
  if (getServerMode() === "vercel") return c.json({ error: "Instrument API is not available" }, 404);
  await next();
});

type DeviceEnv = { Variables: { device: StoredDevice } };

async function deviceAuth(c: Context<DeviceEnv>, next: Next) {
  const device = deviceForToken(c.req.header("x-graphium-instrument-token"));
  if (!device) return c.json({ error: "Invalid instrument token" }, 401);
  c.set("device", device);
  await next();
}

async function appAuth(c: Context, next: Next) {
  if (!isRequestAuthorized(c)) return c.json({ error: "Authentication failed" }, 401);
  await next();
}

/** 書き込みの口は JSON 必須（Web ページの単純リクエストでは届かない形にする） */
function requireJson(c: Context): Response | null {
  if (!(c.req.header("content-type") ?? "").toLowerCase().startsWith("application/json")) {
    return c.json({ error: "Content-Type must be application/json" }, 415);
  }
  return null;
}

// ── 装置向け ──

const deviceApp = new Hono<DeviceEnv>();

deviceApp.get("/ping", deviceAuth, (c) => c.json({ ok: true, device: c.get("device").name }));

deviceApp.post(
  "/runs",
  bodyLimit({
    maxSize: INSTRUMENT_LIMITS.body,
    onError: (c) => c.json({ error: "Run too large" }, 413),
  }),
  deviceAuth,
  async (c) => {
    const bad = requireJson(c);
    if (bad) return bad;
    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: "Invalid JSON" }, 400);
    }
    const device = c.get("device");
    const run = normalizeIncomingRun(body, device, nextReceiptTime());
    if (typeof run === "string") return c.json({ error: run }, 400);
    const dir = ensureDir(deviceInboxDir(device.id));
    const final = join(dir, `${run.id}.json`);
    // 同じ鍵の実行がまだ受け取り待ちにあれば、新しい内容で置き換える（二重にはならない）。
    // 装置は「実行中」で送ってから、終わったときに同じ鍵で結果を送り直せる。
    // 取り込み済みの実行はここに無いので、ノートに入ったものが書き換わることはない
    const replacing = existsSync(final);
    let replacedBytes = 0;
    if (replacing) {
      for (const ext of ["json", "body.json", "csv"]) {
        try {
          replacedBytes += statSync(join(dir, `${run.id}.${ext}`)).size;
        } catch {
          // 無いファイルは数えない
        }
      }
      try {
        const prior = JSON.parse(readFileSync(final, "utf8")) as Partial<InstrumentRun>;
        // 並び順（届いた順）を保つ
        if (typeof prior.receivedAt === "string") {
          run.updatedAt = run.receivedAt;
          run.receivedAt = prior.receivedAt;
        }
      } catch {
        // 前の要約が壊れていれば、新しく届いたものとして扱う
      }
    }
    // 件数と大きさは、ファイルの一覧と stat だけで数える（中身は読まない）。
    // ここから書き終わるまで await を挟まないので、並行の送信が上限をすり抜けることはない
    const { table, parameters, note, ...summary } = run;
    const runBody = JSON.stringify({ parameters, ...(note ? { note } : {}) });
    const incoming =
      Buffer.byteLength(JSON.stringify(summary)) + Buffer.byteLength(runBody) + (table ? Buffer.byteLength(table) : 0);
    const mine = usageOf(dir);
    let total: InboxUsage = { count: 0, bytes: 0 };
    for (const id of deviceDirs()) {
      const u = usageOf(deviceInboxDir(id));
      total = { count: total.count + u.count, bytes: total.bytes + u.bytes };
    }
    // 置き換えのときは件数が増えず、前の分の大きさが空く
    if (
      (!replacing && (mine.count >= INSTRUMENT_LIMITS.inboxPerDevice || total.count >= INSTRUMENT_LIMITS.inboxTotal)) ||
      mine.bytes - replacedBytes + incoming > INSTRUMENT_LIMITS.inboxBytesPerDevice ||
      total.bytes - replacedBytes + incoming > INSTRUMENT_LIMITS.inboxBytesTotal
    ) {
      return c.json({ error: "Inbox is full. Open Graphium and import or dismiss pending runs." }, 507);
    }
    // 全部を別名で書けてから置き換える（書けなければ前の実行がそのまま残る）。表と本文を先に、
    // 要約を最後に置く。ここまで await が無いので、一覧や 1 件の読み出しが半端な状態を見ることはない
    try {
      writePrivateAll([
        ...(table ? [{ path: join(dir, `${run.id}.csv`), text: table }] : []),
        { path: join(dir, `${run.id}.body.json`), text: runBody },
        { path: final, text: JSON.stringify({ ...summary, ...(table ? { tableChars: table.length } : {}) }) },
      ]);
    } catch {
      return c.json({ error: "Could not store the run" }, 507);
    }
    // 表の無い実行に、前の表（置き換え前・書きかけの残り）が混ざらないようにする
    if (!table) {
      const stale = join(dir, `${run.id}.csv`);
      if (existsSync(stale)) unlinkSync(stale);
    }
    return replacing ? c.json({ ok: true, id: run.id, updated: true }, 200) : c.json({ ok: true, id: run.id }, 201);
  },
);

app.route("/", deviceApp);

// ── アプリ向け ──

app.get("/devices", appAuth, (c) => {
  const devices: InstrumentDevice[] = readDevices().map(({ tokenHash: _t, ...d }) => d);
  return c.json({ devices });
});

/** 装置を登録する。合言葉の平文はこの応答でだけ返す */
app.post("/devices", appAuth, async (c) => {
  const bad = requireJson(c);
  if (bad) return bad;
  let body: { name?: unknown };
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "Invalid JSON" }, 400);
  }
  const name = cleanLine(body.name, INSTRUMENT_LIMITS.name);
  if (!name) return c.json({ error: "name is required" }, 400);
  const devices = readDevices();
  if (devices.length >= INSTRUMENT_LIMITS.devices) return c.json({ error: "Too many devices" }, 409);
  if (devices.some((d) => d.name === name)) return c.json({ error: "A device with this name already exists" }, 409);
  const id = randomBytes(16).toString("hex");
  // 256 bit。ヘッダーにそのまま書ける base64url
  const secret = randomBytes(32).toString("base64url");
  const device: StoredDevice = { id, name, tokenHash: sha256Hex(secret), createdAt: new Date().toISOString() };
  writeDevices([...devices, device]);
  const { tokenHash: _t, ...shown } = device;
  return c.json({ device: shown, token: `${id}.${secret}` }, 201);
});

/** 装置を消す（合言葉は使えなくなる。その装置の受け取り待ちも消す） */
app.delete("/devices/:id", appAuth, (c) => {
  const id = c.req.param("id") ?? "";
  if (!DEVICE_ID_RE.test(id)) return c.json({ error: "Invalid id" }, 400);
  const devices = readDevices();
  if (!devices.some((d) => d.id === id)) return c.json({ ok: true });
  writeDevices(devices.filter((d) => d.id !== id));
  // id は 32 桁の 16 進だけなので、受け取り待ちのフォルダの外には出ない
  rmSync(deviceInboxDir(id), { recursive: true, force: true });
  return c.json({ ok: true });
});

/** 一覧。要約だけ返す（パラメーター・メモ・結果の表は、取り込むときに GET /inbox/:id で 1 件ずつ読む） */
app.get("/inbox", appAuth, (c) => c.json({ runs: listInbox() }));

/** 1 件を結果の表つきで返す */
app.get("/inbox/:id", appAuth, (c) => {
  const id = c.req.param("id") ?? "";
  if (!RUN_ID_RE.test(id)) return c.json({ error: "Invalid id" }, 400);
  const dir = findRunDir(id);
  if (!dir) return c.json({ error: "Not found" }, 404);
  try {
    const run = JSON.parse(readFileSync(join(dir, `${id}.json`), "utf8")) as InstrumentRun;
    const bodyPath = join(dir, `${id}.body.json`);
    const body = existsSync(bodyPath)
      ? (JSON.parse(readFileSync(bodyPath, "utf8")) as Pick<InstrumentRun, "parameters" | "note">)
      : { parameters: {} };
    const tablePath = join(dir, `${id}.csv`);
    const table = existsSync(tablePath) ? readFileSync(tablePath, "utf8") : undefined;
    return c.json({
      run: { ...run, parameters: body.parameters ?? {}, ...(body.note ? { note: body.note } : {}), ...(table !== undefined ? { table } : {}) },
    });
  } catch {
    return c.json({ error: "Unreadable run" }, 500);
  }
});

app.delete("/inbox/:id", appAuth, (c) => {
  const id = c.req.param("id") ?? "";
  if (!RUN_ID_RE.test(id)) return c.json({ error: "Invalid id" }, 400);
  // rev（アプリが読んだときの版）が付いていて、そのあと装置が同じ鍵で置き換えていたら消さない。
  // 利用者が見ていない中身を、取り込み・見送りの後片付けで黙って消さないため
  const rev = c.req.query("rev");
  if (rev) {
    const dir = findRunDir(id);
    if (dir) {
      try {
        const cur = JSON.parse(readFileSync(join(dir, `${id}.json`), "utf8")) as Partial<InstrumentRun>;
        if ((cur.updatedAt ?? cur.receivedAt) !== rev) return c.json({ error: "Run changed", changed: true }, 409);
      } catch {
        // 壊れた要約は消してよい
      }
    }
  }
  // 書きかけで要約が無いまま残ったファイルも消せるよう、どの装置のフォルダも見る
  for (const deviceId of deviceDirs()) removeRunFiles(deviceInboxDir(deviceId), id);
  return c.json({ ok: true });
});

export default app;
