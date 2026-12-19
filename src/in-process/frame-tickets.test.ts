import { describe, expect, it, vi } from "vitest";

const invoke = vi.fn(async () => ({ url: "u", proof: "p" }));
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
const { tauriFrameTickets } = await import("./frame-tickets");

describe("tauriFrameTickets", () => {
  it("drops only the declarations that are not allowed", async () => {
    await tauriFrameTickets.issue({
      connect: ["https://API.example.com", "wss://ws.example.com", "http://127.0.0.1", "https://*.github.io", "https://*.nip.io", `https://${"a".repeat(60)}.${"b".repeat(60)}.${"c".repeat(60)}.${"d".repeat(60)}.${"e".repeat(60)}.com`],
      resource: ["data:", " https://cdn.example.com ", "https://cdn.example.com", "https://a.com; script-src *"],
    });
    expect(invoke).toHaveBeenCalledWith("sandbox_ticket", {
      kind: "panel",
      connect: ["https://api.example.com", "wss://ws.example.com"],
      resource: ["https://cdn.example.com"],
    });
  });

  it("iPad の最初の版では MCP アプリの画面を出さない（自作の HTML と Python は出す）", () => {
    expect([...tauriFrameTickets.surfaces].sort()).toEqual(["html", "python"]);
  });
});
