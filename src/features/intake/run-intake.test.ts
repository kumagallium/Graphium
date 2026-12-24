// runIntake のテスト
//
// 偽の deps（importMarkdown / uploadAsset）で、進捗の単調増加・失敗時の継続・
// skipped の集計を確認する。

import { describe, it, expect, vi } from "vitest";
import { runIntake, mergeOutcome, SPACE_RESERVE_BYTES, type IntakeDeps, type IntakeOutcome, type IntakeProgress, type MarkdownImportResult } from "./run-intake";
import type { IntakeFile } from "./types";
import { intakeFileFrom } from "./test-helpers";
import { MAX_HASH_BYTES } from "../asset-browser/dedupe";
import { createPathSourceFile, pathSourceOf } from "../../lib/storage/path-source";

function mdFile(name: string): IntakeFile {
  return intakeFileFrom(new File(["# " + name], name, { type: "text/markdown" }), name);
}
function pdfFile(name: string): IntakeFile {
  return intakeFileFrom(new File(["dummy"], name, { type: "application/pdf" }), name);
}
function otherFile(name: string): IntakeFile {
  return intakeFileFrom(new File(["dummy"], name, { type: "" }), name);
}

function makeDeps(overrides: Partial<IntakeDeps> = {}): IntakeDeps {
  const importMarkdown = vi.fn(
    async (files: IntakeFile[], onProgress: (p: IntakeProgress) => void): Promise<MarkdownImportResult> => {
      for (let i = 0; i < files.length; i++) {
        onProgress({ done: i + 1, total: files.length, current: files[i].name, failed: [] });
      }
      return {
        created: files.length,
        existing: 0,
        linksResolved: 0,
        linksUnresolved: 0,
        failed: [],
        lastNewId: files.length > 0 ? "note-last" : null,
        createdIds: files.map((_, i) => `note-${i}`),
      };
    },
  );
  const uploadAsset = vi.fn(async (_file: File) => ({}));
  return { importMarkdown, uploadAsset, ...overrides };
}

