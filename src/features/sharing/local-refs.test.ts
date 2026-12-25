// 受け取った中身の id が、この端末のものを指しているかの判定と、残してよい参照を決める材料集め
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { localRefJudgeOf } from "../../blocks/foreign-refs";
import type { GraphiumDocument } from "../../lib/document-types";
import type { PageTemplate } from "../template/types";
import { templateToPseudoDocument } from "./shared-template-doc";
import { __resetAiGateForTest, setAiGateIndexes } from "../source-trust/ai-gate";
import {
  countDroppedMaterials,
  dropProposalLocalRefs,
  gateTemplateLocalRefs,
  isLocalItemId,
  localRefPolicyFor,
  type SharedContent,
} from "./local-refs";

const FILE = "11111111-1111-4111-8111-aaaaaaaaaaaa";
const NOTE = "22222222-2222-4222-8222-bbbbbbbbbbbb";
const THERE = "99999999-9999-4999-8999-999999999999";
const SHARED = "0195e000-0000-7000-8000-000000000001";
/** 手元に控えも記録も無い共有エントリ */
const shared = { entry: { id: SHARED }, body: new Uint8Array() } as SharedContent;

const image = (id: string) => ({ id: "i", type: "image", props: { url: `file-media://${id}` }, children: [] });
const docOf = (blocks: unknown[], over: Record<string, unknown> = {}) =>
  ({
    version: 5,
    title: "T",
    pages: [{ id: "p", title: "T", blocks, labels: {}, provLinks: [], knowledgeLinks: [] }],
    createdAt: "t",
    modifiedAt: "t",
    ...over,
  }) as unknown as GraphiumDocument;
const urlOf = (doc: GraphiumDocument) => (doc.pages[0].blocks[0] as any).props.url;

beforeEach(() => {
  __resetAiGateForTest();
  setAiGateIndexes({ notes: [{ noteId: NOTE }], media: [{ fileId: FILE }] });
});
afterEach(() => __resetAiGateForTest());

describe("isLocalItemId", () => {
  it("索引にあるノート・素材だけを「ある」と答える", () => {
    expect(isLocalItemId(FILE)).toBe(true);
    expect(isLocalItemId(NOTE)).toBe(true);
    expect(isLocalItemId(THERE)).toBe(false);
  });

  it("拡張子を足した形・大文字の形も、同じものとして扱う", () => {
    for (const id of [`${FILE}.csv`, `${FILE}.transcript.json`, FILE.toUpperCase()]) expect(isLocalItemId(id), id).toBe(true);
    expect(isLocalItemId(`${THERE}.csv`)).toBe(false);
  });

  it("比べられない形の id は「ある」と答える（残さない側に倒す）", () => {
    for (const id of ["", `wiki:${THERE}`, `%39${THERE.slice(1)}`, `${THERE}?x`]) expect(isLocalItemId(id), id).toBe(true);
  });

  it("しまってある・捨てた素材も「ある」に数える", () => {
    setAiGateIndexes({ media: [{ fileId: THERE, archivedAt: "t", deletedAt: "t" }] });
    expect(isLocalItemId(THERE)).toBe(true);
  });

  it("索引が変わったら、新しい索引で答える", () => {
    expect(isLocalItemId(THERE)).toBe(false);
    setAiGateIndexes({ media: [{ fileId: FILE }, { fileId: THERE }] });
    expect(isLocalItemId(THERE)).toBe(true);
    setAiGateIndexes({ media: [] });
    expect(isLocalItemId(FILE)).toBe(false);
  });

  it("ノートか素材の索引をまだ読めていなければ、どの id も「ある」と答える", () => {
    setAiGateIndexes({ media: null });
    expect(isLocalItemId(THERE)).toBe(true);
    setAiGateIndexes({ media: [], notes: null });
    expect(isLocalItemId(THERE)).toBe(true);
  });
});

