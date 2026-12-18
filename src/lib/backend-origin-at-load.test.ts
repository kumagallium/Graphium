// バックエンドの宛先を、モジュールの読み込み時に固定していないかを確かめる。
//
// iPad 向けのビルドは、main.tsx の本体で中核（setInProcessBackend）を登録する。モジュールの読み込みは
// それより先に走るので、読み込み時に apiBase() / backendOrigin() を呼ぶと、登録前の宛先
// （デスクトップ版の sidecar = http://127.0.0.1:3001）が残り、その要求は iPad ではどこにも届かない。
// 宛先は、呼ぶたびに組み立てること（`const base = () => \`${apiBase()}/x\`` の形）。
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const SRC = join(__dirname, "..");

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    if (e.isDirectory()) return sourceFiles(p);
    return /\.(ts|tsx)$/.test(e.name) && !/\.(test|stories)\.tsx?$/.test(e.name) ? [p] : [];
  });
}

describe("バックエンドの宛先", () => {
  it("モジュールの最上位で apiBase() / backendOrigin() を呼んで固定しない", () => {
    const offenders = sourceFiles(SRC).flatMap((file) =>
      readFileSync(file, "utf8")
        .split("\n")
        .map((line, i) => ({ line, at: `${relative(SRC, file)}:${i + 1}` }))
        // 字下げの無い宣言（＝最上位）で、関数にせず値として呼んでいるもの
        .filter(({ line }) => /^(export\s+)?(const|let|var)\s/.test(line))
        .filter(({ line }) => /\b(apiBase|backendOrigin)\(\)/.test(line) && !line.includes("=>"))
        .map(({ at }) => at),
    );
    expect(offenders).toEqual([]);
  });
});
