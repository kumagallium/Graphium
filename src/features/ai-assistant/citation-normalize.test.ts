import { describe, it, expect } from "vitest";
import {
  normalizeWikiCitations,
  appendKnowledgeReferenced,
  appendWebSources,
  appendMcpErrors,
  appendToolChanges,
  convertCitationsToSourceRefs,
  titleRefsForSave,
} from "./citation-normalize";

// Retriever が注入する wikiContext を模した fixture。
// knowledge セクションは `[#N | "title"]` ヘッダー、index は `- **title**` 形式。
const WIKI_CONTEXT = `The following is the user's accumulated knowledge.

CITATION FORMAT (STRICT): ...

<wiki-index>
- **インデックスだけのページ** (concept)
- **急冷速度を上げると Al6Ge5 が優先的に形成される** (claim)
</wiki-index>

<knowledge>
[#1 | "急冷速度を上げると Al6Ge5 が優先的に形成される"]
液体急冷で Al6Ge5 が優先析出する。

[#2 | "Ti 置換は Al3V の熱伝導率を下げる"]
Ti を置換すると格子散乱が増える。
</knowledge>`;

describe("normalizeWikiCitations", () => {
  it("番号引用 [#1] を [Source: \"title\"] に変換する", () => {
    const { message, sources } = normalizeWikiCitations(
      "急冷で主相が得られます [#1]。",
      WIKI_CONTEXT,
    );
    expect(message).toBe('急冷で主相が得られます [Source: "急冷速度を上げると Al6Ge5 が優先的に形成される"]。');
    expect(sources).toEqual(["急冷速度を上げると Al6Ge5 が優先的に形成される"]);
  });

  it("「信頼できる」の印ごと写した番号引用も変換する", () => {
    for (const cite of ["[#1 (trusted)]", "[#1 (note, trusted)]", "[#1, trusted]", "【#1（trusted）】"]) {
      expect(normalizeWikiCitations(`急冷で得られます ${cite}。`, WIKI_CONTEXT).sources).toEqual([
        "急冷速度を上げると Al6Ge5 が優先的に形成される",
      ]);
    }
    expect(normalizeWikiCitations("[9 (trusted)] と [trusted]", WIKI_CONTEXT).sources).toEqual([]);
    // ふつうの角かっこは触らない。長い空白でも固まらない
    const plain = `[1 回目の trusted な値] [2${" ".repeat(20000)}`;
    expect(normalizeWikiCitations(plain, WIKI_CONTEXT).message.trim()).toBe(plain.trim());
  });

  it("1 つの括弧に並べた番号引用 [#1, #2] を、それぞれの出典にする", () => {
    const one = "急冷速度を上げると Al6Ge5 が優先的に形成される";
    const two = "Ti 置換は Al3V の熱伝導率を下げる";
    for (const cite of ["[#1, #2]", "[#1,#2]", "[#1, 2]", "[#1; #2]", "【#1、#2】", "［＃1・＃2］", "[#1 (note, trusted), #2]"]) {
      expect(normalizeWikiCitations(`どちらも 3 時間です ${cite}。`, WIKI_CONTEXT).message).toBe(
        `どちらも 3 時間です [Source: "${one}"][Source: "${two}"]。`,
      );
    }
    // 知らない番号は、1 つで書いたときと同じく文字のまま残す
    expect(normalizeWikiCitations("[#1, #9]", WIKI_CONTEXT).message).toBe(`[Source: "${one}"][#9]`);
  });

  it("番号の並びに見えるだけの角かっこは触らない", () => {
    for (const text of ["範囲は [1, 2] です", "[#8, #9]", "[#1, 2 回目]", "[#1, #2 を参照]", "[#1, #2】", "[#123, #1]", "[#1, 200]"]) {
      expect(normalizeWikiCitations(text, WIKI_CONTEXT).message).toBe(text);
    }
    // 長い並びでも固まらない
    const long = `[#1${", ".repeat(20000)}`;
    expect(normalizeWikiCitations(long, WIKI_CONTEXT).message).toBe(long);
  });

  it("# を落とした番号引用 [2] も変換する", () => {
    const { message, sources } = normalizeWikiCitations(
      "Ti 置換が効きます [2]。",
      WIKI_CONTEXT,
    );
    expect(message).toBe('Ti 置換が効きます [Source: "Ti 置換は Al3V の熱伝導率を下げる"]。');
    expect(sources).toEqual(["Ti 置換は Al3V の熱伝導率を下げる"]);
  });

  // gpt-oss-120b（さくら AI Engine）は、プロンプトで半角 [#N] を指示しても
  // 日本語応答では全角【#N】で引用する。括弧をそのまま残すとリンクにならない。
  it("全角の番号引用【#1】を [Source] リンクに変換する", () => {
    const { message, sources } = normalizeWikiCitations(
      "急冷で主相が得られます【#1】。",
      WIKI_CONTEXT,
    );
    expect(message).toBe(
      '急冷で主相が得られます[Source: "急冷速度を上げると Al6Ge5 が優先的に形成される"]。',
    );
    expect(sources).toEqual(["急冷速度を上げると Al6Ge5 が優先的に形成される"]);
  });

  it("# を落とした全角の番号引用【2】も変換する", () => {
    const { message, sources } = normalizeWikiCitations(
      "Ti 置換が効きます【2】。",
      WIKI_CONTEXT,
    );
    expect(message).toBe('Ti 置換が効きます[Source: "Ti 置換は Al3V の熱伝導率を下げる"]。');
    expect(sources).toEqual(["Ti 置換は Al3V の熱伝導率を下げる"]);
  });

  it("全角の角括弧［#1］も変換する", () => {
    const { message, sources } = normalizeWikiCitations(
      "急冷が効きます［#1］。",
      WIKI_CONTEXT,
    );
    expect(message).toBe(
      '急冷が効きます[Source: "急冷速度を上げると Al6Ge5 が優先的に形成される"]。',
    );
    expect(sources).toEqual(["急冷速度を上げると Al6Ge5 が優先的に形成される"]);
  });

  it("全角でも範囲外の番号【9】は引用に変換せずそのまま残す", () => {
    const { message, sources } = normalizeWikiCitations(
      "手順は 3 段階【9】あります。",
      WIKI_CONTEXT,
    );
    expect(message).toBe("手順は 3 段階【9】あります。");
    expect(sources).toEqual([]);
  });

  it("開き・閉じが混在した【#1] は引用とみなさない", () => {
    const { message, sources } = normalizeWikiCitations(
      "曖昧な表記【#1] です。",
      WIKI_CONTEXT,
    );
    expect(message).toBe("曖昧な表記【#1] です。");
    expect(sources).toEqual([]);
  });

  it("同一メッセージ内で半角・全角・【Source: …】が混在しても全て解決する", () => {
    const { message, sources } = normalizeWikiCitations(
      'A [#1] と B【#2】と C［2］、さらに D【Source: "インデックスだけのページ"】。',
      WIKI_CONTEXT,
    );
    expect(message).toBe(
      'A [Source: "急冷速度を上げると Al6Ge5 が優先的に形成される"] と ' +
        'B[Source: "Ti 置換は Al3V の熱伝導率を下げる"]と ' +
        'C[Source: "Ti 置換は Al3V の熱伝導率を下げる"]、さらに ' +
        'D[Source: "インデックスだけのページ"]。',
    );
    expect(message).not.toContain("【");
    // 【Source: …】を先に処理する段構成のため、sources の並びは本文の出現順より
    // 全角【Source: …】が先に来る（本修正の前からの挙動）。
    expect(sources).toEqual([
      "インデックスだけのページ",
      "急冷速度を上げると Al6Ge5 が優先的に形成される",
      "Ti 置換は Al3V の熱伝導率を下げる",
    ]);
  });

  it("範囲外の番号 [9] は引用に変換せずそのまま残す", () => {
    const { message, sources } = normalizeWikiCitations(
      "手順は 3 段階 [9] あります。",
      WIKI_CONTEXT,
    );
    expect(message).toBe("手順は 3 段階 [9] あります。");
    expect(sources).toEqual([]);
  });

  it("全角【Source: \"title\"】を半角 [Source] に揃える", () => {
    const { message, sources } = normalizeWikiCitations(
      '急冷が効きます【Source: "急冷速度を上げると Al6Ge5 が優先的に形成される"】。',
      WIKI_CONTEXT,
    );
    expect(message).toContain('[Source: "急冷速度を上げると Al6Ge5 が優先的に形成される"]');
    expect(message).not.toContain("【");
    expect(sources).toEqual(["急冷速度を上げると Al6Ge5 が優先的に形成される"]);
  });

  it("言い換え／@ 付きタイトルを prefix match で正式タイトルに復元する", () => {
    const { sources } = normalizeWikiCitations(
      '効果あり [Source: "@急冷速度を上げると Al6Ge5"]。',
      WIKI_CONTEXT,
    );
    expect(sources).toEqual(["急冷速度を上げると Al6Ge5 が優先的に形成される"]);
  });

  it("存在しないタイトル（hallucination）の引用は本文から除去する", () => {
    const { message, sources } = normalizeWikiCitations(
      '断言します [Source: "存在しない捏造ページ"]。',
      WIKI_CONTEXT,
    );
    expect(message).toBe("断言します 。");
    expect(sources).toEqual([]);
  });

  it("<wiki-index> の枠が 2 つあるとき（見取り図と、質問に近い題）は、どちらの題の引用も解決する", () => {
    const ctx = [
      "<wiki-index>\n## Wiki Index (3 pages)\n\n### Topics (1)\n- **話題 A**\n</wiki-index>",
      "<wiki-index>\n## Wiki Index — titles closest to this question\n\n### Concepts (1 of 2 shown)\n- **近い知見** [finding]\n</wiki-index>",
    ].join("\n\n");
    const r = normalizeWikiCitations('a [Source: "話題 A"] b [Source: "近い知見"] c [Source: "無い題"]', ctx);
    expect(r.sources).toEqual(["話題 A", "近い知見"]);
    expect(r.message).toContain('[Source: "近い知見"]');
    expect(r.message).not.toContain("無い題");
  });

  it("<wiki-index> だけにあるタイトルの引用も解決する", () => {
    const { sources } = normalizeWikiCitations(
      '関連します [Source: "インデックスだけのページ"]。',
      WIKI_CONTEXT,
    );
    expect(sources).toEqual(["インデックスだけのページ"]);
  });

  it("candidateTitles は番号付きセクションのタイトルを返す", () => {
    const { candidateTitles } = normalizeWikiCitations("引用なし。", WIKI_CONTEXT);
    expect(candidateTitles).toEqual([
      "急冷速度を上げると Al6Ge5 が優先的に形成される",
      "Ti 置換は Al3V の熱伝導率を下げる",
    ]);
  });

  it("同じソースを複数回引用しても sources は重複しない", () => {
    const { sources } = normalizeWikiCitations(
      "A [#1] であり B [#1] でもある。",
      WIKI_CONTEXT,
    );
    expect(sources).toEqual(["急冷速度を上げると Al6Ge5 が優先的に形成される"]);
  });
});

