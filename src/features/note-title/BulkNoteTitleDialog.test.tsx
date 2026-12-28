// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { LocaleProvider } from "../../i18n";
import { BulkNoteTitleDialog } from "./BulkNoteTitleDialog";

afterEach(cleanup);

const notes = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `n${i}`, name: `Voice note ${i}` }));

it("案を直し、チェックした分だけを付ける", async () => {
  const onApply = vi.fn(async () => {});
  render(
    <LocaleProvider>
      <BulkNoteTitleDialog
        notes={notes(3)}
        propose={async (id) => (id === "n2" ? { skipped: "No text" } : { name: `Title ${id}` })}
        onApply={onApply}
        onClose={() => {}}
      />
    </LocaleProvider>,
  );
  fireEvent.change(await screen.findByDisplayValue("Title n0"), { target: { value: "Edited" } });
  await screen.findByText("No text");
  fireEvent.click(screen.getByLabelText("Voice note 1"));
  fireEvent.click(screen.getByText("Rename 1"));
  await waitFor(() => expect(onApply).toHaveBeenCalledWith([{ id: "n0", newName: "Edited" }]));
});

it("失敗が 3 件続いたら、残りを AI に送らない", async () => {
  const propose = vi.fn(async () => ({ error: "Offline" }));
  render(
    <LocaleProvider>
      <BulkNoteTitleDialog notes={notes(5)} propose={propose} onApply={async () => {}} onClose={() => {}} />
    </LocaleProvider>,
  );
  expect(await screen.findAllByText("Stopped after repeated errors")).toHaveLength(2);
  expect(propose).toHaveBeenCalledTimes(3);
});

it("閉じると、走っている依頼を中断する", async () => {
  let signal: AbortSignal | undefined;
  const { unmount } = render(
    <LocaleProvider>
      <BulkNoteTitleDialog
        notes={notes(2)}
        propose={(_id, s) => ((signal = s), new Promise(() => {}))}
        onApply={async () => {}}
        onClose={() => {}}
      />
    </LocaleProvider>,
  );
  await waitFor(() => expect(signal).toBeDefined());
  unmount();
  expect(signal!.aborted).toBe(true);
});
