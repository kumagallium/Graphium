// @vitest-environment node
// mammoth には、上限を確かめた中身だけが渡る

import { describe, it, expect } from "vitest";
import mammoth from "mammoth";
import { unzipSync, zipSync, strToU8 } from "fflate";
import { extractDocxText } from "./docx-text";
import { repackOfficeWithinLimits } from "./office-unzip";

const documentXml = strToU8(
  '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>本文</w:t></w:r></w:p></w:body></w:document>',
);

/** 末尾の目次情報が名乗る項目数を書き換える */
function declareCount(zip: Uint8Array, count: number): Uint8Array {
  const out = Buffer.from(zip);
  out.writeUInt16LE(count, out.length - 22 + 8);
  return out;
}

describe("extractDocxText に渡る中身", () => {
  it("ふつうの docx は読める", async () => {
    const docx = Buffer.from(zipSync({ "word/document.xml": documentXml }));
    expect((await extractDocxText(mammoth, { buffer: docx })).value).toBe("本文\n\n");
  });

  it("UTF-8 の印が無い日本語の名前も、同じ名前のまま渡る", () => {
    const name = "word/media/図.png";
    const zip = Buffer.from(zipSync({ [name]: strToU8("x") }));
    // ローカルと中央の見出しから UTF-8 の印を落とす
    zip.writeUInt16LE(0, 6);
    zip.writeUInt16LE(0, zip.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02])) + 8);
    expect(Object.keys(unzipSync(repackOfficeWithinLimits(zip)))).toEqual([name]);
  });

  it("大きさを数えられなかった項目は mammoth に届かない", async () => {
    const docx = declareCount(zipSync({ "word/document.xml": documentXml }), 0);
    await expect(extractDocxText(mammoth, { buffer: docx })).rejects.toThrow();
  });
});
