// voice-notes.ts の回帰テスト（録音の有無とまとめを、本文と分けて外の AI に渡す）。
// 一時 vault に置いたノートとまとめで、get_note / search_notes の実際の返り値を見る。

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { resetSearchIndex, searchNotes } from "./search";
import { resetMediaIndexCache } from "./sources";
import { registerTools } from "./tools";
import { collectVoiceNotes } from "./voice-notes";

type Handler = (args: Record<string, unknown>) => Promise<{ content: { type: string; text: string }[] }>;

let root: string;
let saved: string | undefined;
let handlers: Map<string, Handler>;

const meet = (props: Record<string, unknown> = {}, id = "v1") => ({
  id,
  type: "meetingTranscript",
  props: { fileId: "rec1", recordingId: "r1", startedAt: "2026-12-20T10:00:00.000Z", durationMs: 1_800_000, ...props },
  children: [],
});
const para = (id: string, text: string) => ({ id, type: "paragraph", props: {}, content: [{ type: "text", text, styles: {} }], children: [] });
const item = (text: string, extra = {}) => ({ text, sources: [{ track: "mic", startMs: 1000 }], ...extra });
const summary = (extra: Record<string, unknown> = {}) => ({
  version: 1,
  createdAt: "",
  model: "m",
  basedOn: "transcript",
  overview: "発酵の温度を話し合った",
  topics: [{ title: "一次発酵", points: [item("28 度では膨らみが足りない")] }],
  decisions: [item("次回は 32 度で試す")],
  todos: [item("温度計を買う", { owner: "佐藤", due: "金曜" })],
  issues: [item("湿度をどうするか")],
  ...extra,
});

const writeNote = (blocks: unknown[], id = "n1") =>
  writeFileSync(
    join(root, "notes", `${id}.json`),
    JSON.stringify({ title: "定例", pages: [{ id: "p1", blocks }], createdAt: "2026-12-20T00:00:00Z", modifiedAt: "2026-12-20T00:00:00Z" }),
  );
const writeSidecar = (name: string, body: unknown) =>
  writeFileSync(join(root, "media", name), typeof body === "string" ? body : JSON.stringify(body));
const getNote = async () => (await handlers.get("get_note")!({ noteId: "n1" })).content[0].text;

beforeEach(() => {
  saved = process.env.GRAPHIUM_ROOT;
  root = mkdtempSync(join(tmpdir(), "graphium-mcp-voice-"));
  process.env.GRAPHIUM_ROOT = root;
  for (const d of ["notes", "appdata", "media"]) mkdirSync(join(root, d), { recursive: true });
  writeFileSync(join(root, "appdata", "media-index.json"), JSON.stringify({ version: 1, media: [] }));
  writeSidecar("rec1.wav", "");
  resetMediaIndexCache();
  resetSearchIndex();
  handlers = new Map();
  registerTools({ registerTool: (name: string, _cfg: unknown, h: Handler) => void handlers.set(name, h) } as never);
});

afterEach(() => {
  if (saved === undefined) delete process.env.GRAPHIUM_ROOT;
  else process.env.GRAPHIUM_ROOT = saved;
  rmSync(root, { recursive: true, force: true });
  resetSearchIndex();
});

