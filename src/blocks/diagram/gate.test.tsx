// @vitest-environment jsdom
// 他人のノートの diagram ブロックは、「図を開く」を押すまで描かない（コードは見せる）

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { LocaleProvider } from "../../i18n";
import { SandboxEditor } from "../../base/editor";
import { AiAssistantProvider } from "../../features/ai-assistant/store";
import { LabelStoreProvider } from "../../features/context-label/store";
import { LinkStoreProvider } from "../../features/block-link/store";
import { __resetMermaidRenderForTest } from "../../lib/mermaid-render";
import { DiagramAutoLoadContext } from "./auto-load";
import { diagramBlock } from "./index";

const SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 50"></svg>';
const renderFn = vi.fn(async () => ({ svg: SVG }));

beforeEach(() => {
  renderFn.mockClear();
  __resetMermaidRenderForTest(async () => ({ initialize: () => {}, render: renderFn }));
});
afterEach(cleanup);

function mount(autoLoad: boolean) {
  return render(
    <LocaleProvider>
      <AiAssistantProvider>
        <LabelStoreProvider>
          <LinkStoreProvider>
            <DiagramAutoLoadContext.Provider value={autoLoad}>
              <SandboxEditor
                blocks={[diagramBlock]}
                editable={false}
                initialContent={[{ type: "diagram", props: { source: "flowchart TD\n  A --> B", kind: "mermaid" } }]}
              />
            </DiagramAutoLoadContext.Provider>
          </LinkStoreProvider>
        </LabelStoreProvider>
      </AiAssistantProvider>
    </LocaleProvider>,
  );
}

describe("diagram ブロックのゲート", () => {
  it("他人のノートでは描かず、コードを見せ、押すと描く", async () => {
    const { container, getByText } = mount(false);
    await waitFor(() => expect(getByText("Open the diagram")).toBeTruthy());
    expect(container.textContent).toContain("A --> B");
    expect(renderFn).not.toHaveBeenCalled();
    expect(container.querySelector('img[data-test="mermaid-image"]')).toBeNull();
    fireEvent.click(getByText("Open the diagram"));
    await waitFor(() => expect(container.querySelector('img[data-test="mermaid-image"]')).not.toBeNull());
  });

  it("自分のノート（既定）では最初から描く", async () => {
    const { container } = mount(true);
    await waitFor(() => expect(container.querySelector('img[data-test="mermaid-image"]')).not.toBeNull());
  });
});