describe("runIntake", () => {
  it("md 3 + pdf 2 の通常ケース: 進捗の done が単調増加して最後に total に達する", async () => {
    const files = [mdFile("a.md"), mdFile("b.md"), mdFile("c.md"), pdfFile("d.pdf"), pdfFile("e.pdf")];
    const deps = makeDeps();
    const progresses: IntakeProgress[] = [];

    const outcome = await runIntake(files, deps, (p) => progresses.push(p));

    expect(outcome.notes).toBe(3);
    expect(outcome.materials).toBe(2);
    expect(outcome.skipped).toBe(0);
    expect(outcome.failed).toEqual([]);

    // done は単調増加
    const doneSeq = progresses.map((p) => p.done);
    for (let i = 1; i < doneSeq.length; i++) {
      expect(doneSeq[i]).toBeGreaterThanOrEqual(doneSeq[i - 1]);
    }
    expect(doneSeq[doneSeq.length - 1]).toBe(5);
    expect(progresses.every((p) => p.total === 5)).toBe(true);

    // importMarkdown には classify 前の全ファイル（notes + materials）が
    // ctx.allFiles として渡る（画像参照の解決に使うため）
    expect(deps.importMarkdown).toHaveBeenCalledWith(
      expect.any(Array),
      expect.any(Function),
      { allFiles: files, folderOf: expect.any(Function), readFile: expect.any(Function) },
    );
  });

  it("uploadAsset が 1 件 throw しても止まらず failed に入る", async () => {
    const files = [mdFile("a.md"), pdfFile("ok.pdf"), pdfFile("bad.pdf")];
    const uploadAsset = vi.fn(async (file: File) => {
      if (file.name === "bad.pdf") throw new Error("upload failed");
      return {};
    });
    const deps = makeDeps({ uploadAsset });

    const outcome = await runIntake(files, deps, () => {});

    expect(outcome.materials).toBe(1);
    expect(outcome.failed).toEqual(["bad.pdf"]);
  });

  it("対象外ファイルが skipped に数えられる", async () => {
    const files = [mdFile("a.md"), pdfFile("b.pdf"), otherFile("mystery.xyz")];
    const deps = makeDeps();

    const outcome = await runIntake(files, deps, () => {});

    expect(outcome.skipped).toBe(1);
    expect(outcome.notes).toBe(1);
    expect(outcome.materials).toBe(1);
  });

  it("走査の段階で外された対象外の内訳（preSkippedByExt）を skipped / skippedByExt に足す", async () => {
    const files = [mdFile("a.md"), otherFile("b.bak")];
    const deps = makeDeps();

    const outcome = await runIntake(files, deps, () => {}, { preSkippedByExt: { ".log": 5, ".zip": 2 } });

    expect(outcome.skipped).toBe(8);
    expect(outcome.skippedByExt).toEqual({ ".log": 5, ".zip": 2, ".bak": 1 });
    expect(outcome.notes).toBe(1);
  });

  it("skippedByExt が拡張子ごとに数えられる", async () => {
    const files = [
      otherFile("a.zip"),
      otherFile("b.zip"),
      otherFile("c.lzh"),
      otherFile("d.bak"),
    ];
    const deps = makeDeps();

    const outcome = await runIntake(files, deps, () => {});

    expect(outcome.skippedByExt).toEqual({ ".zip": 2, ".lzh": 1, ".bak": 1 });
  });

  it("materialsExisting が uploadAsset の duplicate:true 件数を数える", async () => {
    const files = [pdfFile("new.pdf"), pdfFile("existing.pdf")];
    const uploadAsset = vi.fn(async (file: File) => ({
      duplicate: file.name === "existing.pdf",
    }));
    const deps = makeDeps({ uploadAsset });

    const outcome = await runIntake(files, deps, () => {});

    expect(outcome.materials).toBe(2);
    expect(outcome.materialsExisting).toBe(1);
  });

  it("notesExisting が importMarkdown の existing をそのまま反映する（同じファイルを入れ直したノート数）", async () => {
    const files = [mdFile("a.md"), mdFile("b.md")];
    const importMarkdown = vi.fn(
      async (fs: IntakeFile[]): Promise<MarkdownImportResult> => ({
        created: 1,
        existing: 1,
        linksResolved: 0,
        linksUnresolved: 0,
        failed: [],
        lastNewId: "note-a",
        createdIds: ["note-a"],
      }),
    );
    const deps = makeDeps({ importMarkdown });

    const outcome = await runIntake(files, deps, () => {});

    expect(outcome.notes).toBe(1);
    expect(outcome.notesExisting).toBe(1);
  });

  it("フォルダの引き継ぎ: 根配下の md 2（別フォルダ）+ png 1（同フォルダ）で folders が 2、setAssetFolder が新規素材にだけ呼ばれる", async () => {
    function file(path: string): IntakeFile {
      return intakeFileFrom(new File(["dummy"], path.split("/").pop()!), path);
    }
    const files = [
      file("Vault/研究/a.md"),
      file("Vault/日記/b.md"),
      file("Vault/研究/fig.png"),
    ];
    const setAssetFolder = vi.fn();
    const uploadAsset = vi.fn(async (file: File) => ({ fileId: `id-${file.name}`, duplicate: false }));
    const deps = makeDeps({ uploadAsset, setAssetFolder });

    const outcome = await runIntake(files, deps, () => {});

    expect(outcome.folders).toBe(2);
    expect(setAssetFolder).toHaveBeenCalledTimes(1);
    expect(setAssetFolder).toHaveBeenCalledWith("id-fig.png", "研究");
  });

  it("pptx/xlsx の新規登録には expandOffice が呼ばれ、officeDerived に合算される", async () => {
    function officeFile(name: string): IntakeFile {
      return intakeFileFrom(new File(["dummy"], name, { type: "" }), name);
    }
    const files = [officeFile("slides.pptx"), officeFile("sheet.xlsx")];
    const uploadAsset = vi.fn(async (file: File) => ({ fileId: `id-${file.name}`, duplicate: false }));
    const expandOffice = vi.fn(async (_file: File, fileId: string) => ({
      derived: fileId === "id-slides.pptx" ? 2 : 3,
      skipped: 0,
    }));
    const deps = makeDeps({ uploadAsset, expandOffice });

    const outcome = await runIntake(files, deps, () => {});

    expect(expandOffice).toHaveBeenCalledTimes(2);
    expect(outcome.officeDerived).toBe(5);
  });

  it("expandOffice の skipped（変換できなかった画像件数）は officeSkipped に合算される", async () => {
    function officeFile(name: string): IntakeFile {
      return intakeFileFrom(new File(["dummy"], name, { type: "" }), name);
    }
    const files = [officeFile("slides.pptx"), officeFile("sheet.xlsx")];
    const uploadAsset = vi.fn(async (file: File) => ({ fileId: `id-${file.name}`, duplicate: false }));
    const expandOffice = vi.fn(async (_file: File, fileId: string) => ({
      derived: fileId === "id-slides.pptx" ? 2 : 3,
      skipped: fileId === "id-slides.pptx" ? 1 : 0,
    }));
    const deps = makeDeps({ uploadAsset, expandOffice });

    const outcome = await runIntake(files, deps, () => {});

    expect(outcome.officeSkipped).toBe(1);
  });

  it("重複登録（duplicate）の pptx/xlsx には isOfficeExpanded 未指定なら expandOffice を呼ばない", async () => {
    function officeFile(name: string): IntakeFile {
      return intakeFileFrom(new File(["dummy"], name, { type: "" }), name);
    }
    const files = [officeFile("slides.pptx")];
    const uploadAsset = vi.fn(async (file: File) => ({ fileId: `id-${file.name}`, duplicate: true }));
    const expandOffice = vi.fn(async () => ({ derived: 2, skipped: 0 }));
    const deps = makeDeps({ uploadAsset, expandOffice });

    const outcome = await runIntake(files, deps, () => {});

    expect(expandOffice).not.toHaveBeenCalled();
    expect(outcome.officeDerived).toBe(0);
  });

  it("重複登録（duplicate）でも isOfficeExpanded が false（未展開）なら expandOffice を呼ぶ", async () => {
    function officeFile(name: string): IntakeFile {
      return intakeFileFrom(new File(["dummy"], name, { type: "" }), name);
    }
    const files = [officeFile("slides.pptx")];
    const uploadAsset = vi.fn(async (file: File) => ({ fileId: `id-${file.name}`, duplicate: true }));
    const expandOffice = vi.fn(async () => ({ derived: 2, skipped: 0 }));
    const isOfficeExpanded = vi.fn(() => false);
    const deps = makeDeps({ uploadAsset, expandOffice, isOfficeExpanded });

    const outcome = await runIntake(files, deps, () => {});

    expect(expandOffice).toHaveBeenCalledTimes(1);
    expect(outcome.officeDerived).toBe(2);
  });

  it("重複登録（duplicate）で isOfficeExpanded が true（展開済み）なら expandOffice を呼ばない", async () => {
    function officeFile(name: string): IntakeFile {
      return intakeFileFrom(new File(["dummy"], name, { type: "" }), name);
    }
    const files = [officeFile("slides.pptx")];
    const uploadAsset = vi.fn(async (file: File) => ({ fileId: `id-${file.name}`, duplicate: true }));
    const expandOffice = vi.fn(async () => ({ derived: 2, skipped: 0 }));
    const isOfficeExpanded = vi.fn(() => true);
    const deps = makeDeps({ uploadAsset, expandOffice, isOfficeExpanded });

    const outcome = await runIntake(files, deps, () => {});

    expect(expandOffice).not.toHaveBeenCalled();
    expect(outcome.officeDerived).toBe(0);
  });

  it("expandOffice が throw しても取り込みは継続する", async () => {
    function officeFile(name: string): IntakeFile {
      return intakeFileFrom(new File(["dummy"], name, { type: "" }), name);
    }
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const files = [officeFile("slides.pptx")];
    const uploadAsset = vi.fn(async (file: File) => ({ fileId: `id-${file.name}`, duplicate: false }));
    const expandOffice = vi.fn(async () => {
      throw new Error("展開失敗");
    });
    const deps = makeDeps({ uploadAsset, expandOffice });

    const outcome = await runIntake(files, deps, () => {});

    expect(outcome.materials).toBe(1);
    expect(outcome.officeDerived).toBe(0);
    expect(outcome.failed).toEqual([]);
    warn.mockRestore();
  });

  it("フォルダの引き継ぎ: 既にフォルダを持つ登録済みの素材には setAssetFolder を呼ばない", async () => {
    function file(path: string): IntakeFile {
      return intakeFileFrom(new File(["dummy"], path.split("/").pop()!), path);
    }
    const files = [file("Vault/研究/fig.png")];
    const setAssetFolder = vi.fn();
    const uploadAsset = vi.fn(async (file: File) => ({
      fileId: `id-${file.name}`,
      duplicate: true,
      entry: { fileId: `id-${file.name}`, type: "image", url: "u", name: file.name, noteContexts: ["別の棚"] },
    }));
    const deps = makeDeps({ uploadAsset, setAssetFolder });

    await runIntake(files, deps, () => {});

    expect(setAssetFolder).not.toHaveBeenCalled();
  });

  it("ocrTargets: 新規登録した画像は積み、PDF は積まない", async () => {
    const files = [pdfFile("doc.pdf")];
    function imageFile(name: string): IntakeFile {
      return intakeFileFrom(new File(["dummy"], name, { type: "image/png" }), name);
    }
    const uploadAsset = vi.fn(async (file: File) => ({
      fileId: `id-${file.name}`,
      duplicate: false,
      entry: {
        fileId: `id-${file.name}`,
        name: file.name,
        type: file.type.startsWith("image/") ? "image" : "pdf",
        mimeType: file.type,
        url: `url-${file.name}`,
        thumbnailUrl: "",
        uploadedAt: new Date().toISOString(),
        usedIn: [],
      },
    }));
    const deps = makeDeps({ uploadAsset });

    const outcome = await runIntake([...files, imageFile("pic.png")], deps, () => {});

    expect(outcome.ocrTargets).toEqual([{ fileId: "id-pic.png", url: "url-pic.png", name: "pic.png" }]);
  });

  it("ocrTargets: 既存（duplicate）でも ocrText が無ければ積む。あれば積まない", async () => {
    function imageFile(name: string): IntakeFile {
      return intakeFileFrom(new File(["dummy"], name, { type: "image/png" }), name);
    }
    const uploadAsset = vi.fn(async (file: File) => ({
      fileId: `id-${file.name}`,
      duplicate: true,
      entry: {
        fileId: `id-${file.name}`,
        name: file.name,
        type: "image",
        mimeType: "image/png",
        url: `url-${file.name}`,
        thumbnailUrl: "",
        uploadedAt: new Date().toISOString(),
        usedIn: [],
        ...(file.name === "already-read.png" ? { ocrText: "既に読めている" } : {}),
      },
    }));
    const deps = makeDeps({ uploadAsset });

    const outcome = await runIntake(
      [imageFile("not-yet.png"), imageFile("already-read.png")],
      deps,
      () => {},
    );

    expect(outcome.ocrTargets).toEqual([{ fileId: "id-not-yet.png", url: "url-not-yet.png", name: "not-yet.png" }]);
  });

  it("createdNoteIds は importMarkdown の createdIds をそのまま反映し、mediaFileIds は登録済み（duplicate）も含めて取り込んだ素材の fileId を積む", async () => {
    const files = [mdFile("a.md"), pdfFile("new.pdf"), pdfFile("existing.pdf")];
    const uploadAsset = vi.fn(async (file: File) => ({
      fileId: `id-${file.name}`,
      duplicate: file.name === "existing.pdf",
    }));
    const deps = makeDeps({ uploadAsset });

    const outcome = await runIntake(files, deps, () => {});

    expect(outcome.createdNoteIds).toEqual(["note-0"]);
    expect(outcome.mediaFileIds).toEqual(["id-new.pdf", "id-existing.pdf"]);
  });
});

