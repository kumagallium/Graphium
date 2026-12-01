// YouTube の題の取得: 宛先・送る値・応答の扱い

import { describe, it, expect, vi, afterEach } from "vitest";
import { fetchYouTubeMeta, lookupYouTube } from "./youtube-meta";
import { fetchUrlMetadata, withFreshUrlMeta, hasPlaceholderUrlName, type MediaIndexEntry } from "./media-index";
import { readUrlPageTitle } from "./material-title";
import { needsYouTubeMeta } from "./preview-image";

const ID = "abcDEF_12-3";
const URL_WITH_EXTRAS = `https://youtu.be/${ID}?si=tracking-token&t=754`;

function respond(status: number, body: unknown) {
  const mock = vi.fn(async () => new Response(JSON.stringify(body), { status }));
  vi.stubGlobal("fetch", mock);
  return mock;
}

function entry(over: Partial<MediaIndexEntry> = {}): MediaIndexEntry {
  return {
    fileId: "url_1",
    name: "youtu.be",
    type: "url",
    mimeType: "text/x-uri",
    url: URL_WITH_EXTRAS,
    thumbnailUrl: "",
    uploadedAt: "2026-01-01T00:00:00.000Z",
    usedIn: [],
    urlMeta: { domain: "youtu.be" },
    ...over,
  };
}

afterEach(() => vi.unstubAllGlobals());

describe("fetchYouTubeMeta", () => {
  it("固定の宛先へ動画 ID だけを渡し、Cookie と Referer を付けない", async () => {
    const mock = respond(200, {
      title: "  パンの\n発酵 ",
      author_name: "Bakery",
      thumbnail_url: "https://evil.example/t.jpg",
      html: "<script>1</script>",
    });
    const meta = await fetchYouTubeMeta(URL_WITH_EXTRAS);
    // サムネイルは応答の値を使わず、ID から組み立てる
    expect(meta).toEqual({
      title: "パンの 発酵",
      channel: "Bakery",
      thumbnail: `https://i.ytimg.com/vi/${ID}/hqdefault.jpg`,
    });
    const [target, init] = mock.mock.calls[0] as unknown as [string, RequestInit];
    const u = new URL(target);
    expect(u.origin + u.pathname).toBe("https://www.youtube.com/oembed");
    expect(u.searchParams.get("url")).toBe(`https://www.youtube.com/watch?v=${ID}`);
    expect(target).not.toContain("tracking-token");
    expect(init).toMatchObject({ credentials: "omit", referrerPolicy: "no-referrer" });
  });

  it("動画でない URL は取りに行かない", async () => {
    const mock = respond(200, { title: "x" });
    expect(await fetchYouTubeMeta("https://www.youtube.com/@channel")).toBeNull();
    expect(mock).not.toHaveBeenCalled();
  });

  it.each([
    [404, "Not Found"],
    [401, "Unauthorized"],
    [200, { title: 1 }],
    [200, null],
    [200, { title: "   " }],
  ])("取れないとき（%s %j）は null", async (status, body) => {
    respond(status, body);
    expect(await fetchYouTubeMeta(URL_WITH_EXTRAS)).toBeNull();
  });

  it("通信できないときは null", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("offline"); }));
    expect(await fetchYouTubeMeta(URL_WITH_EXTRAS)).toBeNull();
  });
});

describe("lookupYouTube", () => {
  it.each([
    [404, "unavailable"],
    [401, "unavailable"],
    [429, "failed"],
    [503, "failed"],
  ])("HTTP %s は %s", async (status, expected) => {
    respond(status, "x");
    expect((await lookupYouTube(URL_WITH_EXTRAS)).status).toBe(expected);
  });

  it("題から制御文字と表示順を入れ替える文字を落とす", async () => {
    const rlo = String.fromCharCode(0x202e);
    const nul = String.fromCharCode(0);
    respond(200, { title: `発酵${rlo}の${nul}題` });
    expect(await lookupYouTube(URL_WITH_EXTRAS)).toMatchObject({ meta: { title: "発酵の題" } });
  });
});

describe("題を使う口", () => {
  it("fetchUrlMetadata は動画ページ自体を取りに行かない", async () => {
    const mock = respond(404, null);
    expect(await fetchUrlMetadata(URL_WITH_EXTRAS)).toEqual({ title: "youtu.be", domain: "youtu.be" });
    expect(mock).toHaveBeenCalledTimes(1);
  });

  it("fetchUrlMetadata は題・チャンネル名・サムネイルの元を返す", async () => {
    respond(200, { title: "発酵", author_name: "Bakery" });
    expect(await fetchUrlMetadata(URL_WITH_EXTRAS)).toMatchObject({
      title: "発酵",
      description: "Bakery",
      ogImage: `https://i.ytimg.com/vi/${ID}/hqdefault.jpg`,
    });
  });

  it("「タイトルで名前を変更」は oEmbed の題を読む", async () => {
    respond(200, { title: "パンの発酵を見る" });
    expect(await readUrlPageTitle(URL_WITH_EXTRAS)).toBe("パンの発酵を見る");
  });
});

describe("後追いの判定", () => {
  it("仮の名前か、サムネイルの元が無い動画だけが対象", () => {
    const ogImage = "https://i.ytimg.com/vi/x/hqdefault.jpg";
    expect(hasPlaceholderUrlName(entry())).toBe(true);
    expect(needsYouTubeMeta(entry())).toBe(true);
    expect(needsYouTubeMeta(entry({ name: "自分の題" }))).toBe(true);
    expect(needsYouTubeMeta(entry({ name: "自分の題", urlMeta: { domain: "youtu.be", ogImage } }))).toBe(false);
    expect(needsYouTubeMeta(entry({ url: "https://example.com/", name: "example.com" }))).toBe(false);
  });

  it("withFreshUrlMeta: 変わったときだけ新しいオブジェクトを返す", () => {
    const cur = entry();
    const index = (m: MediaIndexEntry[]) => ({ version: 1, updatedAt: "", media: m }) as never;
    expect(withFreshUrlMeta(cur, index([cur]))).toBe(cur);
    expect(withFreshUrlMeta(null, index([cur]))).toBeNull();
    expect(withFreshUrlMeta(cur, index([]))).toBe(cur);
    expect(withFreshUrlMeta(cur, index([{ ...cur, name: "発酵" }]))?.name).toBe("発酵");
  });
});
