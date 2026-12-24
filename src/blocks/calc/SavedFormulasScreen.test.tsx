// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { LocaleProvider } from "../../i18n";
import { SavedFormulasScreen } from "./SavedFormulasScreen";
import { __setCalcShelfProviderForTest, CALC_DEFINITIONS_APP_DATA_KEY, resetCalcShelfForTest } from "./shelf-store";

const DEFS = [
  { kind: "line", name: "R", source: "R = 8.314  # gas constant", addedAt: "2026-12-12T01:00:00.000Z" },
  { kind: "block", name: "Loss", source: "# from weights\nbefore = 850\nloss = before * 2", addedAt: "2026-12-10T01:00:00.000Z" },
];

let provider: { readAppData: () => Promise<unknown>; writeAppData: (key: string, data: unknown) => Promise<void> };
const renderScreen = () =>
  render(
    <LocaleProvider>
      <SavedFormulasScreen onBack={() => {}} />
    </LocaleProvider>,
  );

function setup(definitions = DEFS, write = vi.fn(async (_key: string, _data: unknown) => {})) {
  let file: unknown = { version: 1, definitions };
  provider = {
    readAppData: async () => file,
    writeAppData: async (key, data) => {
      await write(key, data);
      file = data;
    },
  };
  __setCalcShelfProviderForTest(provider as never);
  renderScreen();
  return write;
}
const rows = () => screen.queryAllByTestId("saved-formula-row");
const search = () => document.querySelector<HTMLInputElement>('input[type="search"]')!;

beforeEach(() => resetCalcShelfForTest());
afterEach(() => {
  cleanup();
  __setCalcShelfProviderForTest(null);
  resetCalcShelfForTest();
});

describe("計算の式の一覧", () => {
  it("保存した式を並べ、名前と説明で絞り込める", async () => {
    setup();
    await waitFor(() => expect(rows()).toHaveLength(2));
    fireEvent.change(search(), { target: { value: "gas" } });
    expect(rows()).toHaveLength(1);
    expect(rows()[0].textContent).toContain("gas constant");
  });

  it("1 列目は名前: 1 行の式は説明（無ければ変数名）、まるごとの計算はその名前と説明", async () => {
    setup([...DEFS, { kind: "line", name: "k", source: "k = 2", addedAt: "" }]);
    await waitFor(() => expect(rows()).toHaveLength(3));
    expect(rows().map((r) => r.querySelector("td")!.textContent)).toEqual(["gas constant", "Lossfrom weights", "k"]);
  });

  it("まるごと保存した計算は、押すと中の式が開く（先頭の説明は繰り返さない）", async () => {
    setup();
    await waitFor(() => expect(rows()).toHaveLength(2));
    expect(screen.queryByTestId("saved-formula-lines")).toBeNull();
    fireEvent.click(within(rows()[1]).getAllByRole("button")[0]);
    const lines = screen.getByTestId("saved-formula-lines");
    expect(lines.children).toHaveLength(2);
    expect(lines.textContent).not.toContain("from weights");
  });

  it("削除は 2 回押して消え、保存先に書かれる", async () => {
    const write = setup();
    await waitFor(() => expect(rows()).toHaveLength(2));
    fireEvent.click(within(rows()[0]).getByRole("button", { name: /R を削除|Delete R/ }));
    expect(write).not.toHaveBeenCalled();
    fireEvent.click(within(rows()[0]).getByRole("button", { name: /^(削除|Delete)$/ }));
    await waitFor(() => expect(rows()).toHaveLength(1));
    expect(write).toHaveBeenCalledWith(CALC_DEFINITIONS_APP_DATA_KEY, { version: 1, definitions: [DEFS[1]] });
  });

  it("読めないファイルは、空とは言わずに知らせる", async () => {
    __setCalcShelfProviderForTest({ readAppData: async () => ({ version: 2, definitions: [] }), writeAppData: async () => {} } as never);
    renderScreen();
    await waitFor(() => expect(screen.getByRole("alert").textContent).toMatch(/読めませんでした|Could not read/));
  });

  it("開くたびに読み直す（別の端末が足したものが出る）", async () => {
    setup([DEFS[0]]);
    await waitFor(() => expect(rows()).toHaveLength(1));
    cleanup();
    const more = { version: 1, definitions: DEFS };
    vi.spyOn(provider, "readAppData").mockResolvedValue(more);
    renderScreen();
    await waitFor(() => expect(rows()).toHaveLength(2));
  });

  it("書き込めなかったときは一覧に残し、知らせを出す", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    setup(DEFS, vi.fn(async () => { throw new Error("full"); }));
    await waitFor(() => expect(rows()).toHaveLength(2));
    fireEvent.click(within(rows()[0]).getByRole("button", { name: /R を削除|Delete R/ }));
    fireEvent.click(within(rows()[0]).getByRole("button", { name: /^(削除|Delete)$/ }));
    await waitFor(() => expect(screen.getByRole("alert")).toBeTruthy());
    expect(rows()).toHaveLength(2);
  });
});
