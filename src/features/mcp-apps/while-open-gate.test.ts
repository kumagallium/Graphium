import { describe, expect, it } from "vitest";
import type { ApprovalReason } from "../../lib/mcp-tool-guard";
import { createWhileOpenGate, type WhileOpenAnswer } from "./while-open-gate";
import { whileOpenKey } from "./call-approval";

/** 手で解ける問い合わせ（ダイアログの代わり） */
function manualAsk() {
  const pending: ((a: WhileOpenAnswer) => void)[] = [];
  let asked = 0;
  return {
    ask: () => {
      asked++;
      return new Promise<WhileOpenAnswer>((res) => pending.push(res));
    },
    answer: (a: WhileOpenAnswer) => pending.shift()!(a),
    count: () => asked,
  };
}
const writes = (): ApprovalReason[] => ["writes"];
const flush = () => new Promise((r) => setTimeout(r, 0));
const k = (a: unknown) => whileOpenKey("grid", "poll", a);

describe("createWhileOpenGate", () => {
  it("A の「開いている間は聞かない」で、待っていた同じ形の B は聞かずに通り、形の違う C は聞く", async () => {
    const gate = createWhileOpenGate();
    const q = manualAsk();
    const A = gate.run(k({ version: -1 }), writes, q.ask, () => false);
    const B = gate.run(k({ version: 5 }), writes, q.ask, () => false);
    const C = gate.run(k({ version: 5, other: "x" }), writes, q.ask, () => false);
    await flush();
    expect(q.count()).toBe(2); // A と C（B は A を待つ）
    q.answer({ approved: true, whileOpen: true });
    expect(await A).toBe(true);
    expect(await B).toBe(true);
    expect(q.count()).toBe(2);
    q.answer({ approved: true, whileOpen: false });
    expect(await C).toBe(true);
    // C は覚えていない
    const C2 = gate.run(k({ version: 5, other: "x" }), writes, q.ask, () => false);
    await flush();
    expect(q.count()).toBe(3);
    q.answer({ approved: false, whileOpen: false });
    expect(await C2).toBe(false);
  });
  it("A が断られたら B は自分で聞く（断りを流用しない・許しも流用しない）", async () => {
    const gate = createWhileOpenGate();
    const q = manualAsk();
    const A = gate.run(k({ version: 1 }), writes, q.ask, () => false);
    const B = gate.run(k({ version: 1 }), writes, q.ask, () => false);
    await flush();
    q.answer({ approved: false, whileOpen: true });
    expect(await A).toBe(false);
    await flush();
    expect(q.count()).toBe(2);
    q.answer({ approved: true, whileOpen: false });
    expect(await B).toBe(true);
  });
  it("待っている間に理由が空になれば（今後確認しない）聞かずに通す。url が混ざれば覚えずに聞く", async () => {
    const gate = createWhileOpenGate();
    const q = manualAsk();
    let reasons: ApprovalReason[] = writes();
    const A = gate.run(k({ version: 1 }), writes, q.ask, () => false);
    const B = gate.run(k({ version: 1 }), () => reasons, q.ask, () => false);
    await flush();
    reasons = [];
    q.answer({ approved: false, whileOpen: false });
    await A;
    expect(await B).toBe(true);
    expect(q.count()).toBe(1);
    const gate2 = createWhileOpenGate();
    const C = gate2.run(k({ version: 1 }), () => ["writes", "url"], q.ask, () => false);
    await flush();
    q.answer({ approved: true, whileOpen: true });
    await C;
    const D = gate2.run(k({ version: 1 }), writes, q.ask, () => false);
    await flush();
    expect(q.count()).toBe(3); // url つきの許しは覚えない
    q.answer({ approved: false, whileOpen: false });
    await D;
  });
  it("待っている間に枠が閉じたら走らせない", async () => {
    const gate = createWhileOpenGate();
    const q = manualAsk();
    let closed = false;
    const A = gate.run(k({ version: 1 }), writes, q.ask, () => closed);
    const B = gate.run(k({ version: 1 }), writes, q.ask, () => closed);
    await flush();
    closed = true;
    q.answer({ approved: true, whileOpen: true });
    await expect(A).rejects.toThrow();
    await expect(B).rejects.toThrow();
  });
  it("鍵が無い（形を作れない）呼び出しは覚えず、毎回聞く", async () => {
    const gate = createWhileOpenGate();
    const q = manualAsk();
    const A = gate.run(undefined, writes, q.ask, () => false);
    await flush();
    q.answer({ approved: true, whileOpen: true });
    await A;
    const B = gate.run(undefined, writes, q.ask, () => false);
    await flush();
    expect(q.count()).toBe(2);
    q.answer({ approved: true, whileOpen: false });
    await B;
  });
});
