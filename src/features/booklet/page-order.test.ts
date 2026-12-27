import { describe, expect, it } from "vitest";
import { bookletPages } from "./page-order";
import type { VideoPhoto } from "../video-photos/types";

const photo = (id: string, excluded = false): VideoPhoto => ({ id, time: 0, url: "", width: 2, height: 1, excluded });

describe("bookletPages", () => {
  it("見開きを左、右の順に並べ、外した写真は入れない", () => {
    expect(bookletPages([photo("a"), photo("b", true), photo("c")], true, false).map((p) => p.id)).toEqual(["a-L", "a-R", "c-L", "c-R"]);
  });
  it("右開きは右のページが先", () => {
    expect(bookletPages([photo("a"), photo("b")], true, true).map((p) => p.id)).toEqual(["a-R", "a-L", "b-R", "b-L"]);
  });
  it("分けないときは写真 1 枚が 1 ページで、右開きは効かない", () => {
    expect(bookletPages([photo("a"), photo("b")], false, true).map((p) => p.id)).toEqual(["a", "b"]);
  });
});
