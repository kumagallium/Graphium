// /api/instrument（装置・ロボットからの書き込み）: 装置の登録・合言葉・入力の整形・重複・上限・外からの書き込みの守り

import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { mkdtempSync, rmSync, readFileSync, readdirSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import app, { normalizeIncomingRun, runIdFor, deviceForToken, INSTRUMENT_LIMITS } from "./instrument.js";
import { createApp } from "../app.js";

let dir: string;
let prevDataDir: string | undefined;
let prevAuth: string | undefined;

beforeEach(() => {
  prevDataDir = process.env.DATA_DIR;
  prevAuth = process.env.GRAPHIUM_AUTH_TOKEN;
  delete process.env.GRAPHIUM_AUTH_TOKEN;
  dir = mkdtempSync(join(tmpdir(), "graphium-instrument-test-"));
  process.env.DATA_DIR = dir;
});

afterEach(() => {
  if (prevDataDir === undefined) delete process.env.DATA_DIR;
  else process.env.DATA_DIR = prevDataDir;
  if (prevAuth === undefined) delete process.env.GRAPHIUM_AUTH_TOKEN;
  else process.env.GRAPHIUM_AUTH_TOKEN = prevAuth;
  rmSync(dir, { recursive: true, force: true });
});

async function register(name = "焼結炉 A"): Promise<{ id: string; token: string }> {
  const res = await app.request("/devices", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name }),
  });
  expect(res.status).toBe(201);
  const body = (await res.json()) as { device: { id: string }; token: string };
  return { id: body.device.id, token: body.token };
}

function send(body: unknown, token?: string) {
  return app.request("/runs", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(token ? { "X-Graphium-Instrument-Token": token } : {}) },
    body: JSON.stringify(body),
  });
}

async function inbox() {
  const res = await app.request("/inbox");
  return ((await res.json()) as { runs: Array<Record<string, unknown>> }).runs;
}

describe("装置の登録と合言葉", () => {
  it("合言葉の平文は登録の応答でだけ返し、保存はハッシュだけ。ファイルは本人だけ読める", async () => {
    const { token } = await register();
    const saved = readFileSync(join(dir, "instrument", "devices.json"), "utf8");
    expect(saved).not.toContain(token.split(".")[1]);
    expect(saved).toContain("tokenHash");
    if (process.platform !== "win32") {
      expect(statSync(join(dir, "instrument", "devices.json")).mode & 0o077).toBe(0);
    }
    const list = (await (await app.request("/devices")).json()) as { devices: Array<Record<string, unknown>> };
    expect(list.devices).toHaveLength(1);
    expect(list.devices[0]).not.toHaveProperty("tokenHash");
  });

  it("同じ名前は 2 つ登録できない。名前が空なら断る", async () => {
    await register("炉");
    const dup = await app.request("/devices", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: "炉" }) });
    expect(dup.status).toBe(409);
    const empty = await app.request("/devices", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: "  " }) });
    expect(empty.status).toBe(400);
  });

  it("合言葉が無い・違う・形が崩れていると 401。正しければ通る", async () => {
    const { token } = await register();
    expect((await send({ series: "c" })).status).toBe(401);
    expect((await send({ series: "c" }, token.slice(0, -2) + "xx")).status).toBe(401);
    expect((await send({ series: "c" }, "nodot")).status).toBe(401);
    expect((await send({ series: "c" }, `${"0".repeat(32)}.${"a".repeat(43)}`)).status).toBe(401);
    expect((await send({ series: "c" }, token)).status).toBe(201);
    const ping = await app.request("/ping", { headers: { "X-Graphium-Instrument-Token": token } });
    expect(ping.status).toBe(200);
  });

  it("装置を消すと合言葉は使えなくなり、その装置の受け取り待ちも消える。ほかの装置の分は残る", async () => {
    const a = await register("A");
    const b = await register("B");
    await send({ series: "c" }, a.token);
    await send({ series: "c" }, b.token);
    const res = await app.request(`/devices/${a.id}`, { method: "DELETE" });
    expect(res.status).toBe(200);
    expect((await send({ series: "c" }, a.token)).status).toBe(401);
    const runs = await inbox();
    expect(runs).toHaveLength(1);
    expect(runs[0].deviceName).toBe("B");
  });
});

