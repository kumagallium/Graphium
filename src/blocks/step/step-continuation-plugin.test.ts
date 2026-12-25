// @vitest-environment jsdom
// 「続きは『…』へ」の知らせ方。ステップごとに本文全体の装飾を作り直さない

import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Schema } from "prosemirror-model";
import { EditorState, type Transaction } from "prosemirror-state";
import type { EditorView } from "prosemirror-view";
import { createStepContinuationPlugin, setStepContinuations, stepContinuationKey } from "./step-continuation-plugin";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

it("同じ描画で来た分は 1 回にまとめ、変わった分だけを流す", () => {
  const schema = new Schema({ nodes: { doc: { content: "text*" }, text: {} } });
  let state = EditorState.create({ schema, plugins: [createStepContinuationPlugin()] });
  const dispatch = vi.fn((tr: Transaction) => (state = state.apply(tr)));
  const view = { get state() { return state; }, isDestroyed: false, dispatch } as unknown as EditorView;
  const shown = () => [...stepContinuationKey.getState(state)!.byStep].map(([id, rows]) => [id, rows.map((r) => r.title)]);
  const next = (title: string) => [{ noteId: "n", title }];

  setStepContinuations(view, "s1", next("古い題"));
  setStepContinuations(view, "s2", next("乾燥"));
  setStepContinuations(view, "s1", next("焼成"));
  setStepContinuations(view, "s3", []);
  vi.runAllTimers();
  expect(dispatch).toHaveBeenCalledTimes(1);
  expect(shown()).toEqual([["s1", ["焼成"]], ["s2", ["乾燥"]]]);

  setStepContinuations(view, "s1", next("焼成"));
  setStepContinuations(view, "s2", next("乾燥"));
  vi.runAllTimers();
  expect(dispatch).toHaveBeenCalledTimes(1);

  setStepContinuations(view, "s1", []);
  setStepContinuations(view, "s2", next("乾燥"));
  vi.runAllTimers();
  expect(dispatch).toHaveBeenCalledTimes(2);
  expect(shown()).toEqual([["s2", ["乾燥"]]]);
});
