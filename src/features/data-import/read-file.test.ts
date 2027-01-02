import { describe, it, expect } from "vitest";
import { readDataFileText } from "./read-file";

const read = (bytes: number[]) => readDataFileText(new Blob([new Uint8Array(bytes)]));
const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0));

describe("readDataFileText の文字コード", () => {
  it("BOM 付きの UTF-16（LE / BE）を読む", async () => {
    const units = ascii("a,温\n");
    expect(await read([0xff, 0xfe, ...units.flatMap((u) => [u & 0xff, u >> 8])])).toBe("a,温\n");
    expect(await read([0xfe, 0xff, ...units.flatMap((u) => [u >> 8, u & 0xff])])).toBe("a,温\n");
  });

  it("windows-1252 の °C・µm・cm² を読む", async () => {
    const bytes = [0xb0, ...ascii("C,"), 0xb5, ...ascii("m,cm"), 0xb2];
    expect(await read(bytes)).toBe("°C,µm,cm²");
  });

  it("Shift_JIS はそのまま Shift_JIS で読む", async () => {
    // 温度(℃),表面,μm
    const bytes = [
      0x89, 0xb7, 0x93, 0x78, 0x28, 0x81, 0x8e, 0x29, 0x2c,
      0x95, 0x5c, 0x96, 0xca, 0x2c,
      0x83, 0xca, 0x6d,
    ];
    expect(await read(bytes)).toBe("温度(℃),表面,μm");
  });
});
