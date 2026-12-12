// @vitest-environment jsdom
// 再生枠の URL と、枠を許す場所（CSP）のずれを止める

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildWebCsp } from "../../scripts/vite-csp-plugin";
import {
  YOUTUBE_EMBED_BASE,
  YOUTUBE_RELAY_URL,
  youTubePlayback,
  youTubePlayerSrc,
} from "./youtube-player";

const platform = vi.hoisted(() => ({ tauri: false, mac: false }));
vi.mock("./platform", () => ({ isTauri: () => platform.tauri }));
vi.mock("./shortcut-label", () => ({ isMacLike: () => platform.mac }));

const ID = "abcDEF_12-3";
const root = resolve(__dirname, "../..");
const read = (p: string) => readFileSync(resolve(root, p), "utf8");
const directive = (csp: string, name: string) =>
  csp.split(";").map((d) => d.trim()).find((d) => d.startsWith(`${name} `))?.split(/\s+/).slice(1) ?? [];

afterEach(() => {
  platform.tauri = false;
  platform.mac = false;
});

describe("youTubePlayback", () => {
  it.each([
    [false, false, "direct"],
    [false, true, "direct"],
    [true, true, "relay"],
    // Windows のデスクトップ版は、枠からの命令が断られることを実機で測るまで開けない
    [true, false, null],
  ] as const)("tauri=%s mac=%s → %s", (tauri, mac, expected) => {
    platform.tauri = tauri;
    platform.mac = mac;
    expect(youTubePlayback()).toBe(expected);
  });
});

describe("youTubePlayerSrc", () => {
  it("Web 版は nocookie の埋め込み", () => {
    expect(youTubePlayerSrc("direct", ID, 90)).toBe(
      `https://www.youtube-nocookie.com/embed/${ID}?autoplay=1&playsinline=1&rel=0&start=90`,
    );
  });
  it("中継ページには # の後ろで渡す（サーバーに動画の ID を送らない）", () => {
    const u = new URL(youTubePlayerSrc("relay", ID, 90));
    expect(u.origin + u.pathname).toBe(YOUTUBE_RELAY_URL);
    expect(u.search).toBe("");
    expect(u.hash).toBe(`#v=${ID}&start=90`);
  });
  it("開始時刻が無ければ付けない", () => {
    expect(youTubePlayerSrc("relay", ID)).not.toContain("start");
  });
});

describe("枠を許す場所", () => {
  const base = JSON.parse(read("src-tauri/tauri.conf.json")).app.security.csp as string;
  const mac = JSON.parse(read("src-tauri/tauri.macos.conf.json"));

  it("macOS の CSP は、共通の CSP と frame-src だけが違う", () => {
    expect(Object.keys(mac).filter((k) => k !== "$schema")).toEqual(["app"]);
    expect(mac.app).toEqual({
      security: { csp: base.replace("frame-src 'none'", `frame-src ${YOUTUBE_RELAY_URL} http://127.0.0.1:3001/mcp-app-sandbox http://127.0.0.1:3001/python-sandbox http://*.localhost:29517`) },
    });
    expect(directive(base, "frame-src")).toEqual(["'none'"]);
  });
  it("Windows の CSP は、共通の CSP と frame-src だけが違い、隔離ページ（MCP Apps と Python の 2 枚）と MCP Apps の専用オリジンだけを許す（YouTube の中継は許さない）", () => {
    const win = JSON.parse(read("src-tauri/tauri.windows.conf.json"));
    expect(Object.keys(win).filter((k) => k !== "$schema")).toEqual(["app"]);
    expect(win.app).toEqual({
      security: { csp: base.replace("frame-src 'none'", "frame-src http://127.0.0.1:3001/mcp-app-sandbox http://127.0.0.1:3001/python-sandbox http://*.localhost:29517") },
    });
  });
  it("Web 版の CSP が埋め込みを許す", () => {
    expect(directive(buildWebCsp(), "frame-src")).toContain(YOUTUBE_EMBED_BASE);
  });
});

describe("中継ページ", () => {
  const html = read("public/youtube-player.html");
  const csp = /http-equiv="Content-Security-Policy" content="([^"]*)"/.exec(html)?.[1] ?? "";
  const script = /<script>([\s\S]*?)<\/script>/.exec(html)?.[1] ?? "";

  it("スクリプトは 1 つで、CSP のハッシュと合う", () => {
    expect(html.match(/<script/g)).toHaveLength(1);
    const hash = `'sha256-${createHash("sha256").update(script, "utf8").digest("base64")}'`;
    expect(directive(csp, "script-src")).toEqual([hash]);
  });
  it("読み込む先は nocookie の埋め込みだけ", () => {
    expect(directive(csp, "default-src")).toEqual(["'none'"]);
    expect(directive(csp, "frame-src")).toEqual([YOUTUBE_EMBED_BASE]);
  });

  const run = (hash: string) => {
    document.body.innerHTML = "";
    history.replaceState(null, "", `/${hash}`);
    new Function(script)();
    return document.querySelector("iframe");
  };
  it("渡した動画を開始時刻つきで開く", () => {
    expect(run(new URL(youTubePlayerSrc("relay", ID, 90)).hash)?.src).toBe(
      youTubePlayerSrc("direct", ID, 90),
    );
  });
  it.each(["", "#v=short", "#v=abcDEF_12-3/x", "#v=../../evil0", "#v=javascript:"])(
    "動画の ID でなければ何も開かない: %s",
    (h) => expect(run(h)).toBeNull(),
  );
  it("開始時刻が数字でなければ付けない", () => {
    expect(run(`#v=${ID}&start=1%26list=x`)?.src).toBe(youTubePlayerSrc("direct", ID));
  });
});
