// 1 回のドラッグごとの控え。「どのエディタから始まったか」と「いまも続いているか」を持つ。
//
// 背景:
// - ProseMirror と BlockNote は、ドラッグ中の中身をエディタごとの変数（view.dragging）に控え、
//   ドロップではクリップボードの形を読まずにそれを入れる。BlockNote は、ブロックの形を持つ
//   dragstart を見ると、画面の中のすべてのエディタに控えを置く。
// - 控えは dragend で外れる。取り消された dragstart（押して選んだブロックを引いたとき、BlockNote は
//   ドラッグを取り消す）や、ドラッグ元の要素が文書から外れたときは dragend が届かず、控えが残る。
//   残った控えは、次のドロップで「いま掴んでいる中身」の代わりに入り、掴んでいたブロックや
//   選んでいた範囲は消える。
// - 控えには出どころが付いていない。他人の中身を描く画面（共有ノート・共有テンプレート）から
//   始まったドラッグの控えを、自分のノートのエディタがそのまま入れないよう、出どころを
//   ドラッグに結びつけて覚える。
//
// 作り:
// - dragstart の始め（capture）で、前のドラッグを終わらせて全エディタの控えを外し、新しい控えを作る。
//   出どころは、始まった要素を持つエディタ（本文か、つまみなどの持ち物）で決める。
//   自分のノートを描くエディタなら own、他人の中身を描くエディタなら shared（両方が名乗れば shared）。
//   どのエディタも名乗らないドラッグは null（受け手は外から来た中身として扱う）。
// - dragstart の終わり（bubble）で、取り消されていれば終わらせる。続くなら、中身に印を添える
//   （lib/clipboard-trust.ts）。別のタブへ運ばれた中身は、受け手が印で出どころを確かめる。
// - 終わりは、dragend・drop・次の dragstart・ドラッグ元の要素に直接届く dragend・ボタンを
//   押していないマウスの動き（ドラッグ中、マウスの動きはページに届かない）で拾う。
//   終わったら全エディタの控えを外す。
// - window に届く dragend 以外で終わったドラッグは、こちらから window へ dragend を送って終わりを伝える。
//   エディタの土台（tiptap）は「どのエディタから掴んだか」を dragstart で控え、window に届く dragend でしか
//   外さない。残った控えは、次に落としたとき「ほかのエディタから運ばれた」と読まれ、10 ミリ秒後に、
//   控えの指すエディタの選択（動かしたばかりのブロックと、続く区切り線など）を消す。
//
// 次の dragstart で前のドラッグを終わらせるときは、終わりを window へ
// 伝えない（新しいドラッグの最中に dragend を送ると、「ドラッグ中」を覚えている聞き手が、続いている
// ドラッグを終わったものとして扱う）。エディタの土台の控えは、新しいドラッグの終わりまで残る。

import { setDragMark, type ClipOrigin } from "./clipboard-trust";

/** ドラッグに加わるエディタ（base/editor.tsx が 1 つずつ登録する） */
export type DragParticipant = {
  /** その要素が、このエディタの本文か持ち物（ブロックのつまみなど）の中か */
  owns(target: EventTarget | null): boolean;
  /** 自分のノートを描く画面か（false は他人の中身を描く画面） */
  trusted(): boolean;
  /** このエディタの ProseMirror の view（まだ無ければ null） */
  view(): { dragging: unknown; editable: boolean } | null;
  /** ブロックの形の中身が、このエディタのいまの選択と同じか（つまみで掴むと、掴んだブロックが選ばれる） */
  selects?(blocks: string): boolean;
  /** このエディタからドラッグが始まった（取り消されなかったときだけ。中身が置かれた後に呼ぶ） */
  onStart?(event: DragEvent): void;
  /** ドラッグが終わった（控えを外した後に呼ぶ） */
  onEnd?(): void;
};

export type DragSession = {
  /** 始まった所のエディタの出どころ。どのエディタも名乗らなければ null */
  origin: ClipOrigin | null;
  /** エディタが置いた中身（印を添えたものと同じ）。無ければ null */
  html: string | null;
  /** そのエディタから始まったドラッグか */
  startedIn(participant: DragParticipant): boolean;
};

type Live = { origin: ClipOrigin | null; html: string | null; starters: Set<DragParticipant> };

const participants = new Set<DragParticipant>();
let live: Live | null = null;
let stopPointerWatch: (() => void) | null = null;
/** こちらから送る dragend の予約と、送っている最中か */
let announceTimer: ReturnType<typeof setTimeout> | null = null;
let announcing = false;

function cancelAnnounce(): void {
  if (announceTimer === null) return;
  clearTimeout(announceTimer);
  announceTimer = null;
}

/**
 * ドラッグが終わったことを、window の dragend を聞いている相手に伝える。
 * いまのイベントの配送が終わってから送る: dragstart の途中で送ると、新しいドラッグの始まりを先に聞いた
 * 相手に、その終わりを伝えることになる。送る時点で次のドラッグが始まっていれば送らない
 * （そのドラッグの終わりで伝える）
 */
function announceEndSoon(): void {
  if (announceTimer !== null) return;
  announceTimer = setTimeout(() => {
    announceTimer = null;
    if (live) return;
    announcing = true;
    try {
      window.dispatchEvent(new Event("dragend"));
    } finally {
      announcing = false;
    }
  }, 0);
}