describe("runIntake の堅牢性", () => {
  it("importMarkdown が丸ごと throw しても notes 全件を失敗にして素材登録まで進む", async () => {
    const files = [mdFile("a.md"), mdFile("b.md"), pdfFile("c.pdf")];
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const deps = makeDeps({
      importMarkdown: vi.fn(async () => {
        throw new Error("storage unavailable");
      }),
    });

    const outcome = await runIntake(files, deps, () => {});

    expect(outcome.notes).toBe(0);
    expect(outcome.failed).toEqual(["a.md", "b.md"]);
    expect(outcome.materials).toBe(1);
    expect(deps.uploadAsset).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });

  it("notes が 0 件なら importMarkdown を呼ばない", async () => {
    const deps = makeDeps();
    const outcome = await runIntake([pdfFile("c.pdf")], deps, () => {});
    expect(deps.importMarkdown).not.toHaveBeenCalled();
    expect(outcome.materials).toBe(1);
  });

  it("afterRun が throw しても結果は返る", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const deps = makeDeps({
      afterRun: async () => {
        throw new Error("refresh failed");
      },
    });
    const outcome = await runIntake([mdFile("a.md")], deps, () => {});
    expect(outcome.notes).toBe(1);
    warn.mockRestore();
  });
});

describe("runIntake の共有ファイルキャッシュ（getFile の二重呼び出し防止）", () => {
  it("Markdown が参照する画像は resolveImage 相当と materials ループの両方から触れても getFile は 1 回だけ", async () => {
    const imageGetFile = vi.fn(async () => new File(["img"], "fig.png", { type: "image/png" }));
    const imageFile: IntakeFile = {
      path: "fig.png",
      name: "fig.png",
      type: "image/png",
      getFile: imageGetFile,
    };
    const md = mdFile("note.md");

    // importMarkdown 実装内で「本文の埋め込み画像を解決する」動きを、
    // ctx.readFile(imageFile) の呼び出しで模す（実際の resolveImage も
    // 内部で ctx.readFile を経由するようになった）
    const importMarkdown = vi.fn(
      async (files: IntakeFile[], onProgress: (p: IntakeProgress) => void, ctx): Promise<MarkdownImportResult> => {
        await ctx.readFile(imageFile);
        onProgress({ done: 1, total: files.length, current: files[0].name, failed: [] });
        return {
          created: 1,
          existing: 0,
          linksResolved: 1,
          linksUnresolved: 0,
          failed: [],
          lastNewId: "note-0",
          createdIds: ["note-0"],
        };
      },
    );
    const uploadAsset = vi.fn(async () => ({ fileId: "asset-1" }));
    const deps: IntakeDeps = { importMarkdown, uploadAsset };

    const outcome = await runIntake([md, imageFile], deps, () => {});

    // classify で imageFile は materials 側にも分類され、materials ループでも
    // 読まれるはずだが、共有キャッシュにより getFile 自体は 1 回しか起きない
    expect(imageGetFile).toHaveBeenCalledTimes(1);
    expect(outcome.materials).toBe(1);
    expect(uploadAsset).toHaveBeenCalledTimes(1);
  });

  it("materials ループで処理し終えたファイルはキャッシュから解放され、同じ IntakeFile が再度出てくれば getFile を再度呼ぶ", async () => {
    const imageGetFile = vi.fn(async () => new File(["img"], "fig.png", { type: "image/png" }));
    const imageFile: IntakeFile = {
      path: "fig.png",
      name: "fig.png",
      type: "image/png",
      getFile: imageGetFile,
    };
    const md = mdFile("note.md");

    const importMarkdown = vi.fn(
      async (files: IntakeFile[], onProgress: (p: IntakeProgress) => void, ctx): Promise<MarkdownImportResult> => {
        await ctx.readFile(imageFile);
        onProgress({ done: 1, total: files.length, current: files[0].name, failed: [] });
        return {
          created: 1,
          existing: 0,
          linksResolved: 1,
          linksUnresolved: 0,
          failed: [],
          lastNewId: "note-0",
          createdIds: ["note-0"],
        };
      },
    );
    const uploadAsset = vi.fn(async () => ({ fileId: "asset-1" }));
    const deps: IntakeDeps = { importMarkdown, uploadAsset };

    // classify はファイルを機械的に振り分けるだけで dedupe しないため、
    // 同じ IntakeFile オブジェクトが materials に 2 回並ぶ状況を意図的に作る。
    // 1 回目の処理後にキャッシュが解放されていれば、2 回目は getFile を
    // 呼び直すはず（解放していなければ、ここも 1 回のままになってしまう）
    const outcome = await runIntake([md, imageFile, imageFile], deps, () => {});

    expect(imageGetFile).toHaveBeenCalledTimes(2);
    expect(outcome.materials).toBe(2);
  });
});

