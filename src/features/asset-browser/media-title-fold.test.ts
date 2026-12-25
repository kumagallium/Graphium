// @vitest-environment jsdom
// 外から来た題・素材名を、登録するときに 1 行へそろえる

import { describe, it, expect, vi, afterEach } from "vitest";
import { addMediaEntry, createEmptyIndex, fetchUrlMetadata, type MediaIndexEntry } from "./media-index";
import { conversationTitle } from "../../lib/conversation/render";

const URL_ = "https://title.example/p";
const page = (head: string) =>
  vi.stubGlobal("fetch", vi.fn(async () => new Response(`<html><head>${head}</head><body></body></html>`)));

const entry = (name: string): MediaIndexEntry => ({
  fileId: "url_1_a",
  name,
  type: "url",
  mimeType: "text/x-uri",
  url: URL_,
  thumbnailUrl: "",
  uploadedAt: "2026-01-01T00:00:00.000Z",
  usedIn: [],
});

afterEach(() => vi.unstubAllGlobals());

describe("題の空白を畳む", () => {
  it("<title> と og:title の改行・タブ・U+2028 が空白 1 つになる", async () => {
    page("<title>前半\r\n\t  後半</title>");
    expect((await fetchUrlMetadata(URL_)).title).toBe("前半 後半");
    page('<meta property="og:title" content="前半&#10;中ほど&#x2028;後半">');
    expect((await fetchUrlMetadata(URL_)).title).toBe("前半 中ほど 後半");
  });

  it("空白だけの題はドメイン名になる", async () => {
    page('<meta property="og:title" content="&#10; &#9;"><title> \n </title>');
    expect((await fetchUrlMetadata(URL_)).title).toBe("title.example");
  });

  it("素材の一覧に足すときに名前を畳む。空ならドメイン名", () => {
    expect(addMediaEntry(createEmptyIndex(), entry("前半\r\n後半")).media[0].name).toBe("前半 後半");
    expect(addMediaEntry(createEmptyIndex(), entry(" \n ")).media[0].name).toBe("title.example");
  });
});

describe("会話の題の空白を畳む", () => {
  it("記録の題・最初の発言のどちらも 1 行になる", () => {
    const base = { provider: "claude-code" as const, sessionId: "s", workdir: "/w", startedAt: "", endedAt: "", turns: [] };
    expect(conversationTitle({ ...base, customTitle: "前半\u3000 後半" } as never)).toBe("前半 後半");
    expect(conversationTitle({ ...base, turns: [{ speaker: "user", text: "前半\u0085後半\n次" }] } as never)).toBe("前半 後半");
  });
});
