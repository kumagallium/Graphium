// @vitest-environment jsdom
//
// 表の題の層は、表のブロックの id を <style> の規則に入れる（上の余白・折りたたみ・数値の右寄せ）。
// id は他人のノート（共有フォルダ・テンプレート・取り込んだ JSON）からも来る。
// id に引用符・波括弧・改行が入っていても、規則がその表の外へ広がらないことを守る
// id の中の字が、規則の区切りとして読まれないことを見る

import { describe, it, expect, afterEach } from "vitest";
import { render, cleanup, waitFor } from "@testing-library/react";
import { useEffect } from "react";
import { TableMetaStoreProvider, useTableMetaStore } from "./store";
import { TableCaptionLayer } from "./caption-layer";
import type { TableMeta } from "./types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** 折りたたみの対象になる行数（見出しを除いて 20 行を超える） */
const DATA_ROWS = 30;

const HOSTILE_IDS = [
  'x"],html,*,[q="',
  'x"]{} html{display:none} [a="',
  "x\n{} body{display:none} .q{",
  "a\\",
  '"',
  "</style><style>html{display:none}",
];

function mountTableDom(blockId: string): { wrapper: HTMLElement; outer: HTMLElement; bystander: HTMLElement } {
  const wrapper = document.createElement("div");
  wrapper.setAttribute("data-label-wrapper", "");
  // 無関係のブロック（規則が広がると、ここにも当たる）
  const bystander = document.createElement("div");
  bystander.setAttribute("data-id", "other");
  bystander.setAttribute("data-node-type", "blockOuter");
  bystander.innerHTML = '<div class="tableWrapper"><table><tbody><tr><td>1</td></tr></tbody></table></div>';
  wrapper.appendChild(bystander);
  const outer = document.createElement("div");
  outer.setAttribute("data-id", blockId);
  outer.setAttribute("data-node-type", "blockOuter");
  const tableWrapper = document.createElement("div");
  tableWrapper.className = "tableWrapper";
  const table = document.createElement("table");
  const tbody = document.createElement("tbody");
  for (let i = 0; i < DATA_ROWS + 1; i++) {
    const tr = document.createElement("tr");
    tr.appendChild(document.createElement("td"));
    tr.appendChild(document.createElement("td"));
    tbody.appendChild(tr);
  }
  table.appendChild(tbody);
  tableWrapper.appendChild(table);
  outer.appendChild(tableWrapper);
  wrapper.appendChild(outer);
  document.body.appendChild(wrapper);
  table.getBoundingClientRect = () =>
    ({ top: 100, bottom: 400, left: 0, right: 400, width: 400, height: 300, x: 0, y: 100, toJSON: () => ({}) }) as DOMRect;
  return { wrapper, outer, bystander };
}

function makeEditorRef(blockId: string): { current: any } {
  const block = {
    id: blockId,
    type: "table",
    // 1 列目は行の名前、2 列目は数（数値の列の右寄せの規則が出る）
    content: {
      type: "tableContent",
      rows: Array.from({ length: DATA_ROWS + 1 }, (_, i) => ({
        cells: (i === 0 ? ["name", "value"] : [`s${i}`, `${i}.5`]).map((text) => ({
          type: "tableCell",
          content: [{ type: "text", text, styles: {} }],
          props: {},
        })),
      })),
    },
    children: [],
  };
  return { current: { document: [block], getBlock: (id: string) => (id === blockId ? block : undefined) } };
}

