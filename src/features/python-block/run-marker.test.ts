// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { markPythonRunning, takePythonCrash } from "./run-marker";

beforeEach(() => localStorage.clear());

describe("実行中の印", () => {
  it("終わった実行は知らせない", () => {
    markPythonRunning("a")();
    expect(takePythonCrash("a")).toBe(false);
  });
  it("消されずに残った印は、そのブロックで 1 回だけ知らせる", () => {
    markPythonRunning("a");
    expect(takePythonCrash("b")).toBe(false);
    expect(takePythonCrash("a")).toBe(true);
    expect(takePythonCrash("a")).toBe(false);
  });
  it("同時に動いていた 2 つは、両方に知らせる", () => {
    markPythonRunning("a");
    markPythonRunning("b");
    expect(takePythonCrash("a")).toBe(true);
    expect(takePythonCrash("b")).toBe(true);
  });
  it("7 日より前の印は知らせずに捨てる。壊れた値でも落ちない", () => {
    vi.useFakeTimers();
    markPythonRunning("a");
    vi.advanceTimersByTime(8 * 24 * 60 * 60 * 1000);
    expect(takePythonCrash("a")).toBe(false);
    vi.useRealTimers();
    localStorage.setItem("graphium:python-running", "a");
    expect(takePythonCrash("a")).toBe(false);
  });
  it("別のブロックの印は消さない", () => {
    const endA = markPythonRunning("a");
    markPythonRunning("b");
    endA();
    expect(takePythonCrash("b")).toBe(true);
  });
});
