import { describe, expect, it } from "vitest";
import {
  buildMemoConnectionsSystemPrompt,
  parseMemoConnectionsOutput,
  sanitizeMemoPickItems,
  type MemoPickItem,
} from "./memo-connections.js";

const items: MemoPickItem[] = [
  { id: "a", text: "朝の散歩", candidates: [{ id: "b", text: "実験の準備" }, { id: "c", text: "料理" }] },
];

describe("buildMemoConnectionsSystemPrompt", () => {
  it("メモ・候補の id と本文・言語を含む", () => {
    const p = buildMemoConnectionsSystemPrompt("ja", items);
    expect(p).toContain('item "a"');
    expect(p).toContain('candidate "b"');
    expect(p).toContain("Japanese");
    expect(p).toContain("0 to 2");
  });
});

describe("parseMemoConnectionsOutput", () => {
  it("正しい組を通し、知らない id と空の reason を捨てる", () => {
    const msg = JSON.stringify({
      picks: [
        { own: "a", candidate: "b", reason: " 準備が効く ", },
        { own: "a", candidate: "zzz", reason: "x" },
        { own: "q", candidate: "b", reason: "x" },
        { own: "a", candidate: "c", reason: "  " },
      ],
    });
    expect(parseMemoConnectionsOutput(msg, items)).toEqual([{ own: "a", candidate: "b", reason: "準備が効く" }]);
  });
  it("前後に文があっても JSON を読む・読めなければ null", () => {
    expect(parseMemoConnectionsOutput('結果: {"picks":[]} 以上', items)).toEqual([]);
    expect(parseMemoConnectionsOutput("なし", items)).toBeNull();
  });
  it("reason は 200 字で切る", () => {
    const r = parseMemoConnectionsOutput(JSON.stringify({ picks: [{ own: "a", candidate: "b", reason: "あ".repeat(300) }] }), items);
    expect(r?.[0].reason.length).toBe(200);
  });
});

describe("sanitizeMemoPickItems", () => {
  it("正しい形を通し、外れた形は null", () => {
    expect(sanitizeMemoPickItems(items)).toEqual(items);
    expect(sanitizeMemoPickItems([])).toBeNull();
    expect(sanitizeMemoPickItems("x")).toBeNull();
    expect(sanitizeMemoPickItems([{ id: "a", text: "", candidates: [{ id: "b", text: "x" }] }])).toBeNull();
    expect(sanitizeMemoPickItems([{ id: "a", text: "x", candidates: [] }])).toBeNull();
    expect(sanitizeMemoPickItems([{ id: "a", text: "x".repeat(801), candidates: [{ id: "b", text: "x" }] }])).toBeNull();
  });
});

describe("sanitizeMemoPickItems の重複・自分自身", () => {
  it("同じ id の item は弾く", () => {
    const it1 = { id: "a", text: "本文", candidates: [{ id: "b", text: "相手" }] };
    expect(sanitizeMemoPickItems([it1, it1])).toBeNull();
  });
  it("自分自身を候補にした item は弾く", () => {
    expect(sanitizeMemoPickItems([{ id: "a", text: "本文", candidates: [{ id: "a", text: "本文" }] }])).toBeNull();
  });
});
