// @vitest-environment jsdom
// 拾った写真を 1 冊の PDF にする・続きを足す（動画の処理は偽物に差し替える）
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { Blob as NodeBlob } from "node:buffer";

const jpeg = (width: number) =>
  new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xc0, 0, 17, 8, 0, 60, 0, width, 3, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0xff, 0xd9])], { type: "image/jpeg" });

vi.mock("./video-frames", () => ({
  scanPages: async (_url: string, h: { onEvent: (e: unknown, f: unknown) => void; onProgress: (n: number) => void }) => {
    for (const i of [0, 1]) h.onEvent({ type: "found", index: i, time: i * 5, similar: false }, { full: jpeg(10 + i), thumbUrl: `blob:t${i}`, width: 80, height: 60 });
    h.onProgress(1);
  },
  gutterOf: async () => null,
  // 見開きの左（元の幅）と右（+100）
  renderPhoto: async (full: Blob, _r: number, gutter: unknown) => {
    const width = new Uint8Array(await full.arrayBuffer())[10];
    return gutter ? [full, jpeg(width + 100)] : [full];
  },
}));

// AI につながっているか・待ち行列に積んだもの
const ai = vi.hoisted(() => ({ available: false, queued: [] as { fileId: string; page?: number }[] }));
vi.mock("../ai-assistant/store", async (orig) => ({ ...(await orig<object>()), useOptionalAiAvailable: () => ai.available }));
vi.mock("../media-ocr/ai-read-entry", () => ({ queueAiReadByUser: (targets: typeof ai.queued) => ai.queued.push(...targets) }));
vi.mock("../source-trust/ai-gate", async (orig) => ({ ...(await orig<object>()), mediaAiBlockReason: async () => null }));
vi.mock("../asset-browser/media-index", async (orig) => ({ ...(await orig<object>()), readMediaIndex: async () => null }));

vi.mock("../asset-browser/PdfViewer", () => ({
  PdfViewer: ({ entry }: { entry: { url: string } }) => <div data-testid="pdf-viewer" data-url={entry.url} />,
}));

import { LocaleProvider, t } from "../../i18n";
import { __setConfirmResponderForTest } from "../../ui/confirm-dialog";
import { buildBookletPdf, readBookletPdf, readJpegPage } from "../booklet/booklet-pdf";
import type { BookletEntry } from "../booklet/BookletReading";
import { VideoPhotosDialog, type VideoPhotosDialogProps } from "./VideoPhotosDialog";

beforeAll(() => {
  // jsdom の Blob は中身を読めないので、Node のものを使う
  vi.stubGlobal("Blob", NodeBlob);
  vi.stubGlobal("fetch", async () => new Response("v"));
  URL.createObjectURL = () => "blob:x";
  URL.revokeObjectURL = () => {};
});
afterEach(() => { cleanup(); ai.available = false; ai.queued = []; });

const madeEntry = (pages: number, over: Partial<BookletEntry> = {}): BookletEntry => ({
  fileId: "pdf-new", name: "ノート.pdf", type: "document", mimeType: "application/pdf", url: "media://pdf-new",
  thumbnailUrl: "", uploadedAt: "2026-12-26T00:00:00.000Z", usedIn: [], booklet: { pages }, ...over,
});

const widths = async (pdf: Blob) => (await readBookletPdf(pdf)).map((p) => p.width);
async function open(props: Partial<VideoPhotosDialogProps>) {
  const onSaveBooklet = vi.fn(async (pdf: Parameters<VideoPhotosDialogProps["onSaveBooklet"]>[0]) => madeEntry(pdf.pages));
  const all = {
    videoName: "ノート.mov", loadVideo: async () => "blob:video", onSavePhoto: async () => {}, onClose: () => {},
    loadBooklet: async () => buildBookletPdf([await readJpegPage(jpeg(1)), await readJpegPage(jpeg(2))]),
    onSaveBooklet, ...props,
  } as VideoPhotosDialogProps;
  const ui = (p: VideoPhotosDialogProps) => <LocaleProvider><VideoPhotosDialog {...p} /></LocaleProvider>;
  const view = render(ui(all));
  fireEvent.click(await screen.findByRole("button", { name: t("videoPhotos.scan") }));
  const split = await screen.findByRole("checkbox");
  return { onSaveBooklet, split, update: (p: Partial<VideoPhotosDialogProps>) => view.rerender(ui({ ...all, ...p })) };
}
const press = async (name: string) => fireEvent.click(await screen.findByRole("button", { name }));
/** 完了の知らせは名前だけ別の要素なので、段落の文で照合する */
const findMessage = (text: string) => screen.findByText((_, el) => el?.tagName === "SPAN" && el.textContent === text);

