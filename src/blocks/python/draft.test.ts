import { describe, expect, it, vi } from "vitest";
import { PYTHON_MAX_CODE_CHARS } from "../../features/python-block/python";
import {
  buildPythonAskDraft,
  clearPythonDraft,
  getPythonDraft,
  lastPythonCode,
  prunePythonDrafts,
  pythonFencesOf,
  resolvePythonDelivery,
  setPythonDraft,
  subscribePythonDraft,
} from "./draft";
import { pythonBlockFor, buildPythonNoteDocument } from "./keep";

describe("下書きの置き場", () => {
  it("置く・上書き・捨てる（エディタごと）", () => {
    const e1 = {};
    const e2 = {};
    expect(setPythonDraft(e1, "b1", "print(1)")).toBe(true);
    expect(getPythonDraft(e1, "b1")?.code).toBe("print(1)");
    expect(getPythonDraft(e2, "b1")).toBeUndefined();
    setPythonDraft(e1, "b1", "print(2)");
    expect(getPythonDraft(e1, "b1")?.code).toBe("print(2)");
    clearPythonDraft(e1, "b1");
    expect(getPythonDraft(e1, "b1")).toBeUndefined();
  });

  it("expected が違えば消さない（上書きされた下書きを守る）", () => {
    const e = {};
    setPythonDraft(e, "b1", "a");
    const old = getPythonDraft(e, "b1")!;
    setPythonDraft(e, "b1", "b");
    clearPythonDraft(e, "b1", old);
    expect(getPythonDraft(e, "b1")?.code).toBe("b");
  });

  it("文字列でない・空・エディタなしは置かない。大きすぎれば上限で切る", () => {
    const e = {};
    expect(setPythonDraft(e, "b1", 123)).toBe(false);
    expect(setPythonDraft(e, "b1", "  \n")).toBe(false);
    expect(setPythonDraft(null, "b1", "x")).toBe(false);
    expect(setPythonDraft(e, "", "x")).toBe(false);
    setPythonDraft(e, "b1", "x".repeat(PYTHON_MAX_CODE_CHARS + 10));
    expect(getPythonDraft(e, "b1")?.code.length).toBe(PYTHON_MAX_CODE_CHARS);
  });

  it("置く・捨てるで購読者に知らせ、ブロックの無くなった下書きは prune で捨てる", () => {
    const e = {};
    const fn = vi.fn();
    const off = subscribePythonDraft(fn);
    setPythonDraft(e, "a", "1");
    setPythonDraft(e, "b", "2");
    expect(fn).toHaveBeenCalledTimes(2);
    expect(prunePythonDrafts(e, (id) => id === "a")).toBe(1);
    expect(getPythonDraft(e, "b")).toBeUndefined();
    expect(getPythonDraft(e, "a")).toBeDefined();
    off();
  });
});

describe("回答から ```python を取り出す", () => {
  it("複数・言語名の揺れ（py / python / Python3）を出てくる順に", () => {
    const md = "a\n```python\nprint(1)\n```\nb\n```py\nprint(2)\n```\n\n~~~Python3\nprint(3)\n~~~\n";
    expect(pythonFencesOf(md)).toEqual(["print(1)", "print(2)", "print(3)"]);
    expect(lastPythonCode(md)).toBe("print(3)");
  });
  it("別の言語・pyodide のような語は拾わない", () => {
    expect(pythonFencesOf("```javascript\nx\n```\n```pyodide\ny\n```")).toEqual([]);
  });
  it("空・空白だけ・閉じていない囲みは拾わない", () => {
    expect(pythonFencesOf("```python\n```")).toEqual([]);
    expect(pythonFencesOf("```python\n  \n```")).toEqual([]);
    expect(pythonFencesOf("```python\nprint(1)\n")).toEqual([]);
    expect(lastPythonCode("文章だけ")).toBeNull();
  });
  it("大きすぎるコードは上限で切る", () => {
    const big = "x".repeat(PYTHON_MAX_CODE_CHARS + 50);
    expect(pythonFencesOf("```python\n" + big + "\n```")[0].length).toBe(PYTHON_MAX_CODE_CHARS);
  });
});

describe("届け先の判定", () => {
  const doc = [{ id: "b1", type: "python", props: { code: "" } }, { id: "p", type: "paragraph" }];
  const entry = { blockId: "b1", fileId: "f", chatId: null };
  it("待ち受けはその会話に結びつけて届ける。別の会話には届けない", () => {
    const r = resolvePythonDelivery({ entry, runChatId: "c1", readOnly: false, document: doc });
    expect(r).toEqual({ deliver: true, entry: { ...entry, chatId: "c1" } });
    const other = resolvePythonDelivery({ entry: r.entry!, runChatId: "c2", readOnly: false, document: doc });
    expect(other.deliver).toBe(false);
  });
  it("読み取り専用は届けない（入口は残す）。ブロックが消えた・別の種類なら入口を忘れる", () => {
    expect(resolvePythonDelivery({ entry, runChatId: "c", readOnly: true, document: doc })).toEqual({ deliver: false, entry });
    expect(resolvePythonDelivery({ entry: { ...entry, blockId: "p" }, runChatId: "c", readOnly: false, document: doc })).toEqual({ deliver: false, entry: null });
    expect(resolvePythonDelivery({ entry: { ...entry, blockId: "zz" }, runChatId: "c", readOnly: false, document: doc }).entry).toBeNull();
  });
});

describe("書き出しと入れるブロック", () => {
  it("今のコードがあれば ```python で添え、最後は頼みの欄で終わる", () => {
    const labels = { intro: "I", rules: "R", current: "C", request: "Q" };
    expect(buildPythonAskDraft(labels, "print(1)")).toBe("I\n\nR\n\nC\n```python\nprint(1)\n```\n\nQ");
    expect(buildPythonAskDraft(labels, " ")).toBe("I\n\nR\n\nQ");
  });
  it("入れるブロックはコードだけ。上限で切る。実行の印は持たない", () => {
    const b = pythonBlockFor("x".repeat(PYTHON_MAX_CODE_CHARS + 5), "id1");
    expect(b).toMatchObject({ id: "id1", type: "python" });
    expect(Object.keys(b.props)).toEqual(["code"]);
    expect(b.props.code.length).toBe(PYTHON_MAX_CODE_CHARS);
    expect(buildPythonNoteDocument("print(1)", "T").pages[0].blocks[0]).toMatchObject({ type: "python", props: { code: "print(1)" } });
  });
});
