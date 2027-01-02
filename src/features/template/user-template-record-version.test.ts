// 個人テンプレートの記録の版（1 / 2）のテスト。
// 新しい形（document-required-level.ts の表）を含むときだけ 2。ふつうのテンプレートは 1 のまま、
// 記録の形も変えない。古い版（v0.217.1 まで）は版 1 しか読まないので、2 の記録はそこで一覧に出ず、
// 改名・上書きも書く前の読み直しで止まる（＝古い版の編集で新しい形が消えない）。
import { describe, it, expect, beforeEach } from "vitest";
import {
  USER_TEMPLATE_KEY_PREFIX,
  __setUserTemplateProviderForTest,
  getUserTemplate,
  listUserTemplates,
  renameUserTemplate,
  revertUserTemplate,
  saveImportedUserTemplate,
  saveUserTemplate,
  updateUserTemplate,
  updateUserTemplateAttributes,
  userTemplateRecordVersionFor,
  type UserTemplateProvider,
} from "./user-template-store";
import { LEVEL_7_FEATURES } from "../../lib/document-required-level";
import type { GraphiumPage } from "../../lib/document-types";
import type { PageTemplate } from "./types";

function fakeProvider() {
  const store = new Map<string, unknown>();
  const writes: string[] = [];
  const provider: UserTemplateProvider = {
    readAppData: async (k) => (store.has(k) ? store.get(k)! : null),
    writeAppData: async (k, v) => {
      writes.push(k);
      store.set(k, structuredClone(v));
    },
    listAppDataKeys: async (prefix) => [...store.keys()].filter((k) => k.startsWith(prefix)),
    deleteAppData: async (k) => {
      store.delete(k);
    },
  };
  return { store, writes, provider };
}

const page = (blocks: unknown[], over: Partial<GraphiumPage> = {}): GraphiumPage =>
  ({ id: "p1", title: "ページ", blocks, labels: { b1: "[手順]" }, ...over }) as unknown as GraphiumPage;

const plain = [{ id: "b1", type: "paragraph", props: {}, content: [], children: [] }];
const python = { id: "py", type: "python", props: { code: "print(1)" }, content: [], children: [] };
const boxChart = {
  id: "c1",
  type: "chart",
  props: { config: JSON.stringify({ chartType: "box", series: [] }) },
  content: [],
  children: [],
};

/** v0.217.1 までの読み方（版 1 以外は読まない）。古い版の一覧・改名・上書きの入口と同じ判定 */
const oldReaderSees = (raw: unknown) =>
  typeof raw === "object" && raw !== null && (raw as { version?: unknown }).version === 1;

beforeEach(() => __setUserTemplateProviderForTest(null));

