import { describe, it, expect } from "vitest";
import { parseYouTubeVideoId } from "./youtube";

const ID = "abcDEF_12-3";

describe("parseYouTubeVideoId", () => {
  it.each([
    `https://www.youtube.com/watch?v=${ID}`,
    `https://www.youtube.com/watch?app=desktop&v=${ID}&t=754s&list=PLx`,
    `https://youtube.com/watch?v=${ID}`,
    `https://m.youtube.com/watch?v=${ID}`,
    `https://music.youtube.com/watch?v=${ID}`,
    `https://youtu.be/${ID}?si=xyz&t=10`,
    `https://www.youtube.com/shorts/${ID}`,
    `https://www.youtube.com/live/${ID}?feature=share`,
    `https://www.youtube.com/embed/${ID}`,
    `https://www.youtube-nocookie.com/embed/${ID}`,
  ])("動画: %s", (url) => {
    expect(parseYouTubeVideoId(url)).toBe(ID);
  });

  it.each([
    "",
    "not a url",
    "https://www.youtube.com/",
    "https://www.youtube.com/@channel",
    "https://www.youtube.com/playlist?list=PLxxxxxxxxxx",
    "https://www.youtube.com/embed/videoseries?list=PLxxxxxxxxxx",
    "https://www.youtube.com/watch?v=short",
    `https://www.youtube.com/watch?v=${ID}extra`,
    "https://www.youtube.com/watch?v=../../evil%2F",
    `https://www.youtube.com.example/watch?v=${ID}`,
    `https://evil-youtube.com/watch?v=${ID}`,
    `https://www.youtube.com@evil.example/watch?v=${ID}`,
    `javascript:alert("https://www.youtube.com/watch?v=${ID}")`,
    `file:///watch?v=${ID}`,
  ])("動画ではない: %s", (url) => {
    expect(parseYouTubeVideoId(url)).toBeNull();
  });
});