describe("mergeOutcome", () => {
  it("notes/materials/materialsExisting/links/skipped を加算し、skippedByExt はキーごとに加算、failed は連結、lastNewId は後勝ち", () => {
    const a: IntakeOutcome = {
      notes: 2,
      notesExisting: 1,
      materials: 1,
      materialsExisting: 1,
      linksResolved: 3,
      linksUnresolved: 1,
      failed: ["a.md"],
      skipped: 1,
      skippedByExt: { ".pptx": 1 },
      lastNewId: "note-a",
      createdNoteIds: ["note-a"],
      mediaFileIds: ["file-a"],
      folders: 2,
      ocrTargets: [{ fileId: "img-a", url: "url-a", name: "a.png" }],
      officeDerived: 4,
      officeSkipped: 1,
    };
    const b: IntakeOutcome = {
      notes: 1,
      notesExisting: 0,
      materials: 2,
      materialsExisting: 0,
      linksResolved: 0,
      linksUnresolved: 2,
      failed: ["b.pdf"],
      skipped: 0,
      skippedByExt: { ".pptx": 1, ".xlsx": 1 },
      lastNewId: null,
      createdNoteIds: ["note-b1", "note-b2"],
      mediaFileIds: ["file-b1", "file-b2"],
      folders: 1,
      ocrTargets: [{ fileId: "img-b", url: "url-b", name: "b.png" }],
      officeDerived: 2,
      officeSkipped: 2,
    };

    const merged = mergeOutcome(a, b);

    expect(merged).toEqual({
      notes: 3,
      notesExisting: 1,
      materials: 3,
      materialsExisting: 1,
      linksResolved: 3,
      linksUnresolved: 3,
      failed: ["a.md", "b.pdf"],
      skipped: 1,
      skippedByExt: { ".pptx": 2, ".xlsx": 1 },
      // b の lastNewId が null なので a を保つ
      lastNewId: "note-a",
      // createdNoteIds / mediaFileIds は連結
      createdNoteIds: ["note-a", "note-b1", "note-b2"],
      mediaFileIds: ["file-a", "file-b1", "file-b2"],
      // folders は集合を持たないので加算で近似する
      folders: 3,
      // ocrTargets は連結
      ocrTargets: [
        { fileId: "img-a", url: "url-a", name: "a.png" },
        { fileId: "img-b", url: "url-b", name: "b.png" },
      ],
      officeDerived: 6,
      officeSkipped: 3,
    });
  });
});