describe("個人テンプレートの記録の版", () => {
  it("ふつうのテンプレートは版 1。新しい形を 1 つでも含めば版 2（入れ子の子も見る）", async () => {
    const { provider, store } = fakeProvider();
    const a = await saveUserTemplate({ title: "A", page: page(plain), provider });
    expect(a.version).toBe(1);
    const b = await saveUserTemplate({ title: "B", page: page([...plain, python]), provider });
    expect(b.version).toBe(2);
    const nested = { ...plain[0], id: "b2", children: [boxChart] };
    const c = await saveUserTemplate({ title: "C", page: page([...plain, nested]), provider });
    expect(c.version).toBe(2);
    expect((store.get(`${USER_TEMPLATE_KEY_PREFIX}${b.id}`) as { version: number }).version).toBe(2);
    // 新しい版は 1 と 2 の両方を読む
    expect((await listUserTemplates(provider)).map((r) => r.title).sort()).toEqual(["A", "B", "C"]);
  });

  it("表のすべての形で版 2 になる（表に足した形の取りこぼしを防ぐ）", () => {
    const blockFor: Record<string, unknown> = {
      "mcpApp.source=html": { type: "mcpApp", props: { source: "html" } },
      "mcpApp.htmlFileId": { type: "mcpApp", props: { htmlFileId: "f" } },
      "mcpApp.htmlSha256": { type: "mcpApp", props: { htmlSha256: "h" } },
      "mcpApp.aiFill": { type: "mcpApp", props: { aiFill: "{}" } },
      "mcpApp.htmlTables": { type: "mcpApp", props: { htmlTables: "[]" } },
      "mcpApp.openGate": { type: "mcpApp", props: { openGate: "ai" } },
      "block.python": { type: "python", props: {} },
      "python.output": { type: "python", props: { output: "{}" } },
      "python.caption": { type: "python", props: { caption: "図" } },
      "calc.scope": { type: "calc", props: { scope: "note" } },
      "calc.units": { type: "calc", props: { units: "header" } },
      "mcpApp.inputSources": { type: "mcpApp", props: { inputSources: '{"v":1,"sources":[]}' } },
      "mcpApp.serverReport": { type: "mcpApp", props: { serverReport: '{"name":"x","version":"1"}' } },
      "block.pageBreak": { type: "pageBreak", props: {} },
      "block.ink": { type: "ink", props: { strokes: "", height: 280 } },
      "ink.fromImage": { type: "ink", props: { fromImage: "{}" } },
      "chart.chartType=box": boxChart,
      "chart.series.groupColumn": {
        type: "chart",
        props: { config: JSON.stringify({ series: [{ sourceBlockId: "t", yColumn: "y", groupColumn: "g" }] }) },
      },
    };
    for (const f of LEVEL_7_FEATURES) {
      expect(blockFor[f.id], `${f.id} の例が無い`).toBeDefined();
      expect(userTemplateRecordVersionFor({ blocks: [blockFor[f.id]] } as unknown as PageTemplate), f.id).toBe(2);
    }
  });

  it("ファイルからの読み込みも本文で決める", async () => {
    const { provider } = fakeProvider();
    const tpl = (blocks: unknown[]) =>
      ({ name: "T", pageTitle: "T", blocks, labels: [], attributes: [], savedAt: "2026-01-01T00:00:00Z" }) as unknown as PageTemplate;
    expect((await saveImportedUserTemplate({ title: "X", template: tpl(plain), provider })).version).toBe(1);
    expect((await saveImportedUserTemplate({ title: "Y", template: tpl([python]), provider })).version).toBe(2);
  });

  it("編集の上書きで版を決め直す: 形を消せば 1 に戻り、足せば 2 になる", async () => {
    const { provider } = fakeProvider();
    const rec = await saveUserTemplate({ title: "A", page: page([...plain, python]), provider });
    expect(rec.version).toBe(2);
    await updateUserTemplate(rec.id, { title: "A", page: page(plain), provider });
    expect((await getUserTemplate(rec.id, provider))?.version).toBe(1);
    await updateUserTemplate(rec.id, { title: "A", page: page([...plain, boxChart]), provider });
    expect((await getUserTemplate(rec.id, provider))?.version).toBe(2);
  });

  it("前から版 1 で持っていた新しい形のテンプレートは、改名・属性・戻すで 2 になる", async () => {
    const { provider, store } = fakeProvider();
    const rec = await saveUserTemplate({ title: "A", page: page([...plain, python]), provider });
    const key = `${USER_TEMPLATE_KEY_PREFIX}${rec.id}`;
    const legacy = () => store.set(key, { ...(store.get(key) as object), version: 1 });
    legacy();
    await renameUserTemplate(rec.id, "B", provider);
    expect((store.get(key) as { version: number }).version).toBe(2);
    legacy();
    await updateUserTemplateAttributes(rec.id, [["b1", { foo: "x" } as never]], provider);
    expect((store.get(key) as { version: number }).version).toBe(2);
    legacy();
    const original = (await getUserTemplate(rec.id, provider))!;
    expect(original.version).toBe(1);
    await revertUserTemplate(original, provider);
    expect((store.get(key) as { version: number }).version).toBe(2);
  });

  it("本文を作り直さない書き戻し（改名・属性・戻す）は、読んだ版 2 を下げない（後の版が足した形を守る）", async () => {
    const { provider, store } = fakeProvider();
    const rec = await saveUserTemplate({ title: "A", page: page(plain), provider });
    const key = `${USER_TEMPLATE_KEY_PREFIX}${rec.id}`;
    // この版の表に無い形で、後の版が 2 にした記録
    store.set(key, { ...(store.get(key) as object), version: 2 });
    await renameUserTemplate(rec.id, "B", provider);
    expect((store.get(key) as { version: number }).version).toBe(2);
    await updateUserTemplateAttributes(rec.id, [["b1", { foo: "y" } as never]], provider);
    expect((store.get(key) as { version: number }).version).toBe(2);
    await revertUserTemplate((await getUserTemplate(rec.id, provider))!, provider);
    expect((store.get(key) as { version: number }).version).toBe(2);
  });

  it("知らない版（3 以上）は読まず、改名・上書き・属性でも書かない", async () => {
    const { provider, store, writes } = fakeProvider();
    const rec = await saveUserTemplate({ title: "A", page: page(plain), provider });
    const key = `${USER_TEMPLATE_KEY_PREFIX}${rec.id}`;
    store.set(key, { ...(store.get(key) as object), version: 3 });
    const before = JSON.stringify(store.get(key));
    writes.length = 0;
    expect(await listUserTemplates(provider)).toEqual([]);
    expect(await renameUserTemplate(rec.id, "B", provider)).toBe(false);
    expect(await updateUserTemplate(rec.id, { title: "B", page: page(plain), provider })).toBe(false);
    expect(await updateUserTemplateAttributes(rec.id, [], provider)).toBe(false);
    expect(writes).toEqual([]);
    expect(JSON.stringify(store.get(key))).toBe(before);
  });

  it("古い版の読み方では、版 2 の記録は見えない（一覧に出ず、改名・上書きの入口で止まる）", async () => {
    const { provider, store } = fakeProvider();
    const a = await saveUserTemplate({ title: "A", page: page(plain), provider });
    const b = await saveUserTemplate({ title: "B", page: page([python]), provider });
    expect(oldReaderSees(store.get(`${USER_TEMPLATE_KEY_PREFIX}${a.id}`))).toBe(true);
    expect(oldReaderSees(store.get(`${USER_TEMPLATE_KEY_PREFIX}${b.id}`))).toBe(false);
  });

  it("ふつうのテンプレートの記録は、どの書き戻しでも前と同じ形（キーの並び・版 1）", async () => {
    const { provider, store } = fakeProvider();
    const rec = await saveUserTemplate({ title: "A", description: "説明", page: page(plain), sourceNote: { id: "n", title: "元" }, provider });
    const key = `${USER_TEMPLATE_KEY_PREFIX}${rec.id}`;
    const keys = () => Object.keys(store.get(key) as object);
    const expected = ["version", "id", "title", "description", "createdAt", "updatedAt", "template", "sourceNote"];
    expect(keys()).toEqual(expected);
    await renameUserTemplate(rec.id, "B", provider);
    expect(keys()).toEqual(expected);
    await updateUserTemplateAttributes(rec.id, [["b1", { foo: "z" } as never]], provider);
    expect(keys()).toEqual(expected);
    const original = (await getUserTemplate(rec.id, provider))!;
    await updateUserTemplate(rec.id, { title: "C", page: page(plain), provider });
    expect(keys()).toEqual(expected);
    await revertUserTemplate(original, provider);
    expect(keys()).toEqual(expected);
    expect((store.get(key) as { version: number }).version).toBe(1);
  });
});