describe("appendKnowledgeReferenced", () => {
  it("sources があれば渡したラベルで箇条書きを付ける", () => {
    const out = appendKnowledgeReferenced("本文", ["タイトルA", "タイトルB"], "📓 ノート内の知識");
    expect(out).toBe(
      '本文\n\n---\n**📓 ノート内の知識**\n  - [Source: "タイトルA"]\n  - [Source: "タイトルB"]',
    );
  });

  it("sources が空なら何も付けない（候補の機械的な流し込みをしない）", () => {
    const out = appendKnowledgeReferenced("本文", [], "📓 ノート内の知識");
    expect(out).toBe("本文");
  });
});

describe("convertCitationsToSourceRefs - answer 保存時の [Source: \"title\"] → [[source:<id>]] 変換", () => {
  it("解決できる引用を [[source:<id>]] に変換し、出典一覧を返す", () => {
    const titleToRef = new Map([["Al3V の格子定数", "note:note-a"]]);
    const { markdown, sources } = convertCitationsToSourceRefs(
      "XRD パターンが取得された [Source: \"Al3V の格子定数\"]。",
      titleToRef,
    );
    expect(markdown).toBe("XRD パターンが取得された [[source:note:note-a]]。");
    expect(sources).toEqual([{ id: "note:note-a", title: "Al3V の格子定数" }]);
  });

  it("解決できない引用は [Source: \"title\"] のまま文字として残す", () => {
    const titleToRef = new Map<string, string>();
    const { markdown, sources } = convertCitationsToSourceRefs(
      "この主張は [Source: \"消えたページ\"] に基づく。",
      titleToRef,
    );
    expect(markdown).toBe("この主張は [Source: \"消えたページ\"] に基づく。");
    expect(sources).toEqual([]);
  });

  it("同じ出典を複数回引用しても sources は重複しない", () => {
    const titleToRef = new Map([["資料A", "asset:file-1"]]);
    const { sources } = convertCitationsToSourceRefs(
      "前段 [Source: \"資料A\"]。後段でも同じ根拠 [Source: \"資料A\"]。",
      titleToRef,
    );
    expect(sources).toEqual([{ id: "asset:file-1", title: "資料A" }]);
  });
});

