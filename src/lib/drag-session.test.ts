// @vitest-environment jsdom
// 1 回のドラッグごとの控え: 出どころの決め方・印の添え方・終わりの拾い方（エディタの代わりの参加者で確かめる）
import { afterEach, describe, expect, it, vi } from "vitest";
import { CLIP_BODY_MIME, CLIP_MARK_MIME, readTrustedDrag } from "./clipboard-trust";
import { currentDrag, joinDragSession, type DragParticipant } from "./drag-session";

type FakeView = { dragging: unknown; editable: boolean };
type Fake = DragParticipant & { dom: HTMLElement; fakeView: FakeView; started: number; ended: number; leave: () => void };

const leavers: Array<() => void> = [];

function participant(options: { trusted?: boolean; editable?: boolean; selects?: string } = {}): Fake {
  const dom = document.body.appendChild(document.createElement("div"));
  const fakeView: FakeView = { dragging: null, editable: options.editable ?? true };
  const fake: Fake = {
    dom,
    fakeView,
    started: 0,
    ended: 0,
    owns: (target) => target instanceof Node && dom.contains(target),
    trusted: () => options.trusted ?? true,
    view: () => fakeView,
    selects: (blocks) => options.selects !== undefined && blocks === options.selects,
    onStart: () => {
      fake.started += 1;
    },
    onEnd: () => {
      fake.ended += 1;
    },
    leave: () => {},
  };
  fake.leave = joinDragSession(fake);
  leavers.push(fake.leave);
  return fake;
}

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

