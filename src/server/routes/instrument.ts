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

export type InstrumentRunStatus = "succeeded" | "failed" | "aborted" | "unknown";
export type InstrumentParamValue = string | number | boolean;

/** 受け取り待ちの 1 回の実行（装置から届いた形を整えたもの） */
export type InstrumentRun = {
  id: string;
  deviceId: string;
  /** 受け取った時点の装置名（あとで装置を消しても、取り込みの来歴に名前が残るように） */
  deviceName: string;
  /** まとめ先の名前。装置ごとの名前空間（ほかの装置の同じ名前とは混ざらない） */
  campaign: string;
  title: string;
  status: InstrumentRunStatus;
  startedAt?: string;
  endedAt?: string;
  parameters: Record<string, InstrumentParamValue>;
  /** 結果の表（CSV / TSV の文字列。表にするのはアプリ） */
  table?: string;
  note?: string;
  /** 装置が付けた重複の鍵（装置ごと） */
  idempotencyKey?: string;
  receivedAt: string;
};

// 上限（設計メモ §7 の表と揃える）
export const INSTRUMENT_LIMITS = {
  body: 1024 * 1024,
  name: 100,
  campaign: 120,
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

function devicesPath(): string {
  return join(rootDir(), "devices.json");
}

function writePrivate(path: string, text: string): void {
  // 書きかけのファイルを読ませないよう、別名で書いてから置き換える
  const tmp = `${path}.${randomBytes(4).toString("hex")}.tmp`;
  writeFileSync(tmp, text, { encoding: "utf8", mode: 0o600 });
  try {
    chmodSync(tmp, 0o600);
  } catch {
    // Windows 等で失敗しても動作は続ける
  }
  renameSync(tmp, path);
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
 * 届いた JSON を 1 回の実行に整える。必須の欄（campaign）が無ければ文字列で理由を返す。
 * id・受け取り時刻・装置名はここで付ける（装置の値は信用しない）。
 */
export function normalizeIncomingRun(
  body: unknown,
  device: Pick<StoredDevice, "id" | "name">,
  now: Date = new Date(),
): InstrumentRun | string {
  if (!body || typeof body !== "object" || Array.isArray(body)) return "body must be a JSON object";
  const b = body as Record<string, unknown>;
  const campaign = cleanLine(b.campaign, INSTRUMENT_LIMITS.campaign);
  if (!campaign) return "campaign is required";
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
    statusRaw === "succeeded" || statusRaw === "failed" || statusRaw === "aborted" ? statusRaw : "unknown";
  const startedAt = cleanIso(b.startedAt);
  const endedAt = cleanIso(b.endedAt);
  return {
    id: runIdFor(device.id, idempotencyKey),
    deviceId: device.id,
    deviceName: device.name,
    campaign,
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

function listInbox(): InstrumentRun[] {
  const dir = inboxDir();
  const runs: InstrumentRun[] = [];
  for (const name of readdirSync(dir)) {
    if (!name.endsWith(".json")) continue;
    try {
      runs.push(JSON.parse(readFileSync(join(dir, name), "utf8")) as InstrumentRun);
    } catch {
      // 壊れたファイルは読み飛ばす（アプリの処理を止めない）
    }
  }
  // 届いた順
  return runs.sort((a, b) => (a.receivedAt < b.receivedAt ? -1 : a.receivedAt > b.receivedAt ? 1 : 0));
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
    const run = normalizeIncomingRun(body, device);
    if (typeof run === "string") return c.json({ error: run }, 400);
    const dir = inboxDir();
    const final = join(dir, `${run.id}.json`);
    // 同じ鍵の実行がまだ受け取り待ちにあれば、置き直さない（送り直しで二重にならない）
    if (existsSync(final)) return c.json({ ok: true, id: run.id, duplicate: true }, 200);
    const pending = listInbox();
    if (pending.length >= INSTRUMENT_LIMITS.inboxTotal ||
      pending.filter((r) => r.deviceId === device.id).length >= INSTRUMENT_LIMITS.inboxPerDevice) {
      return c.json({ error: "Inbox is full. Open Graphium and import or dismiss pending runs." }, 507);
    }
    writePrivate(final, JSON.stringify(run));
    return c.json({ ok: true, id: run.id }, 201);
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
  const dir = inboxDir();
  for (const run of listInbox()) {
    if (run.deviceId === id && RUN_ID_RE.test(run.id)) {
      const path = join(dir, `${run.id}.json`);
      if (existsSync(path)) unlinkSync(path);
    }
  }
  return c.json({ ok: true });
});

app.get("/inbox", appAuth, (c) => c.json({ runs: listInbox() }));

app.delete("/inbox/:id", appAuth, (c) => {
  const id = c.req.param("id") ?? "";
  if (!RUN_ID_RE.test(id)) return c.json({ error: "Invalid id" }, 400);
  const path = join(inboxDir(), `${id}.json`);
  if (existsSync(path)) unlinkSync(path);
  return c.json({ ok: true });
});

export default app;
