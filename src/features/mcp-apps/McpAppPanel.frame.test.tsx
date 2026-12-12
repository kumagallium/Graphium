// @vitest-environment jsdom
// McpAppPanel が実際に描く iframe の sandbox・allow 属性（守りの不変条件）。
// 自作の HTML（カスタムブロック）・表を渡す枠でも同じ属性になること

import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, waitFor } from "@testing-library/react";
import { LocaleProvider } from "../../i18n";
import { McpAppPanel } from "./McpAppPanel";

const panel: any = { server: "", tool: "t", resourceUri: "", input: {}, result: {} };

afterEach(() => cleanup());

async function frameOf(htmlSource: any) {
  const r = render(<LocaleProvider><McpAppPanel panel={panel} htmlSource={htmlSource} /></LocaleProvider>);
  await waitFor(() => expect(r.container.querySelector("iframe")).toBeTruthy());
  return r.container.querySelector("iframe")!;
}

function check(iframe: HTMLIFrameElement) {
  const sandbox = iframe.getAttribute("sandbox") ?? "";
  expect(sandbox.split(/\s+/).sort()).toEqual(["allow-forms", "allow-scripts"]);
  expect(sandbox).not.toContain("allow-same-origin");
  expect(sandbox).not.toContain("allow-top-navigation");
  expect(sandbox).not.toContain("allow-popups");
  expect(iframe.getAttribute("allow")).toBe("clipboard-write");
  expect(iframe.getAttribute("allow")).not.toContain("clipboard-read");
  expect(iframe.getAttribute("referrerpolicy")).toBe("no-referrer");
}

describe("McpAppPanel の枠の属性", () => {
  it("自作の HTML（カスタムブロック）", async () => {
    check(await frameOf({ html: "<p>x</p>" }));
  });
  it("表を渡す枠", async () => {
    check(await frameOf({ html: "<p>x</p>", tables: [{ name: "t", columns: [], rows: [] }], blockLinks: true }));
  });
});
