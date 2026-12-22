// ピークのエディタに、ファイルの受け口（uploadFile）を渡していることを守る。
//
// BlockNote は uploadFile が無いと、画像のドロップ・貼り付けを警告だけ出して捨てる。
// ピークで開いたノートに画像を入れられない不具合になった（メインのエディタは渡していた）。
// SidePeek はストアや保存の配線が多く単体で描画しにくいので、ソースの字面で見る。

import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const source = readFileSync(join(import.meta.dirname, "side-peek.tsx"), "utf-8");

describe("ピークのエディタのファイルの受け口", () => {
  it("SandboxEditor に uploadFile を渡す（画像のドロップ・貼り付けを受ける）", () => {
    const start = source.indexOf("<SandboxEditor");
    expect(start).toBeGreaterThan(-1);
    // 開始タグの終わり。属性の中に関数や JSX があるので、タグと同じ字下げの `/>` で区切る
    const indent = source.slice(source.lastIndexOf("\n", start) + 1, start);
    const end = source.indexOf(`\n${indent}/>`, start);
    expect(end).toBeGreaterThan(start);
    // コメントを除いた属性部分だけを見る
    const attrs = source.slice(start, end).replace(/\/\/[^\n]*/g, "");
    expect(attrs).toMatch(/\buploadFile=\{uploadFile\}/);
  });
});
