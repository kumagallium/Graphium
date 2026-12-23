// @vitest-environment jsdom
// 計算ブロックを入れた直後は、式の欄にカーソルがあり、そのまま打てる
import { afterEach, expect, it } from "vitest";
import { cleanup, render, waitFor } from "@testing-library/react";
import { LocaleProvider } from "../../i18n";
import { SandboxEditor } from "../../base/editor";
import { AiAssistantProvider } from "../../features/ai-assistant/store";
import { LabelStoreProvider } from "../../features/context-label/store";
import { LinkStoreProvider } from "../../features/block-link/store";
import { mathSlashItem } from "../math";
import { markOpenOnInsert } from "../open-editor-on-insert";
import { calcBlock, calcSlashItem } from "./index";

afterEach(cleanup);

it("入れた直後の印があれば、式の欄（CodeMirror）にフォーカスが移る", async () => {
  markOpenOnInsert("calc-inserted");
  const { container } = render(
    <LocaleProvider>
      <AiAssistantProvider>
        <LabelStoreProvider>
          <LinkStoreProvider>
            <SandboxEditor blocks={[calcBlock]} editable initialContent={[{ id: "calc-inserted", type: "calc", props: { source: "" } } as any]} />
          </LinkStoreProvider>
        </LabelStoreProvider>
      </AiAssistantProvider>
    </LocaleProvider>,
  );
  await waitFor(() => {
    const field = container.querySelector("[data-calc-source]");
    expect(field).not.toBeNull();
    expect(document.activeElement).toBe(field);
  });
});

it("「計算」で絞ると計算が出て、数式は出ない", () => {
  const hits = (item: { aliases: string[] }) => item.aliases.some((a) => a.includes("計算"));
  expect(hits(calcSlashItem)).toBe(true);
  expect(hits(mathSlashItem)).toBe(false);
});
