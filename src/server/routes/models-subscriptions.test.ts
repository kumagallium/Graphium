// サブスク型の口を routes/models.ts から分けたあとも、同じ URL で届くことのテスト（createApp 越し）。
// 重い操作（CLI の取得・サインイン）は呼ばず、状態を読む口と、関所（Content-Type）だけを見る。

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getDataDir, setDataDir } from "../config/models.js";
import { createApp } from "../app.js";

// 設定の置き場を一時フォルダへ向ける（作業フォルダの data を読み書きしない）
const before = getDataDir();
const work = mkdtempSync(join(tmpdir(), "graphium-models-subs-"));
beforeAll(() => setDataDir(join(work, "data")));
afterAll(() => {
  setDataDir(before);
  rmSync(work, { recursive: true, force: true });
});

const app = createApp({ mode: "node" });
const url = "http://127.0.0.1:3001/api/models";
const headers = { Host: "127.0.0.1:3001" };

describe("/api/models の下のサブスク型の口", () => {
  it("GET /copilot-cli-status は available を返す", async () => {
    const res = await app.request(`${url}/copilot-cli-status`, { headers });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ available: expect.any(Boolean) });
  });

  it("GET /chatgpt/status は状態を返す", async () => {
    const res = await app.request(`${url}/chatgpt/status`, { headers });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ available: expect.any(Boolean) });
  });

  it("状態を変える POST は application/json だけ受ける", async () => {
    for (const path of ["/copilot/install/cancel", "/copilot/login/cancel", "/chatgpt/sign-in/cancel"]) {
      const res = await app.request(`${url}${path}`, { method: "POST", headers });
      expect(res.status).toBe(415);
    }
  });

  it("もとの口は、サブスク型の口を先に付けても同じ場所で届く", async () => {
    const json = { ...headers, "Content-Type": "application/json" };
    const list = await app.request(url, { headers });
    expect(list.status).toBe(200);
    expect(await list.json()).toEqual({ models: [], default: "" });
    // POST /（必須の項目が無いので 400。サブスク型の口に吸われていれば 404 か 415）
    const add = await app.request(url, { method: "POST", headers: json, body: "{}" });
    expect(add.status).toBe(400);
    // POST /available（provider が無いので 400）
    const available = await app.request(`${url}/available`, { method: "POST", headers: json, body: "{}" });
    expect(available.status).toBe(400);
    // PUT・DELETE /:id（無い id は 404 を models.ts の本文で返す）
    const put = await app.request(`${url}/copilot`, { method: "PUT", headers: json, body: "{}" });
    expect(put.status).toBe(404);
    expect(await put.json()).toMatchObject({ error: expect.any(String) });
    const del = await app.request(`${url}/chatgpt`, { method: "DELETE", headers });
    expect(del.status).toBe(404);
    expect(await del.json()).toMatchObject({ error: expect.any(String) });
  });
});
