// 修正案を声で扱う橋渡し。編集カードの controller はモックし、渡し方だけ確かめる
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ChatEditProposal } from "../../lib/document-types";

const ctl = vi.hoisted(() => ({
  applyProposal: vi.fn(),
  declineProposal: vi.fn(),
  undoProposal: vi.fn(),
  readEditProposalStatus: vi.fn(),
}));
vi.mock("../ai-assistant/edit-proposal/controller", () => ctl);

const { buildVoiceAskProposal } = await import("./ask-bridge");

const change = (id: string) => ({ id, op: "replace" as const, blockId: "b", before: "a", after: "b" });
const proposal = (id: string, targetId: string, ids: string[], kind: "note" | "skill" = "note"): ChatEditProposal => ({
  id,
  target: { kind, id: targetId, title: "t" },
  changes: ids.map(change),
});

/** 変更 ID → 今の状態（テストが書き換える） */
let status: Record<string, string>;
const flush = () => new Promise<void>((r) => setTimeout(r, 0));

beforeEach(() => {
  vi.clearAllMocks();
  status = {};
  ctl.readEditProposalStatus.mockImplementation(async (id: string) => status[id] ?? "pending");
  ctl.applyProposal.mockResolvedValue(undefined);
  ctl.undoProposal.mockResolvedValue(true);
});

describe("buildVoiceAskProposal", () => {
  it("いまのノートへの修正案が無ければ null（別ノート・skill だけ・changes が空）", () => {
    expect(buildVoiceAskProposal([], "n1")).toBeNull();
    expect(buildVoiceAskProposal([proposal("p1", "other", ["c1"])], "n1")).toBeNull();
    expect(buildVoiceAskProposal([proposal("p1", "n1", ["c1"], "skill")], "n1")).toBeNull();
    expect(buildVoiceAskProposal([proposal("p1", "n1", [])], "n1")).toBeNull();
  });

  it("apply: pending の変更だけを渡し、反映できていれば true", async () => {
    const p = proposal("p1", "n1", ["c1", "c2", "c3"]);
    status.c2 = "declined";
    ctl.applyProposal.mockImplementation(async (_p: unknown, ids: string[]) => {
      for (const id of ids) status[id] = "applied";
    });
    const v = buildVoiceAskProposal([p], "n1")!;
    expect(await v.apply()).toBe(true);
    expect(ctl.applyProposal).toHaveBeenCalledWith(p, ["c1", "c3"]);
  });

  it("apply: 反映後に applied が 1 つも無ければ false", async () => {
    const v = buildVoiceAskProposal([proposal("p1", "n1", ["c1"])], "n1")!;
    expect(await v.apply()).toBe(false);
    expect(ctl.applyProposal).toHaveBeenCalledTimes(1);
  });

  it("apply: 別ノートへの修正案には applyProposal を呼ばない", async () => {
    const mine = proposal("p1", "n1", ["c1"]);
    const other = proposal("p2", "n2", ["c2"]);
    const v = buildVoiceAskProposal([mine, other], "n1")!;
    await v.apply();
    expect(ctl.applyProposal).toHaveBeenCalledTimes(1);
    expect(ctl.applyProposal).toHaveBeenCalledWith(mine, ["c1"]);
  });

  it("decline: pending の変更の id で declineProposal を呼ぶ", async () => {
    status.c1 = "applied";
    const v = buildVoiceAskProposal([proposal("p1", "n1", ["c1", "c2"])], "n1")!;
    v.decline();
    await flush();
    expect(ctl.declineProposal).toHaveBeenCalledWith(["c2"]);
  });

  it("undo: apply で反映できた id で undoProposal を呼ぶ", async () => {
    ctl.applyProposal.mockImplementation(async (_p: unknown, ids: string[]) => {
      for (const id of ids) status[id] = "applied";
    });
    const v = buildVoiceAskProposal([proposal("p1", "n1", ["c1", "c2"])], "n1")!;
    await v.apply();
    expect(await v.undo()).toBe(true);
    expect(ctl.undoProposal).toHaveBeenCalledWith(["c1", "c2"]);
  });

  it("undo: 1 つでも戻せなければ false", async () => {
    ctl.applyProposal.mockImplementation(async (_p: unknown, ids: string[]) => {
      for (const id of ids) status[id] = "applied";
    });
    const v = buildVoiceAskProposal([proposal("p1", "n1", ["c1"]), proposal("p2", "n1", ["c2"])], "n1")!;
    await v.apply();
    ctl.undoProposal.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    expect(await v.undo()).toBe(false);
    expect(ctl.undoProposal).toHaveBeenCalledTimes(2);
  });

  it("undo: 何も反映していなければ false", async () => {
    const v = buildVoiceAskProposal([proposal("p1", "n1", ["c1"])], "n1")!;
    expect(await v.undo()).toBe(false);
    expect(ctl.undoProposal).not.toHaveBeenCalled();
  });

  it("apply: isShown が false なら applyProposal を呼ばず false。渡す id は対象ノートの修正案だけ", async () => {
    const isShown = vi.fn().mockReturnValue(false);
    const v = buildVoiceAskProposal([proposal("p1", "n1", ["c1"]), proposal("p2", "n2", ["c2"])], "n1", { isShown })!;
    expect(await v.apply()).toBe(false);
    expect(isShown).toHaveBeenCalledWith(["p1"]);
    expect(ctl.applyProposal).not.toHaveBeenCalled();
  });

  it("apply: isShown が true なら従来どおり反映する", async () => {
    ctl.applyProposal.mockImplementation(async (_p: unknown, ids: string[]) => {
      for (const id of ids) status[id] = "applied";
    });
    const p = proposal("p1", "n1", ["c1"]);
    const v = buildVoiceAskProposal([p], "n1", { isShown: () => true })!;
    expect(await v.apply()).toBe(true);
    expect(ctl.applyProposal).toHaveBeenCalledWith(p, ["c1"]);
  });
});