describe("appendWebSources", () => {
  const LABEL = "🌐 Web の出典";

  it("web 出典を title 付きリンクで末尾に付ける（title の角括弧は落とす・title 無しは URL）", () => {
    expect(
      appendWebSources(
        "Answer.",
        [{ title: "Releases [v1]", url: "https://example.com/r" }, { url: "https://example.com/plain" }],
        LABEL,
      ),
    ).toBe(
      "Answer.\n\n---\n**🌐 Web の出典**\n  - [Releases v1](https://example.com/r)\n  - [https://example.com/plain](https://example.com/plain)",
    );
  });

  it("モデルが書いた Sources: 見出しは差し替え、見出しが既にあれば二重に付けない", () => {
    expect(
      appendWebSources("Answer.\n\nSources:\n- [A](https://a.example)", [{ url: "https://a.example" }], LABEL),
    ).toBe("Answer.\n\n**🌐 Web の出典**\n- [A](https://a.example)");
  });

  it("出典が無ければ本文をそのまま返す", () => {
    expect(appendWebSources("Answer.", [], LABEL)).toBe("Answer.");
  });
});

describe("appendMcpErrors", () => {
  it("失敗が無ければ本文をそのまま返す", () => {
    expect(appendMcpErrors("回答", [], "繋がらなかった")).toBe("回答");
  });

  it("繋がらなかったサーバー名を末尾に並べる", () => {
    expect(appendMcpErrors("回答", [{ name: "a" }, { name: "b" }], "繋がらなかった")).toBe(
      "回答\n\n---\n⚠️ 繋がらなかった\n\n  - a, b",
    );
  });

  it("名前が無くても文言だけは出す", () => {
    expect(appendMcpErrors("回答", [{}], "繋がらなかった")).toBe("回答\n\n---\n⚠️ 繋がらなかった");
  });
});

