// @vitest-environment jsdom
// ノートに保存されたリンクの種類が表に無い値でも、リンクの行が描けることの確認。

import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { LocaleProvider } from "../../i18n";
import { LinkRow as ProvLinkRow } from "../context-label/prov-indicator";
import { LinkRow as BadgeLinkRow } from "./badge";
import type { BlockLink } from "./link-types";

afterEach(cleanup);

const link = (type: string) =>
  ({
    id: "l1",
    sourceBlockId: "a",
    targetBlockId: "b",
    type,
    layer: "prov",
    createdBy: "human",
  }) as unknown as BlockLink;

describe.each(["future_type", "constructor"])("リンクの種類が %s", (type) => {
  it("バッジの詳細の行が描ける", () => {
    render(
      <LocaleProvider>
        <BadgeLinkRow link={link(type)} label="行き先" onClick={() => {}} onRemove={() => {}} />
      </LocaleProvider>,
    );
    expect(screen.getByText("行き先")).toBeTruthy();
  });

  it("余白の印の詳細の行が描ける", () => {
    render(
      <LocaleProvider>
        <ProvLinkRow link={link(type)} direction="outgoing" label="行き先" onClick={() => {}} onRemove={() => {}} />
      </LocaleProvider>,
    );
    expect(screen.getByText("行き先")).toBeTruthy();
  });
});
