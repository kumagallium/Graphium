// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LocaleProvider, syncLocale } from "../../i18n";
import { MaterialStepsSection, MAX_STEP_NOTES, useMaterialSteps, type MaterialStepSource } from "./MaterialStepsSection";
import { mergedPage, samplePage, sampleStep } from "./material-steps.sample";
import type { MediaIndexEntry } from "./media-index";

const URL = "graphium-media://img";
const entryOf = (noteIds: string[], fileId = "f1"): MediaIndexEntry => ({
  fileId, name: "a.png", type: "image", mimeType: "image/png", url: URL, thumbnailUrl: "", uploadedAt: "2026-12-26T00:00:00Z",
  usedIn: noteIds.map((noteId) => ({ noteId, noteTitle: noteId, blockId: "x" })),
});
const doc = (page: any): any => ({ version: 6, title: "t", pages: [page] });

function Host({ entry, source }: { entry: MediaIndexEntry; source: MaterialStepSource }) {
  const steps = useMaterialSteps(entry, null, source);
  return (
    <LocaleProvider>
      <output>{steps ? steps.notes.length : "loading"}</output>
      <MaterialStepsSection entry={entry} steps={steps} onOpenStep={source.onOpenStep} />
    </LocaleProvider>
  );
}
const sourceOf = (pages: Record<string, any>, extra: Partial<MaterialStepSource> = {}): MaterialStepSource => ({
  loadDoc: vi.fn(async (id: string) => (pages[id] ? doc(pages[id]) : null)),
  noteOf: (id) => (pages[id] ? { title: `Note ${id}`, modifiedAt: "1" } : undefined),
  onOpenStep: vi.fn(),
  ...extra,
});

beforeEach(() => syncLocale("ja"));
afterEach(cleanup);

describe("素材の詳細のステップの一覧", () => {
  it("条件と「どこから」を出し、押すとそのステップを開く", async () => {
    const source = sourceOf({ n1: mergedPage(URL) });
    await act(async () => void render(<Host entry={entryOf(["n1"])} source={source} />));
    const rows = screen.getAllByTestId("material-step");
    expect(rows).toHaveLength(5);
    expect(rows[3].textContent).toBe("「Ferment」と「Melt butter」からBrush and bakeTemperature 230 ℃Time 40 min");
    expect(rows[4].textContent).toContain("この画像");
    fireEvent.click(rows[1]);
    expect(source.onOpenStep).toHaveBeenCalledWith("n1", "ferment");
  });

  it("ゴミ箱のノートは読まず、ステップの外にある素材・読めないノートでは何も出さない", async () => {
    const outside = samplePage([], []);
    const source = sourceOf({ n1: outside, n2: outside }, {});
    vi.mocked(source.loadDoc).mockRejectedValueOnce(new Error("x"));
    await act(async () => void render(<Host entry={entryOf(["n1", "n2", "trashed"])} source={source} />));
    expect(source.loadDoc).toHaveBeenCalledTimes(2);
    expect(screen.queryByTestId("material-steps")).toBeNull();
    expect(screen.getByRole("status").textContent).toBe("0");
  });

  it("読むノートの数に上限を付け、残りの数を出す", async () => {
    const all = Array.from({ length: MAX_STEP_NOTES + 3 }, (_, i) => `n${i}`);
    const source = sourceOf(Object.fromEntries(all.map((id) => [id, samplePage([sampleStep("s", "S", {}, URL)], [])])));
    await act(async () => void render(<Host entry={entryOf(all)} source={source} />));
    expect(source.loadDoc).toHaveBeenCalledTimes(MAX_STEP_NOTES);
    expect(screen.getByText("ほか 3 件のノートでも使っています")).toBeTruthy();
  });

  it("別の素材に替えたとき、読み終わるまで前の一覧を出さない", async () => {
    const source = sourceOf({ n1: mergedPage(URL) });
    let view!: ReturnType<typeof render>;
    await act(async () => void (view = render(<Host entry={entryOf(["n1"])} source={source} />)));
    vi.mocked(source.loadDoc).mockReturnValueOnce(new Promise(() => {}));
    await act(async () => view.rerender(<Host entry={entryOf(["n1"], "f2")} source={source} />));
    expect(screen.getByRole("status").textContent).toBe("loading");
    expect(screen.queryByTestId("material-steps")).toBeNull();
  });

  it("長い一覧は途中を畳み、押すと全部出す", async () => {
    const steps = Array.from({ length: 8 }, (_, i) => sampleStep(`s${i}`, `S${i}`, {}, i === 7 ? URL : undefined));
    const source = sourceOf({ n1: samplePage(steps, steps.slice(1).map((s, i) => [s.id, `s${i}`])) });
    await act(async () => void render(<Host entry={entryOf(["n1"])} source={source} />));
    expect(screen.getAllByTestId("material-step")).toHaveLength(3);
    fireEvent.click(screen.getByText("ほか 5 ステップ"));
    expect(screen.getAllByTestId("material-step")).toHaveLength(8);
  });
});
