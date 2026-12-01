// @vitest-environment jsdom
// 録音中の左ナビの表示: 止めるボタンと、始まった直後だけの知らせ
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { LocaleProvider, syncLocale, t } from "../../i18n";
import { formatElapsedShort } from "./format-elapsed";
import { MeetingRecorderInline, MeetingRecorderRail, MeetingRecorderSidebar } from "./MeetingRecorderSidebar";

const rec = vi.hoisted(() => ({ value: {} as Record<string, unknown> }));
vi.mock("./use-meeting-recorder", () => ({ useMeetingRecorder: () => rec.value }));

afterEach(cleanup);
syncLocale("ja");
const base = { elapsedMs: 754_000, level: { system: 0.1, mic: 0.1 } };
const show = (ui: React.ReactElement) => render(<LocaleProvider>{ui}</LocaleProvider>);
const state = (over: Record<string, unknown>) => ({
  ...base, phase: "recording", liveJobId: null, transcribes: {}, error: null, stop: vi.fn(), ...over,
});

describe("formatElapsedShort", () => {
  it("1 時間までは分:秒、過ぎたら時を付ける", () => {
    expect(formatElapsedShort(3_000)).toBe("00:03");
    expect(formatElapsedShort(754_000)).toBe("12:34");
    expect(formatElapsedShort(3_725_000)).toBe("1:02:05");
    expect(formatElapsedShort(36_925_000)).toBe("10:15:25");
  });
});

describe("MeetingRecorderInline / Rail", () => {
  it.each([MeetingRecorderInline, MeetingRecorderRail])("止めるを押せて、停止中は押せない", (View) => {
    const onStop = vi.fn();
    const r = show(<View {...base} onStop={onStop} />);
    fireEvent.click(screen.getByRole("button", { name: t("meeting.stop") }));
    expect(onStop).toHaveBeenCalledTimes(1);
    r.unmount();
    show(<View {...base} stopping onStop={onStop} />);
    expect(screen.getByRole("button", { name: t("meeting.stop") }).hasAttribute("disabled")).toBe(true);
  });

  it("片方の音が録れていないときは、レベルの代わりに注意の印", () => {
    show(<MeetingRecorderInline {...base} warning="x" onStop={() => {}} />);
    expect(screen.getByRole("img", { name: t("meeting.trackWarning", { message: "x" }) })).toBeTruthy();
    expect(screen.queryAllByRole("meter")).toHaveLength(0);
  });
});

describe("保存の注意", () => {
  it.each([["low", "meeting.storageLow"], ["failing", "meeting.storageFailing"]] as const)("%s は音の注意より先に出す", (storage, key) => {
    show(<MeetingRecorderInline {...base} warning="x" storage={storage} onStop={() => {}} />);
    expect(screen.getByRole("img", { name: t(key) })).toBeTruthy();
    expect(screen.queryByRole("img", { name: t("meeting.trackWarning", { message: "x" }) })).toBeNull();
  });
});

describe("MeetingRecorderSidebar", () => {
  it("録音していなければ何も描かない", () => {
    rec.value = state({ phase: "idle" });
    const { container } = show(<MeetingRecorderSidebar variant="inline" />);
    expect(container.querySelector("button")).toBeNull();
  });

  it("知らせは始まった直後だけ。停止の処理中は出さない", () => {
    rec.value = state({ elapsedMs: 2_000 });
    const r = show(<MeetingRecorderSidebar variant="inline" />);
    expect(screen.queryByText(t("meeting.startedHint"))).not.toBeNull();
    r.unmount();
    rec.value = state({ elapsedMs: 6_000 });
    const r2 = show(<MeetingRecorderSidebar variant="inline" />);
    expect(screen.queryByText(t("meeting.startedHint"))).toBeNull();
    r2.unmount();
    rec.value = state({ elapsedMs: 2_000, phase: "stopping" });
    show(<MeetingRecorderSidebar variant="rail" />);
    expect(screen.queryByText(t("meeting.startedHint"))).toBeNull();
  });

  it("止めるはストアの stop を呼ぶ", () => {
    rec.value = state({});
    show(<MeetingRecorderSidebar variant="rail" />);
    fireEvent.click(screen.getByRole("button", { name: t("meeting.stop") }));
    expect(rec.value.stop).toHaveBeenCalledTimes(1);
  });
});
