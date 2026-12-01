import { describe, it, expect } from "vitest";
import { parseYouTubeVideoId, parseYouTubeStart } from "./youtube";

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

describe("parseYouTubeStart", () => {
  it.each([
    ["https://youtu.be/abcDEF_12-3?t=90", 90],
    ["https://youtu.be/abcDEF_12-3?t=90s", 90],
    ["https://www.youtube.com/watch?v=abcDEF_12-3&t=1m30s", 90],
    ["https://www.youtube.com/watch?v=abcDEF_12-3&t=1h2m3s", 3723],
    ["https://www.youtube.com/embed/abcDEF_12-3?start=12", 12],
    ["https://www.youtube.com/watch?v=abcDEF_12-3", 0],
    ["https://www.youtube.com/watch?v=abcDEF_12-3&t=x&start=5", 0],
    ["https://www.youtube.com/watch?v=abcDEF_12-3&t=-5", 0],
    ["not a url", 0],
    [null, 0],
  ])("%s → %s", (url, sec) => expect(parseYouTubeStart(url)).toBe(sec));
});
