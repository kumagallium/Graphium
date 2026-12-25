// @vitest-environment jsdom
// コピー・ドラッグに添える印: 中身と出どころの種類に結びつき、ほかの中身・ほかの種類・ほかの端末では合わないこと
import { beforeEach, describe, expect, it } from "vitest";
import {
  CLIP_BODY_MIME,
  CLIP_MARK_MIME,
  hasImageDragMark,
  IMAGE_DRAG_MARK_MIME,
  readTrustedClip,
  readTrustedDrag,
  setClipMark,
  setDragMark,
  setImageDragMark,
} from "./clipboard-trust";

function store(initial: Record<string, string> = {}) {
  const data: Record<string, string> = { ...initial };
  return {
    data,
    get types() {
      return Object.keys(data);
    },
    getData: (t: string) => data[t] ?? "",
    setData: (t: string, v: string) => {
      data[t] = v;
    },
  };
}
type Store = ReturnType<typeof store>;
const asData = (s: Store) => s as unknown as DataTransfer;
const dragOf = (s: Store) => ({ dataTransfer: s }) as unknown as DragEvent;

const BLOCKS = '<div data-node-type="blockContainer"><p>本文</p></div>';
const KEY_STORAGE = "graphium:clip-key";

beforeEach(() => {
  localStorage.clear();
});