describe("runIntake の Office 展開（同じ取り込みの中に同じファイルが 2 つ）", () => {
  function officeFile(name: string): IntakeFile {
    return intakeFileFrom(
      new File(["PK"], name, {
        type: name.endsWith(".pptx")
          ? "application/vnd.openxmlformats-officedocument.presentationml.presentation"
          : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      }),
      name,
    );
  }

  it("1 つ目の展開が済んだら 2 つ目は展開しない（判定は毎回最新を読む前提）", async () => {
    // 同じ中身なので 2 つ目は duplicate。isOfficeExpanded は「1 度展開されたら true」を返す
    let expanded = false;
    const deps = makeDeps({
      uploadAsset: vi.fn(async () => ({ fileId: "deck", duplicate: expanded })),
      expandOffice: vi.fn(async () => {
        expanded = true;
        return { derived: 2, skipped: 0 };
      }),
      isOfficeExpanded: () => expanded,
    });

    const outcome = await runIntake([officeFile("a.pptx"), officeFile("a.pptx")], deps, () => {});

    expect(deps.expandOffice).toHaveBeenCalledTimes(1);
    expect(outcome.officeDerived).toBe(2);
  });

  it("既存（duplicate）でも未展開なら展開する", async () => {
    const deps = makeDeps({
      uploadAsset: vi.fn(async () => ({ fileId: "book", duplicate: true })),
      expandOffice: vi.fn(async () => ({ derived: 3, skipped: 1 })),
      isOfficeExpanded: () => false,
    });

    const outcome = await runIntake([officeFile("b.xlsx")], deps, () => {});

    expect(deps.expandOffice).toHaveBeenCalledTimes(1);
    expect(outcome.officeDerived).toBe(3);
    expect(outcome.officeSkipped).toBe(1);
  });
});

