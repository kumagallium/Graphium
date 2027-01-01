// @vitest-environment jsdom
// 配置の CSS: scope を渡したら、その中のブロックだけに効く（複製したノートは id が同じ）
import { useEffect } from "react";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { AlignmentStyleLayer } from "./AlignmentStyleLayer";
import { BlockAlignmentProvider, useBlockAlignmentStore } from "./store";

afterEach(cleanup);
// jsdom には CSS.escape が無い
beforeAll(() => vi.stubGlobal("CSS", { escape: (v: string) => v }));

function Layer({ scope }: { scope?: string }) {
  const store = useBlockAlignmentStore();
  useEffect(() => store.restoreSnapshot({ b1: "center" }), []);
  return <AlignmentStyleLayer scope={scope} />;
}

const selectors = (scope?: string) => {
  const { container } = render(
    <BlockAlignmentProvider>
      <Layer scope={scope} />
    </BlockAlignmentProvider>,
  );
  return container.querySelector("style")!.textContent!.split("\n");
};

it("scope を渡すと、どの規則もその範囲から始まる", () => {
  const rules = selectors('[data-note-body="a"]');
  expect(rules.length).toBeGreaterThan(0);
  expect(rules.every((r) => r.startsWith('[data-note-body="a"] .bn-block-outer'))).toBe(true);
});

it("渡さなければ今までどおり", () => {
  expect(selectors().every((r) => r.startsWith(".bn-block-outer"))).toBe(true);
});