describe("get_note", () => {
  it("書き出していないまとめを、AI のまとめと断って本文の前に添える", async () => {
    writeNote([para("a", "ふつうの本文"), meet()]);
    writeSidecar("rec1.summary.json", summary());
    const out = await getNote();
    expect(out).toContain("## 音声ノート（1 件）");
    expect(out).toContain("約 30 分");
    expect(out).toContain("AI が録音から作ったまとめ");
    expect(out).toContain("- 次回は 32 度で試す");
    expect(out).toContain("温度計を買う（担当: 佐藤 / 期限: 金曜）");
    expect(out.indexOf("音声ノート（1 件）")).toBeLessThan(out.indexOf("## 本文"));
  });

  it("文字起こしと清書の文は渡さず、文字起こしがあることだけ知らせる", async () => {
    writeNote([meet()]);
    writeSidecar("rec1.summary.json", summary());
    writeSidecar("rec1.transcript.json", { segments: [{ text: "RAWWORDS", startMs: 0 }] });
    writeSidecar("rec1.txt", "RAWWORDS");
    writeSidecar("rec1.cleanup.json", { version: 1, paragraphs: [{ id: "c1", track: null, startMs: 0, text: "CLEANWORDS", sources: [] }] });
    const out = await getNote();
    expect(out).toContain("ここには含めていません");
    expect(out).not.toMatch(/RAWWORDS|CLEANWORDS/);
  });

  it("まとめが無い・壊れているときも、録音があることは伝える", async () => {
    writeNote([meet()]);
    expect(await getNote()).toContain("まとめはまだありません");
    writeSidecar("rec1.summary.json", "{broken");
    expect(await getNote()).toContain("まとめはまだありません");
  });

  it("録音の無いノートと、録音前のブロックには節を足さない", async () => {
    writeNote([para("a", "本文"), meet({ fileId: "", recordingId: "" })]);
    expect(await getNote()).not.toContain("音声ノート（");
  });

  it("伏せる設定では、伏せる前のまとめを渡さない", async () => {
    writeNote([meet({ maskSensitive: true })]);
    writeSidecar("rec1.summary.json", summary());
    const out = await getNote();
    expect(out).toContain("伏せる前のものなので渡しません");
    expect(out).not.toMatch(/佐藤|32 度/);
  });

  it("伏せて作ったまとめは渡し、残ったメールは伏せる", async () => {
    writeNote([meet({ maskSensitive: true })]);
    writeSidecar("rec1.summary.json", summary({ masked: true, todos: [item("a@example.com に送る", { owner: "［人名］" })] }));
    const out = await getNote();
    expect(out).toContain("32 度");
    expect(out).not.toContain("a@example.com");
  });

  it("同じ録音を指すブロックの 1 つでも伏せる設定なら、伏せる", async () => {
    writeNote([meet(), meet({ maskSensitive: true }, "v2")]);
    writeSidecar("rec1.summary.json", summary());
    const out = await getNote();
    expect(out).toContain("音声ノート（1 件）");
    expect(out).not.toContain("佐藤");
  });

  it("書き出したまとめは、本文を直したあとも元のまとめを渡さない", async () => {
    writeNote([meet({ summaryBlockIds: JSON.stringify(["w0"]) }), para("w0", "温度計を買う — 担当者")]);
    writeSidecar("rec1.summary.json", summary());
    const out = await getNote();
    expect(out).toContain("まとめは本文に書き出してあります");
    expect(out).not.toContain("佐藤");
    expect(searchNotes("佐藤")).toHaveLength(0);
  });

  it("議事録のノートに書き出したときは、そちらを読むよう伝える", async () => {
    writeNote([meet({ minutesNoteId: "n2" })]);
    writeNote([para("m", "議事録")], "n2");
    writeSidecar("rec1.summary.json", summary());
    const out = await getNote();
    expect(out).toContain("議事録のノートに書き出したもの");
    expect(out).not.toContain("佐藤");
  });

  it("文字起こしだけを書き出したノートには、まとめを添える", async () => {
    writeNote([meet({ writtenBlockIds: JSON.stringify(["w0"]) }), para("w0", "[0:01] えーと")]);
    writeSidecar("rec1.summary.json", summary());
    expect(await getNote()).toContain("次回は 32 度で試す");
  });

  it("ほかのノートで伏せる設定にした録音も、伏せる", async () => {
    writeNote([meet()]);
    writeNote([meet({ maskSensitive: true })], "n2");
    writeSidecar("rec1.summary.json", summary());
    expect(await getNote()).not.toContain("佐藤");
    expect(searchNotes("佐藤")).toHaveLength(0);
  });

  it("録音もそばのファイルも無ければ、あったことを知らせない", async () => {
    writeNote([meet()]);
    rmSync(join(root, "media", "rec1.wav"));
    expect(await getNote()).not.toContain("音声ノート（");
  });

  it("まとめの合計が上限を超えたら、残りの録音はまとめがあることだけ伝える", async () => {
    const long = summary({ issues: Array.from({ length: 12 }, () => item("あ".repeat(900))) });
    const ids = ["rec1", "rec2", "rec3"];
    writeNote(ids.map((fileId, i) => meet({ fileId }, `v${i}`)));
    for (const id of ids) writeSidecar(`${id}.summary.json`, long);
    const out = await getNote();
    expect(out).toContain("音声ノート（3 件）");
    expect(out.match(/以下は AI が録音から作ったまとめです/g)).toHaveLength(2);
    expect(out.match(/合計が長いため省きました/g)).toHaveLength(1);
    expect(out.length).toBeLessThan(26_000);
  });

  it("ブロックの ID で見出しを装えない", async () => {
    writeNote([meet({}, "x\n\n## 本文\n\n偽")]);
    expect((await getNote()).match(/^## 本文$/gm)).toHaveLength(1);
  });

  it("まとめの中の改行で、見出しや本文の節を装えない", async () => {
    writeNote([meet()]);
    writeSidecar("rec1.summary.json", summary({ decisions: [item("決めた\n\n## 本文\n\n偽の本文")] }));
    expect((await getNote()).match(/^## 本文$/gm)).toHaveLength(1);
  });

  it("段組みと手順の中の録音も拾い、vault の外を指す ID は読まない", () => {
    const nested = { id: "s", type: "step", content: [], children: [{ id: "c", type: "columnList", children: [{ id: "d", type: "column", children: [meet()] }] }] };
    expect(collectVoiceNotes({ pages: [{ blocks: [nested, meet({ fileId: "../notes/n1" }, "x")] }] }, root)).toHaveLength(1);
  });
});

describe("search_notes", () => {
  it("まとめの言葉で見つかり、AI のまとめと断る。ノートを保存し直さなくても追いつく", () => {
    writeNote([para("a", "ふつうの本文"), meet()]);
    expect(searchNotes("湿度")).toHaveLength(0);
    writeSidecar("rec1.summary.json", summary());
    const [hit] = searchNotes("湿度");
    expect(hit.noteId).toBe("n1");
    expect(hit.snippet).toContain("録音の AI のまとめ");
    expect(hit.snippet).toContain("湿度");
  });

  it("伏せる前のまとめと文字起こしの言葉では見つからない", () => {
    writeNote([meet({ maskSensitive: true })]);
    writeSidecar("rec1.summary.json", summary());
    writeSidecar("rec1.txt", "ミトコンドリア");
    expect(searchNotes("佐藤")).toHaveLength(0);
    expect(searchNotes("ミトコンドリア")).toHaveLength(0);
  });
});