describe("写真を 1 冊の PDF にする", () => {
  it("ページの順に綴じて、動画の名前で保存する", async () => {
    const { onSaveBooklet } = await open({});
    await press(t("booklet.bind"));
    await press(t("booklet.saveNew", { n: "2" }));
    await findMessage(t("booklet.created", { name: "ノート", n: "2" }));
    const saved = onSaveBooklet.mock.calls[0][0];
    expect(saved).toMatchObject({ name: "ノート", pages: 2, appendTo: null });
    expect(await widths(saved.blob)).toEqual([10, 11]);
  });

  it("右のページから先に並べると、見開きごとに右・左の順になる", async () => {
    const { onSaveBooklet, split } = await open({});
    fireEvent.click(split);
    await press(t("booklet.bind"));
    fireEvent.click(await screen.findByRole("checkbox", { name: t("booklet.rightToLeft") }));
    await press(t("booklet.saveNew", { n: "4" }));
    await findMessage(t("booklet.created", { name: "ノート", n: "4" }));
    expect(await widths(onSaveBooklet.mock.calls[0][0].blob)).toEqual([110, 10, 111, 11]);
  });

  it("続きは、前のページの後ろに足す", async () => {
    const { onSaveBooklet } = await open({ appendTo: "a", booklets: [{ id: "a", name: "実験ノート A", pageCount: 2 }] });
    await press(t("booklet.next"));
    await press(t("booklet.saveAppend", { from: "3", to: "4" }));
    await findMessage(t("booklet.appended", { name: "実験ノート A", n: "4" }));
    const saved = onSaveBooklet.mock.calls[0][0];
    expect(saved).toMatchObject({ pages: 4, appendTo: "a" });
    expect(await widths(saved.blob)).toEqual([1, 2, 10, 11]);
  });

  it("足す先が無くなっていたら、新しい PDF を作らずに知らせる", async () => {
    const { onSaveBooklet, update } = await open({ appendTo: "a", booklets: [{ id: "a", name: "A", pageCount: 2 }] });
    await press(t("booklet.next"));
    update({ appendTo: "a", booklets: [] });
    fireEvent.click(screen.getAllByRole("button").slice(-1)[0]);
    expect(await screen.findByText(t("booklet.appendFailed"))).toBeTruthy();
    expect(onSaveBooklet).not.toHaveBeenCalled();
  });
});

describe("できた PDF を開く", () => {
  it("名前を押すと中身を出し、戻ると元の動画を片付ける問いが残っている", async () => {
    const onClose = vi.fn();
    await open({ onTrashVideo: async () => {}, onClose });
    await press(t("booklet.bind"));
    await press(t("booklet.saveNew", { n: "2" }));
    await press("ノート");
    expect(screen.getByTestId("pdf-viewer").dataset.url).toBe("media://pdf-new");
    // × は窓を閉じずに、完了の画面へ戻る
    await press(t("videoPhotos.close"));
    expect(onClose).not.toHaveBeenCalled();
    await press("ノート");
    await press(t("booklet.back"));
    expect(screen.getByRole("button", { name: t("videoPhotos.trash") })).toBeTruthy();
  });
});

