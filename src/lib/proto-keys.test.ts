// @vitest-environment jsdom
// 外から来る文字列（ラベル・拡張子・単位名・id など）が "constructor" などでも、
// 表の中身でなく Object.prototype の持ち物が返ることがないかを確かめる
import { describe, expect, it, vi } from "vitest";
import { evaluateSource } from "../blocks/calc/engine";
import { sanitizeBlocksForLoad } from "../blocks/registry";
import { parseChartBlockConfig } from "../blocks/chart/chart-config";
import { mimeToMediaType } from "../features/asset-browser/media-index";
import { LINK_TYPE_CONFIG, LINK_TYPE_META } from "../features/block-link/link-types";
import {
  classifyLabel,
  getHeadingLabelRole,
  getLabelScope,
  normalizeLabel,
} from "../features/context-label/labels";
import { mimeFromExtension } from "../features/mobile-capture/inbox/mime";
import { blobMediaType } from "../features/sharing/shared-blob-rows";
import { getCalloutVariantLabel, getDisplayLabel, getDisplayLabelName, t } from "../i18n";
import { normalizeEnvelope } from "./storage/shared/normalize";

// ブロックの登録は PDF 表示を読み込む。jsdom には無いので差し替える
vi.mock("react-pdf", () => ({ Document: () => null, Page: () => null, pdfjs: { GlobalWorkerOptions: {} } }));
vi.mock("./pdfjs-config", () => ({}));

// 計算の部品の読み込みを含むので、混んだ端末では時間がかかる
vi.setConfig({ testTimeout: 30_000 });

const NAMES = [
  "__proto__",
  "constructor",
  "toString",
  "valueOf",
  "hasOwnProperty",
  "isPrototypeOf",
  "__defineGetter__",
];

describe("原型の持ち物と同じ名前", () => {
  it.each(NAMES)("ラベル %s は文字列のまま扱う", (name) => {
    expect(normalizeLabel(name)).toBe(name);
    expect(typeof classifyLabel(name)).toBe("string");
    expect(["string", "undefined"]).toContain(typeof getLabelScope(name));
    expect(["string", "undefined", "object"]).toContain(typeof getHeadingLabelRole(2, name));
    for (const text of [
      getDisplayLabel(name),
      getDisplayLabelName(name),
      getCalloutVariantLabel(name),
      t(name),
    ]) {
      expect(typeof text).toBe("string");
    }
  });

  it.each(["constructor", "__proto__", "toString", "valueOf"])("拡張子 %s は種類を持たない", (ext) => {
    const filename = `x.${ext}`;
    expect(mimeFromExtension(filename)).toBeNull();
    expect(typeof mimeToMediaType(ext, filename)).toBe("string");
    expect(typeof blobMediaType({ provider: "local-folder", hash: "sha256:h", uri: "", size: 1, filename } as Parameters<typeof blobMediaType>[0])).toBe("string");
  });

  it.each(NAMES)("ブロック id %s は読み込みで外し、ふつうの id は残す", (name) => {
    const block = (id: string) => ({ id, type: "paragraph", props: {}, content: [], children: [] });
    const out = sanitizeBlocksForLoad([block(name), block("b1")]);
    expect("id" in out[0]).toBe(false);
    expect(out[1].id).toBe("b1");
  });

  it.each(NAMES)("共有 id %s の封筒は読まない", (name) => {
    expect(normalizeEnvelope({ id: name, type: "note" })).toBeNull();
  });

  it.each(NAMES)("リンクの種類 %s は定義なし", (name) => {
    expect((LINK_TYPE_META as Record<string, unknown>)[name]).toBeUndefined();
    expect((LINK_TYPE_CONFIG as Record<string, unknown>)[name]).toBeUndefined();
  });

  it.each(NAMES)("グラフの縦横比 %s は採らない", (name) => {
    const config = parseChartBlockConfig(JSON.stringify({ aspect: name }));
    expect(config.aspect).not.toBe(name);
  });

  it.each(NAMES)("計算の単位名・変数名 %s で落ちない", async (name) => {
    await expect(evaluateSource(`${name} = 2 ${name}\ny = ${name} + 1`)).resolves.toBeDefined();
  });
});