function dragStart(target: EventTarget, data = store(), before?: (event: Event) => void) {
  const event = new Event("dragstart", { bubbles: true, cancelable: true });
  Object.defineProperty(event, "dataTransfer", { value: data });
  if (before) target.addEventListener("dragstart", before, { once: true });
  target.dispatchEvent(event);
  return { event, data };
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

function pointerMove(pointerType: string, buttons: number) {
  const event = new MouseEvent("pointermove", { bubbles: true, buttons });
  Object.defineProperty(event, "pointerType", { value: pointerType });
  window.dispatchEvent(event);
}

const cleanups: Array<() => void> = [];

/** window に届いた dragend の数を数える（返り値は、いまの数） */
function heardDragEnds(): () => number {
  let count = 0;
  const on = () => {
    count += 1;
  };
  window.addEventListener("dragend", on);
  cleanups.push(() => window.removeEventListener("dragend", on));
  return () => count;
}

afterEach(() => {
  while (leavers.length) leavers.pop()!();
  while (cleanups.length) cleanups.pop()!();
  document.body.innerHTML = "";
});

const BLOCKS = '<div data-node-type="blockContainer"><p>本文</p></div>';

describe("出どころ", () => {
  it("始まった要素を持つエディタで決まる（自分のノートは own・他人の中身は shared）", () => {
    const mine = participant();
    const theirs = participant({ trusted: false });
    dragStart(mine.dom, store({ "blocknote/html": BLOCKS }));
    expect(currentDrag()?.origin).toBe("own");
    expect(currentDrag()?.startedIn(mine)).toBe(true);
    expect(currentDrag()?.startedIn(theirs)).toBe(false);
    dragStart(theirs.dom, store({ "blocknote/html": BLOCKS }));
    expect(currentDrag()?.origin).toBe("shared");
    expect(currentDrag()?.startedIn(mine)).toBe(false);
  });

  it("自分のノートと他人の中身の両方が持ち主を名乗ったら shared", () => {
    const mine = participant();
    const theirs = participant({ trusted: false });
    const shared = document.createElement("span");
    mine.dom.appendChild(shared);
    theirs.owns = (target) => target === shared || theirs.dom.contains(target as Node);
    dragStart(shared, store({ "blocknote/html": BLOCKS }));
    expect(currentDrag()?.origin).toBe("shared");
  });

  it("どのエディタの持ち物でもない所から始まると null。印は付けない", () => {
    participant();
    const outside = document.body.appendChild(document.createElement("button"));
    const { data } = dragStart(outside, store({ "blocknote/html": BLOCKS }));
    expect(currentDrag()).toEqual(expect.objectContaining({ origin: null, html: null }));
    expect(data.data[CLIP_MARK_MIME]).toBeUndefined();
  });

  it("持ち主の分からないブロックのドラッグは、その中身を選んでいるエディタのものにする", () => {
    const mine = participant({ selects: BLOCKS });
    const outside = document.body.appendChild(document.createElement("button"));
    const { data } = dragStart(outside, store({ "blocknote/html": BLOCKS }));
    expect(currentDrag()?.origin).toBe("own");
    expect(currentDrag()?.startedIn(mine)).toBe(true);
    expect(readTrustedDrag(data as unknown as DataTransfer)).toEqual({ origin: "own", html: BLOCKS });
  });

  it("その中身を、自分のノートと他人の中身の両方が選んでいたら shared", () => {
    participant({ selects: BLOCKS });
    participant({ trusted: false, selects: BLOCKS });
    const outside = document.body.appendChild(document.createElement("button"));
    dragStart(outside, store({ "blocknote/html": BLOCKS }));
    expect(currentDrag()?.origin).toBe("shared");
  });

  it("持ち主が分かっているドラッグでは、選択の一致を見ない（他人の画面が同じ中身を選んでいても own のまま）", () => {
    const mine = participant();
    participant({ trusted: false, selects: BLOCKS });
    dragStart(mine.dom, store({ "blocknote/html": BLOCKS }));
    expect(currentDrag()?.origin).toBe("own");
  });
});

describe("印", () => {
  it("ブロックのドラッグには、ブロックの形に結びついた印を添える。控えは同じ中身を覚える", () => {
    const theirs = participant({ trusted: false });
    const { data } = dragStart(theirs.dom, store({ "blocknote/html": BLOCKS, "text/html": "<p>別の形</p>" }));
    expect(readTrustedDrag(data as unknown as DataTransfer)).toEqual({ origin: "shared", html: BLOCKS });
    expect(currentDrag()?.html).toBe(BLOCKS);
  });

  it("文字のドラッグは、エディタが中身を控えているとき（エディタが HTML を置いたとき）だけ印を添える", () => {
    const mine = participant();
    const native = dragStart(mine.dom, store({ "text/html": "<p>ブラウザが作った HTML</p>" })).data;
    expect(native.data[CLIP_MARK_MIME]).toBeUndefined();
    expect(currentDrag()?.html).toBeNull();

    const placed = dragStart(mine.dom, store({ "text/html": "<p>選んだ文</p>" }), () => {
      mine.fakeView.dragging = { slice: {}, move: true };
    }).data;
    expect(placed.data[CLIP_BODY_MIME]).toBe("<p>選んだ文</p>");
    expect(readTrustedDrag(placed as unknown as DataTransfer)).toEqual({ origin: "own", html: "<p>選んだ文</p>" });
    expect(currentDrag()?.html).toBe("<p>選んだ文</p>");
  });
});

describe("始まり", () => {
  it("前のドラッグの控えを、全エディタから外してから始める", () => {
    const mine = participant();
    const other = participant();
    mine.fakeView.dragging = "前のドラッグ";
    other.fakeView.dragging = "前のドラッグ";
    let seenAtTarget: unknown[] = [];
    dragStart(mine.dom, store(), () => {
      seenAtTarget = [mine.fakeView.dragging, other.fakeView.dragging];
    });
    expect(seenAtTarget).toEqual([null, null]);
  });

  it("取り消された dragstart では、ドラッグは始まらない。途中で置かれた控えも外す", () => {
    const mine = participant();
    const other = participant();
    const { data } = dragStart(mine.dom, store({ "blocknote/html": BLOCKS }), (event) => {
      other.fakeView.dragging = "取り消されたドラッグの中身";
      event.preventDefault();
    });
    expect(currentDrag()).toBeNull();
    expect(other.fakeView.dragging).toBeNull();
    expect(data.data[CLIP_MARK_MIME]).toBeUndefined();
    expect(mine.started).toBe(0);
  });

  it("取り消したうえで伝播も止められた dragstart も、配送のあとで終わらせる", async () => {
    const mine = participant();
    const other = participant();
    dragStart(mine.dom, store({ "blocknote/html": BLOCKS }), (event) => {
      other.fakeView.dragging = "取り消されたドラッグの中身";
      event.preventDefault();
      event.stopPropagation();
    });
    expect(currentDrag()).not.toBeNull();
    await tick();
    expect(currentDrag()).toBeNull();
    expect(other.fakeView.dragging).toBeNull();
  });

  it("読み取り専用の画面から始まったドラッグは、その画面の控えを外す（元を消す手掛かりを残さない）", () => {
    const readOnly = participant({ trusted: false, editable: false });
    const editable = participant();
    dragStart(readOnly.dom, store({ "text/html": "<p>選んだ文</p>" }), () => {
      readOnly.fakeView.dragging = { slice: {}, move: true };
      editable.fakeView.dragging = { slice: {}, move: true };
    });
    expect(readOnly.fakeView.dragging).toBeNull();
    // ほかのエディタの控えには触らない
    expect(editable.fakeView.dragging).not.toBeNull();
  });

  it("始まったエディタにだけ、始まりを知らせる", () => {
    const mine = participant();
    const other = participant();
    dragStart(mine.dom, store({ "blocknote/html": BLOCKS }));
    expect([mine.started, other.started]).toEqual([1, 0]);
  });
});

describe("終わり", () => {
  const begin = () => {
    const mine = participant();
    const other = participant();
    const handle = mine.dom.appendChild(document.createElement("button"));
    dragStart(handle, store({ "blocknote/html": BLOCKS }), () => {
      mine.fakeView.dragging = "中身";
      other.fakeView.dragging = "中身";
    });
    expect(currentDrag()).not.toBeNull();
    return { mine, other, handle };
  };
  const expectEnded = ({ mine, other }: { mine: Fake; other: Fake }) => {
    expect(currentDrag()).toBeNull();
    expect([mine.fakeView.dragging, other.fakeView.dragging]).toEqual([null, null]);
    expect([mine.ended, other.ended].every((n) => n >= 1)).toBe(true);
  };

  it("dragend で終わる", () => {
    const fakes = begin();
    window.dispatchEvent(new Event("dragend"));
    expectEnded(fakes);
  });

  it("ドラッグ元の要素が文書から外れていても、その要素への dragend で終わる", () => {
    const fakes = begin();
    fakes.handle.remove();
    fakes.handle.dispatchEvent(new Event("dragend", { bubbles: true }));
    expectEnded(fakes);
  });

  it("drop では、その処理（同期）が終わってから終わる", async () => {
    const fakes = begin();
    window.dispatchEvent(new Event("drop"));
    expect(currentDrag()).not.toBeNull();
    await tick();
    expectEnded(fakes);
  });

  it("ボタンを押していないマウスの動きで終わる。指の動きや、押したままの動きでは終わらない", async () => {
    const fakes = begin();
    await tick();
    pointerMove("touch", 0);
    pointerMove("pen", 0);
    pointerMove("mouse", 1);
    expect(currentDrag()).not.toBeNull();
    pointerMove("mouse", 0);
    expectEnded(fakes);
  });

  it("前のドラッグの後始末は、次のドラッグを終わらせない", async () => {
    const { mine, handle } = begin();
    // 前のドラッグの drop の後始末（次の順番で走る）が残っているうちに、次のドラッグが始まる
    window.dispatchEvent(new Event("drop"));
    handle.remove();
    dragStart(mine.dom, store({ "blocknote/html": BLOCKS }), () => {
      mine.fakeView.dragging = "次のドラッグの中身";
    });
    // 文書から外れた前のドラッグ元への dragend（window には届かない）
    handle.dispatchEvent(new Event("dragend", { bubbles: true }));
    expect(currentDrag()?.origin).toBe("own");
    await tick();
    expect(currentDrag()?.origin).toBe("own");
    expect(mine.fakeView.dragging).toBe("次のドラッグの中身");
  });

  it("最後のエディタが抜けると、聞き手を外す（残ったドラッグも終わらせる）", () => {
    const remove = vi.spyOn(window, "removeEventListener");
    const mine = participant();
    dragStart(mine.dom, store({ "blocknote/html": BLOCKS }));
    mine.leave();
    expect(currentDrag()).toBeNull();
    expect(remove.mock.calls.map((c) => c[0]).sort()).toEqual(expect.arrayContaining(["dragend", "dragstart", "drop"]));
    remove.mockRestore();
    // 抜けたあとの dragstart は、控えを作らない
    dragStart(mine.dom, store({ "blocknote/html": BLOCKS }));
    expect(currentDrag()).toBeNull();
  });
});

// エディタの土台（tiptap）は「どのエディタから掴んだか」を、window に届く dragend でしか外さない。
// 残ると、次のドロップの後で、そのエディタの選択（動かしたばかりのブロック）を消す
describe("終わりを window に伝える", () => {
  it("取り消された dragstart は、配送が終わってから dragend で伝える", async () => {
    const mine = participant();
    const heard = heardDragEnds();
    dragStart(mine.dom, store(), (event) => event.preventDefault());
    // 配送の途中では送らない（始まりを後から聞く相手に、終わりを先に伝えない）
    expect(heard()).toBe(0);
    await tick();
    expect(heard()).toBe(1);
  });

  it("drop で終わり、dragend が届かなかったドラッグも伝える", async () => {
    const mine = participant();
    const heard = heardDragEnds();
    dragStart(mine.dom);
    window.dispatchEvent(new Event("drop"));
    await tick();
    await tick();
    expect(heard()).toBe(1);
  });

  it("window に dragend が届いたドラッグでは、重ねて伝えない", async () => {
    const mine = participant();
    const heard = heardDragEnds();
    dragStart(mine.dom);
    window.dispatchEvent(new Event("drop"));
    window.dispatchEvent(new Event("dragend"));
    await tick();
    await tick();
    // 数えたのは、届いた本物の 1 回だけ
    expect(heard()).toBe(1);
  });

  it("伝える予約のあとで本物の dragend が届いたら、予約を取り消す", async () => {
    const mine = participant();
    const source = mine.dom.appendChild(document.createElement("span"));
    const heard = heardDragEnds();
    dragStart(source);
    // 文書から外れた要素への dragend で終わる（予約が立つ）。続けて window にも届いた
    source.remove();
    source.dispatchEvent(new Event("dragend", { bubbles: true }));
    window.dispatchEvent(new Event("dragend"));
    await tick();
    await tick();
    expect(heard()).toBe(1);
  });

  it("ドラッグ元の要素が文書から外れていて、dragend が window に届かなくても伝える", async () => {
    const mine = participant();
    const source = mine.dom.appendChild(document.createElement("span"));
    const heard = heardDragEnds();
    dragStart(source);
    source.remove();
    source.dispatchEvent(new Event("dragend", { bubbles: true }));
    expect(heard()).toBe(0);
    await tick();
    expect(heard()).toBe(1);
  });

  it("ボタンを押していないマウスの動きで終わったドラッグも伝える", async () => {
    const mine = participant();
    const heard = heardDragEnds();
    dragStart(mine.dom);
    await tick();
    pointerMove("mouse", 0);
    await tick();
    expect(heard()).toBe(1);
  });

  it("次のドラッグが始まっていたら、前のドラッグの終わりは伝えない（始まったドラッグは続く）", async () => {
    const mine = participant();
    const heard = heardDragEnds();
    dragStart(mine.dom);
    dragStart(mine.dom);
    await tick();
    await tick();
    expect(heard()).toBe(0);
    expect(currentDrag()).not.toBeNull();
  });

  it("こちらから送った dragend を、自分で終わりとして数え直さない（送り直さない）", async () => {
    const mine = participant();
    const heard = heardDragEnds();
    dragStart(mine.dom, store(), (event) => event.preventDefault());
    const endedBefore = mine.ended;
    for (let i = 0; i < 5; i++) await tick();
    expect(heard()).toBe(1);
    expect(mine.ended).toBe(endedBefore);
  });

  it("ドラッグが始まっていないとき（外から来たドロップ）は伝えない", async () => {
    participant();
    const heard = heardDragEnds();
    window.dispatchEvent(new Event("drop"));
    await tick();
    await tick();
    expect(heard()).toBe(0);
  });

  it("最後のエディタが抜けたら、予約した知らせは送らない", async () => {
    const mine = participant();
    const heard = heardDragEnds();
    dragStart(mine.dom, store(), (event) => event.preventDefault());
    mine.leave();
    await tick();
    await tick();
    expect(heard()).toBe(0);
  });
});
