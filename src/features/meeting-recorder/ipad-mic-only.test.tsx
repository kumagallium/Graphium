// @vitest-environment jsdom
// iPad: 録れるのはマイクだけ。「相手の声も録る」を出さず、マイクを断られたら始めずに案内する

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";

vi.mock("./capture-system", () => ({ canCaptureSystem: () => false }));
vi.mock("./api", () => {
  const on = vi.fn(async () => () => {});
  return {
    getPermission: vi.fn(),
    startRecording: vi.fn(),
    onLevel: on, onError: on, onStopped: on,
    onTranscribeSegment: on, onTranscribeProgress: on, onTranscribeDone: on, onTranscribeError: on, onTranscribeCancelled: on,
  };
});
vi.mock("./model-auto-download", () => ({
  ensureTranscribeModel: vi.fn(async () => true),
  getModelDownloadState: vi.fn(() => ({ status: "idle", received: 0, total: 0, expectedBytes: 0 })),
}));

import { LocaleProvider, t } from "../../i18n";
import * as api from "./api";
import * as store from "./store";
import { MeetingStartDialog } from "./MeetingStartDialog";

beforeEach(() => {
  vi.clearAllMocks();
  store.__resetForTest();
  vi.mocked(api.startRecording).mockResolvedValue({ id: "r1", fileId: "f1", startedAt: "2026-12-21T00:00:00Z" });
});
afterEach(cleanup);

describe("iPad の録音", () => {
  it("相手の声を録らない指定で始める", async () => {
    vi.mocked(api.getPermission).mockResolvedValue({ screen: "granted", mic: "granted" });
    await store.start();
    expect(vi.mocked(api.startRecording).mock.calls[0][0].captureSystem).toBe(false);
    expect(store.getState().phase).toBe("recording");
  });

  it("マイクが断られていたら始めない", async () => {
    vi.mocked(api.getPermission).mockResolvedValue({ screen: "granted", mic: "denied" });
    await store.start();
    expect(api.startRecording).not.toHaveBeenCalled();
    expect(store.getState().error?.kind).toBe("micDenied");
  });

  it("ダイアログは切り替えを出さず、断られたときは設定アプリへ案内する", () => {
    render(
      <LocaleProvider>
        <MeetingStartDialog open micOnly permission={{ screen: "granted", mic: "denied" }} onStart={() => {}} onCancel={() => {}} onOpenSettings={() => {}} />
      </LocaleProvider>,
    );
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(document.body.textContent).toContain(t("meeting.micOnlyHint"));
    expect(document.body.textContent).toContain(t("meeting.micDeniedIpad"));
    expect(screen.getByText(t("meeting.openSettings"))).toBeTruthy();
  });
});