describe("localRefPolicyFor", () => {
  it("この端末のものを指しうる参照が無ければ、ノートを読みに行かない", async () => {
    setAiGateIndexes({ notes: [{ noteId: NOTE, sharedEntryId: SHARED }] });
    const load = vi.fn();
    const policy = await localRefPolicyFor(docOf([image(THERE)]), shared, load);
    expect(load).not.toHaveBeenCalled();
    expect(policy.own).toBeUndefined();
    expect(localRefJudgeOf(policy).keep("media", THERE)).toBe(true);
  });

  it("元のノートと、当たった素材を使っている前の複製を、自分のノートとして渡す", async () => {
    const fork = "33333333-3333-4333-8333-cccccccccccc";
    const other = "44444444-4444-4444-8444-dddddddddddd";
    setAiGateIndexes({
      notes: [{ noteId: NOTE, sharedEntryId: SHARED }, { noteId: fork }, { noteId: other }],
      media: [{ fileId: FILE, usedIn: [{ noteId: fork }, { noteId: other }] }],
    });
    const docs: Record<string, GraphiumDocument> = {
      [NOTE]: docOf([], { title: "元", sharedRef: { id: SHARED } }),
      [fork]: docOf([image(FILE)], { title: "前の複製", forkedFrom: { sharedId: SHARED } }),
      // 同じ素材を使っていても、この共有と関係の無いノートは数えない
      [other]: docOf([image(FILE)], { title: "別のノート", sharedRef: { id: "another" } }),
    };
    const policy = await localRefPolicyFor(docOf([image(FILE)]), shared, async (id) => docs[id] ?? null);
    expect(policy.own?.map((d) => d.title)).toEqual(["元", "前の複製"]);
    expect(localRefJudgeOf(policy).keep("media", FILE)).toBe(true);
  });

  it("関係の無いノートだけが使っている素材は、残さない", async () => {
    setAiGateIndexes({ media: [{ fileId: FILE, usedIn: [{ noteId: NOTE }] }] });
    const policy = await localRefPolicyFor(docOf([image(FILE)]), shared, async () => docOf([image(FILE)]));
    expect(policy.own).toEqual([]);
    expect(localRefJudgeOf(policy).keep("media", FILE)).toBe(false);
  });

  it("ナレッジのページは、読み出し用の id（wiki:）で読む", async () => {
    setAiGateIndexes({ notes: [{ noteId: NOTE, source: "ai", sharedEntryId: SHARED }] });
    const load = vi.fn(async (_id: string) => docOf([image(FILE)], { sharedRef: { id: SHARED } }));
    const policy = await localRefPolicyFor(docOf([image(FILE)]), shared, load);
    expect([...new Set(load.mock.calls.flat())]).toEqual([`wiki:${NOTE}`]);
    expect(localRefJudgeOf(policy).keep("media", FILE)).toBe(true);
  });

  it("会話の画像のように索引で確かめられない参照があるときも、元のノートを読む", async () => {
    setAiGateIndexes({ notes: [{ noteId: NOTE, sharedEntryId: SHARED }] });
    const load = vi.fn(async (_id: string) => null);
    const ref = "media-text:chatimg_0123456789abcdef";
    const chats = [{ id: "c", messages: [{ role: "user", content: "", images: [{ ref, mimeType: "image/png" }] }] }];
    await localRefPolicyFor(docOf([], { chats }), shared, load);
    expect([...new Set(load.mock.calls.flat())]).toEqual([NOTE]);
  });

  it("読むノートの数には上限がある。読めないノートは飛ばす", async () => {
    const users = Array.from({ length: 60 }, (_, i) => ({ noteId: `n-${i}` }));
    setAiGateIndexes({ media: [{ fileId: FILE, usedIn: users }] });
    const load = vi.fn(async (id: string): Promise<GraphiumDocument | null> => {
      if (id === "n-0") throw new Error("read");
      return docOf([], { forkedFrom: { sharedId: SHARED } });
    });
    const policy = await localRefPolicyFor(docOf([image(FILE)]), shared, load);
    expect(load).toHaveBeenCalledTimes(40);
    expect(policy.own).toHaveLength(39);
  });
});

describe("テンプレート・提案に当てる形", () => {
  /** 本文の画像と、行につないだノートを持つテンプレート */
  const template = {
    name: "T",
    savedAt: "t",
    pageTitle: "T",
    blocks: [image(FILE), image(THERE)],
    labels: [],
    attributes: [],
    tableMeta: { t1: { columns: {}, noteLinks: { a: NOTE, b: THERE } } },
  } as unknown as PageTemplate;

  it("テンプレートは、本文と表の注釈から、この端末のものを指す参照を外し、外れた素材を数える", () => {
    const { template: out, dropped } = gateTemplateLocalRefs(template);
    expect(out.blocks.map((b) => b.props.url)).toEqual(["", `file-media://${THERE}`]);
    expect(out.tableMeta).toEqual({ t1: { columns: {}, noteLinks: { b: THERE } } });
    expect(dropped).toBe(1);
  });

  it("自分のテンプレートを渡せば、そこにある参照は残る", () => {
    const own = [templateToPseudoDocument(template)];
    expect(gateTemplateLocalRefs(template, { isLocalId: isLocalItemId, own })).toEqual({ template, dropped: 0 });
  });

  it("提案は、手元の本文にある参照と、相手の素材を残す", () => {
    expect(urlOf(dropProposalLocalRefs(docOf([image(FILE)]), docOf([image(FILE)])))).toBe(`file-media://${FILE}`);
    expect(urlOf(dropProposalLocalRefs(docOf([image(THERE)]), docOf([])))).toBe(`file-media://${THERE}`);
    expect(urlOf(dropProposalLocalRefs(docOf([image(FILE)]), docOf([])))).toBe("");
  });
});