function Seed({ blockId }: { blockId: string }) {
  const store = useTableMetaStore();
  useEffect(() => {
    const meta: Record<string, TableMeta> = {
      [blockId]: {
        caption: "imported",
        // 行の名前の列（行見出しの規則が出る）
        columns: { name: ["note-link"] },
        source: {
          kind: "delimited-file",
          fileName: "imported.txt",
          importedAt: "2026-12-24T00:00:00.000Z",
          options: { headerRow: 1, endRow: DATA_ROWS + 1, delimiter: "tab", collapseConsecutive: true },
        },
      },
    };
    store.restore(meta);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return null;
}

/**
 * スタイルの文を規則に分ける。引用符の中（\ の逃がしつき）は区切りに数えない。
 * 逃がしていない改行は、ブラウザと同じく文字列をそこで終わらせる
 */
function splitRules(css: string): { selector: string; body: string }[] {
  const out: { selector: string; body: string }[] = [];
  let start = 0;
  let selector = "";
  let depth = 0;
  let quote: string | null = null;
  for (let i = 0; i < css.length; i++) {
    const ch = css[i];
    if (quote) {
      if (ch === "\\") i++;
      else if (ch === quote || ch === "\n") quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") quote = ch;
    else if (ch === "{") {
      if (depth === 0) {
        selector = css.slice(start, i);
        start = i + 1;
      }
      depth++;
    } else if (ch === "}") {
      depth--;
      if (depth === 0) {
        out.push({ selector, body: css.slice(start, i) });
        start = i + 1;
      }
    }
  }
  return out;
}

describe("TableCaptionLayer: 細工された id の表", () => {
  let mounted: ReturnType<typeof mountTableDom> | null = null;

  afterEach(() => {
    cleanup();
    mounted?.wrapper.remove();
    mounted = null;
  });

  for (const blockId of HOSTILE_IDS) {
    it(`規則はその表の中にだけ当たる: ${JSON.stringify(blockId)}`, async () => {
      mounted = mountTableDom(blockId);
      const { wrapper, outer, bystander } = mounted;
      render(
        <TableMetaStoreProvider>
          <Seed blockId={blockId} />
          <TableCaptionLayer editorRef={makeEditorRef(blockId)} />
        </TableMetaStoreProvider>,
      );
      const css = await waitFor(() => {
        const el = wrapper.querySelector("style[data-table-caption-css]");
        expect(el?.textContent).toContain("margin-top:26px");
        expect(el?.textContent).toContain("display:none");
        expect(el?.textContent).toContain("text-align:right");
        expect(el?.textContent).toContain("font-weight:600");
        return el!.textContent ?? "";
      });
      const rules = splitRules(css);
      // 上の余白 1・選んだときの枠 3・折りたたみ 1・行見出し 1・数値の列 2
      expect(rules.length).toBeGreaterThanOrEqual(8);
      const inside = (el: Element) => el === outer || outer.contains(el);
      for (const rule of rules) {
        // 規則はどれも読める文で、当たるのは細工された id の表とその中だけ
        const hit = [...document.querySelectorAll(rule.selector)];
        expect(hit.every(inside), rule.selector).toBe(true);
        expect(hit).not.toContain(document.documentElement);
        expect(hit).not.toContain(document.body);
        expect(hit.some((el) => el === bystander || bystander.contains(el))).toBe(false);
      }
      // 上の余白はその表の外側の要素 1 つに、折りたたみはその表の行にだけ当たる（守りで働きが消えていない）
      const margin = rules.find((r) => r.body.includes("margin-top:26px"))!;
      expect([...document.querySelectorAll(margin.selector)]).toEqual([outer]);
      const fold = rules.find((r) => r.body.includes("display:none"))!;
      const folded = [...document.querySelectorAll(fold.selector)];
      expect(folded.length).toBeGreaterThan(0);
      expect(folded.every((el) => el.tagName === "TR" && outer.contains(el))).toBe(true);
      for (const mark of ["text-align:right", "font-weight:600"]) {
        const rule = rules.find((r) => r.body.includes(mark))!;
        const cells = [...document.querySelectorAll(rule.selector)];
        expect(cells.length, mark).toBeGreaterThan(0);
        expect(cells.every((el) => el.tagName === "TD" && outer.contains(el)), mark).toBe(true);
      }
    });
  }
});
