// @vitest-environment jsdom
// Python ブロックの実行結果を残す: 終わったとき（成功・例外とも）だけ props.output に残す・止める／枠に届かないときは残さない・
// 図は素材に置いて fileId で指す・コードが変わると注意・読むだけの表示でも結果は出て実行はしない・壊れた output は出さない

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { LocaleProvider, t } from "../../i18n";
import { SandboxEditor } from "../../base/editor";
import { AiAssistantProvider } from "../../features/ai-assistant/store";
import { LabelStoreProvider } from "../../features/context-label/store";
import { LinkStoreProvider } from "../../features/block-link/store";
import { pythonBlock } from "./index";
import { setMcpAppUploadCallback } from "../mcp-app/callbacks";
import { setPythonArchiveUnusedCallback } from "./callbacks";
import { parsePythonOutput, sha256Hex, stringifyPythonOutput, type PythonOutput } from "../../features/python-block/python";

beforeEach(() => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(JSON.stringify({ installed: true, installing: false, progress: null, error: null, version: "314.0.8" }))),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function makePng(w: number, h: number): string {
  const b = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b, 0);
  b.writeUInt32BE(13, 8);
  b.write("IHDR", 12, "ascii");
  b.writeUInt32BE(w, 16);
  b.writeUInt32BE(h, 20);
  return b.toString("base64");
}

async function mount(props: Record<string, unknown>, editable = true) {
  let editor: any = null;
  const utils = render(
    <LocaleProvider>
      <AiAssistantProvider>
        <LabelStoreProvider>
          <LinkStoreProvider>
            <SandboxEditor
              blocks={[pythonBlock]}
              editable={editable}
              initialContent={[{ id: "py1", type: "python", props }]}
              onEditorReady={(e) => (editor = e)}
            />
          </LinkStoreProvider>
        </LabelStoreProvider>
      </AiAssistantProvider>
    </LocaleProvider>,
  );
  await waitFor(() => expect(editor).not.toBeNull());
  // 結果が残っているブロックは、コードを閉じた形で始まる（result-first.test.tsx）。ここではコードの側を見るので開く
  await waitFor(() => expect(utils.container.querySelector('[data-test="python-run"], [data-test="python-open-code"]')).toBeTruthy());
  const openCode = utils.container.querySelector('[data-test="python-open-code"]');
  if (openCode) fireEvent.click(openCode);
  await waitFor(() => expect(utils.container.querySelector('[data-test="python-run"]')).toBeTruthy());
  return { ...utils, editor };
}
const q = (c: HTMLElement, name: string) => c.querySelector(`[data-test="${name}"]`) as HTMLElement | null;

