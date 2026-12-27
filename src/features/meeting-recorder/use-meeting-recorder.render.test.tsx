// @vitest-environment jsdom
import { act, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { __resetForTest, getState, setCaptureSystem } from "./store";
import { useMeetingPhase, useMeetingRecorder } from "./use-meeting-recorder";

afterEach(() => __resetForTest());

it("段階が変わらない通知（録音中の音量・経過時間など）では描き直さない", () => {
  let phaseRenders = 0;
  let allRenders = 0;
  function Phase() {
    phaseRenders++;
    return <span>{useMeetingPhase()}</span>;
  }
  function All() {
    allRenders++;
    useMeetingRecorder();
    return null;
  }
  render(
    <>
      <Phase />
      <All />
    </>,
  );
  const before = { phaseRenders, allRenders };
  act(() => setCaptureSystem(!getState().captureSystem));
  act(() => setCaptureSystem(!getState().captureSystem));

  // 通知そのものは届いている（全体を読む側は描き直す）
  expect(allRenders).toBe(before.allRenders + 2);
  expect(phaseRenders).toBe(before.phaseRenders);
  expect(screen.getByText("idle")).toBeTruthy();
});
