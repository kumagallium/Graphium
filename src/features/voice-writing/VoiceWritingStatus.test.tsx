// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LocaleProvider, t } from "../../i18n";
import { resetVoiceWritingState, setVoiceWritingState } from "./store";

const stop = vi.hoisted(() => vi.fn());
vi.mock("./controller", () => ({ stopVoiceWriting: stop }));
import { VoiceWritingStatus } from "./VoiceWritingStatus";

afterEach(() => {
  cleanup();
  resetVoiceWritingState();
  vi.useRealTimers();
});

describe("声で書いている間の案内", () => {
  it("操作の案内は、時間がたっても終えるまで消えない", () => {
    vi.useFakeTimers();
    render(<LocaleProvider><VoiceWritingStatus /></LocaleProvider>);
    expect(screen.queryByText(t("voiceWriting.startHint"))).toBeNull();
    act(() => setVoiceWritingState({ phase: "listening", startedAt: Date.now() }));
    act(() => void vi.advanceTimersByTime(10 * 60_000));
    expect(screen.getByText(t("voiceWriting.startHint"))).toBeTruthy();
    screen.getByText(t("voiceWriting.sidebarStop")).click();
    expect(stop).toHaveBeenCalledTimes(1);
    act(() => setVoiceWritingState({ phase: "idle", startedAt: null }));
    expect(screen.queryByText(t("voiceWriting.startHint"))).toBeNull();
  });

  it("声が届いていないことを知らせる", () => {
    render(<LocaleProvider><VoiceWritingStatus /></LocaleProvider>);
    act(() => setVoiceWritingState({ phase: "listening", startedAt: 1, unheard: true }));
    expect(screen.getByRole("status").textContent).toBe(t("voiceWriting.unheard"));
  });
});
