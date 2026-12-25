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

import { LocaleProvider, t } from "../../i18n";
import { buildBookletPdf, readBookletPdf, readJpegPage } from "../booklet/booklet-pdf";
import { VideoPhotosDialog, type VideoPhotosDialogProps } from "./VideoPhotosDialog";

beforeAll(() => {
  // jsdom の Blob は中身を読めないので、Node のものを使う
  vi.stubGlobal("Blob", NodeBlob);
  vi.stubGlobal("fetch", async () => new Response("v"));
  URL.createObjectURL = () => "blob:x";
  URL.revokeObjectURL = () => {};
});
afterEach(cleanup);

const widths = async (pdf: Blob) => (await readBookletPdf(pdf)).map((p) => p.width);
async function open(props: Partial<VideoPhotosDialogProps>) {
  const onSaveBooklet = vi.fn(async (_: Parameters<VideoPhotosDialogProps["onSaveBooklet"]>[0]) => {});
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

describe("写真を 1 冊の PDF にする", () => {
  it("ページの順に綴じて、動画の名前で保存する", async () => {
    const { onSaveBooklet } = await open({});
    await press(t("booklet.bind"));
    await press(t("booklet.saveNew", { n: "2" }));
    await screen.findByText(t("booklet.created", { name: "ノート", n: "2" }));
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
    await screen.findByText(t("booklet.created", { name: "ノート", n: "4" }));
    expect(await widths(onSaveBooklet.mock.calls[0][0].blob)).toEqual([110, 10, 111, 11]);
  });

  it("続きは、前のページの後ろに足す", async () => {
    const { onSaveBooklet } = await open({ appendTo: "a", booklets: [{ id: "a", name: "実験ノート A", pageCount: 2 }] });
    await press(t("booklet.next"));
    await press(t("booklet.saveAppend", { from: "3", to: "4" }));
    await screen.findByText(t("booklet.appended", { name: "実験ノート A", n: "4" }));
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
