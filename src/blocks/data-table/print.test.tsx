// @vitest-environment jsdom
// 表本体（grid.tsx）と印刷用の表のつなぎ

import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it } from "vitest";
import { DataGrid } from "./grid";
import { replaceDataTablesForPrint } from "./print";

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const data = { headers: ["試料", "値"], rows: [["b", "2"], ["a", "1"], ["c", "3"]] };

const printed = (host: HTMLElement) => {
  const clone = host.cloneNode(true) as HTMLElement;
  replaceDataTablesForPrint(host, clone);
  return [...clone.querySelectorAll("[data-data-table-print] tr")]
    .slice(1)
    .map((tr) => [...tr.children].map((c) => c.textContent).join("/"));
};

describe("表本体の登録", () => {
  it("描いた表は素のデータから刷れ、並べ替えたあとはその順になる", () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    act(() => root.render(<DataGrid data={data} />));
    expect(printed(host)).toEqual(["1/b/2", "2/a/1", "3/c/3"]);
    act(() => host.querySelector<HTMLButtonElement>('button[role="columnheader"]')!.click());
    expect(printed(host)).toEqual(["2/a/1", "1/b/2", "3/c/3"]);
    act(() => root.unmount());
    host.remove();
  });
});
