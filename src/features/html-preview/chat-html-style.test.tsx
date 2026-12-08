// @vitest-environment jsdom
// チャットの「実行して見る」: 名前の書き置きのある HTML だけ、既定の見た目を差し込んで枠に渡す

import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";

const runnerSpy = vi.hoisted(() => ({ html: "", frameHtml: undefined as string | undefined }));
vi.mock("./HtmlPreviewRunner", () => ({
  HtmlPreviewRunner: ({ html, frameHtml }: { html: string; frameHtml?: string }) => {
    runnerSpy.html = html;
    runnerSpy.frameHtml = frameHtml;
    return <div />;
  },
}));

import { LocaleProvider } from "../../i18n";
import { ChatHtmlPreview } from "./ChatHtmlPreview";

afterEach(cleanup);

const BLOCK =
  '<html><head><script type="application/json" id="graphium-block">{"name":"換算表"}</script></head><body>x</body></html>';

describe("ChatHtmlPreview の既定の見た目", () => {
  it("書き置きがあれば差し込む。元の HTML（大きさの判定に使う側）は変えない", () => {
    render(<LocaleProvider><ChatHtmlPreview source={BLOCK} /></LocaleProvider>);
    expect(runnerSpy.html).toBe(BLOCK);
    expect(runnerSpy.frameHtml).toContain("data-graphium-base");
    expect(runnerSpy.frameHtml!.indexOf("data-graphium-base")).toBeLessThan(runnerSpy.frameHtml!.indexOf("graphium-block"));
  });

  it("書き置きが無い普通の HTML には差し込まない", () => {
    render(<LocaleProvider><ChatHtmlPreview source="<html><head></head><body>x</body></html>" /></LocaleProvider>);
    expect(runnerSpy.frameHtml).toBeUndefined();
  });
});
