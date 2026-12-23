// @vitest-environment jsdom
// 「パソコンへ送る」の行。iPad・iPhone のアプリだけに出て、受信フォルダと同じ場所は保存しない。

import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { LocaleProvider } from "../../i18n";

const env = vi.hoisted(() => ({ ipad: true, pick: vi.fn<() => Promise<string | null>>() }));
vi.mock("../../lib/storage/shared/picker", () => ({
  isIpadBuild: () => env.ipad,
  pickInboxRoot: () => env.pick(),
}));

import { OutboxRootRow } from "./OutboxRootRow";

beforeEach(() => {
  env.ipad = true;
  env.pick.mockReset();
  localStorage.clear();
});
afterEach(cleanup);

const renderRow = () =>
  render(
    <LocaleProvider>
      <OutboxRootRow />
    </LocaleProvider>,
  );

it("iPad・iPhone のアプリでなければ出さない", () => {
  env.ipad = false;
  expect(renderRow().container.innerHTML).toBe("");
});

it("選んだフォルダを保存し、やめると消える", async () => {
  env.pick.mockResolvedValue("/cloud/Graphium");
  renderRow();
  fireEvent.click(screen.getByRole("button", { name: "Choose folder" }));
  await waitFor(() => expect(localStorage.getItem("graphium-outbox-root")).toBe("/cloud/Graphium"));
  expect(screen.getByRole("button", { name: "Change" })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Stop sending" }));
  await waitFor(() => expect(screen.getByRole("button", { name: "Choose folder" })).toBeTruthy());
  expect(localStorage.getItem("graphium-outbox-root")).toBeNull();
});

it("この端末の受信フォルダと同じ場所は保存しない", async () => {
  localStorage.setItem("graphium-inbox-root", "/cloud/Graphium");
  env.pick.mockResolvedValue("/cloud/Graphium/");
  renderRow();
  fireEvent.click(screen.getByRole("button", { name: "Choose folder" }));
  expect(await screen.findByText(/this device's receiving folder/)).toBeTruthy();
  expect(localStorage.getItem("graphium-outbox-root")).toBeNull();
});