describe("PDF ができた直後に、AI で文字にする", () => {
  it("押すまでは送らず、押すと全部のページを 1 枚ずつ積む", async () => {
    ai.available = true;
    await open({});
    await press(t("booklet.bind"));
    await press(t("booklet.saveNew", { n: "2" }));
    const button = await screen.findByRole("button", { name: t("booklet.read", { n: "2" }) });
    expect(ai.queued).toEqual([]);
    fireEvent.click(button);
    await vi.waitFor(() => expect(ai.queued).toEqual([1, 2].map((page) => ({ fileId: "pdf-new", mimeType: "application/pdf", page }))));
  });

  it("続きを足したときは、足したページだけを積む", async () => {
    ai.available = true;
    await open({
      appendTo: "a", booklets: [{ id: "a", name: "A", pageCount: 2 }],
      onSaveBooklet: async ({ pages }) => madeEntry(pages, { ocrText: "[p. 1]\n一\n\n[p. 2]\n二", ocrTextBy: "model" }),
    });
    await press(t("booklet.next"));
    await press(t("booklet.saveAppend", { from: "3", to: "4" }));
    await press(t("booklet.readRest", { n: "2" }));
    await vi.waitFor(() => expect(ai.queued.map((q) => q.page)).toEqual([3, 4]));
  });

  it("AI をつないでいなければ、欄ごと出さない", async () => {
    await open({});
    await press(t("booklet.bind"));
    await press(t("booklet.saveNew", { n: "2" }));
    await findMessage(t("booklet.created", { name: "ノート", n: "2" }));
    expect(screen.queryByTestId("booklet-reading")).toBeNull();
  });
});

describe("拾った写真を捨てて閉じる前に確かめる", () => {
  afterEach(() => __setConfirmResponderForTest(null));
  const asked = (answer: boolean) => {
    const messages: string[] = [];
    __setConfirmResponderForTest((message) => { messages.push(message); return answer; });
    return messages;
  };

  it("断ると閉じず、写真は残る（やめる・×）", async () => {
    const onClose = vi.fn();
    await open({ onClose });
    const messages = asked(false);
    await press(t("videoPhotos.cancel"));
    await press(t("videoPhotos.close"));
    await vi.waitFor(() => expect(messages).toEqual(Array(2).fill(t("videoPhotos.discardConfirm", { n: "2" }))));
    expect(onClose).not.toHaveBeenCalled();
  });

  it("左右に分けるときは、ボタンと同じ枚数を聞く", async () => {
    const { split } = await open({});
    fireEvent.click(split);
    const messages = asked(false);
    await press(t("videoPhotos.cancel"));
    await vi.waitFor(() => expect(messages).toEqual([t("videoPhotos.discardConfirm", { n: "4" })]));
    expect(screen.getByRole("button", { name: t("videoPhotos.save", { n: "4" }) })).toBeTruthy();
  });

  it("捨てると答えたら閉じる", async () => {
    const onClose = vi.fn();
    await open({ onClose });
    asked(true);
    await press(t("videoPhotos.cancel"));
    await vi.waitFor(() => expect(onClose).toHaveBeenCalled());
  });

  it("素材に入れたあとは聞かない", async () => {
    const onClose = vi.fn();
    await open({ onClose });
    const messages = asked(false);
    await press(t("videoPhotos.save", { n: "2" }));
    await screen.findByText(t("videoPhotos.saved", { n: "2" }));
    fireEvent.click(screen.getAllByRole("button", { name: t("videoPhotos.close") })[0]);
    expect(messages).toEqual([]);
    expect(onClose).toHaveBeenCalled();
  });

  it("1 枚も拾っていなければ聞かない", async () => {
    const onClose = vi.fn();
    render(<LocaleProvider><VideoPhotosDialog videoName="ノート.mov" loadVideo={async () => "blob:video"}
      onSavePhoto={async () => {}} onSaveBooklet={async () => madeEntry(0)} loadBooklet={async () => new Blob()} onClose={onClose} /></LocaleProvider>);
    const messages = asked(false);
    await press(t("videoPhotos.close"));
    expect(messages).toEqual([]);
    expect(onClose).toHaveBeenCalled();
  });
});