describe("runIntake の素材フォルダ（登録済みの扱い）", () => {
  function imgFile(path: string): IntakeFile {
    return intakeFileFrom(new File(["x"], path.split("/").pop() ?? path, { type: "image/png" }), path);
  }

  it("登録済みでもフォルダが無ければ付ける（ノートが参照する画像が先に登録されるケース）", async () => {
    const setAssetFolder = vi.fn(async () => {});
    const deps = makeDeps({
      // Markdown の取り込みが先に登録した画像: duplicate だがフォルダ無し
      uploadAsset: vi.fn(async () => ({
        fileId: "img",
        duplicate: true,
        entry: { fileId: "img", type: "image", url: "u", name: "fig.png" },
      })),
      setAssetFolder,
    });

    await runIntake([imgFile("Vault/photos/fig.png"), imgFile("Vault/notes/memo.png")], deps, () => {});

    expect(setAssetFolder).toHaveBeenCalledWith("img", "photos");
    expect(setAssetFolder).toHaveBeenCalledWith("img", "notes");
  });

  it("既にフォルダを持つ登録済みの素材は触らない", async () => {
    const setAssetFolder = vi.fn(async () => {});
    const deps = makeDeps({
      uploadAsset: vi.fn(async () => ({
        fileId: "img",
        duplicate: true,
        entry: { fileId: "img", type: "image", url: "u", name: "fig.png", noteContexts: ["別の棚"] },
      })),
      setAssetFolder,
    });

    await runIntake([imgFile("Vault/photos/fig.png")], deps, () => {});

    expect(setAssetFolder).not.toHaveBeenCalled();
  });
});

