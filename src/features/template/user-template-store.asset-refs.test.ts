// 素材の削除前の集計は、読めないテンプレートがあれば失敗にする（飛ばすと「使われていない」になる）

import { describe, it, expect } from "vitest";
import { countUserTemplatesReferencingAsset, type UserTemplateProvider } from "./user-template-store";

describe("countUserTemplatesReferencingAsset の読み取りの失敗", () => {
  it("読めないテンプレートがあれば例外にする", async () => {
    const provider: UserTemplateProvider = {
      readAppData: async () => null,
      readAppDataStrict: async () => {
        throw new Error("read failed");
      },
      writeAppData: async () => {},
      listAppDataKeys: async () => ["user-template-a"],
      deleteAppData: async () => {},
    };
    await expect(
      countUserTemplatesReferencingAsset({ url: "https://example.test/a.png" }, provider),
    ).rejects.toThrow("read failed");
  });
});