function originOf(starters: ReadonlySet<DragParticipant>): ClipOrigin | null {
  let origin: ClipOrigin | null = null;
  for (const p of starters) origin = origin === "shared" || !p.trusted() ? "shared" : "own";
  return origin;
}

/**
 * ドラッグを終わらせ、全エディタの控えを外す。of を渡したら、そのドラッグが続いているときだけ。
 * heardDragEnd は、window に届いた dragend で終わるとき（聞いている相手にも同じ dragend が届く）
 */
function end(of?: Live, heardDragEnd = false): void {
  if (of && of !== live) return;
  const wasLive = live !== null;
  live = null;
  stopPointerWatch?.();
  stopPointerWatch = null;
  for (const p of participants) {
    const view = p.view();
    if (view) view.dragging = null;
  }
  for (const p of participants) p.onEnd?.();
  if (heardDragEnd) cancelAnnounce();
  else if (wasLive) announceEndSoon();
}

function watchPointer(session: Live): void {
  // ドラッグの間、マウスの動きはページに届かない（届くのは drag 系のイベントだけ）。
  // ボタンを押していないマウスの動きが届いたら、ドラッグは終わっている。
  // 指やペンの動きは見ない（指のドラッグ中に、ほかの指で画面に触れることがある）
  const onMove = (event: Event) => {
    const e = event as PointerEvent;
    if (e.pointerType === "mouse" && e.buttons === 0) end(session);
  };
  window.addEventListener("pointermove", onMove, true);
  stopPointerWatch = () => window.removeEventListener("pointermove", onMove, true);
}

function onDragStartCapture(event: Event): void {
  // 新しいドラッグが始まる時点で残っている控えは、必ず前のドラッグのもの
  end();
  const target = event.target;
  const starters = new Set<DragParticipant>();
  for (const p of participants) if (p.owns(target)) starters.add(p);
  const session: Live = { origin: originOf(starters), html: null, starters };
  live = session;
  // ドラッグ元の要素が文書から外れると、dragend は document にも window にも届かない
  target?.addEventListener("dragend", () => end(session), { once: true });
  // dragstart の配送が終わってから確かめる（途中で伝播を止められても拾えるように）
  setTimeout(() => {
    if (live !== session) return;
    if (event.defaultPrevented) end(session);
    else watchPointer(session);
  }, 0);
}

function onDragStartBubble(event: Event): void {
  const session = live;
  if (!session) return;
  // 取り消された dragstart では、ドラッグは始まらない（dragend も来ない）
  if (event.defaultPrevented) {
    end(session);
    return;
  }
  const drag = event as DragEvent;
  if (!session.origin) {
    // 始まった要素からは持ち主が分からないブロックのドラッグ。掴まれたブロックを選んでいる
    // エディタがあれば、そのエディタのものとして扱う
    const blocks = drag.dataTransfer?.getData("blocknote/html") ?? "";
    if (blocks) for (const p of participants) if (p.selects?.(blocks)) session.starters.add(p);
    session.origin = originOf(session.starters);
  }
  if (session.origin) {
    let fromSelection = false;
    for (const p of session.starters) fromSelection ||= !!p.view()?.dragging;
    session.html = setDragMark(drag, session.origin, fromSelection);
  }
  // 読み取り専用の画面から掴んだドラッグは、写しにする。ProseMirror は読み取り専用でも
  // ドラッグ中の中身を控え、BlockNote は落とした先が別のエディタだと、それを見て元の選択を消す
  // （保存を「読み取り専用で編集が起きない」ことに頼っている画面では、消えた形が保存まで届く）。
  // 控えを外せば、元はそのまま残る。受け手は中身の印か、この控えで出どころを確かめる
  for (const p of session.starters) {
    const view = p.view();
    if (view && !view.editable) view.dragging = null;
  }
  for (const p of session.starters) p.onStart?.(drag);
}

function onDragEnd(): void {
  // こちらから送った dragend は、もう終わらせたドラッグのもの
  if (announcing) return;
  end(undefined, true);
}

function onDrop(): void {
  // ドロップの処理（同期）が終わってから終わらせる。dragend が届かないドラッグもここで終わる
  const session = live;
  setTimeout(() => {
    if (live === session) end();
  }, 0);
}

/** エディタをドラッグの控えに加える。返り値は、外すための関数 */
export function joinDragSession(participant: DragParticipant): () => void {
  if (participants.size === 0) {
    window.addEventListener("dragstart", onDragStartCapture, true);
    window.addEventListener("dragstart", onDragStartBubble, false);
    window.addEventListener("dragend", onDragEnd, true);
    window.addEventListener("drop", onDrop, true);
  }
  participants.add(participant);
  return () => {
    participants.delete(participant);
    if (participants.size > 0) return;
    end();
    // エディタが 1 つも無ければ、伝える相手もいない
    cancelAnnounce();
    window.removeEventListener("dragstart", onDragStartCapture, true);
    window.removeEventListener("dragstart", onDragStartBubble, false);
    window.removeEventListener("dragend", onDragEnd, true);
    window.removeEventListener("drop", onDrop, true);
  };
}

/** いま続いているドラッグ（このページの中で始まったもの）。無ければ null */
export function currentDrag(): DragSession | null {
  const session = live;
  if (!session) return null;
  return {
    origin: session.origin,
    html: session.html,
    startedIn: (participant) => session.starters.has(participant),
  };
}