describe("runIntake: 空き・埋め込み画像の範囲・残り時間の材料", () => {
  const sized = (name: string, bytes: number, type = "application/pdf"): IntakeFile =>
    ({ ...intakeFileFrom(new File([new Uint8Array(bytes)], name, { type }), name), size: bytes });

  it("保存先の空きが予備（2 GiB）を割り込む素材からは入れずに止め、残りの件数を返す", async () => {
    const { SPACE_RESERVE_BYTES } = await import("./run-intake");
    const deps = makeDeps({ freeBytes: async () => SPACE_RESERVE_BYTES + 250 });
    const outcome = await runIntake([sized("a.pdf", 100), sized("b.pdf", 100), sized("c.pdf", 100), sized("d.pdf", 100)], deps, () => {});
    // a, b で 200 使い、c（100）は残り 50 に入らない
    expect(deps.uploadAsset).toHaveBeenCalledTimes(2);
    expect(outcome.materials).toBe(2);
    expect(outcome.stoppedForSpace).toBe(2);
    expect(outcome.failed).toEqual([]);
  });

  it("登録済み（duplicate）はコピーしないので、空きの見積もりから引かない", async () => {
    const { SPACE_RESERVE_BYTES } = await import("./run-intake");
    const uploadAsset = vi.fn(async (_file: File) => ({ duplicate: true }));
    const deps = makeDeps({ uploadAsset, freeBytes: async () => SPACE_RESERVE_BYTES + 150 });
    const outcome = await runIntake([sized("a.pdf", 100), sized("b.pdf", 100), sized("c.pdf", 100)], deps, () => {});
    expect(uploadAsset).toHaveBeenCalledTimes(3);
    expect(outcome.stoppedForSpace).toBeUndefined();
  });

  it("空きが分からない（null）ときは止めない", async () => {
    const deps = makeDeps({ freeBytes: async () => null });
    const outcome = await runIntake([sized("a.pdf", 100), sized("b.pdf", 100)], deps, () => {});
    expect(outcome.materials).toBe(2);
    expect(outcome.stoppedForSpace).toBeUndefined();
  });

  it("resolveFrom を渡すと、Markdown の埋め込み画像を探す範囲がそれになる（種類を外した画像も見つかる）", async () => {
    const deps = makeDeps();
    const md = mdFile("a.md");
    const png = sized("fig.png", 10, "image/png");
    await runIntake([md], deps, () => {}, { resolveFrom: [md, png] });
    const ctx = (deps.importMarkdown as ReturnType<typeof vi.fn>).mock.calls[0][2] as { allFiles: IntakeFile[] };
    expect(ctx.allFiles).toEqual([md, png]);
    // 外した画像そのものは素材としては入れない
    expect(deps.uploadAsset).not.toHaveBeenCalled();
  });

  it("大きさが分からないファイルが 1 件でもあれば、進捗にバイト数を付けない（件数で見積もらせる）", async () => {
    const unknown: IntakeFile = { ...sized("b.pdf", 100), size: undefined };
    const seen: IntakeProgress[] = [];
    await runIntake([sized("a.pdf", 100), unknown], makeDeps(), (p) => seen.push(p));
    expect(seen.every((p) => p.totalBytes === undefined)).toBe(true);

    const all: IntakeProgress[] = [];
    await runIntake([sized("a.pdf", 100), sized("b.pdf", 300)], makeDeps(), (p) => all.push(p));
    expect(all[all.length - 1]).toMatchObject({ doneBytes: 400, totalBytes: 400 });
  });
});