/** 実行を押して枠の ready を通し、結果（など）を送る */
async function runAndSend(container: HTMLElement, data: Record<string, unknown> | null) {
  await waitFor(() => expect((q(container, "python-run") as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(q(container, "python-run")!);
  const iframe = container.querySelector("iframe") as HTMLIFrameElement;
  const send = (d: unknown) =>
    act(() => {
      window.dispatchEvent(new MessageEvent("message", { source: iframe.contentWindow, data: d }));
    });
  send({ type: "graphium:mcp-sandbox-ready", token: "tok" });
  if (data) send({ type: "graphium:python-result", token: "tok", stdout: "", stderr: "", images: [], ...data });
  return { iframe, send };
}

const outputOf = (editor: any) => parsePythonOutput(editor.getBlock("py1").props.output);

describe("実行結果を残す", () => {
  it("成功で終わったら、結果（テキスト・パッケージ・コードのハッシュ・Pyodide の版）を props.output に残し、残した結果を出す", async () => {
    const { container, editor } = await mount({ code: "print(10)" });
    await runAndSend(container, { stdout: "10", packages: [{ name: "numpy", version: "2.4.1" }, { name: "contourpy", version: "1.3.3" }], imported: ["numpy"] });
    await waitFor(() => expect(outputOf(editor)).not.toBeNull());
    const o = outputOf(editor)!;
    expect(o).toMatchObject({ v: 1, stdout: "10", runtime: "pyodide 314.0.8", packages: [{ name: "numpy", version: "2.4.1" }, { name: "contourpy", version: "1.3.3" }], imported: ["numpy"], images: [], error: "" });
    expect(o.codeSha256).toBe(await sha256Hex("print(10)"));
    // 実行中でなくなり、残した結果が「最後の実行」つきで出る。コードは同じなので注意は出ない
    await waitFor(() => expect(q(container, "python-saved-output")).toBeTruthy());
    expect(q(container, "python-last-run")?.textContent).toContain("Pyodide 314.0.8");
    expect(q(container, "python-last-run")?.textContent).toContain("numpy 2.4.1");
    // 依存（contourpy）は行に出さない
    expect(q(container, "python-last-run")?.textContent).not.toContain("contourpy");
    expect(q(container, "python-stdout")?.textContent).toBe("10");
    expect(q(container, "python-output-stale")).toBeNull();
  });

  it("同じ run の結果が 2 回届いても、残すのは最初の 1 回だけ", async () => {
    const { container, editor } = await mount({ code: "print(1)" });
    const { send } = await runAndSend(container, { stdout: "first" });
    await waitFor(() => expect(outputOf(editor)?.stdout).toBe("first"));
    send({ type: "graphium:python-result", token: "tok", stdout: "second", stderr: "", images: [] });
    await new Promise((r) => setTimeout(r, 50));
    expect(outputOf(editor)?.stdout).toBe("first");
  });

  it("Python の例外で終わったときも残す", async () => {
    const { container, editor } = await mount({ code: "1/0" });
    await runAndSend(container, { error: "ZeroDivisionError: division by zero" });
    await waitFor(() => expect(outputOf(editor)?.error).toContain("ZeroDivisionError"));
  });

  it("図は素材に置き、props には fileId と大きさだけを書く（base64 を抱えない）", async () => {
    const { container, editor } = await mount({ code: "plot()" });
    const upload = vi.fn(async (_f: File) => ({ fileId: "asset-1" }));
    setMcpAppUploadCallback(editor, upload as never);
    await runAndSend(container, { images: [makePng(120, 90)] });
    await waitFor(() => expect(outputOf(editor)).not.toBeNull());
    expect(upload).toHaveBeenCalledTimes(1);
    expect(upload.mock.calls[0][0].type).toBe("image/png");
    expect(outputOf(editor)!.images).toEqual([{ fileId: "asset-1", width: 120, height: 90 }]);
    expect(String(editor.getBlock("py1").props.output)).not.toContain(makePng(120, 90));
  });

  it("図の素材を保存できなかったら残さず、その場の結果を見せて「残せませんでした」を出す", async () => {
    const { container, editor } = await mount({ code: "plot()" });
    setMcpAppUploadCallback(editor, (async () => {
      throw new Error("x");
    }) as never);
    await runAndSend(container, { stdout: "hi", images: [makePng(10, 10)] });
    await waitFor(() => expect(q(container, "python-save-failed")?.textContent).toBe(t("python.output.saveFailed")));
    expect(editor.getBlock("py1").props.output ?? "").toBe("");
    expect(q(container, "python-stdout")?.textContent).toBe("hi");
  });

  it("「止める」では残さず、前の結果を保つ", async () => {
    const prev = stringifyPythonOutput({ ...base(), stdout: "前の結果", codeSha256: await sha256Hex("print(1)") });
    const { container, editor } = await mount({ code: "print(1)", output: prev });
    await waitFor(() => expect(q(container, "python-stdout")?.textContent).toBe("前の結果"));
    await runAndSend(container, null);
    // 実行中は残した結果を出さない
    expect(q(container, "python-saved-output")).toBeNull();
    fireEvent.click(q(container, "python-stop")!);
    expect(editor.getBlock("py1").props.output).toBe(prev);
    await waitFor(() => expect(q(container, "python-stdout")?.textContent).toBe("前の結果"));
  });

  it("止めたあとに届いた結果は捨てる（残さない）", async () => {
    const { container, editor } = await mount({ code: "print(1)" });
    const { iframe, send } = await runAndSend(container, null);
    fireEvent.click(q(container, "python-stop")!);
    // 枠は外れているが、遅れて来た結果は受けない
    send({ type: "graphium:python-result", token: "tok", stdout: "late", stderr: "", images: [] });
    expect(iframe.isConnected).toBe(false);
    expect(editor.getBlock("py1").props.output ?? "").toBe("");
  });

  it("時間切れでは残さず、前の結果を保つ", async () => {
    const prev = stringifyPythonOutput({ ...base(), stdout: "前の結果" });
    const { container, editor } = await mount({ code: "print(1)", output: prev });
    await waitFor(() => expect((q(container, "python-run") as HTMLButtonElement).disabled).toBe(false));
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      fireEvent.click(q(container, "python-run")!);
      await act(async () => {
        vi.advanceTimersByTime(61_000);
      });
      expect(q(container, "python-problem")).toBeTruthy();
      expect(editor.getBlock("py1").props.output).toBe(prev);
    } finally {
      vi.useRealTimers();
    }
  });

  it("枠に届かない（隔離ページが無い）ときも残さない", async () => {
    const { container, editor } = await mount({ code: "print(1)" });
    await waitFor(() => expect((q(container, "python-run") as HTMLButtonElement).disabled).toBe(false));
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      fireEvent.click(q(container, "python-run")!);
      await act(async () => {
        vi.advanceTimersByTime(6000);
      });
      expect(q(container, "python-problem")).toBeTruthy();
      expect(editor.getBlock("py1").props.output ?? "").toBe("");
    } finally {
      vi.useRealTimers();
    }
  });
});

function base(): PythonOutput {
  return {
    v: 1,
    ranAt: "2026-12-11T03:04:05.000Z",
    codeSha256: "a".repeat(64),
    runtime: "pyodide 314.0.8",
    packages: [],
    stdout: "",
    stderr: "",
    repr: "",
    error: "",
    images: [],
  };
}

describe("再実行で使われなくなった図", () => {
  const withFigures = async (ids: string[]) =>
    stringifyPythonOutput({
      ...base(),
      codeSha256: await sha256Hex("plot()"),
      images: ids.map((fileId) => ({ fileId, width: 10, height: 10 })),
    });

  it("前の結果にあって新しい結果に無い図だけを、アーカイブの口へ渡す（同じ fileId の図は渡さない）", async () => {
    const { container, editor } = await mount({ code: "plot()", output: await withFigures(["old-1", "same"]) });
    // 内容の重複排除で、1 枚目は前の結果の "same" と同じ素材になる
    setMcpAppUploadCallback(editor, (async () => ({ fileId: "same" })) as never);
    const archive = vi.fn(async (_ids: string[]) => {});
    setPythonArchiveUnusedCallback(editor, archive);
    await runAndSend(container, { images: [makePng(10, 10)] });
    await waitFor(() => expect(archive).toHaveBeenCalledTimes(1));
    expect(archive.mock.calls[0][0]).toEqual(["old-1"]);
    expect(outputOf(editor)!.images.map((i) => i.fileId)).toEqual(["same"]);
  });

  it("外れる図が無ければ口を呼ばない", async () => {
    const { container, editor } = await mount({ code: "plot()", output: await withFigures(["same"]) });
    setMcpAppUploadCallback(editor, (async () => ({ fileId: "same" })) as never);
    const archive = vi.fn(async (_ids: string[]) => {});
    setPythonArchiveUnusedCallback(editor, archive);
    await runAndSend(container, { images: [makePng(10, 10)] });
    await waitFor(() => expect(outputOf(editor)!.images.length).toBe(1));
    expect(archive).not.toHaveBeenCalled();
  });

  it("アーカイブに失敗しても、結果の保存は成り立つ（「残せませんでした」は出ない）", async () => {
    const { container, editor } = await mount({ code: "plot()", output: await withFigures(["old-1"]) });
    setMcpAppUploadCallback(editor, (async () => ({ fileId: "new-1" })) as never);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    setPythonArchiveUnusedCallback(editor, async () => {
      throw new Error("index broken");
    });
    await runAndSend(container, { stdout: "ok", images: [makePng(10, 10)] });
    await waitFor(() => expect(outputOf(editor)?.images.map((i) => i.fileId)).toEqual(["new-1"]));
    await waitFor(() => expect(warn).toHaveBeenCalled());
    expect(q(container, "python-save-failed")).toBeNull();
    warn.mockRestore();
  });
});

describe("残した結果の表示", () => {
  it("今のコードのハッシュが違えば「コードが変わっています」を添える。同じコードに戻せば消える", async () => {
    const sha = await sha256Hex("print(1)");
    const { container } = await mount({ code: "print(1)", output: stringifyPythonOutput({ ...base(), codeSha256: sha, stdout: "1" }) });
    await waitFor(() => expect(q(container, "python-saved-output")).toBeTruthy());
    await new Promise((r) => setTimeout(r, 30));
    expect(q(container, "python-output-stale")).toBeNull();
    const ta = container.querySelector("textarea") as HTMLTextAreaElement;
    fireEvent.change(ta, { target: { value: "print(12)" } });
    await waitFor(() => expect(q(container, "python-output-stale")?.textContent).toBe(t("python.output.stale")));
    fireEvent.change(ta, { target: { value: "print(1)" } });
    await waitFor(() => expect(q(container, "python-output-stale")).toBeNull());
  });

  it("読むだけの表示でも結果は出て、実行は起きない（枠が無い）", async () => {
    const { container } = await mount({ code: "print(1)", output: stringifyPythonOutput({ ...base(), stdout: "共有された結果" }) }, false);
    await waitFor(() => expect(q(container, "python-stdout")?.textContent).toBe("共有された結果"));
    expect(container.querySelector("iframe")).toBeNull();
    expect(q(container, "python-phase")).toBeNull();
    expect(container.querySelector("textarea")).toBeNull();
  });

  it("壊れた・上限超え・知らない v の output は出さない", async () => {
    for (const output of ["{", JSON.stringify({ ...base(), v: 9 }), JSON.stringify({ ...base(), images: [{ fileId: "https://evil.example/x.png", width: 1, height: 1 }] }), JSON.stringify({ ...base(), stdout: "a".repeat(300 * 1024) })]) {
      const { container, unmount } = await mount({ code: "print(1)", output }, false);
      expect(q(container, "python-saved-output")).toBeNull();
      unmount();
    }
  });

  it("コードを変えても output は消えない（props.code だけを書く）", async () => {
    const out = stringifyPythonOutput({ ...base(), stdout: "残る" });
    const { container, editor } = await mount({ code: "print(1)", output: out });
    fireEvent.change(container.querySelector("textarea") as HTMLTextAreaElement, { target: { value: "print(2)" } });
    expect(editor.getBlock("py1").props.output).toBe(out);
  });
});
