// 写真の説明（キャプション）を、写真のすぐ下で直接書けるようにする。
//
// 標準では、上の帯のアイコンから小窓を開いて書くしかない。写真を選ぶと下端に「キャプションを
// 書く」を出し、書いてある説明は押せば直せる。書いた文字は標準と同じ props.caption に入る。
//
// 書いている間の保存: BlockNote の node view には update が無く、updateBlock のたびに DOM が
// 作り直される。欄も消えて日本語の変換が切れるので、説明だけが変わったときは DOM を
// そのまま使う update を返す。ほかが変わったときは今までどおり作り直しに任せる。

import { t } from "../../i18n";
import { isImeKeyEvent } from "../../lib/ime-enter";
import { splitFigureLabel } from "../../lib/figure-label";

type NodeLike = {
  type: unknown;
  attrs: Record<string, unknown>;
  sameMarkup: (other: never) => boolean;
};

export type ImageCaptionHooks = {
  update?: (node: NodeLike) => boolean;
  destroy: () => void;
};

/** 欄の中の操作。エディタへ渡すと、写真が消える・ドラッグが始まるので止める */
const KEEP_INSIDE = [
  "keydown", "keypress", "keyup", "beforeinput", "input", "paste", "copy", "cut", "drop", "dragstart",
  "mousedown", "mouseup", "click", "dblclick", "pointerdown", "touchstart",
  "compositionstart", "compositionupdate", "compositionend",
];

function onlyCaptionDiffers(a: Record<string, unknown>, b: Record<string, unknown>): boolean {
  return Object.keys({ ...a, ...b }).every((k) => k === "caption" || a[k] === b[k]);
}

const textOf = (value: unknown): string => (typeof value === "string" ? value : "");

/**
 * 写真の描画結果に、説明の表示と編集を付ける。
 * 画面に出る node view でだけ呼ぶ（貼り付け・コピーの HTML には手を加えない）。
 */
export function attachImageCaption(
  dom: HTMLElement | DocumentFragment,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  block: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  editor: any,
  node?: NodeLike,
): ImageCaptionHooks | null {
  const wrapper = dom.querySelector?.<HTMLElement>(".bn-file-block-content-wrapper");
  if (!wrapper || !block?.props?.url) return null;

  let caption = textOf(block.props.caption);
  let current = node;
  let input: HTMLTextAreaElement | null = null;

  const line = document.createElement("figcaption");
  line.className = "gph-figure-caption";
  const add = document.createElement("button");
  add.type = "button";
  add.className = "gph-image-add-caption";
  add.dataset.test = "image-add-caption";
  add.textContent = t("chart.quickAddCaption");
  wrapper.querySelector(".bn-file-caption")?.remove();
  wrapper.append(line, add);

  const show = () => {
    const { label, rest } = splitFigureLabel(caption);
    const text = document.createElement("span");
    text.className = "gph-figure-caption-text";
    if (label) {
      const strong = document.createElement("strong");
      strong.textContent = label;
      text.append(strong);
    }
    text.append(rest);
    line.replaceChildren(...(caption.trim() ? [text] : []));
    line.hidden = !caption.trim();
    line.title = editor.isEditable === false ? "" : t("chart.quickEditCaption");
    add.hidden = !!caption.trim();
  };

  const finish = () => {
    if (!input) return;
    input = null;
    show();
  };

  const edit = () => {
    if (input || editor.isEditable === false) return;
    const field = document.createElement("textarea");
    input = field;
    field.rows = 1;
    field.value = caption;
    field.className = "gph-figure-caption-input";
    field.dataset.test = "image-caption-input";
    field.placeholder = t("image.captionPlaceholder");
    field.setAttribute("aria-label", t("chart.caption"));

    let composing = false;
    let composedAt = 0;
    const grow = () => {
      field.style.height = "auto";
      field.style.height = `${field.scrollHeight + field.offsetHeight - field.clientHeight}px`;
    };
    for (const type of KEEP_INSIDE) field.addEventListener(type, (e) => e.stopPropagation());
    field.addEventListener("compositionstart", () => (composing = true));
    field.addEventListener("compositionend", () => {
      composing = false;
      composedAt = Date.now();
    });
    field.addEventListener("input", () => {
      grow();
      // 入力のたびに残す（Python のキャプションと同じ。保存漏れを作らない）
      caption = field.value;
      if (editor.getBlock?.(block.id)) editor.updateBlock(block.id, { props: { caption } });
    });
    field.addEventListener("keydown", (e) => {
      const ime = isImeKeyEvent({
        composingNow: composing,
        isComposing: e.isComposing,
        keyCode: e.keyCode,
        msSinceCompositionEnd: Date.now() - composedAt,
      });
      if (ime || !((e.key === "Enter" && !e.shiftKey) || e.key === "Escape")) return;
      e.preventDefault();
      finish();
      editor.focus?.();
    });
    field.addEventListener("blur", finish);

    line.replaceChildren(field);
    line.hidden = false;
    line.title = "";
    add.hidden = true;
    field.focus({ preventScroll: true });
    field.setSelectionRange(field.value.length, field.value.length);
    grow();
  };

  // 押した瞬間に写真の選択や移動が始まらないようにし、離したときに欄を開く
  for (const el of [line, add]) {
    el.addEventListener("mousedown", (e) => {
      if (input || editor.isEditable === false) return;
      e.preventDefault();
      e.stopPropagation();
    });
    el.addEventListener("click", (e) => {
      if (input || editor.isEditable === false) return;
      e.preventDefault();
      e.stopPropagation();
      edit();
    });
  }
  show();

  return {
    ...(node && {
      update: (next: NodeLike) => {
        if (!current || next.type !== current.type) return false;
        if (next.sameMarkup(current as never)) return true;
        if (!input || !onlyCaptionDiffers(current.attrs, next.attrs)) return false;
        // 欄の外から説明が変わった（取り消し・別の書き手）ときは、欄を閉じて作り直す
        if (textOf(next.attrs.caption) !== caption) return false;
        current = next;
        return true;
      },
    }),
    destroy: () => {
      input = null;
    },
  };
}