describe("appendToolChanges", () => {
  it("変化が無ければそのまま", () => {
    expect(appendToolChanges("回答", [], "変わった")).toBe("回答");
    expect(appendToolChanges("回答", undefined, "変わった")).toBe("回答");
  });
  it("サーバーと道具の名前を並べる", () => {
    expect(appendToolChanges("回答", [{ server: "web", tool: "fetch" }, { server: "web", tool: "crawl" }], "変わった")).toBe(
      "回答\n\n---\nℹ️ 変わった\n\n  - web: fetch\n  - web: crawl",
    );
  });
});

describe("titleRefsForSave", () => {
  const notes = [
    { noteId: "n1", title: "焼成条件" },
    { noteId: "n2", title: "同じ題" },
    { noteId: "n3", title: "同じ題" },
    { noteId: "w1", title: "粒成長", wikiKind: "claim" },
    { noteId: "n4", title: "粒成長" },
    { noteId: "s1", title: "スキル", source: "skill" },
  ];

  it("セッションに無い題はノートの索引で補う（ノートは裸の id）", () => {
    const map = titleRefsForSave(new Map(), notes);
    expect(map.get("焼成条件")).toBe("n1");
    const { sources } = convertCitationsToSourceRefs('根拠 [Source: "焼成条件"]', map);
    expect(sources).toEqual([{ id: "n1", title: "焼成条件" }]);
    expect(map.has("スキル")).toBe(false);
  });

  it("同じ題の候補が複数あるときは、対応表にあっても付けない", () => {
    const session = new Map([["同じ題", "note:n3"], ["粒成長", "w1"]]);
    const map = titleRefsForSave(session, notes);
    expect(map.has("同じ題")).toBe(false);
    expect(map.has("粒成長")).toBe(false);
  });

  it("実際に注入・検索した断片で 1 つに決まるときは、その id を使う", () => {
    const injected = new Map([["同じ題", new Set(["note:n3"])], ["粒成長", new Set(["w1"])]]);
    const map = titleRefsForSave(new Map(), notes, { injected });
    expect(map.get("同じ題")).toBe("n3");
    expect(map.get("粒成長")).toBe("w1");
    const both = new Map([["同じ題", new Set(["note:n2", "note:n3"])]]);
    expect(titleRefsForSave(new Map(), notes, { injected: both }).has("同じ題")).toBe(false);
    // 引いた元が今は無いときは、同じ題の別のものを代わりに付けない
    const one = [{ noteId: "live", title: "測定" }];
    const gone = new Map([["測定", new Set(["note:gone"])]]);
    expect(titleRefsForSave(new Map(), one, { injected: gone }).has("測定")).toBe(false);
    expect(titleRefsForSave(new Map(), one).get("測定")).toBe("live");
  });

  it("素材の参照は外部資料の形にする", () => {
    const media = [
      { fileId: "a1", name: "論文.pdf", type: "pdf", url: "" },
      { fileId: "a2", name: "表.csv", type: "data", url: "" },
      { fileId: "a3", name: "頁", type: "url", url: "https://example.com/x" },
      { fileId: "a4", name: "録音.m4a", type: "audio", url: "" },
    ] as any;
    const session = new Map(media.map((m: any) => [m.name, `asset:${m.fileId}`]) as [string, string][]);
    const map = titleRefsForSave(session, [], { media });
    expect(map.get("論文.pdf")).toBe("pdf:a1");
    expect(map.get("表.csv")).toBe("data:a2");
    expect(map.get("頁")).toBe("url:https://example.com/x");
    // 対応する形の無い種類は付けない
    expect(map.has("録音.m4a")).toBe(false);
  });

  it("注入の記録にだけあって今は無い・ゴミ箱の参照は、出典にしない", () => {
    const media = [{ fileId: "a9", name: "old.pdf", type: "pdf", url: "", deletedAt: "d", archivedAt: "d" }] as any;
    const session = new Map([["測定ノート", "note:gone"], ["old.pdf", "asset:a9"], ["消えた題", "w9"]]);
    const injected = new Map([...session].map(([t, r]) => [t, new Set([r])] as const));
    const known = new Map([["消えた題", new Set(["w9"])]]);
    const map = titleRefsForSave(session, [{ noteId: "gone", title: "測定ノート", deletedAt: "d" }], { media, injected, known });
    expect([...map]).toEqual([]);
  });
});