describe("実行の受け取り", () => {
  it("受け取り待ちに置く。装置名・受け取り時刻はサーバーが付け、送られた値は使わない", async () => {
    const { token, id } = await register("炉 A");
    const res = await send(
      {
        series: "CuGaTe2 焼結",
        title: "650℃ 2h",
        status: "succeeded",
        startedAt: "2026-12-19T10:00:00+09:00",
        parameters: { temperature_C: 650, ok: true, gas: "Ar", nested: { x: 1 }, list: [1], nil: null, inf: Infinity },
        results: { table: "x,y\n1,2\n", note: "メモ" },
        deviceName: "偽の名前",
        receivedAt: "1999-01-01T00:00:00Z",
      },
      token,
    );
    expect(res.status).toBe(201);
    const [listed] = await inbox();
    // 一覧には結果の表を載せない（大きさの目安だけ）。表は 1 件ずつ読む口で返す
    expect(listed.table).toBeUndefined();
    // パラメーターとメモも一覧には載せない（要約を小さく保つ）
    expect(listed.parameters).toBeUndefined();
    expect(listed.note).toBeUndefined();
    expect(listed.tableChars).toBe("x,y\n1,2\n".length);
    const one = await app.request(`/inbox/${listed.id}`);
    const run = ((await one.json()) as { run: Record<string, unknown> }).run;
    expect(run).toMatchObject({
      deviceId: id,
      deviceName: "炉 A",
      series: "CuGaTe2 焼結",
      title: "650℃ 2h",
      status: "succeeded",
      startedAt: "2026-12-19T01:00:00.000Z",
      parameters: { temperature_C: 650, ok: true, gas: "Ar" },
      table: "x,y\n1,2\n",
      note: "メモ",
    });
    expect(run.receivedAt).not.toBe("1999-01-01T00:00:00Z");
  });

  it("series が無ければ 400。JSON でなければ 415", async () => {
    const { token } = await register();
    expect((await send({ title: "t" }, token)).status).toBe(400);
    const res = await app.request("/runs", {
      method: "POST",
      headers: { "Content-Type": "text/plain", "X-Graphium-Instrument-Token": token },
      body: JSON.stringify({ series: "c" }),
    });
    expect(res.status).toBe(415);
  });

  it("同じミリ秒に続けて届いても、一覧は届いた順になる", async () => {
    const { token } = await register();
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-21T00:00:00.000Z") });
    try {
      const titles = Array.from({ length: 12 }, (_, i) => `run ${i}`);
      for (const title of titles) expect((await send({ series: "c", title }, token)).status).toBe(201);
      expect((await inbox()).map((r) => r.title)).toEqual(titles);
      // 時計が大きく戻されたら、戻った時刻に従う（先の時刻に留まり続けない）
      vi.setSystemTime(new Date("2026-12-20T00:00:00.000Z"));
      const res = await send({ series: "c", title: "after" }, token);
      expect(res.status).toBe(201);
      expect((await inbox())[0]).toMatchObject({ title: "after", receivedAt: "2026-12-20T00:00:00.000Z" });
    } finally {
      vi.useRealTimers();
    }
  });

  it("同じ鍵で送り直すと、受け取り待ちの実行が置き換わる（実行中 → 成功）。件数は増えず、届いた順も変わらない", async () => {
    const { id, token } = await register();
    const first = await send(
      { series: "c", title: "650", status: "running", idempotencyKey: "run-1", results: { table: "t\n1\n", note: "heating" } },
      token,
    );
    expect(first.status).toBe(201);
    const runId = ((await first.json()) as { id: string }).id;
    expect((await send({ series: "c", status: "queued", idempotencyKey: "run-2" }, token)).status).toBe(201);
    const before = await inbox();
    expect(before.map((r) => r.status)).toEqual(["running", "queued"]);
    // 終わったときに同じ鍵で送り直す。前の表・メモは残らない
    const done = await send({ series: "c", title: "650", status: "succeeded", idempotencyKey: "run-1", parameters: { T: 650 } }, token);
    expect(done.status).toBe(200);
    expect(await done.json()).toEqual({ ok: true, id: runId, updated: true });
    const after = await inbox();
    expect(after.map((r) => [r.id, r.status])).toEqual([[runId, "succeeded"], [before[1].id, "queued"]]);
    expect(after[0].receivedAt).toBe(before[0].receivedAt);
    expect(typeof after[0].updatedAt).toBe("string");
    const full = (await (await app.request(`/inbox/${runId}`)).json()) as { run: Record<string, unknown> };
    expect(full.run.parameters).toEqual({ T: 650 });
    expect(full.run.table).toBeUndefined();
    expect(full.run.note).toBeUndefined();
    expect(readdirSync(join(dir, "instrument", "inbox", id)).filter((n) => n.startsWith(runId)).sort()).toEqual([
      `${runId}.body.json`,
      `${runId}.json`,
    ]);
  });

  it("置き換えは件数の上限に数えない。大きさは、前の分を引いて数える", async () => {
    const { token } = await register();
    const device = deviceForToken(token)!;
    const { writeFileSync, mkdirSync } = await import("node:fs");
    const inboxPath = join(dir, "instrument", "inbox", device.id);
    const big = "x".repeat(1000);
    expect((await send({ series: "c", idempotencyKey: "k", results: { table: big } }, token)).status).toBe(201);
    // 残りが 500 バイトになるまで埋める。新しい実行は入らないが、同じ大きさでの置き換えは通る
    mkdirSync(inboxPath, { recursive: true });
    const used = readdirSync(inboxPath).reduce((n, f) => n + statSync(join(inboxPath, f)).size, 0);
    writeFileSync(join(inboxPath, `${"a".repeat(32)}.csv`), Buffer.alloc(INSTRUMENT_LIMITS.inboxBytesPerDevice - used - 500));
    expect((await send({ series: "c", idempotencyKey: "other", results: { table: big } }, token)).status).toBe(507);
    expect((await send({ series: "c", idempotencyKey: "k", results: { table: big } }, token)).status).toBe(200);
    // 置き換えで大きくなって上限を超えるなら断り、前の実行はそのまま残す
    expect((await send({ series: "c", idempotencyKey: "k", results: { table: big + big } }, token)).status).toBe(507);
    const kept = (await inbox()).find((r) => r.idempotencyKey === "k")!;
    expect(kept.tableChars).toBe(1000);
  });

  it("置き換えの書き込みに失敗したら断り、前の実行はそのまま残る。別名のファイルも残さない", async () => {
    const { id, token } = await register();
    const first = await send({ series: "c", status: "running", idempotencyKey: "k", results: { table: "a\n1\n" } }, token);
    const runId = ((await first.json()) as { id: string }).id;
    const inboxPath = join(dir, "instrument", "inbox", id);
    const { chmodSync } = await import("node:fs");
    // フォルダを書けなくして、書き込みの失敗（ディスクが満杯など）を起こす
    chmodSync(inboxPath, 0o500);
    try {
      const res = await send({ series: "c", status: "succeeded", idempotencyKey: "k" }, token);
      expect(res.status).toBe(507);
    } finally {
      chmodSync(inboxPath, 0o700);
    }
    expect(readdirSync(inboxPath).sort()).toEqual([`${runId}.body.json`, `${runId}.csv`, `${runId}.json`]);
    const kept = (await (await app.request(`/inbox/${runId}`)).json()) as { run: Record<string, unknown> };
    expect(kept.run.status).toBe("running");
    expect(kept.run.table).toBe("a\n1\n");
  });

  it("消す口に版（rev）を付けると、読んだあとに置き換わった実行は消さずに 409 を返す", async () => {
    const { token } = await register();
    const first = await send({ series: "c", status: "succeeded", idempotencyKey: "k", title: "A" }, token);
    const runId = ((await first.json()) as { id: string }).id;
    const seen = (await inbox())[0];
    const rev = String(seen.updatedAt ?? seen.receivedAt);
    await new Promise((r) => setTimeout(r, 5));
    expect((await send({ series: "c", status: "succeeded", idempotencyKey: "k", title: "B" }, token)).status).toBe(200);
    const stale = await app.request(`/inbox/${runId}?rev=${encodeURIComponent(rev)}`, { method: "DELETE" });
    expect(stale.status).toBe(409);
    const now = (await inbox())[0];
    expect(now.title).toBe("B");
    const fresh = await app.request(`/inbox/${runId}?rev=${encodeURIComponent(String(now.updatedAt))}`, { method: "DELETE" });
    expect(fresh.status).toBe(200);
    expect(await inbox()).toHaveLength(0);
  });

  it("鍵は装置ごとに分ける", async () => {
    const a = await register("A");
    const b = await register("B");
    expect((await send({ series: "c", idempotencyKey: "run-1" }, a.token)).status).toBe(201);
    // 別の装置が同じ鍵で送っても、A の結果を潰さず別の 1 件になる
    expect((await send({ series: "c", idempotencyKey: "run-1" }, b.token)).status).toBe(201);
    expect(await inbox()).toHaveLength(2);
    expect(runIdFor(a.id, "k")).not.toBe(runIdFor(b.id, "k"));
  });

  it("重複の鍵の形が崩れていれば 400", async () => {
    const { token } = await register();
    expect((await send({ series: "c", idempotencyKey: "../../x" }, token)).status).toBe(400);
    expect((await send({ series: "c", idempotencyKey: "a".repeat(129) }, token)).status).toBe(400);
  });

  it("制御文字を落とし、1 行の欄の改行も落とす。パラメーターの数と危ない名前を絞る", () => {
    const params: Record<string, number> = { __proto__: 1 } as never;
    for (let i = 0; i < 80; i++) params[`p${i}`] = i;
    const run = normalizeIncomingRun(
      { series: "a\u0000b\nc", title: "t\u0007", parameters: { ...params, constructor: 1 } },
      { id: "0".repeat(32), name: "d" },
    );
    if (typeof run === "string") throw new Error(run);
    expect(run.series).toBe("ab c");
    expect(run.title).toBe("t");
    expect(Object.keys(run.parameters)).toHaveLength(INSTRUMENT_LIMITS.paramCount);
    expect(Object.prototype.hasOwnProperty.call(run.parameters, "constructor")).toBe(false);
  });

  it("装置ごとの上限を超えたら 507 で断り、黙って消さない", async () => {
    const { token } = await register();
    const { writeFileSync, mkdirSync } = await import("node:fs");
    const device = deviceForToken(token)!;
    const inboxPath = join(dir, "instrument", "inbox", device.id);
    mkdirSync(inboxPath, { recursive: true });
    for (let i = 0; i < INSTRUMENT_LIMITS.inboxPerDevice; i++) {
      const id = i.toString(16).padStart(32, "0");
      writeFileSync(join(inboxPath, `${id}.json`), JSON.stringify({ id, deviceId: device.id, receivedAt: "2026-01-01T00:00:00Z" }));
    }
    expect((await send({ series: "c" }, token)).status).toBe(507);
    expect(await inbox()).toHaveLength(INSTRUMENT_LIMITS.inboxPerDevice);
  });

  it("件数の内でも、受け取り待ちの大きさが上限を超えたら 507 で断る", async () => {
    const { token } = await register();
    const device = deviceForToken(token)!;
    const { writeFileSync, mkdirSync } = await import("node:fs");
    const inboxPath = join(dir, "instrument", "inbox", device.id);
    mkdirSync(inboxPath, { recursive: true });
    // 中身を読まずに stat で数えることも確かめる（壊れた JSON でも大きさは数える）
    writeFileSync(join(inboxPath, `${"a".repeat(32)}.csv`), Buffer.alloc(INSTRUMENT_LIMITS.inboxBytesPerDevice));
    writeFileSync(join(inboxPath, `${"a".repeat(32)}.json`), "{broken");
    expect((await send({ series: "c", results: { table: "x\n1\n" } }, token)).status).toBe(507);
  });

  it("装置を消すと、その装置の受け取り待ち（要約と表）がフォルダごと消える。ほかの装置の分は残る", async () => {
    const a = await register("A");
    const b = await register("B");
    await send({ series: "c", results: { table: "x\n1\n" } }, a.token);
    await send({ series: "c", results: { table: "x\n2\n" } }, b.token);
    expect((await app.request(`/devices/${a.id}`, { method: "DELETE" })).status).toBe(200);
    const runs = await inbox();
    expect(runs.map((r) => r.deviceId)).toEqual([b.id]);
    const { existsSync } = await import("node:fs");
    expect(existsSync(join(dir, "instrument", "inbox", a.id))).toBe(false);
  });

  it("受け取り待ちから消すと、要約と表の両方が消える。1 件ずつ読む口も id の形を確かめる", async () => {
    const { token, id } = await register();
    const sent = (await (await send({ series: "c", results: { table: "x\n1\n" } }, token)).json()) as { id: string };
    expect((await app.request(`/inbox/${sent.id}`, { method: "DELETE" })).status).toBe(200);
    const { readdirSync } = await import("node:fs");
    expect(readdirSync(join(dir, "instrument", "inbox", id))).toEqual([]);
    expect((await app.request(`/inbox/${sent.id}`)).status).toBe(404);
    // 要約が無いまま残った本文・表（書きかけで落ちた場合）も、同じ口で消える
    const { writeFileSync } = await import("node:fs");
    const orphan = "b".repeat(32);
    writeFileSync(join(dir, "instrument", "inbox", id, `${orphan}.csv`), "x\n");
    writeFileSync(join(dir, "instrument", "inbox", id, `${orphan}.body.json`), "{}");
    expect((await app.request(`/inbox/${orphan}`, { method: "DELETE" })).status).toBe(200);
    expect(readdirSync(join(dir, "instrument", "inbox", id))).toEqual([]);
    expect((await app.request("/inbox/..%2Fdevices")).status).toBe(400);
  });

  it("受け取り待ちから消す口は id の形を確かめる", async () => {
    expect((await app.request("/inbox/..%2Fdevices", { method: "DELETE" })).status).toBe(400);
  });
});

