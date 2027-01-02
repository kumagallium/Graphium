import { describe, it, expect } from "vitest";
import { initialAutoStopState, nextAutoStopState, NO_SPEECH_MS, SILENCE_MS, SPEECH_LEVEL, stepAutoStop, type AutoStopDecision } from "./auto-stop";

function run(samples: { level: number; atMs: number }[]): AutoStopDecision[] {
  let state = initialAutoStopState;
  return samples.map((s) => {
    const r = stepAutoStop(state, s);
    state = r.state;
    return r.decision;
  });
}

describe("stepAutoStop", () => {
  it("話している間は continue", () => {
    expect(run([{ level: 0.1, atMs: 0 }, { level: 0.1, atMs: 100 }])).toEqual(["continue", "continue"]);
  });
  it("話したあと SILENCE_MS 静かなら stop-after-speech", () => {
    const d = run([
      { level: SPEECH_LEVEL, atMs: 0 },
      { level: 0, atMs: SILENCE_MS - 1 },
      { level: 0, atMs: SILENCE_MS },
    ]);
    expect(d).toEqual(["continue", "continue", "stop-after-speech"]);
  });
  it("途中で話し直せば静けさの計測は戻る", () => {
    const d = run([
      { level: 0.1, atMs: 0 },
      { level: 0, atMs: 1400 },
      { level: 0.1, atMs: 1500 },
      { level: 0, atMs: 2900 },
    ]);
    expect(d.every((x) => x === "continue")).toBe(true);
  });
  it("最初からずっと静かなら NO_SPEECH_MS で stop-no-speech", () => {
    const d = run([
      { level: 0, atMs: 100 },
      { level: 0, atMs: 100 + NO_SPEECH_MS - 1 },
      { level: 0, atMs: 100 + NO_SPEECH_MS },
    ]);
    expect(d).toEqual(["continue", "continue", "stop-no-speech"]);
  });
  it("話し始める前の静けさでは stop-after-speech にならない", () => {
    expect(run([{ level: 0, atMs: 0 }, { level: 0, atMs: SILENCE_MS + 10 }])).toEqual(["continue", "continue"]);
  });

  // 100 ms ごとの音量。声は音節の間で下がるので、山と谷を交互にする
  const talk = (from: number, ms: number, loud: number, quiet: number) =>
    Array.from({ length: ms / 100 }, (_, i) => ({ level: i % 4 === 3 ? quiet : loud, atMs: from + i * 100 }));
  const hush = (from: number, ms: number, level: number) =>
    Array.from({ length: ms / 100 }, (_, i) => ({ level, atMs: from + i * 100 }));

  it("離れて話した小さい声（0.02 に届かない）でも、話し終わりで止める", () => {
    const d = run([...hush(0, 1000, 0.001), ...talk(1000, 3000, 0.009, 0.002), ...hush(4000, 2000, 0.001)]);
    expect(d).toContain("stop-after-speech");
    expect(d).not.toContain("stop-no-speech");
    expect(d.indexOf("stop-after-speech")).toBeGreaterThanOrEqual(40);
  });
  it("始めた瞬間から小さい声で話しても拾う", () => {
    const d = run([...talk(0, 3000, 0.01, 0.0015), ...hush(3000, 2000, 0.001)]);
    expect(d).toContain("stop-after-speech");
  });
  it("静かな部屋の一瞬の物音では、話したことにしない", () => {
    const d = run([...hush(0, 2000, 0.001), { level: 0.012, atMs: 2000 }, ...hush(2100, 6500, 0.001)]);
    expect(d).not.toContain("stop-after-speech");
    expect(d).toContain("stop-no-speech");
  });
  it("一定の大きさで鳴り続ける装置の音は、声と見なさない", () => {
    const d = run(hush(0, 9000, 0.01));
    expect(d).not.toContain("stop-after-speech");
    expect(d).toContain("stop-no-speech");
  });
  it("マイクを開いた直後の 0 を、部屋の静けさとして覚えない", () => {
    const d = run([...hush(0, 300, 0), ...hush(300, 9000, 0.01)]);
    expect(d).not.toContain("stop-after-speech");
    expect(d).toContain("stop-no-speech");
  });
  it("大きな声で話したあとの小さな物音では、録音が延びない", () => {
    const d = run([...talk(0, 2000, 0.15, 0.03), ...talk(2000, 2000, 0.012, 0.002)]);
    expect(d).toContain("stop-after-speech");
  });
  it("次を聞くときは、まわりの音の見積もりだけ引き継ぐ", () => {
    const { state } = stepAutoStop(initialAutoStopState, { level: 0.003, atMs: 0 });
    expect(nextAutoStopState(state)).toEqual({ ...initialAutoStopState, floor: 0.003 });
  });
});