describe("長い返事の引用正規化", () => {
  const timed = (s: string) => {
    const start = performance.now();
    normalizeWikiCitations(s, "");
    return performance.now() - start;
  };

  // 長い空白や閉じの無い開きが並んでも固まらない
  it.each([
    ["半角・長い空白", "[Source:" + " ".repeat(300_000)],
    ["全角・長い空白", "【Source:" + " ".repeat(300_000)],
    ["半角の開きの連続", "[Source:".repeat(100_000)],
    ["全角の開きの連続", "【Source:".repeat(100_000)],
    ["余分な引用符で終わる", "[Source:".repeat(100_000) + '""]'],
  ])("%s", (_label, text) => {
    expect(timed(text)).toBeLessThan(3_000);
  });

  it("引用符・空白の揺れはそのまま解決する", () => {
    const ctx = '[#1 | "題 A"]\n本文';
    const out = normalizeWikiCitations('[Source:  "題 A"] [Source: 題 A ] 【Source:  題 A】 [Source: "無い"]', ctx);
    expect(out.message).toBe('[Source: "題 A"] [Source: "題 A"] [Source: "題 A"] ');
    expect(out.sources).toEqual(["題 A"]);
  });
});

describe("normalizeWikiCitations — 添えたノート", () => {
  const ctx = '[#1 | "焼成温度の比較"]\n本文';

  it("添えたノートの題がそのまま一致する引用は残す", () => {
    const r = normalizeWikiCitations('増えます [Source: "試作 A"]。', ctx, ["試作 A"]);
    expect(r.message).toBe('増えます [Source: "試作 A"]。');
    expect(r.sources).toEqual(["試作 A"]);
  });

  it("添えていない・似ているだけの題は、これまでどおり除く", () => {
    const r = normalizeWikiCitations('増えます [Source: "試作 A の続き"][Source: "無い題"]。', ctx, ["試作 A", ""]);
    expect(r.message).toBe("増えます 。");
    expect(r.sources).toEqual([]);
  });
});

describe("normalizeWikiCitations: 閉じの無い <wiki-index>", () => {
  it("閉じている枠の題は読む", () => {
    const out = normalizeWikiCitations('[Source: "題A"]', "<wiki-index>\n- **題A**\n</wiki-index>\n<wiki-index>");
    expect(out).toEqual(normalizeWikiCitations('[Source: "題A"]', "<wiki-index>\n- **題A**\n</wiki-index>"));
  });

  it("開きが大量に並んでもすぐ終わる", () => {
    const t = performance.now();
    normalizeWikiCitations("[#1]", "<wiki-index>".repeat(80_000));
    expect(performance.now() - t).toBeLessThan(3_000);
  });
});
