// 素材の画像ブロック: id の大文字小文字を変えても、ゴミ箱・アーカイブ・「参照しない」の確かめを素通りしない。
// 表記の違う id は、無い id と同じ応答にする（実体探しが、フォルダの一覧と表記まで同じ名前だけを当てる）
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { vaultMaterialImageResolver } from "./material-image-blocks";
import { resetMediaIndexCache } from "./sources";
import { resetTrustCache } from "./trust";

const ID = "0f1e2d3c-aaaa-bbbb-cccc-0123456789ab";
const AT = "2026-12-01T00:00:00Z";

describe.each([
  ["拡張子つきの実体", `${ID}.png`],
  ["拡張子なしの実体", ID],
])("素材の画像ブロック（%s）", (_label, file) => {
  let root: string;
  const reset = () => {
    resetMediaIndexCache();
    resetTrustCache();
  };

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "graphium-mcp-image-id-"));
    for (const d of ["notes", "appdata", "media"]) mkdirSync(join(root, d), { recursive: true });
    writeFileSync(join(root, "media", file), "x");
    writeFileSync(join(root, "media", `${ID}.meta.json`), JSON.stringify({ id: ID, name: "secret-photo", mimeType: "image/png" }));
    reset();
  });
  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
    reset();
  });

  const index = (extra: object) =>
    writeFileSync(join(root, "appdata", "media-index.json"), JSON.stringify({ media: [{ fileId: ID, name: "secret-photo", mimeType: "image/png", ...extra }] }));
  const resolve = (id: string) => vaultMaterialImageResolver(root)(id, "test");
  const ids = [ID, ID.toUpperCase()];

  it.each([
    ["ゴミ箱", () => index({ archivedAt: AT, deletedAt: AT }), "見つかりません"],
    ["アーカイブ", () => index({ archivedAt: AT }), "アーカイブされています"],
    ["参照しない", () => {
      index({});
      writeFileSync(join(root, "appdata", "ai-trust.json"), JSON.stringify({ version: 1, folders: {}, notes: {}, media: { [ID]: "excluded" } }));
    }, "見つかりません"],
  ])("%s: どの表記でも断り、名前を返さない", (_name, setup, message) => {
    setup();
    for (const id of [...ids, `${ID}.png`]) {
      let thrown = "";
      try {
        resolve(id);
      } catch (e) {
        thrown = (e as Error).message;
      }
      // 表記の違う id は、どの場合も「見つかりません」
      expect(thrown, id).toContain(id.includes(".") ? "正しくありません" : id === ID ? message : "見つかりません");
      expect(thrown, id).not.toContain("secret-photo");
    }
  });

  it("ふつうの素材: 表記まで同じ id だけを通す", () => {
    index({});
    expect(resolve(ID).id).toBe(ID);
    expect(() => resolve(ID.toUpperCase())).toThrow("見つかりません");
  });

  it("索引に fileId の無い壊れた項目があっても、ほかの素材は引ける", () => {
    writeFileSync(join(root, "appdata", "media-index.json"), JSON.stringify({ media: [{ name: "broken" }, { fileId: ID, name: "secret-photo", mimeType: "image/png" }] }));
    expect(resolve(ID).id).toBe(ID);
  });

  it("索引に無い素材（足した直後）: 表記まで同じ id だけを通す", () => {
    expect(resolve(ID).id).toBe(ID);
    expect(() => resolve(ID.toUpperCase())).toThrow("見つかりません");
  });
});
