// @vitest-environment jsdom
// ナレッジの一覧は種類を切り替えても同じ部品のままなので、選択が別の種類へ持ち越されないことを確かめる。
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { LocaleProvider } from "../../i18n";
import type { GraphiumFile, WikiKind, WikiMetaSummary } from "../../lib/document-types";
import { WikiListView } from "./WikiListView";

afterEach(cleanup);

const file = (id: string): GraphiumFile => ({
  id,
  name: id,
  modifiedTime: "2026-01-01T00:00:00Z",
  createdTime: "2026-01-01T00:00:00Z",
});
const FILES = ["claim-1", "claim-2", "topic-1"].map(file);
const METAS = new Map<string, WikiMetaSummary>([
  ["claim-1", { title: "Claim one", kind: "claim" }],
  ["claim-2", { title: "Claim two", kind: "claim" }],
  ["topic-1", { title: "Topic one", kind: "topic" }],
]);

const view = (kind: WikiKind, files: GraphiumFile[], onDeleteWikis: (ids: string[]) => Promise<void>) => (
  <LocaleProvider>
    <WikiListView
      noteIndex={null}
      wikiKind={kind}
      wikiFiles={files}
      wikiMetas={METAS}
      onOpenWiki={() => {}}
      onBack={() => {}}
      onDeleteWikis={onDeleteWikis}
    />
  </LocaleProvider>
);

it("知見を選んだままトピックへ切り替えると、選択は残らない", async () => {
  const mounted = render(view("claim", FILES, async () => {}));
  fireEvent.click(screen.getByLabelText("Select all"));
  expect(screen.getByText("2 selected")).toBeTruthy();
  mounted.rerender(view("topic", FILES, async () => {}));
  await screen.findByText("Topic one");
  await waitFor(() => expect(screen.queryByText("2 selected")).toBeNull());
});

it("選んだあとに無くなった知見は、削除の対象に残らない", async () => {
  const onDeleteWikis = vi.fn(async () => {});
  const mounted = render(view("claim", FILES, onDeleteWikis));
  fireEvent.click(screen.getByLabelText("Select all"));
  mounted.rerender(view("claim", FILES.filter((f) => f.id !== "claim-2"), onDeleteWikis));
  await waitFor(() => expect(screen.queryByText("Claim two")).toBeNull());
  fireEvent.click(screen.getByLabelText("Move 1 to trash"));
  await waitFor(() => expect(onDeleteWikis).toHaveBeenCalledWith(["claim-1"]));
});
