// WKWebView（Tauri デスクトップ / Safari）で、ネストした箇条書きの中で日本語 IME の
// 変換を確定すると、prosemirror-view の readDOMChange が確定コミット時の DOM 再構成を
// 誤解釈し、次のどちらかの壊れ方をする（実機トレースで確定）:
//
//  - 複製: 確定文字が「元ブロック」に入りつつ、直後に同じ確定文字を持つ新規ブロックが
//          もう 1 つ生成される（例: 「だfsf」→「だfsf」「だfsf」の 2 行）
//  - 空行: 元ブロックが空のまま残り、確定文字が直後の新規ブロックに移る
//          （例: 「図が」の前に空の箇条書きが 1 行入る）
//  - 作り替え: 空の箇条書きで確定すると、元ブロックが id の違う「段落＋改行」に置き換わる
//          （箇条書きが外れ、確定文字の下に空行が出る。2 段目の空の箇条書きで再現）。
//          WebKit が確定の直前に変換中の文字を消し、空の <p> に <br> を入れるのを
//          prosemirror-view が読み直すため。元の位置に新しい id の block が居るかで見分ける
//
// どちらも共通して「compositionstart 時点には存在しなかった id のブロックが、
// 元ブロックの直後に 1 つ生成される」。prosemirror-view 1.42.0 でも composition/
// domchange 系のコードは変わっておらず直らない（上流 prosemirror#934 系の未修正バグ）。
//
// この拡張は「変換確定の既知の正しい結果」を自分で復元する:
//  1. compositionstart で対象 textblock（カーソルのある block）の id と、カーソル前後の
//     内容（marks 込み）と、その時点の全 blockContainer id を記録する。
//  2. compositionend の直後（PM の一連の transaction が落ち着いた次 tick）に、対象 block が
//     「前置 + 確定文字 + 後置」になっているか検証する。壊れていれば正しい内容に上書きし、
//     直後にできた「新規 id の余計な block」を削除する。
//
// 表の空のセルでは壊れ方が違う。WebKit は確定の直前にセルの段落ごと消し、確定文字を行（<tr>）の
// 直下に入れる。prosemirror-view はセルへ戻すが（fixUpBadSafariComposition）、WebKit が文字を別の
// 要素で包んだとき（見出しの行では太字の <b>。1 列目でも起きる）はカーソルを戻し損ね、文字の前に残す
// （「水」に続けて「て」と打つと「て水」になる）。<b> は太字の書式としても残る。文字は正しいので、
// カーソルと書式だけを直す（healCell）。
//
// 本文の変換だけを対象にする。ステップの欄・数式・計算ブロックなどがエディタの中に描く入力欄の変換も
// ここまで届くが、本文は何も変わらないのが正しい。見分けずに「確定文字が本文に無い」と判断すると、
// カーソルが残っているブロック（ステップの題など）へ書き足してしまう。
//
// 誤爆を避けるため、壊れを検出したときだけ dispatch する（正常時は完全に no-op）。
// composition 中に Enter を押した場合（改行を伴う）は対象外にする。
// 「/」「@」のメニューから項目を選んで変換を打ち切った場合も対象外にする。メニューが元ブロックの
// 直後に入れた新しいブロックを、余計な生成物と取り違えて消してしまうため（iPad の日本語キーボード。
// 「/」自体が変換に入る）。打ち切りは BlockNote のパッチ（gphEndComposition）が知らせてくる。

import { Extension as TiptapExtension } from "@tiptap/core";
import { Plugin, PluginKey, TextSelection } from "prosemirror-state";
import { Fragment, type Mark } from "prosemirror-model";
import { createExtension } from "@blocknote/core";

const pluginKey = new PluginKey("imeCompositionHeal");

/** メニューの選択で変換を打ち切ったことを知らせる DOM イベント。名前は patches/@blocknote__core と揃える */
export const COMPOSITION_DROPPED_EVENT = "gph-composition-dropped";

type CapturedBlock = {
  kind: "block";
  blockId: string;
  /** compositionstart 時の blockContainer の位置と、そのノード（種類・属性の復元用） */
  blockPos: number;
  blockNode: import("prosemirror-model").Node;
  before: Fragment;
  after: Fragment;
  preIds: Set<string>;
  hadEnter: boolean;
};

