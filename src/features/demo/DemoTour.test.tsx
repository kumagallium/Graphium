// @vitest-environment jsdom
// 見本の順路 — リンクで行き先を指定して開いたときに、その行き先を奪わないことを確かめる。
import { StrictMode } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LocaleProvider } from "../../i18n";
import { resetDemoModeCacheForTest } from "../../lib/demo/demo-mode";
import { ensureDemoLoaded, resetDemo } from "../../lib/demo/load";
import { DemoTour, tourStorageKey } from "./DemoTour";

const provider = {
  listFiles: async () => [{ id: "n1" }, { id: "n2" }, { id: "n3" }],
  listWikiFiles: async () => [{ id: "w1" }],
};
vi.mock("../../lib/storage/registry", () => ({ getActiveProvider: () => provider }));

const STEPS = [
  { title: "Step one", body: "first", hash: "#note/n1" },
  { title: "Step two", body: "second", hash: "#knowledge/topic/w1" },
];
const KEY = tourStorageKey("thermo-ja");
const saved = () => sessionStorage.getItem(KEY);

/** 束の読み込みを「完了」にする。tour を省くと順路の無い見本 */
async function load(tour: { steps: typeof STEPS } | null = { steps: STEPS }) {
  const bundle = {
    format: "graphium-demo-bundle",
    version: 1,
    id: "thermo-ja",
    notes: [],
    wiki: [],
    ...(tour ? { tour } : {}),
  };
  await ensureDemoLoaded(provider as any, {
    base: "/",
    fetchFn: (async () => new Response(JSON.stringify(bundle))) as typeof fetch,
  });
}

async function open(hash: string, cameWithTarget: boolean) {
  history.replaceState(null, "", `/?demo=thermo-ja${hash}`);
  resetDemoModeCacheForTest();
  await load();
  const view = render(
    <StrictMode>
      <LocaleProvider>
        <DemoTour cameWithTarget={cameWithTarget} />
      </LocaleProvider>
    </StrictMode>,
  );
  // 行き先の確認（非同期）が終わるのを待つ
  await act(() => new Promise((r) => setTimeout(r, 20)));
  return view;
}

beforeEach(() => sessionStorage.clear());
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("DemoTour", () => {
  it.each(["#compare/n2/n3", "#note/n2"])("新しいタブで %s を開いても行き先は変わらない", async (hash) => {
    await open(hash, true);
    expect(location.hash).toBe(hash);
    expect(saved()).toBeNull();
  });

  it("行き先なしで開くと 1 歩目へ行き、記録が残る", async () => {
    await open("#knowledge/topic", false);
    expect(location.hash).toBe("#note/n1");
    expect(saved()).toBe(JSON.stringify({ index: 0 }));
  });

  it("存在しない id のリンクは 1 歩目へ連れて行く", async () => {
    await open("#note/gone", true);
    await waitFor(() => expect(location.hash).toBe("#note/n1"));
  });

  it("歩と一致する行き先は、その歩の札を保存せずに出す", async () => {
    await open("#knowledge/topic/w1?peek=n2", true);
    expect(screen.getByText("Step two")).toBeTruthy();
    expect(location.hash).toBe("#knowledge/topic/w1?peek=n2");
    expect(saved()).toBeNull();
  });

  it("どの歩でもない行き先では未開始の札を出し、ボタンで 1 歩目へ行く", async () => {
    await open("#compare/n2/n3", true);
    expect(screen.queryByText("Step one")).toBeNull();
    expect(screen.queryByText(/1 (of|\/) 2/)).toBeNull();
    fireEvent.click(screen.getByText("Back to step 1"));
    expect(location.hash).toBe("#note/n1");
    expect(screen.getByText("Step one")).toBeTruthy();
  });

  it("× で閉じたことが保存される", async () => {
    await open("#compare/n2/n3", true);
    fireEvent.click(screen.getByLabelText("Close the walkthrough"));
    expect(JSON.parse(saved()!)).toEqual({ index: 0, closed: true });
    expect(document.querySelector("[data-demo-tour]")).toBeNull();
  });

  it("同じタブで開き直すと、札の歩の画面へ戻る", async () => {
    sessionStorage.setItem(KEY, JSON.stringify({ index: 1 }));
    await open("#knowledge/topic", false);
    expect(location.hash).toBe("#knowledge/topic/w1");
    expect(screen.getByText("Step two")).toBeTruthy();
  });

  it("札を閉じたあとに開き直しても、連れて行かない", async () => {
    sessionStorage.setItem(KEY, JSON.stringify({ index: 1, closed: true }));
    await open("#knowledge/topic", false);
    expect(location.hash).toBe("#knowledge/topic");
  });

  it("開き直したあとに自分で移動したら、引き戻さない", async () => {
    sessionStorage.setItem(KEY, JSON.stringify({ index: 0 }));
    await open("#knowledge/topic", false);
    expect(location.hash).toBe("#note/n1");
    await act(async () => {
      location.hash = "#note/n3";
      await new Promise((r) => setTimeout(r, 20));
    });
    expect(location.hash).toBe("#note/n3");
  });

  it("行き先の指定があれば移動せず、記録の歩を出す", async () => {
    sessionStorage.setItem(KEY, JSON.stringify({ index: 1 }));
    await open("#compare/n2/n3", true);
    expect(location.hash).toBe("#compare/n2/n3");
    expect(screen.getByText("Step two")).toBeTruthy();
  });
});

describe("resetDemo", () => {
  async function reset(tour: { steps: typeof STEPS } | null) {
    history.replaceState(null, "", "/?demo=thermo-ja#compare/n2/n3");
    resetDemoModeCacheForTest();
    await load(tour);
    vi.stubGlobal("indexedDB", {
      deleteDatabase: () => {
        const req: { onsuccess?: () => void } = {};
        queueMicrotask(() => req.onsuccess?.());
        return req;
      },
    });
    const reload = vi.fn();
    const replace = vi.spyOn(history, "replaceState");
    vi.stubGlobal("location", { pathname: "/", search: "?demo=thermo-ja", hash: "#compare/n2/n3", reload });
    await resetDemo("graphium-demo-thermo-ja");
    expect(reload).toHaveBeenCalled();
    return replace;
  }

  it("順路のある見本は hash を外してから読み直す", async () => {
    expect(await reset({ steps: STEPS })).toHaveBeenCalledWith(null, "", "/?demo=thermo-ja");
  });

  it("順路の無い見本は hash を残す", async () => {
    expect(await reset(null)).not.toHaveBeenCalled();
  });
});