describe("アプリ全体の守り（app.ts）", () => {
  it("合言葉の要る設定（デスクトップ・セルフホスト）でも、装置の口は装置の合言葉だけで通る。アプリ向けの口は合言葉が要る", async () => {
    const { token } = await register();
    process.env.GRAPHIUM_AUTH_TOKEN = "app-secret-token-xxxxxxxxxxxxxxxxxxxx";
    const full = createApp({ mode: "node" });
    const runs = await full.request("http://127.0.0.1:3001/api/instrument/runs", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Graphium-Instrument-Token": token },
      body: JSON.stringify({ series: "c" }),
    });
    expect(runs.status).toBe(201);
    const list = await full.request("http://127.0.0.1:3001/api/instrument/inbox");
    expect(list.status).toBe(401);
    const devices = await full.request("http://127.0.0.1:3001/api/instrument/devices", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "x" }),
    });
    expect(devices.status).toBe(401);
  });

  it("他の Web サイトのページからは、合言葉を知っていても送れない（Origin で断る）", async () => {
    const { token } = await register();
    const full = createApp({ mode: "node" });
    const res = await full.request("http://127.0.0.1:3001/api/instrument/runs", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Graphium-Instrument-Token": token,
        Origin: "https://evil.example",
      },
      body: JSON.stringify({ series: "c" }),
    });
    expect(res.status).toBe(403);
  });

  it("CORS の許可ヘッダーに装置の合言葉を入れない（Web ページから preflight を通さない）", async () => {
    const full = createApp({ mode: "node" });
    const res = await full.request("http://127.0.0.1:3001/api/instrument/runs", {
      method: "OPTIONS",
      headers: {
        Origin: "http://localhost:5174",
        "Access-Control-Request-Method": "POST",
        "Access-Control-Request-Headers": "x-graphium-instrument-token",
      },
    });
    expect((res.headers.get("access-control-allow-headers") ?? "").toLowerCase()).not.toContain("instrument");
  });
});
