// @vitest-environment jsdom
// ノートなしのチャットの入力欄: @ でノート・素材を選ぶ／文書ファイルを素材に入れて添える。

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { LocaleProvider, syncLocale } from "../../i18n";
import { StandaloneChatComposer, type ChatAttachControl } from "./StandaloneChatComposer";
import { emptyTrustFile } from "../source-trust/trust-file-format";
import { __setTrustFileForTest } from "../source-trust/trust-store";

// 印を読み終えるまでは「送らない」側に倒れて @ の候補も空になるので、印なしの状態を置く
beforeEach(() => __setTrustFileForTest(emptyTrustFile()));
afterEach(() => {
  cleanup();
  __setTrustFileForTest(null);
});
syncLocale("ja");

const noteIndex = {
  version: 1,
  notes: [{ noteId: "n1", title: "実験ノート", modifiedAt: "2026-01-01T00:00:00Z" }],
} as any;
const mediaIndex = {
  version: 1,
  media: [
    { fileId: "a1", name: "論文.pdf", type: "pdf", uploadedAt: "2026-02-01T00:00:00Z", mimeType: "", url: "", thumbnailUrl: "", usedIn: [] },
    { fileId: "img", name: "図.png", type: "image", uploadedAt: "2026-02-02T00:00:00Z", mimeType: "", url: "", thumbnailUrl: "", usedIn: [] },
  ],
} as any;

function setup(overrides: Partial<ChatAttachControl> = {}, props: { scope?: "help" | "internal" } = {}) {
  const attach: ChatAttachControl = {
    noteIndex,
    mediaIndex,
    attachedNoteIds: [],
    attachedAssetIds: [],
    targetKey: "chat:1",
    onAttachNote: vi.fn(),
    onAttachAsset: vi.fn(),
    onUploadAsset: vi.fn(async (file: File) => ({
      fileId: "uploaded-1",
      entry: { name: file.name, type: "document" } as any,
    })),
    ...overrides,
  };
  const utils = render(
    <LocaleProvider>
      <StandaloneChatComposer onSend={vi.fn()} attach={attach} scope={props.scope} />
    </LocaleProvider>,
  );
  const textarea = utils.container.querySelector("textarea") as HTMLTextAreaElement;
  return { attach, textarea, ...utils };
}

function typeAt(textarea: HTMLTextAreaElement, value: string) {
  fireEvent.change(textarea, { target: { value, selectionStart: value.length, selectionEnd: value.length } });
}

describe("StandaloneChatComposer の @", () => {
  it("@ で素材とノートが候補に出る。画像の素材は出ない", () => {
    const { textarea } = setup();
    typeAt(textarea, "@");
    const menu = screen.getByTestId("chat-mention-menu");
    expect(menu.textContent).toContain("論文.pdf");
    expect(menu.textContent).toContain("実験ノート");
    expect(menu.textContent).not.toContain("図.png");
  });

  it("素材を選ぶと、入力欄から @query が消え、素材の添付が呼ばれる", () => {
    const { textarea, attach } = setup();
    typeAt(textarea, "要約して @論文");
    fireEvent.click(screen.getByRole("option", { name: /論文\.pdf/ }));
    expect(attach.onAttachAsset).toHaveBeenCalledWith({ fileId: "a1", name: "論文.pdf", type: "pdf" });
    expect(attach.onAttachNote).not.toHaveBeenCalled();
    expect(textarea.value).toBe("要約して ");
    expect(screen.queryByTestId("chat-mention-menu")).toBeNull();
  });

  it("ノートを選ぶとノートの添付が呼ばれる。Enter で確定でき、Esc で閉じる", () => {
    const { textarea, attach } = setup();
    typeAt(textarea, "@実験");
    fireEvent.keyDown(textarea, { key: "Enter" });
    expect(attach.onAttachNote).toHaveBeenCalledWith("n1");

    typeAt(textarea, "@");
    expect(screen.getByTestId("chat-mention-menu")).toBeTruthy();
    fireEvent.keyDown(textarea, { key: "Escape" });
    expect(screen.queryByTestId("chat-mention-menu")).toBeNull();
  });

  it("添付済みの素材は候補に出ない", () => {
    const { textarea } = setup({ attachedAssetIds: ["a1"] });
    typeAt(textarea, "@");
    expect(screen.getByTestId("chat-mention-menu").textContent).not.toContain("論文.pdf");
  });

  it("使い方（help）の範囲では @ のメニューを出さない", () => {
    const { textarea } = setup({}, { scope: "help" });
    typeAt(textarea, "@");
    expect(screen.queryByTestId("chat-mention-menu")).toBeNull();
  });
});

