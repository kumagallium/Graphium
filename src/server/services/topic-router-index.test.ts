import { describe, expect, it } from "vitest";
import { estimateTokens } from "../../lib/context-estimate";
import { MIN_EXISTING_INDEX_TOKENS } from "./ingest-existing-index";
import { routerListBudget, selectTopicsForRouter, topicListTokens } from "./topic-router-index";
import { buildTopicRouterUserMessage, formatTopicRouterLine, type TopicRouterExistingRef } from "./wiki-topic-writer";

const topics = (n: number): TopicRouterExistingRef[] =>
  Array.from({ length: n }, (_, i) => ({ id: `t${i}`, title: `トピック番号${i}の話題`, oneLiner: `説明文その${i}` }));

describe("formatTopicRouterLine", () => {
  it("従来の 1 行と同じ形（topic・answer・oneLiner の有無）", () => {
    expect(formatTopicRouterLine({ id: "a", title: "題" })).toBe("- 題 (id: a) [type: unset]");
    expect(formatTopicRouterLine({ id: "a", title: "題", oneLiner: "定義", topicType: "method" })).toBe("- 題 (id: a) [type: method]: 定義");
    expect(formatTopicRouterLine({ id: "a", title: "題", kind: "answer", oneLiner: "答え" })).toBe("- [answer] 題 (id: a): 答え");
  });

  it("ユーザーメッセージの一覧は行をそのまま改行でつないだもの", () => {
    const list = topics(2);
    const msg = buildTopicRouterUserMessage({ id: "s", title: "T", text: "x" }, list);
    expect(msg).toContain(`## Existing topics\n\n${list.map(formatTopicRouterLine).join("\n")}\n\n## Source`);
  });
});

describe("selectTopicsForRouter", () => {
  it("収まるときは並びも中身もそのまま", () => {
    const list = topics(5);
    const r = selectTopicsForRouter(list, "本文", Number.POSITIVE_INFINITY);
    expect(r.shown).toBe(list);
    expect(r.omitted).toBe(0);
  });

  it("収まらないときは資料に近い題を残し、元の並びで返す", () => {
    const list: TopicRouterExistingRef[] = [
      ...topics(300),
      { id: "hit1", title: "ゼーベック係数の測定", oneLiner: "熱電材料の評価" },
      { id: "hit2", title: "熱電材料の評価指標", oneLiner: "ゼーベック係数" },
    ];
    // 先頭に近い位置へ混ぜて、並びの保持を見る
    const mixed = [list[300], ...list.slice(0, 300), list[301]];
    const budget = 2500;
    const r = selectTopicsForRouter(mixed, "ゼーベック係数の測定と熱電材料の評価指標について", budget);
    expect(r.omitted).toBe(mixed.length - r.shown.length);
    expect(r.omitted).toBeGreaterThan(0);
    expect(topicListTokens(r.shown)).toBeLessThanOrEqual(budget);
    const ids = r.shown.map((t) => t.id);
    expect(ids).toContain("hit1");
    expect(ids).toContain("hit2");
    const order = ids.map((id) => mixed.findIndex((t) => t.id === id));
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });

  it("予算に入らない 1 件があっても、入る残りを載せる（先頭が巨大な定義文でも一覧が空にならない）", () => {
    const list: TopicRouterExistingRef[] = [
      { id: "huge", title: "ゼーベック係数", oneLiner: "あ".repeat(20000) },
      ...topics(50),
    ];
    const r = selectTopicsForRouter(list, "ゼーベック係数", 2500);
    expect(r.shown.length).toBeGreaterThan(0);
    expect(r.shown.map((t) => t.id)).not.toContain("huge");
    expect(r.omitted).toBe(list.length - r.shown.length);
  });

  it("予算の下限は 2,000 トークン", () => {
    const r = selectTopicsForRouter(topics(500), "本文", 10);
    const used = topicListTokens(r.shown);
    expect(used).toBeLessThanOrEqual(MIN_EXISTING_INDEX_TOKENS);
    expect(r.shown.length).toBeGreaterThan(0);
    expect(used + estimateTokens(`${formatTopicRouterLine(topics(500)[r.shown.length])}\n`)).toBeGreaterThan(MIN_EXISTING_INDEX_TOKENS);
  });
});

describe("routerListBudget", () => {
  it("文脈長が無ければ無制限", () => {
    expect(routerListBudget(undefined, 5000)).toBe(Number.POSITIVE_INFINITY);
  });
  it("(枠 - 4096) × 0.7 × 0.9 から固定分を引く", () => {
    expect(routerListBudget(32768, 3000)).toBe(Math.floor((32768 - 4096) * 0.7 * 0.9) - 3000);
  });
});