describe("runIntake の大きいファイル（中身を読まずに登録する）", () => {
  const big = (name: string, getFile = vi.fn(async () => new File(["x"], name))): IntakeFile => ({
    path: name,
    name,
    type: "",
    size: MAX_HASH_BYTES + 1,
    getFile,
  });
  const unread = (m: IntakeFile) => createPathSourceFile(`/nas/${m.name}`, m.name, m.type, m.size!);

  it("MAX_HASH_BYTES を超えるファイルは getFile を呼ばず、空き容量は大きさで見積もる", async () => {
    const m = big("movie.mp4");
    const deps = makeDeps({ openWithoutReading: unread });
    await runIntake([m], deps, () => {});
    expect(m.getFile).not.toHaveBeenCalled();
    const passed = vi.mocked(deps.uploadAsset).mock.calls[0][0];
    expect(pathSourceOf(passed)).toBe("/nas/movie.mp4");
    expect(passed.size).toBe(MAX_HASH_BYTES + 1);

    const full = makeDeps({ openWithoutReading: unread, freeBytes: async () => SPACE_RESERVE_BYTES + 10 });
    const outcome = await runIntake([big("b.mp4")], full, () => {});
    expect(outcome.stoppedForSpace).toBe(1);
  });

  it("上限ちょうど・大きさ不明・直接コピーできないときは読む", async () => {
    const atLimit = { ...big("a.mp4"), size: MAX_HASH_BYTES };
    const unknown = { ...big("b.mp4"), size: undefined };
    const unsupported = big("c.mp4");
    const open = vi.fn((m: IntakeFile) => (m.name === "c.mp4" ? null : unread(m)));
    await runIntake([atLimit, unknown, unsupported], makeDeps({ openWithoutReading: open }), () => {});
    expect(atLimit.getFile).toHaveBeenCalledTimes(1);
    expect(unknown.getFile).toHaveBeenCalledTimes(1);
    expect(unsupported.getFile).toHaveBeenCalledTimes(1);
  });

  it("大きい Office ファイルは、展開のときに中身を読んで渡す", async () => {
    const m = big("sheet.xlsx");
    const expandOffice = vi.fn(async (_file: File, _fileId: string) => ({ derived: 0, skipped: 0 }));
    const deps = makeDeps({
      openWithoutReading: unread,
      uploadAsset: vi.fn(async () => ({ fileId: "f1" })),
      expandOffice,
    });
    await runIntake([m], deps, () => {});
    expect(m.getFile).toHaveBeenCalledTimes(1);
    expect(pathSourceOf(expandOffice.mock.calls[0][0])).toBeUndefined();
  });
});