/** 表のセルの中の変換。セルの段落の位置は、変換がこのセルの中しか変えないので動かない */
type CapturedCell = {
  kind: "cell";
  blockId: string;
  paragraphPos: number;
  before: Fragment;
  after: Fragment;
  marks: readonly Mark[];
  hadEnter: boolean;
};

type Captured = CapturedBlock | CapturedCell;

/**
 * イベントが本文のものか。ブロックが自前で描いた部分（入力欄など）から来たものは false。
 * 判定は prosemirror-view の eventBelongsToView と揃える（capture で直接聞くため、自分で見分ける）。
 */
function isFromDocument(root: HTMLElement, event: Event): boolean {
  const target = event.target;
  if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) return false;
  let node = target as (Node & { pmViewDesc?: { stopEvent(e: Event): boolean } }) | null;
  for (; node && node !== root; node = node.parentNode) {
    if (node.pmViewDesc?.stopEvent(event)) return false;
  }
  return node === root;
}

const tiptapExt = TiptapExtension.create({
  name: "imeCompositionHeal",
  priority: 250,
  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: pluginKey,
        view(view) {
          let captured: Captured | null = null;
          let pendingHeal: number | null = null;

          // カーソルを含む最も内側の blockContainer とその textblock を返す。
          const findTarget = (state = view.state) => {
            const sel = state.selection;
            const $from = sel.$from;
            if (!$from.parent.isTextblock) return null;
            let bcDepth = -1;
            for (let d = $from.depth; d >= 0; d--) {
              if ($from.node(d).type.name === "blockContainer") {
                bcDepth = d;
                break;
              }
            }
            if (bcDepth < 0) return null;
            const blockId = ($from.node(bcDepth).attrs as { id?: string }).id;
            if (!blockId) return null;
            return {
              $from,
              blockId,
              blockPos: $from.before(bcDepth),
              blockNode: $from.node(bcDepth),
            };
          };

          const collectIds = (state = view.state) => {
            const ids = new Set<string>();
            state.doc.descendants((n) => {
              if (n.type.name === "blockContainer") {
                const id = (n.attrs as { id?: string }).id;
                if (id) ids.add(id);
              }
              return true;
            });
            return ids;
          };

          const onCompStart = (e: CompositionEvent) => {
            // 前の変換の控えも捨てる。残すと、別の入力欄の確定文字で本文を直してしまう
            captured = null;
            if (!isFromDocument(view.dom, e)) return;
            try {
              const state = view.state;
              const t = findTarget(state);
              if (!t) {
                captured = null;
                return;
              }
              const sel = state.selection;
              const tbStart = t.$from.start(); // textblock の inline 内容の先頭
              const tbEnd = t.$from.end();
              const before = state.doc.slice(tbStart, sel.from).content;
              const after = state.doc.slice(sel.to, tbEnd).content;
              if (t.$from.parent.type.name === "tableParagraph") {
                captured = {
                  kind: "cell",
                  blockId: t.blockId,
                  paragraphPos: t.$from.before(),
                  before,
                  after,
                  marks: state.storedMarks ?? t.$from.marks(),
                  hadEnter: false,
                };
                return;
              }
              captured = {
                kind: "block",
                blockId: t.blockId,
                blockPos: t.blockPos,
                blockNode: t.blockNode,
                before,
                after,
                preIds: collectIds(state),
                hadEnter: false,
              };
            } catch {
              captured = null;
            }
          };

          const onKeyDown = (e: KeyboardEvent) => {
            if (captured && e.key === "Enter") captured.hadEnter = true;
          };

          const onCompEnd = (e: CompositionEvent) => {
            const cap = captured;
            captured = null;
            if (!cap || cap.hadEnter) return;
            const confirmed = e.data ?? "";
            // 描画の直前（requestAnimationFrame）に検証・修復する。
            // setTimeout(0) だと「壊れた状態が 1 フレーム描画されてから直る」ちらつきが
            // 出るため、ブラウザが paint する前のこのフックで直して壊れた状態を見せない。
            pendingHeal = requestAnimationFrame(() => {
              pendingHeal = null;
              if (cap.kind === "cell") healCell(cap, confirmed);
              else heal(cap, confirmed);
            });
          };

          const onCompDropped = () => {
            captured = null;
            if (pendingHeal !== null) cancelAnimationFrame(pendingHeal);
            pendingHeal = null;
          };

          const healCell = (cap: CapturedCell, confirmed: string) => {
            try {
              if (!confirmed || view.composing || view.isDestroyed) return;
              const { state } = view;
              const paragraph = state.doc.nodeAt(cap.paragraphPos);
              if (paragraph?.type.name !== "tableParagraph") return;
              const start = cap.paragraphPos + 1;
              if (findTarget(state)?.blockId !== cap.blockId) return;
              // 確定のあとに別のセルへ移っていたら、カーソルを引き戻さない
              const { selection } = state;
              if (!selection.empty || selection.$from.start() !== start) return;

              const correct = cap.before
                .append(Fragment.from(state.schema.text(confirmed, cap.marks)))
                .append(cap.after);
              // 文字まで違うのは、書式の自動変換などの正しい変化かもしれないので触らない
              const textOf = (f: Fragment) => f.textBetween(0, f.size, "", "\ufffc");
              if (textOf(paragraph.content) !== textOf(correct)) return;

              const caret = start + cap.before.size + confirmed.length;
              const contentOk = paragraph.content.eq(correct);
              if (contentOk && selection.from === caret) return;

              const tr = state.tr;
              if (!contentOk) tr.replaceWith(start, start + paragraph.content.size, correct);
              tr.setSelection(TextSelection.create(tr.doc, caret));
              tr.setMeta("imeCompositionHeal", true);
              tr.setMeta("addToHistory", false);
              view.dispatch(tr);
            } catch {
              /* fail-safe: 何かあれば PM の結果をそのまま残す（正常入力を壊さない） */
            }
          };

          const heal = (cap: CapturedBlock, confirmed: string) => {
            try {
              if (view.composing || view.isDestroyed) return;
              const state = view.state;
              const schema = state.schema;

              // 対象 block を id で探す。
              let targetPos: number | null = null;
              let targetNode: import("prosemirror-model").Node | null = null;
              state.doc.descendants((n, pos) => {
                if (targetPos !== null) return false;
                if (
                  n.type.name === "blockContainer" &&
                  (n.attrs as { id?: string }).id === cap.blockId
                ) {
                  targetPos = pos;
                  targetNode = n;
                  return false;
                }
                return true;
              });
              // id で見つからないときは、元の位置に「compositionstart 時に無かった id」の
              // block があるかを見る。空の block で変換を確定すると、WebKit は確定の直前に
              // 変換中の文字を消し（deleteCompositionText）、空になった <p> に <br> を入れる。
              // prosemirror-view はこれを読み直して、元の block を **id の違う段落＋改行
              // （hardBreak）** に作り替える（箇条書きが外れ、確定文字の下に空行が出る。
              // Safari の実機トレースで確定）。composition はこの block しか変えないので、
              // 手前の位置は動いておらず、元の位置で見つかる。
              let replaced = false;
              if (targetPos === null) {
                const atPos = state.doc.nodeAt(cap.blockPos);
                const atId = (atPos?.attrs as { id?: string } | undefined)?.id;
                if (atPos?.type.name === "blockContainer" && atId && !cap.preIds.has(atId)) {
                  targetPos = cap.blockPos;
                  targetNode = atPos;
                  replaced = true;
                }
              }
              if (targetPos === null || !targetNode) return;
              const tNode = targetNode as import("prosemirror-model").Node;

              const tb = tNode.childCount > 0 ? tNode.child(0) : null;
              if (!tb || !tb.isTextblock) return;
              const origContent = cap.blockNode.childCount > 0 ? cap.blockNode.child(0) : null;
              if (!origContent || !origContent.isTextblock) return;
              // 作り替えられたときだけ、中身だけでなく block ごと元の種類・属性（id 含む）に
              // 戻す。id が同じまま種類が変わったもの（変換の確定で走る「1. 」などの
              // 書式の自動変換）は正しい変化なので触らない。
              const rebuild = replaced;
              const tbContentStart = targetPos + 2; // blockContainer(+1) → blockContent(+1)
              const tbContentEnd = tbContentStart + tb.content.size;

              // あるべき内容 = 前置 + 確定文字 + 後置
              const marks = state.storedMarks ?? cap.before.lastChild?.marks ?? [];
              let correct = cap.before;
              if (confirmed) correct = correct.append(Fragment.from(schema.text(confirmed, marks)));
              correct = correct.append(cap.after);

              const contentOk = tb.content.eq(correct);

              // 直後の兄弟が「compositionstart 時に無かった id」なら余計な生成物。
              const $t = state.doc.resolve(targetPos);
              const parent = $t.parent;
              const idx = $t.index();
              let spuriousFrom: number | null = null;
              let spuriousTo: number | null = null;
              if (idx + 1 < parent.childCount) {
                const sib = parent.child(idx + 1);
                const sibId = (sib.attrs as { id?: string }).id;
                if (
                  sib.type.name === "blockContainer" &&
                  sibId &&
                  !cap.preIds.has(sibId)
                ) {
                  spuriousFrom = targetPos + tNode.nodeSize;
                  spuriousTo = spuriousFrom + sib.nodeSize;
                }
              }

              // 正常（内容が正しく、余計な生成物も無い）なら何もしない。
              if (contentOk && !rebuild && spuriousFrom === null) return;

              let tr = state.tr;
              if (rebuild) {
                // 子ブロック（blockGroup）は今の doc のものを残す（作り替えで動いた子を
                // 二重にしないため）。中身は「前置 + 確定文字 + 後置」。
                const rest: import("prosemirror-model").Node[] = [];
                for (let i = 1; i < tNode.childCount; i++) rest.push(tNode.child(i));
                const content = origContent.type.create(origContent.attrs, correct, origContent.marks);
                const container = cap.blockNode.type.create(cap.blockNode.attrs, [content, ...rest]);
                tr = tr.replaceWith(targetPos, targetPos + tNode.nodeSize, container);
              } else if (!contentOk) {
                tr = tr.replaceWith(tbContentStart, tbContentEnd, correct);
              }
              if (spuriousFrom !== null && spuriousTo !== null) {
                tr = tr.delete(tr.mapping.map(spuriousFrom), tr.mapping.map(spuriousTo));
              }
              // カーソルを確定文字の直後（後置の前）へ。
              // 対象 block とその手前の位置は修復で動かない（内容の in-place 置換と、
              // 対象より後ろの余計 block 削除しかしない）ので tbContentStart は不変。
              // よって mapping せず、新 doc の位置として直接使う。
              const caret = Math.min(
                tbContentStart + cap.before.size + confirmed.length,
                tr.doc.content.size,
              );
              try {
                tr = tr.setSelection(TextSelection.create(tr.doc, caret));
              } catch {
                /* selection 復元に失敗しても内容修復は活かす */
              }
              tr.setMeta("imeCompositionHeal", true);
              tr.setMeta("addToHistory", false);
              view.dispatch(tr);
            } catch {
              /* fail-safe: 何かあれば PM の結果をそのまま残す（正常入力を壊さない） */
            }
          };

          view.dom.addEventListener("compositionstart", onCompStart, true);
          view.dom.addEventListener("keydown", onKeyDown, true);
          view.dom.addEventListener("compositionend", onCompEnd, true);
          view.dom.addEventListener(COMPOSITION_DROPPED_EVENT, onCompDropped);
          return {
            destroy() {
              view.dom.removeEventListener("compositionstart", onCompStart, true);
              view.dom.removeEventListener("keydown", onKeyDown, true);
              view.dom.removeEventListener("compositionend", onCompEnd, true);
              view.dom.removeEventListener(COMPOSITION_DROPPED_EVENT, onCompDropped);
              onCompDropped();
            },
          };
        },
      }),
    ];
  },
});

export const imeCompositionHealExtension = createExtension({
  key: "ime-composition-heal",
  tiptapExtensions: [tiptapExt],
});
