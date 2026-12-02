// @vitest-environment jsdom
// 未接続のまま撮ったときの「つないで送る」帯。ログインの窓は帯のタップでだけ開く。

import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import { ReconnectNudgeBanner } from "./ReconnectNudgeBanner";
import { LocaleProvider } from "../../i18n";

afterEach(() => cleanup());

function renderBanner(connecting = false) {
  const onConnect = vi.fn();
  const onDismiss = vi.fn();
  render(
    <LocaleProvider>
      <ReconnectNudgeBanner
        count={2}
        connecting={connecting}
        onConnect={onConnect}
        onDismiss={onDismiss}
      />
    </LocaleProvider>,
  );
  return { onConnect, onDismiss };
}

describe("ReconnectNudgeBanner", () => {
  it("tells how many are waiting and connects only on tap", () => {
    const { onConnect, onDismiss } = renderBanner();
    expect(screen.getByRole("status").textContent).toContain("2 waiting to send");
    expect(onConnect).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Connect and send" }));
    expect(onConnect).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it("disables the button while connecting", () => {
    renderBanner(true);
    expect(screen.getByRole("button", { name: /Connecting/ })).toHaveProperty("disabled", true);
  });
});