describe("StandaloneChatComposer のファイル", () => {
  it("文書ファイルを選ぶと素材に入れ、入れ終えたら添付の呼び出しが来る", async () => {
    const { attach, container } = setup();
    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    const file = new File(["x"], "報告書.docx", {
      type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    });
    fireEvent.change(input, { target: { files: [file] } });
    await waitFor(() => expect(attach.onAttachAsset).toHaveBeenCalledWith({ fileId: "uploaded-1", name: "報告書.docx", type: "document" }, "chat:1"));
    expect(attach.onUploadAsset).toHaveBeenCalledWith(file);
  });

  it("入れている間は「入れています」を出し、送信を止める。失敗したら知らせ、文章は消さない", async () => {
    let fail: (e: Error) => void = () => {};
    const { textarea, container } = setup({
      onUploadAsset: () => new Promise((_, reject) => (fail = reject)),
    });
    typeAt(textarea, "この資料について");
    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    fireEvent.change(input, { target: { files: [new File(["x"], "a.pdf", { type: "application/pdf" })] } });
    await waitFor(() => expect(screen.getByTestId("uploading-chat-files").textContent).toContain("入れています"));
    const send = container.querySelector('[data-test="chatSend"]') as HTMLButtonElement;
    expect(send.disabled).toBe(true);

    fail(new Error("boom"));
    await waitFor(() => expect(screen.queryByTestId("uploading-chat-files")).toBeNull());
    expect(screen.getByText(/a\.pdf を素材に入れられませんでした/)).toBeTruthy();
    expect(textarea.value).toBe("この資料について");
  });

  it("添えられない種類（動画など）は素材に入れず、知らせる", async () => {
    const { attach, container } = setup();
    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    fireEvent.change(input, { target: { files: [new File(["x"], "a.mp4", { type: "video/mp4" })] } });
    await waitFor(() => expect(screen.getByText(/このファイルは添えられません/)).toBeTruthy());
    expect(attach.onUploadAsset).not.toHaveBeenCalled();
  });

  const dropData = (files: File[]) => ({
    dataTransfer: { types: ["Files"], items: files.map((f) => ({ kind: "file", type: f.type })), files },
  });
  const docx = () =>
    new File(["x"], "報告書.docx", { type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" });

  it("docx をドロップすると素材に入れ、解決後に添付の呼び出しが来る（画面全体の取り込みへは渡さない）", async () => {
    const { container, attach } = setup();
    const root = container.firstElementChild as HTMLElement;
    const file = docx();
    const notCancelled = fireEvent.drop(root, dropData([file]));
    expect(notCancelled).toBe(false); // preventDefault = 受け取った
    expect(attach.onUploadAsset).toHaveBeenCalledWith(file);
    await waitFor(() =>
      expect(attach.onAttachAsset).toHaveBeenCalledWith(
        { fileId: "uploaded-1", name: "報告書.docx", type: "document" },
        "chat:1",
      ),
    );
  });

  it("動画が混ざるドラッグ・MIME が空・text/plain のドラッグは受けず、取り込みへ流す", () => {
    const { container, attach } = setup();
    const root = container.firstElementChild as HTMLElement;
    const over = (types: string[]) =>
      fireEvent.dragOver(root, {
        dataTransfer: { types: ["Files"], items: types.map((type) => ({ kind: "file", type })), files: [] as File[] },
      });
    expect(over(["application/pdf"])).toBe(false);
    expect(over(["application/pdf", "video/mp4"])).toBe(true);
    expect(over([""])).toBe(true);
    expect(over(["text/plain"])).toBe(true);
    const dropped = fireEvent.drop(root, dropData([new File(["x"], "a.mp4", { type: "video/mp4" })]));
    expect(dropped).toBe(true);
    expect(attach.onUploadAsset).not.toHaveBeenCalled();
  });

  it("入れている途中で添える先のキーが変わっても、入れ始めたときのキーを渡し返す（受け手が別の会話への添付を止められる）", async () => {
    let resolve: (v: { fileId: string; entry: any }) => void = () => {};
    const onAttachAsset = vi.fn();
    const onUploadAsset = vi.fn(() => new Promise<{ fileId: string; entry: any }>((r) => (resolve = r)));
    const make = (targetKey: string) => (
      <LocaleProvider>
        <StandaloneChatComposer
          onSend={vi.fn()}
          attach={{ noteIndex, mediaIndex, attachedNoteIds: [], attachedAssetIds: [], onAttachNote: vi.fn(), onAttachAsset, onUploadAsset, targetKey }}
        />
      </LocaleProvider>
    );
    const { container, rerender } = render(make("chat:A"));
    fireEvent.change(container.querySelector('input[type="file"]') as HTMLInputElement, { target: { files: [docx()] } });
    rerender(make("chat:B")); // 入れている間に会話を切り替えた
    resolve({ fileId: "u", entry: { name: "報告書.docx", type: "document" } });
    await waitFor(() => expect(onAttachAsset).toHaveBeenCalledTimes(1));
    expect(onAttachAsset.mock.calls[0][1]).toBe("chat:A");
  });

  it("documents を渡さない入力欄では、画像のドロップは従来どおり画像として入る（素材には入れない）", async () => {
    const { container } = render(
      <LocaleProvider>
        <StandaloneChatComposer onSend={vi.fn()} />
      </LocaleProvider>,
    );
    const root = container.firstElementChild as HTMLElement;
    const img = new File(["x"], "図.png", { type: "image/png" });
    expect(fireEvent.drop(root, dropData([img]))).toBe(false); // 画像は受け取る
    // jsdom では縮小できないので「開けませんでした」の知らせが出る = 画像の経路に入った
    await waitFor(() => expect(screen.getByText("この画像を開けませんでした")).toBeTruthy());
    // 文書は受け取らず、取り込みへ流す
    expect(fireEvent.drop(root, dropData([docx()]))).toBe(true);
  });
});
