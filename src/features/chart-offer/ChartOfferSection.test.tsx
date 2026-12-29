import "fake-indexeddb/auto";
// @vitest-environment jsdom
// 届いたチャートの案を捨てる言葉は「見送る」
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

vi.mock("../../blocks/chart/preview", () => ({ ChartPreview: () => null }));

import { LocaleProvider, t } from "../../i18n";
import { ChartOfferSection } from "./ChartOfferSection";

afterEach(cleanup);

describe("ChartOfferSection", () => {
  it("捨てるボタンは「見送る」で、チャットの「やめる」は出さない", async () => {
    render(
      <LocaleProvider>
        <ChartOfferSection
          offers={[{ version: 1, id: "o1", noteId: "n1", noteTitle: "Bake", tableBlockId: "t1", config: "{}", client: "Claude", offeredAt: "2026-12-01T00:00:00.000Z" }]}
          onSettled={() => {}}
          expireDays={14}
        />
      </LocaleProvider>,
    );
    expect(screen.getByRole("button", { name: t("chartOffer.dismiss") })).toBeTruthy();
    expect(screen.queryByRole("button", { name: t("editProposal.decline") })).toBeNull();
    // 見送ったあとの表示も、押したボタンと同じ言葉にする
    fireEvent.click(screen.getByRole("button", { name: t("chartOffer.dismiss") }));
    expect(await screen.findByText(t("chartOffer.dismissed"))).toBeTruthy();
    expect(screen.queryByText(t("editProposal.statusDeclined"))).toBeNull();
  });
});