describe("コピーの印", () => {
  it.each(["own", "shared"] as const)("%s の印は、同じ中身で合う", (origin) => {
    const data = store({ "blocknote/html": BLOCKS });
    setClipMark(asData(data), origin);
    expect(data.data[CLIP_MARK_MIME]).toMatch(new RegExp(`^${origin}:[0-9a-f]{64}$`));
    expect(readTrustedClip(asData(data))).toEqual({ origin, html: BLOCKS });
  });

  it("中身を渡せば、置いてあるものを読まずにその中身に付ける", () => {
    const data = store();
    setClipMark(asData(data), "own", BLOCKS);
    data.setData("blocknote/html", BLOCKS);
    expect(readTrustedClip(asData(data))?.html).toBe(BLOCKS);
  });

  it("ブロックの形の無い中身には付けない", () => {
    const data = store({ "text/html": "<p>x</p>" });
    setClipMark(asData(data));
    expect(data.data[CLIP_MARK_MIME]).toBeUndefined();
    expect(readTrustedClip(asData(data))).toBeNull();
    expect(readTrustedClip(null)).toBeNull();
  });

  it("中身が変わると合わない。印の種類を書き換えても合わない", () => {
    const data = store({ "blocknote/html": BLOCKS });
    setClipMark(asData(data), "shared");
    const mark = data.data[CLIP_MARK_MIME];
    expect(readTrustedClip(asData(store({ "blocknote/html": BLOCKS + " ", [CLIP_MARK_MIME]: mark })))).toBeNull();
    const relabeled = `own:${mark.slice(mark.indexOf(":") + 1)}`;
    expect(readTrustedClip(asData(store({ "blocknote/html": BLOCKS, [CLIP_MARK_MIME]: relabeled })))).toBeNull();
  });

  it.each([
    ["空", ""],
    ["種類が無い", "0".repeat(64)],
    ["知らない種類", `foreign:${"0".repeat(64)}`],
    ["短い", `own:${"0".repeat(63)}`],
    ["長い", `own:${"0".repeat(65)}`],
    ["大文字", `own:${"A".repeat(64)}`],
    ["前に文字が付く", `xown:${"0".repeat(64)}`],
    ["後ろに改行が付く", `own:${"0".repeat(64)}\n`],
  ])("形の違う印（%s）は読まない", (_name, mark) => {
    expect(readTrustedClip(asData(store({ "blocknote/html": BLOCKS, [CLIP_MARK_MIME]: mark })))).toBeNull();
  });

  it("ほかの端末（鍵が違う）で付けた印は合わない", () => {
    const data = store({ "blocknote/html": BLOCKS });
    setClipMark(asData(data));
    expect(readTrustedClip(asData(data))).not.toBeNull();
    localStorage.setItem(KEY_STORAGE, "1".repeat(64));
    expect(readTrustedClip(asData(data))).toBeNull();
  });

  it("鍵は 1 度だけ作り、保存した値を使い続ける。形の違う値が入っていたら作り直す", () => {
    const first = store({ "blocknote/html": BLOCKS });
    setClipMark(asData(first));
    const key = localStorage.getItem(KEY_STORAGE);
    expect(key).toMatch(/^[0-9a-f]{64}$/);
    const second = store({ "blocknote/html": BLOCKS });
    setClipMark(asData(second));
    expect(second.data[CLIP_MARK_MIME]).toBe(first.data[CLIP_MARK_MIME]);
    expect(localStorage.getItem(KEY_STORAGE)).toBe(key);
    localStorage.setItem(KEY_STORAGE, "こわれた値");
    setClipMark(asData(store({ "blocknote/html": BLOCKS })));
    expect(localStorage.getItem(KEY_STORAGE)).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe("ドラッグの印", () => {
  it("ブロックを掴んだドラッグは、ブロックの形に付ける（写しは足さない）", () => {
    const data = store({ "blocknote/html": BLOCKS, "text/html": "<p>別の形</p>" });
    expect(setDragMark(dragOf(data), "own")).toBe(BLOCKS);
    expect(data.data[CLIP_BODY_MIME]).toBeUndefined();
    expect(readTrustedDrag(asData(data))).toEqual({ origin: "own", html: BLOCKS });
  });

  it("文字を選んだドラッグは、text/html の写しに付ける", () => {
    const data = store({ "text/html": "<p>選んだ文</p>" });
    expect(setDragMark(dragOf(data), "shared")).toBe("<p>選んだ文</p>");
    expect(data.data[CLIP_BODY_MIME]).toBe("<p>選んだ文</p>");
    expect(readTrustedDrag(asData(data))).toEqual({ origin: "shared", html: "<p>選んだ文</p>" });
    // 貼り付けでは使えない（貼り付けはブロックの形だけを確かめる）
    expect(readTrustedClip(asData(data))).toBeNull();
  });

  it("エディタが置いた HTML でなければ（fromSelection が false）、文字のドラッグには付けない", () => {
    const data = store({ "text/html": "<p>ブラウザが作った HTML</p>" });
    expect(setDragMark(dragOf(data), "own", false)).toBeNull();
    expect(data.types).toEqual(["text/html"]);
    expect(setDragMark(dragOf(store()), "own")).toBeNull();
    expect(setDragMark({ dataTransfer: null } as unknown as DragEvent, "own")).toBeNull();
  });

  it("確かめるのは、ブロックの形があればそれだけ（並んでいる写しが本物でも、ブロックの形が違えば合わない）", () => {
    const genuine = store({ "text/html": "<p>選んだ文</p>" });
    setDragMark(dragOf(genuine), "own");
    const forged = store({ ...genuine.data, "blocknote/html": BLOCKS });
    expect(readTrustedDrag(asData(forged))).toBeNull();
  });
});

describe("セルの中の画像のドラッグの印", () => {
  const BODY = JSON.stringify({ fileId: "file-1", name: "図", pos: 12 });

  it("このアプリが置いた中身で合う。中身が違えば合わない", () => {
    const data = store();
    setImageDragMark(asData(data), BODY);
    expect(data.data[IMAGE_DRAG_MARK_MIME]).toMatch(/^[0-9a-f]{64}$/);
    expect(hasImageDragMark(asData(data), BODY)).toBe(true);
    expect(hasImageDragMark(asData(data), BODY.replace("file-1", "file-2"))).toBe(false);
    expect(hasImageDragMark(asData(store()), BODY)).toBe(false);
    expect(hasImageDragMark(asData(data), "")).toBe(false);
    expect(hasImageDragMark(null, BODY)).toBe(false);
  });

  it("コピーの印とは別の種類。同じ文字列に付けた印を、互いに使い回せない", () => {
    const clip = store({ "blocknote/html": BODY });
    setClipMark(asData(clip));
    const clipHex = clip.data[CLIP_MARK_MIME].slice("own:".length);
    expect(hasImageDragMark(asData(store({ [IMAGE_DRAG_MARK_MIME]: clipHex })), BODY)).toBe(false);

    const image = store();
    setImageDragMark(asData(image), BODY);
    const imageHex = image.data[IMAGE_DRAG_MARK_MIME];
    for (const origin of ["own", "shared"]) {
      const forged = store({ "blocknote/html": BODY, [CLIP_MARK_MIME]: `${origin}:${imageHex}` });
      expect(readTrustedClip(asData(forged))).toBeNull();
    }
  });

  it("ほかの端末（鍵が違う）で付けた印は合わない", () => {
    const data = store();
    setImageDragMark(asData(data), BODY);
    localStorage.setItem(KEY_STORAGE, "2".repeat(64));
    expect(hasImageDragMark(asData(data), BODY)).toBe(false);
  });
});
