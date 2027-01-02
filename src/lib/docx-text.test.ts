import { inlineOmmlInPart } from "./docx-math";
import { describe, expect, it } from "vitest";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import * as mammoth from "mammoth";
import { docxElementToText, extractDocxText, joinAdjacentScriptTags } from "./docx-text";

// 最小の .docx を組み立てる（本文の <w:p> 群だけ差し替える）
function buildDocx(bodyXml: string): Uint8Array {
  const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
  return zipSync({
    "[Content_Types].xml": strToU8(
      `<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
        `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
        `<Default Extension="xml" ContentType="application/xml"/>` +
        `<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>` +
        `</Types>`,
    ),
    "_rels/.rels": strToU8(
      `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
        `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>` +
        `</Relationships>`,
    ),
    "word/document.xml": strToU8(
      `<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="${W}"><w:body>${bodyXml}</w:body></w:document>`,
    ),
  });
}

const run = (text: string, vertAlign?: "superscript" | "subscript") =>
  `<w:r>${vertAlign ? `<w:rPr><w:vertAlign w:val="${vertAlign}"/></w:rPr>` : ""}<w:t xml:space="preserve">${text}</w:t></w:r>`;
const para = (...runs: string[]) => `<w:p>${runs.join("")}</w:p>`;

function toInput(bytes: Uint8Array) {
  return { buffer: bytes };
}

describe("extractDocxText", () => {
  it("上付き・下付きを <sup> / <sub> で残す（「1×10⁵」が「1×105」にならない）", async () => {
    const docx = buildDocx(
      para(run("収束条件は1×10"), run("-5", "superscript"), run("[eV]とした。")) + para(run("H"), run("2", "subscript"), run("O")),
    );
    const { value } = await extractDocxText(mammoth, toInput(docx));
    expect(value).toBe("収束条件は1×10<sup>-5</sup>[eV]とした。\n\nH<sub>2</sub>O\n\n");
  });

  it("上付き・下付きの無い文書は mammoth.extractRawText と 1 文字も変わらない", async () => {
    const docx = buildDocx(para(run("一段落目"), "<w:r><w:tab/></w:r>", run("タブの後")) + para(run("二段落目")));
    const ours = await extractDocxText(mammoth, toInput(docx));
    const raw = await mammoth.extractRawText(toInput(docx) as any);
    expect(ours.value).toBe(raw.value);
  });

  it("割れた run の上付きは 1 つのタグにまとめる", async () => {
    const docx = buildDocx(para(run("10"), run("-", "superscript"), run("5", "superscript")));
    const { value } = await extractDocxText(mammoth, toInput(docx));
    expect(value).toBe("10<sup>-5</sup>\n\n");
  });

  it("CJS の default 越しのモジュールでも読める（MCP サーバーの動的 import）", async () => {
    const docx = buildDocx(para(run("x"), run("2", "superscript")));
    const { value } = await extractDocxText({ default: mammoth as any }, toInput(docx));
    expect(value).toBe("x<sup>2</sup>\n\n");
  });

  it("壊れたファイルは投げる（呼び出し側が unreadable にする）", async () => {
    await expect(extractDocxText(mammoth, toInput(new Uint8Array([1, 2, 3])))).rejects.toBeTruthy();
  });
});

describe("docxElementToText", () => {
  it("中身の無い上付きの run はタグを出さない", () => {
    expect(
      docxElementToText({
        type: "paragraph",
        children: [{ type: "run", verticalAlignment: "superscript", children: [] }, { type: "run", children: [{ type: "text", value: "a" }] }],
      }),
    ).toBe("a\n\n");
  });
});

describe("joinAdjacentScriptTags", () => {
  it("違う種類のタグはまとめない", () => {
    expect(joinAdjacentScriptTags("a<sup>1</sup><sub>2</sub>")).toBe("a<sup>1</sup><sub>2</sub>");
  });
});

describe("段落内の改行と数式", () => {
  const br = (type?: string) => `<w:r><w:br${type ? ` w:type="${type}"` : ""}/></w:r>`;
  const read = async (body: string) => (await extractDocxText(mammoth, toInput(buildDocx(body)))).value;

  it("段落内の改行は \\n になる（前後の語がつながらない）", async () => {
    expect(await read(para(run("line one"), br(), run("line two")))).toBe("line one\nline two\n\n");
  });

  it("改ページ・段区切りでも語はつながらない", async () => {
    expect(await read(para(run("a"), br("page"), run("b"), br("column"), run("c")))).toBe("a\nb\nc\n\n");
  });

  it("段落の端の区切りと続く区切りは、段落の区切りを増やさない", async () => {
    expect(await read(para(br("page")) + para(br(), run("a"), br(), br(), run("b"), br()))).toBe("\n\na\nb\n\n");
  });

  const M = "http://schemas.openxmlformats.org/officeDocument/2006/math";
  const mathDocx = (body: string) => {
    const files = unzipSync(buildDocx(body));
    files["word/document.xml"] = strToU8(strFromU8(files["word/document.xml"]).replace("<w:document ", `<w:document xmlns:m="${M}" `));
    return zipSync(files);
  };
  const mr = (t: string) => `<m:r><m:t>${t}</m:t></m:r>`;
  const e = (t: string) => `<m:e>${mr(t)}</m:e>`;
  const readMath = async (omml: string) =>
    (await extractDocxText(mammoth, toInput(mathDocx(para(run("式は"), omml, run("です")))))).value;
  const oMath = (inner: string) => `<m:oMath>${inner}</m:oMath>`;

  it("上付き・下付き・分数・根号・括弧を読める 1 行の形で、本文の位置に残す", async () => {
    expect(await readMath(oMath(`<m:sSup>${e("x")}<m:sup>${mr("2")}</m:sup></m:sSup>`))).toBe("式はx^2です\n\n");
    expect(await readMath(oMath(`<m:sSup>${e("10")}<m:sup>${mr("-5")}</m:sup></m:sSup>`))).toBe("式は10^(-5)です\n\n");
    expect(await readMath(oMath(`<m:sSubSup>${e("x")}<m:sub>${mr("i")}</m:sub><m:sup>${mr("2")}</m:sup></m:sSubSup>`))).toBe("式はx_i^2です\n\n");
    expect(await readMath(oMath(`<m:f><m:num>${mr("a")}</m:num><m:den>${mr("b")}</m:den></m:f>`))).toBe("式は(a)/(b)です\n\n");
    expect(await readMath(oMath(`<m:rad><m:radPr><m:degHide m:val="1"/></m:radPr><m:deg/>${e("y")}</m:rad>`))).toBe("式は√(y)です\n\n");
    expect(await readMath(oMath(`<m:d><m:dPr><m:begChr m:val="["/><m:endChr m:val="]"/></m:dPr>${e("z")}</m:d>`))).toBe("式は[z]です\n\n");
  });

  it("独立した行の数式（oMathPara）も残し、実体参照は戻る", async () => {
    const value = await readMath(`<m:oMathPara><m:oMathParaPr/>${oMath(mr("a&lt;b"))}</m:oMathPara>`);
    expect(value).toBe("式はa<bです\n\n");
  });

  it("閉じないタグや引用符が並んでいても、すぐ返る", () => {
    const head = '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math">';
    const started = performance.now();
    for (const junk of ["<", '<a "', "<m:oMath "]) {
      for (const xml of [`${head}<m:oMath>${junk.repeat(60_000)}</m:oMath>`, head + junk.repeat(60_000)]) {
        inlineOmmlInPart("word/document.xml", new TextEncoder().encode(xml));
      }
    }
    expect(performance.now() - started).toBeLessThan(3000);
  });

  it("空の数式・とても深い入れ子でも止まらない", async () => {
    expect(await readMath("<m:oMath/>")).toBe("式はです\n\n");
    const deep = "<m:box><m:e>".repeat(5000) + mr("q") + "</m:e></m:box>".repeat(5000);
    expect(await readMath(oMath(deep))).toBe("式はqです\n\n");
  });
});
