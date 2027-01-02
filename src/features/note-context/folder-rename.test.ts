import { expect, it } from "vitest";
import { followFolderRename, isInFolder, renameFolderPath } from "./folder-rename";

const rename = { from: "研究", to: "実験" };

it("本人と子だけ新しい名前にする。名前が前方一致するだけの別フォルダは変えない", () => {
  expect(renameFolderPath("研究", rename)).toBe("実験");
  expect(renameFolderPath("研究/A", rename)).toBe("実験/A");
  expect(renameFolderPath("研究会", rename)).toBe("研究会");
  expect(isInFolder("研究/A", "研究")).toBe(true);
  expect(isInFolder("研究会", "研究")).toBe(false);
});

it("当てはまるものが無ければ、同じ配列を返す", () => {
  const paths = ["研究会"];
  expect(followFolderRename(paths, rename)).toBe(paths);
  expect(followFolderRename(["研究/A", "研究会"], rename)).toEqual(["実験/A", "研究会"]);
});
