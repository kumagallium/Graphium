// @vitest-environment jsdom
// web モード（localStorage レジストリ）のモデル一覧の挙動テスト。
//
// 撤去済みプロバイダ（claude-subscription）のエントリが読み込み時に取り除かれ、
// localStorage にも書き戻されること（サーバー側 models.json の purge と対をなす）。
// これが無いと、旧バージョンで登録したモデルが「登録済みモデル」「既存プロバイダー」に
// 出続け、使うたびに失敗する。

import { beforeEach, describe, expect, it } from "vitest";
import { applyColorMode, getLLMModels, addLLMModel, loadSettings, saveSettings, saveMcpServers, hiddenKnowledgeKinds, claimsTurnedOffByDefaultChange, normalizeAsterismSettings, fillAsterismRecommendedIfEmpty, DEFAULT_CLAIM_BASE_IRI, ASTERISM_RECOMMENDED, isAtomLayerEnabled, isClaimsEnabled, isStandardTierEnabled, isPreciseTierEnabled, isAgenticSearchEnabled, isWorldGroundingEnabled, isAutoFullCheckEnabled, isAsterismEnabled, getMeetingSettings, setMeetingSettings, getMeetingAiModelName, isAutoGroundingEnabled, getStandardModelName, getPreciseModelName, migrateModelByFeature, isMeetingAiEnabled, getTranslateModelName, getProcedureModelName, isTranslateEnabled, isProcedureExtractionEnabled, migrateModelTiers, followModelRename, followModelDeletion, mapModelNameSettings, isMissingModelName, isUnsupportedEmbeddingModelName, MODEL_NAME_SETTING_KEYS, DUPLICATE_MODEL_NAME_ERROR, getDefaultLLMModel, getChatSynthesisLLMModel, getAgenticSearchLLMModel, getAgenticSearchModelName, getChatSynthesisModelName, getPreciseLLMModel, getStandardLLMModel, getEmbeddingLLMModel, getGroundingLLMModel, muteTermMention, unmuteTermMention, TERM_MENTIONS_MUTED_MAX,type LLMModelConfig } from "./store";

const LLM_MODELS_KEY = "graphium-llm-models";

describe("getLLMModels — 撤去済みプロバイダの purge", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("claude-subscription のエントリは一覧から取り除かれ、localStorage からも消える", () => {
    localStorage.setItem(
      LLM_MODELS_KEY,
      JSON.stringify([
        {
          id: "a",
          name: "Claude（サブスクリプション）",
          provider: "claude-subscription",
          modelId: "sonnet",
          apiKey: "",
          apiBase: null,
        },
        {
          id: "b",
          name: "gpt-oss-120b",
          provider: "openai-compatible",
          modelId: "gpt-oss-120b",
          apiKey: "key",
          apiBase: "https://api.ai.sakura.ad.jp/v1",
        },
      ]),
    );
    const models = getLLMModels();
    expect(models.map((m) => m.id)).toEqual(["b"]);
    const stored = JSON.parse(localStorage.getItem(LLM_MODELS_KEY) ?? "[]") as {
      id: string;
    }[];
    expect(stored.map((m) => m.id)).toEqual(["b"]);
  });

  it("該当エントリが無ければ localStorage を書き換えない", () => {
    const raw = JSON.stringify([
      {
        id: "b",
        name: "copilot",
        provider: "copilot-subscription",
        modelId: "default",
        apiKey: "",
        apiBase: null,
      },
    ]);
    localStorage.setItem(LLM_MODELS_KEY, raw);
    expect(getLLMModels()).toHaveLength(1);
    expect(localStorage.getItem(LLM_MODELS_KEY)).toBe(raw);
  });
});

describe("colorMode — 読みやすさ（色）設定", () => {
  beforeEach(() => {
    localStorage.clear();
    document.documentElement.removeAttribute("data-color-mode");
  });

  it("未知の値は ''（デフォルト）に倒れる", () => {
    localStorage.setItem("graphium-settings", JSON.stringify({ colorMode: "neon" }));
    expect(loadSettings().colorMode).toBe("");
  });

  it("有効な値は保持される", () => {
    localStorage.setItem("graphium-settings", JSON.stringify({ colorMode: "high-contrast" }));
    expect(loadSettings().colorMode).toBe("high-contrast");
  });

  it("未設定（既存ユーザーの settings JSON）は '' になる", () => {
    localStorage.setItem("graphium-settings", JSON.stringify({ latinFont: "" }));
    expect(loadSettings().colorMode).toBe("");
  });

  it("applyColorMode は html（:root）に data-color-mode を付け外しする", () => {
    applyColorMode("white-paper");
    expect(document.documentElement.getAttribute("data-color-mode")).toBe("white-paper");
    // body ではなく :root に付ける（@theme の --color-* は :root で解決されるため、
    // body への再宣言では届かない — 詳細は store.ts の applyColorMode の JSDoc）
    expect(document.body.getAttribute("data-color-mode")).toBeNull();
    applyColorMode("");
    expect(document.documentElement.getAttribute("data-color-mode")).toBeNull();
  });
});

describe("features — AI 機能の表示切り替え（知見・洞察は既存ユーザーも既定 OFF、世界照合は既存ユーザーなら ON）", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("保存済み設定が無い（初回起動）場合は claims/insights/worldGrounding/autoFullCheck すべて false になる", () => {
    expect(loadSettings().features).toEqual({ claims: false, insights: false, worldGrounding: false, autoFullCheck: false, asterism: false, sourceSummaries: false, termMentions: false });
    expect(isClaimsEnabled()).toBe(false);
    expect(isAtomLayerEnabled()).toBe(false);
    expect(isWorldGroundingEnabled()).toBe(false);
    expect(isAutoFullCheckEnabled()).toBe(false);
  });

  it("保存済み設定はあるが features キーが無い（この版より前から使っているユーザー）場合は世界照合だけ true になる", () => {
    localStorage.setItem("graphium-settings", JSON.stringify({ latinFont: "" }));
    expect(loadSettings().features).toEqual({ claims: false, insights: false, worldGrounding: true, autoFullCheck: false, asterism: false, sourceSummaries: false, termMentions: false });
    expect(isClaimsEnabled()).toBe(false);
    expect(isAtomLayerEnabled()).toBe(false);
    expect(isWorldGroundingEnabled()).toBe(true);
    // autoFullCheck だけは既存ユーザーでもオプトイン（黙って AI 呼び出しを増やさない）
    expect(isAutoFullCheckEnabled()).toBe(false);
  });

  it("features が無い（キーごと欠落）場合も同じ既定に倒れる", () => {
    localStorage.setItem("graphium-settings", JSON.stringify({}));
    expect(loadSettings().features).toEqual({ claims: false, insights: false, worldGrounding: true, autoFullCheck: false, asterism: false, sourceSummaries: false, termMentions: false });
  });

  it("目印の無い設定に残った claims / insights の true は OFF として読む（以前の既定が保存されただけかもしれない）", () => {
    localStorage.setItem(
      "graphium-settings",
      JSON.stringify({ features: { claims: true, insights: true, worldGrounding: true } }),
    );
    expect(loadSettings().features).toMatchObject({ claims: false, insights: false, worldGrounding: true });
    expect(claimsTurnedOffByDefaultChange()).toBe(true);
    expect([...hiddenKnowledgeKinds()]).toEqual(["claim", "atom"]);
  });

  it("本人がオンにして保存した知見・洞察は、次の起動でもオンのまま", () => {
    localStorage.setItem("graphium-settings", JSON.stringify({ features: { claims: true, insights: true } }));
    const loaded = loadSettings();
    saveSettings({ ...loaded, features: { ...loaded.features, claims: true, insights: true } });
    expect(isClaimsEnabled()).toBe(true);
    expect(isAtomLayerEnabled()).toBe(true);
    expect(hiddenKnowledgeKinds().size).toBe(0);
    expect(claimsTurnedOffByDefaultChange()).toBe(false);
  });

  it("MCP の登録だけを保存しても、目印は付かない（案内の前に印だけ付くのを防ぐ）", () => {
    localStorage.setItem("graphium-settings", JSON.stringify({ features: { claims: true } }));
    saveMcpServers([]);
    expect(claimsTurnedOffByDefaultChange()).toBe(true);
    expect(isClaimsEnabled()).toBe(false);
  });

  it("新しい人・以前から知見をオフにしていた人には、既定の変更の案内を出さない", () => {
    expect(claimsTurnedOffByDefaultChange()).toBe(false);
    localStorage.setItem("graphium-settings", JSON.stringify({ features: { claims: false } }));
    expect(claimsTurnedOffByDefaultChange()).toBe(false);
  });

  it("洞察だけオフなら、隠すのは洞察だけ", () => {
    expect([...hiddenKnowledgeKinds({ claims: true, insights: false })]).toEqual(["atom"]);
  });

  it("features があればその値に従う", () => {
    localStorage.setItem(
      "graphium-settings",
      JSON.stringify({ claimsOptInV1: true, features: { claims: true, insights: false, worldGrounding: false, autoFullCheck: false } }),
    );
    expect(loadSettings().features).toEqual({ claims: true, insights: false, worldGrounding: false, autoFullCheck: false, asterism: false, sourceSummaries: false, termMentions: false });
    localStorage.setItem(
      "graphium-settings",
      JSON.stringify({ claimsOptInV1: true, features: { claims: true, insights: true, worldGrounding: true, autoFullCheck: true } }),
    );
    expect(loadSettings().features).toEqual({ claims: true, insights: true, worldGrounding: true, autoFullCheck: true, asterism: false, sourceSummaries: false, termMentions: false });
  });

  it("claims が OFF のときは insights の保存値に関わらず false に倒れる（洞察は知見から作るため）", () => {
    localStorage.setItem(
      "graphium-settings",
      JSON.stringify({ claimsOptInV1: true, features: { claims: false, insights: true, worldGrounding: true } }),
    );
    expect(loadSettings().features).toEqual({ claims: false, insights: false, worldGrounding: true, autoFullCheck: false, asterism: false, sourceSummaries: false, termMentions: false });
    expect(isClaimsEnabled()).toBe(false);
    expect(isAtomLayerEnabled()).toBe(false);
    expect(isWorldGroundingEnabled()).toBe(true);
  });

  it("autoFullCheck は claims/insights とは独立に決まる（マスタースイッチ依存が無い）", () => {
    localStorage.setItem(
      "graphium-settings",
      JSON.stringify({ features: { claims: false, insights: false, worldGrounding: false, autoFullCheck: true } }),
    );
    expect(isAutoFullCheckEnabled()).toBe(true);
    expect(isClaimsEnabled()).toBe(false);
  });

  it("claims が ON なら insights は独立に決まる", () => {
    localStorage.setItem(
      "graphium-settings",
      JSON.stringify({ claimsOptInV1: true, features: { claims: true, insights: false, worldGrounding: true } }),
    );
    expect(isClaimsEnabled()).toBe(true);
    expect(isAtomLayerEnabled()).toBe(false);
  });

  it("明示的に false を保存すればそれぞれ独立に反映される", () => {
    localStorage.setItem(
      "graphium-settings",
      JSON.stringify({ features: { insights: false, worldGrounding: true } }),
    );
    expect(isAtomLayerEnabled()).toBe(false);
    expect(isWorldGroundingEnabled()).toBe(true);
  });

  it("壊れた値（boolean 以外）は既定にフォールバックする", () => {
    localStorage.setItem(
      "graphium-settings",
      JSON.stringify({ claimsOptInV1: true, features: { claims: true, insights: "yes", worldGrounding: null } }),
    );
    expect(isAtomLayerEnabled()).toBe(false);
    expect(isWorldGroundingEnabled()).toBe(true);
  });

  it("旧 experimental.atomLayer は features.insights に影響しない（死んだフィールド）", () => {
    localStorage.setItem(
      "graphium-settings",
      JSON.stringify({ claimsOptInV1: true, features: { claims: true, insights: true }, experimental: { atomLayer: false, synthesis: false, autoGrounding: false } }),
    );
    expect(isAtomLayerEnabled()).toBe(true);
  });

  it("worldGrounding OFF のときは自動照合トグルが ON でも isAutoGroundingEnabled は false", () => {
    localStorage.setItem(
      "graphium-settings",
      JSON.stringify({
        features: { insights: true, worldGrounding: false },
        experimental: { atomLayer: false, synthesis: false, autoGrounding: true },
      }),
    );
    expect(isAutoGroundingEnabled()).toBe(false);
  });
});

describe("基本のモデル ＋ 機能ごとの上書き（空欄はいつも基本のモデル）", () => {
  beforeEach(() => {
    localStorage.clear();
  });
  const save = (v: Record<string, unknown>) =>
    localStorage.setItem("graphium-settings", JSON.stringify({ modelTiersV1: true, modelByFeatureV1: true, ...v }));

  it("上書きが空なら基本のモデル、それも空なら空文字（サーバーの既定）", () => {
    save({});
    expect(getStandardModelName()).toBe("");
    expect(getPreciseModelName()).toBe("");
    save({ model: "small" });
    expect(getStandardModelName()).toBe("small");
    expect(getPreciseModelName()).toBe("small");
  });

  it("資料から作る機能の欄が空なら基本のモデル（ナレッジ化の欄は挟まない）", () => {
    save({ model: "small", standardModel: "mid" });
    expect(getStandardModelName()).toBe("mid");
    expect(getPreciseModelName()).toBe("small");
  });

  it("資料から作る機能の欄を決めれば、そこだけが変わる", () => {
    save({ model: "small", standardModel: "mid", preciseModel: "strong" });
    expect(getStandardModelName()).toBe("mid");
    expect(getPreciseModelName()).toBe("strong");
  });
});

describe("手順の抽出と翻訳は、どちらも「資料から作る」のモデルとスイッチで動く", () => {
  beforeEach(() => {
    localStorage.clear();
  });
  const save = (v: Record<string, unknown>) =>
    localStorage.setItem("graphium-settings", JSON.stringify({ modelTiersV1: true, modelByFeatureV1: true, model: "small", standardModel: "mid", preciseModel: "strong", ...v }));

  it("オンなら、翻訳も手順の抽出も資料から作るモデル", () => {
    save({});
    expect(getTranslateModelName()).toBe("strong");
    expect(getProcedureModelName()).toBe("strong");
    expect(isTranslateEnabled()).toBe(true);
    expect(isProcedureExtractionEnabled()).toBe(true);
  });

  it("資料から作る欄が空なら、翻訳も手順の抽出も基本のモデル", () => {
    save({ preciseModel: "" });
    expect(getTranslateModelName()).toBe("small");
    expect(getProcedureModelName()).toBe("small");
  });

  it("ナレッジ化をオフにしても、翻訳と手順の抽出は出たまま、モデルも変わらない", () => {
    save({ standardTierEnabled: false });
    expect(isTranslateEnabled()).toBe(true);
    expect(isProcedureExtractionEnabled()).toBe(true);
    expect(getProcedureModelName()).toBe("strong");
  });

  it("資料から作るをオフにすると、ナレッジ化がオンでも翻訳と手順の抽出を出さない", () => {
    save({ preciseTierEnabled: false });
    expect(isTranslateEnabled()).toBe(false);
    expect(isProcedureExtractionEnabled()).toBe(false);
  });
});

describe("migrateModelTiers — 機能ごとの割り当てから 3 段へ（1 回だけ）", () => {
  const base = { model: "", chatSynthesisModel: "", insightModel: "", meetingAiModel: "", standardModel: "", preciseModel: "", modelTiersV1: false };

  it("何も決めていない人は何も変わらない", () => {
    expect(migrateModelTiers(base)).toEqual({ ...base, modelTiersV1: true });
  });

  it("デフォルトだけ決めていた人は、デフォルトのまま（全段がそのモデル）", () => {
    expect(migrateModelTiers({ ...base, model: "A" })).toMatchObject({ model: "A", standardModel: "", preciseModel: "" });
  });

  it("チャットを別にしていた人: 軽い処理はチャットのモデル、標準と精密（手順・計画）は元のデフォルト", () => {
    const m = migrateModelTiers({ ...base, model: "cheap", chatSynthesisModel: "chat" });
    expect(m).toMatchObject({ model: "chat", chatSynthesisModel: "", standardModel: "cheap", preciseModel: "" });
  });

  it("洞察モデルを決めていた人は、それが精密の段になる", () => {
    const m = migrateModelTiers({ ...base, model: "cheap", chatSynthesisModel: "chat", insightModel: "opus" });
    expect(m).toMatchObject({ model: "chat", standardModel: "cheap", preciseModel: "opus", insightModel: "" });
  });

  it("清書と要約が空欄で、移し替えで使うモデルが変わる人は、元のモデル（旧チャット）を清書の欄に書き込む", () => {
    expect(migrateModelTiers({ ...base, model: "cheap", chatSynthesisModel: "chat" }).meetingAiModel).toBe("chat");
    // 変わらない人は空欄のまま
    expect(migrateModelTiers({ ...base, model: "A" }).meetingAiModel).toBe("");
  });

  it("清書と要約の専用モデルはそのまま残す", () => {
    expect(migrateModelTiers({ ...base, model: "A", meetingAiModel: "M" }).meetingAiModel).toBe("M");
  });

  it("移し替え済みなら何もしない", () => {
    const done = { ...base, model: "X", chatSynthesisModel: "Y", modelTiersV1: true };
    expect(migrateModelTiers(done)).toBe(done);
  });

  it("読み込み時に移し替わり、チャットの使うモデルは変わらない", () => {
    localStorage.setItem("graphium-settings", JSON.stringify({ model: "cheap", chatSynthesisModel: "chat" }));
    const s = loadSettings();
    expect(s.model).toBe("chat");
    expect(s.standardModel).toBe("cheap");
    expect(s.modelTiersV1).toBe(true);
  });
});

describe("モデルの改名・削除への追従（設定はモデルを表示名で覚えている）", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("名前で覚えている項目は 10（3 段・チャット・旧チャット・埋め込み・照合・旧洞察・音声ノートの清書と要約・画像を AI で読む）", () => {
    expect([...MODEL_NAME_SETTING_KEYS].sort()).toEqual(
      ["chatModel", "chatSynthesisModel","embeddingModel", "groundingModel", "imageReadModel", "insightModel", "meetingAiModel", "model", "preciseModel", "standardModel"],
    );
  });

  it("改名: 古い名前を覚えている項目だけ新しい名前にする", () => {
    expect(followModelRename("GPT", "GPT", "GPT (work)", ["Claude"])).toBe("GPT (work)");
    expect(followModelRename("Claude", "GPT", "GPT (work)", ["Claude"])).toBe("Claude");
    expect(followModelRename("", "GPT", "GPT (work)", ["Claude"])).toBe("");
  });

  it("改名: 同じ名前のモデルがほかにも残るなら変えない（設定はそちらを指し続ける）", () => {
    expect(followModelRename("GPT", "GPT", "GPT (work)", ["GPT", "Claude"])).toBe("GPT");
  });

  it("改名: 新しい名前がほかのモデルと同じなら変えない（先に並ぶ別のモデルに黙って入れ替わるため）", () => {
    expect(followModelRename("GPT", "GPT", "Claude", ["Claude"])).toBe("GPT");
  });

  it("削除: 削除したモデルを覚えている項目は空（その項目の既定）に戻す", () => {
    expect(followModelDeletion("GPT", "GPT", ["Claude"])).toBe("");
    expect(followModelDeletion("Claude", "GPT", ["Claude"])).toBe("Claude");
  });

  it("削除: 同じ名前のモデルがほかにも残るなら変えない", () => {
    expect(followModelDeletion("GPT", "GPT", ["GPT"])).toBe("GPT");
  });

  it("名前で覚えている項目すべてに当て、ほかの設定と保存形式（名前の文字列）はそのまま", () => {
    localStorage.setItem(
      "graphium-settings",
      JSON.stringify({
        modelTiersV1: true,
        model: "GPT",
        standardModel: "GPT",
        preciseModel: "Claude",
        chatSynthesisModel: "GPT",
        embeddingModel: "Embed",
        groundingModel: "GPT",
        disabledTools: ["web_search"],
      }),
    );
    const before = loadSettings();
    const after = mapModelNameSettings(before, (v) => followModelRename(v, "GPT", "GPT (work)", ["Claude", "Embed"]));
    expect(after).toMatchObject({
      model: "GPT (work)",
      standardModel: "GPT (work)",
      preciseModel: "Claude",
      chatSynthesisModel: "GPT (work)",
      embeddingModel: "Embed",
      groundingModel: "GPT (work)",
      disabledTools: ["web_search"],
    });
    // 元のオブジェクトは書き換えない
    expect(before.model).toBe("GPT");
  });

  it("何も変わらなければ同じオブジェクトを返す（呼び出し側は保存を省ける）", () => {
    const settings = loadSettings();
    expect(mapModelNameSettings(settings, (v) => followModelDeletion(v, "GPT", []))).toBe(settings);
  });

  it("見つからない名前: 一覧に無い名前だけ。空は対象外", () => {
    expect(isMissingModelName("Deleted model", ["GPT", "Claude"])).toBe(true);
    expect(isMissingModelName("GPT", ["GPT", "Claude"])).toBe(false);
    expect(isMissingModelName("", ["GPT"])).toBe(false);
  });

  it("見つからない名前: 一覧を読めていない（null）・1 件も無いときは判定しない（保存で設定を消さない）", () => {
    expect(isMissingModelName("GPT", null)).toBe(false);
    expect(isMissingModelName("GPT", [])).toBe(false);
  });
});

describe("isUnsupportedEmbeddingModelName", () => {
  const availableNames = ["GPT (OpenAI)", "Claude (Anthropic)"];
  const embeddingCapableNames = ["GPT (OpenAI)"];

  it("空は対象外", () => {
    expect(isUnsupportedEmbeddingModelName("", embeddingCapableNames, availableNames)).toBe(false);
  });

  it("埋め込みに使えるモデルの中にあれば false", () => {
    expect(isUnsupportedEmbeddingModelName("GPT (OpenAI)", embeddingCapableNames, availableNames)).toBe(false);
  });

  it("一覧のどのモデルにも無い名前は false（isMissingModelName の表示を優先する）", () => {
    expect(isUnsupportedEmbeddingModelName("Deleted model", embeddingCapableNames, availableNames)).toBe(false);
  });

  it("一覧にはあるが埋め込みに使えない種類なら true", () => {
    expect(isUnsupportedEmbeddingModelName("Claude (Anthropic)", embeddingCapableNames, availableNames)).toBe(true);
  });

  it("一覧を読めていない（null）ときは判定しない", () => {
    expect(isUnsupportedEmbeddingModelName("Claude (Anthropic)", null, availableNames)).toBe(false);
  });

  it("埋め込みに使えるモデルが 0 件でも、一覧にあるモデルなら判定する", () => {
    // isMissingModelName と違い、embeddingCapableNames の空配列はガードにならない
    expect(isUnsupportedEmbeddingModelName("Claude (Anthropic)", [], availableNames)).toBe(true);
  });
});

describe("addLLMModel — 表示名の重複", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("同じ名前のモデルが既にあれば断る", () => {
    addLLMModel({ name: "GPT", provider: "openai", modelId: "gpt-4o", apiKey: "k", apiBase: null });
    expect(() =>
      addLLMModel({ name: "GPT", provider: "anthropic", modelId: "claude", apiKey: "k2", apiBase: null }),
    ).toThrowError(DUPLICATE_MODEL_NAME_ERROR);
    // 断ったので 1 件のまま
    expect(getLLMModels()).toHaveLength(1);
  });

  it("違う名前なら追加できる", () => {
    addLLMModel({ name: "GPT", provider: "openai", modelId: "gpt-4o", apiKey: "k", apiBase: null });
    addLLMModel({ name: "Claude", provider: "anthropic", modelId: "claude", apiKey: "k2", apiBase: null });
    expect(getLLMModels()).toHaveLength(2);
  });
});

describe("getXxxLLMModel — 空・ある・見つからない・回り道の先が見つからない（Web 版で古いモデル名のとき黙って別のモデルへ回さない）", () => {
  const model = (name: string): LLMModelConfig => ({
    id: name,
    name,
    provider: "openai-compatible",
    modelId: name,
    apiKey: "key",
    apiBase: null,
  });

  beforeEach(() => {
    localStorage.clear();
  });

  function setModels(models: LLMModelConfig[]): void {
    localStorage.setItem(LLM_MODELS_KEY, JSON.stringify(models));
  }

  function setSettings(settings: Record<string, unknown>): void {
    // 移し替え済みの形で置く（移し替えそのものは migrateModelTiers / migrateModelByFeature のテストで見る）
    localStorage.setItem("graphium-settings", JSON.stringify({ modelTiersV1: true, modelByFeatureV1: true, ...settings }));
  }

  describe("getDefaultLLMModel（settings.model）", () => {
    it("空: 先頭のモデルにフォールバックする（初回起動時の既存挙動）", () => {
      setModels([model("First"), model("Second")]);
      setSettings({ model: "" });
      expect(getDefaultLLMModel()?.name).toBe("First");
    });

    it("ある: 一致するモデルを返す", () => {
      setModels([model("First"), model("Second")]);
      setSettings({ model: "Second" });
      expect(getDefaultLLMModel()?.name).toBe("Second");
    });

    it("見つからない: 名前があるのに一覧に無い（改名・削除後の古い名前）→ undefined（先頭へ回さない）", () => {
      setModels([model("First"), model("Second")]);
      setSettings({ model: "Deleted" });
      expect(getDefaultLLMModel()).toBeUndefined();
    });

    it("モデルが 1 件も無い: 今のまま undefined", () => {
      setModels([]);
      setSettings({ model: "Anything" });
      expect(getDefaultLLMModel()).toBeUndefined();
    });
  });

  describe("getChatSynthesisLLMModel / getAgenticSearchLLMModel（チャットのモデル → default、じっくり調べるもチャットのモデル → default）", () => {
    it("古い設定に chatSynthesisModel が残っていても読まず、チャットは default を使う", () => {
      setModels([model("Default"), model("Chat")]);
      setSettings({ model: "Default", chatSynthesisModel: "Chat" });
      expect(getChatSynthesisLLMModel()?.name).toBe("Default");
      expect(getChatSynthesisModelName()).toBe("Default");
    });

    it("チャットのモデルを選ぶと、チャットの回答だけがそのモデルになる（ほかの機能のモデルは変わらない）", () => {
      setModels([model("Default"), model("Smart")]);
      setSettings({ model: "Default", chatModel: "Smart" });
      expect(getChatSynthesisLLMModel()?.name).toBe("Smart");
      expect(getChatSynthesisModelName()).toBe("Smart");
      expect(getDefaultLLMModel()?.name).toBe("Default");
      expect(getStandardModelName()).toBe("Default");
      expect(getPreciseModelName()).toBe("Default");
    });

    it("チャットのモデルを選ぶと、じっくり調べるときもそのモデルで答える（資料から作る欄は使わない）", () => {
      setModels([model("Default"), model("Strong"), model("Smart")]);
      setSettings({ model: "Default", preciseModel: "Strong", chatModel: "Smart" });
      expect(getAgenticSearchLLMModel()?.name).toBe("Smart");
      expect(getAgenticSearchModelName()).toBe("Smart");
    });

    it("チャットのモデルの名前が一覧に無いときは、default へ黙って回さない", () => {
      setModels([model("Default")]);
      setSettings({ model: "Default", chatModel: "Gone" });
      expect(getChatSynthesisLLMModel()).toBeUndefined();
      expect(getAgenticSearchLLMModel()).toBeUndefined();
    });

    it("チャットのモデルが空なら、じっくり調べるときも基本のモデル（ほかの欄は使わない）", () => {
      setModels([model("Default"), model("Mid"), model("Strong")]);
      setSettings({ model: "Default", standardModel: "Mid", preciseModel: "Strong" });
      expect(getAgenticSearchLLMModel()?.name).toBe("Default");
      expect(getAgenticSearchModelName()).toBe("Default");
    });
  });

  describe("getStandardLLMModel / getPreciseLLMModel（それぞれの欄 → default）", () => {
    it("空: どちらも default に落ちる（資料から作る欄は標準の欄を挟まない）", () => {
      setModels([model("Default"), model("Mid")]);
      setSettings({ model: "Default", standardModel: "Mid", preciseModel: "" });
      expect(getStandardLLMModel()?.name).toBe("Mid");
      expect(getPreciseLLMModel()?.name).toBe("Default");
    });

    it("ある: 一致するモデルを返す", () => {
      setModels([model("Default"), model("Strong")]);
      setSettings({ model: "Default", preciseModel: "Strong" });
      expect(getPreciseLLMModel()?.name).toBe("Strong");
      expect(getStandardLLMModel()?.name).toBe("Default");
    });

    it("見つからない: preciseModel が古い名前 → undefined（基本のモデルへ黙って回さない）", () => {
      setModels([model("Default")]);
      setSettings({ model: "Default", preciseModel: "Deleted" });
      expect(getPreciseLLMModel()).toBeUndefined();
    });
  });

  describe("getGroundingLLMModel（いつも default。v0.125 で専用の選択欄を外した）", () => {
    it("古い設定に groundingModel が残っていても読まず、default を使う", () => {
      setModels([model("Default"), model("Grounding")]);
      setSettings({ model: "Default", groundingModel: "Grounding" });
      expect(getGroundingLLMModel()?.name).toBe("Default");
    });
  });

  describe("getEmbeddingLLMModel（embeddingModel → default）", () => {
    it("空: default にフォールバックする", () => {
      setModels([model("Default")]);
      setSettings({ model: "Default", embeddingModel: "" });
      expect(getEmbeddingLLMModel()?.name).toBe("Default");
    });

    it("ある: 一致するモデルを返す", () => {
      setModels([model("Default"), model("Embed")]);
      setSettings({ model: "Default", embeddingModel: "Embed" });
      expect(getEmbeddingLLMModel()?.name).toBe("Embed");
    });

    it("見つからない: embeddingModel が古い名前 → undefined（default へ回さない）", () => {
      setModels([model("Default")]);
      setSettings({ model: "Default", embeddingModel: "Deleted" });
      expect(getEmbeddingLLMModel()).toBeUndefined();
    });

    it("回り道の先が見つからない: embeddingModel が空で、default（settings.model）も古い名前 → undefined", () => {
      setModels([model("Other")]);
      setSettings({ model: "Deleted", embeddingModel: "" });
      expect(getEmbeddingLLMModel()).toBeUndefined();
    });
  });
});

describe("loadSettings: newNotesOnA4（新しいノートを A4 の幅で始める）", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("未保存・項目なしの古い設定・壊れた値は OFF", () => {
    expect(loadSettings().newNotesOnA4).toBe(false);
    localStorage.setItem("graphium-settings", JSON.stringify({ model: "x" }));
    expect(loadSettings().newNotesOnA4).toBe(false);
    localStorage.setItem("graphium-settings", JSON.stringify({ newNotesOnA4: "yes" }));
    expect(loadSettings().newNotesOnA4).toBe(false);
  });

  it("true を保存すれば ON で読める", () => {
    localStorage.setItem("graphium-settings", JSON.stringify({ newNotesOnA4: true }));
    expect(loadSettings().newNotesOnA4).toBe(true);
  });
});

describe("features.asterism — Asterism 連携トグル（オプトイン）", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("初回起動・features キー無し・キー欠損のいずれも false", () => {
    expect(loadSettings().features?.asterism).toBe(false);
    localStorage.setItem("graphium-settings", JSON.stringify({}));
    expect(loadSettings().features?.asterism).toBe(false);
    localStorage.setItem("graphium-settings", JSON.stringify({ features: { claims: true } }));
    expect(loadSettings().features?.asterism).toBe(false);
    expect(isAsterismEnabled()).toBe(false);
  });

  it("boolean 以外は false に倒し、true はそのまま読む", () => {
    localStorage.setItem("graphium-settings", JSON.stringify({ features: { asterism: "yes" } }));
    expect(loadSettings().features?.asterism).toBe(false);
    localStorage.setItem("graphium-settings", JSON.stringify({ features: { asterism: true } }));
    expect(loadSettings().features?.asterism).toBe(true);
    expect(isAsterismEnabled()).toBe(true);
  });
});

describe("asterism — Asterism 連携の受け口設定", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  const EMPTY = { vocabBaseIri: "", claimBaseIri: "", typeSlugs: { observation: "", interpretation: "", rule: "", judgment: "" } };

  it("推奨値の中身", () => {
    expect(ASTERISM_RECOMMENDED).toEqual({
      vocabBaseIri: "https://kumagallium.github.io/asterism/vocab/shared#",
      claimBaseIri: DEFAULT_CLAIM_BASE_IRI,
      typeSlugs: { observation: "sosa:Observation", interpretation: "interpretation", rule: "rule", judgment: "judgment" },
    });
  });

  it("設定なし・キー欠損は推奨値が既定", () => {
    expect(loadSettings().asterism).toEqual(ASTERISM_RECOMMENDED);
    localStorage.setItem("graphium-settings", JSON.stringify({ model: "x" }));
    expect(loadSettings().asterism).toEqual(ASTERISM_RECOMMENDED);
  });

  it("文字列 \"\" は利用者が消した状態として尊重し、キー欠損・非文字列は推奨値", () => {
    expect(normalizeAsterismSettings({ claimBaseIri: "" }).claimBaseIri).toBe("");
    expect(normalizeAsterismSettings({ vocabBaseIri: "", typeSlugs: { rule: "" } })).toEqual({
      ...ASTERISM_RECOMMENDED,
      vocabBaseIri: "",
      typeSlugs: { ...ASTERISM_RECOMMENDED.typeSlugs, rule: "" },
    });
    expect(normalizeAsterismSettings({ claimBaseIri: 1 }).claimBaseIri).toBe(DEFAULT_CLAIM_BASE_IRI);
    expect(normalizeAsterismSettings({}).claimBaseIri).toBe(DEFAULT_CLAIM_BASE_IRI);
  });

  it("語・型を全て空にして保存したら、再読み込みでも空のまま尊重される", () => {
    localStorage.setItem(
      "graphium-settings",
      JSON.stringify({
        asterism: {
          vocabBaseIri: "",
          claimBaseIri: "https://example.org/claim/",
          typeSlugs: { observation: "", interpretation: "", rule: "", judgment: "" },
        },
      }),
    );
    expect(loadSettings().asterism).toEqual({
      vocabBaseIri: "",
      claimBaseIri: "https://example.org/claim/",
      typeSlugs: { observation: "", interpretation: "", rule: "", judgment: "" },
    });
  });

  it("部分的に壊れた値は推奨値で補い、前後空白を trim する", () => {
    expect(
      normalizeAsterismSettings({
        vocabBaseIri: "  https://example.org/vocab#  ",
        claimBaseIri: "  https://example.org/claim/ ",
        typeSlugs: { observation: 1, rule: " rule2 ", judgment: null },
      }),
    ).toEqual({
      vocabBaseIri: "https://example.org/vocab#",
      claimBaseIri: "https://example.org/claim/",
      typeSlugs: { observation: "sosa:Observation", interpretation: "interpretation", rule: "rule2", judgment: "judgment" },
    });
    expect(normalizeAsterismSettings({ typeSlugs: "oops" })).toEqual(ASTERISM_RECOMMENDED);
    expect(normalizeAsterismSettings(null)).toEqual(ASTERISM_RECOMMENDED);
    expect(EMPTY.claimBaseIri).toBe("");
  });

  it("保存済みの asterism を loadSettings が正規化して返す", () => {
    localStorage.setItem(
      "graphium-settings",
      JSON.stringify({ asterism: { vocabBaseIri: " https://a.example/# ", typeSlugs: { rule: " r " } } }),
    );
    expect(loadSettings().asterism.vocabBaseIri).toBe("https://a.example/#");
    expect(loadSettings().asterism.typeSlugs.rule).toBe("r");
  });

  it("MODEL_NAME_SETTING_KEYS に asterism は含まれない", () => {
    expect((MODEL_NAME_SETTING_KEYS as readonly string[]).includes("asterism")).toBe(false);
  });
});

describe("fillAsterismRecommendedIfEmpty", () => {
  const empty = { vocabBaseIri: "", claimBaseIri: "", typeSlugs: { observation: "", interpretation: "", rule: "", judgment: "" } };
  it("語が全部空なら推奨値で埋める（知見の基底も既定に）", () => {
    const r = fillAsterismRecommendedIfEmpty(empty);
    expect(r.vocabBaseIri).toBe(ASTERISM_RECOMMENDED.vocabBaseIri);
    expect(r.typeSlugs).toEqual(ASTERISM_RECOMMENDED.typeSlugs);
    expect(r.claimBaseIri).toBe(ASTERISM_RECOMMENDED.claimBaseIri);
  });
  it("語が 1 つでも入っていれば触らない（空の知見の基底だけ既定に）", () => {
    const mine = { ...empty, typeSlugs: { ...empty.typeSlugs, rule: "my_rule" } };
    const r = fillAsterismRecommendedIfEmpty(mine);
    expect(r.typeSlugs.rule).toBe("my_rule");
    expect(r.typeSlugs.judgment).toBe("");
    expect(r.claimBaseIri).toBe(ASTERISM_RECOMMENDED.claimBaseIri);
  });
  it("利用者が入れた知見の基底は残す", () => {
    const r = fillAsterismRecommendedIfEmpty({ ...empty, claimBaseIri: "https://example.net/c/" });
    expect(r.claimBaseIri).toBe("https://example.net/c/");
  });
});

describe("会議の文字起こし設定", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("清書と要約のモデル: 専用 → 基本の順に選ぶ（ほかの機能の欄やチャットには回さない）", () => {
    const base = JSON.parse(JSON.stringify(loadSettings()));
    const save = (patch: Record<string, unknown>) =>
      localStorage.setItem("graphium-settings", JSON.stringify({ ...base, ...patch }));
    save({ model: "Default", meetingAiModel: "" });
    expect(getMeetingAiModelName()).toBe("Default");
    save({ model: "Default", chatModel: "Chat", standardModel: "Mid", preciseModel: "Precise", meetingAiModel: "" });
    expect(getMeetingAiModelName()).toBe("Default");
    save({ model: "Default", chatModel: "Chat", meetingAiModel: "Strong" });
    expect(getMeetingAiModelName()).toBe("Strong");
    expect(getMeetingSettings().aiModel).toBe("Strong");
  });

  it("清書と要約のモデルも setter で保存でき、ほかの設定を壊さない", () => {
    setMeetingSettings({ meetingVocabulary: "熱電" });
    setMeetingSettings({ meetingAiModel: "Strong" });
    expect(getMeetingSettings()).toMatchObject({ vocabulary: "熱電", aiModel: "Strong" });
  });

  it("音声ノートの AI のスイッチも setter で保存できる", () => {
    setMeetingSettings({ meetingAiEnabled: false });
    expect(getMeetingSettings().aiEnabled).toBe(false);
    expect(isMeetingAiEnabled()).toBe(false);
    setMeetingSettings({ meetingAiEnabled: true });
    expect(getMeetingSettings().aiEnabled).toBe(true);
  });

  it("必ず伏せる語も setter で保存できる", () => {
    setMeetingSettings({ meetingMaskTerms: "田中, 佐藤" });
    expect(getMeetingSettings().maskTerms).toBe("田中, 佐藤");
  });

  it("未保存なら large-v3-turbo / auto / ON", () => {
    expect(getMeetingSettings()).toEqual({ modelSize: "large-v3-turbo", language: "auto", liveTranscribe: true, vocabulary: "", aiModel: "", aiEnabled: true, maskTerms: "" });
  });

  it("保存済み設定に項目が無い（既存ユーザー）・壊れた値は small（旧既定）に倒れる", () => {
    localStorage.setItem("graphium-settings", JSON.stringify({ model: "x", meetingModelSize: "huge", meetingLanguage: 3 }));
    expect(getMeetingSettings()).toEqual({ modelSize: "small", language: "auto", liveTranscribe: true, vocabulary: "", aiModel: "", aiEnabled: true, maskTerms: "" });
  });

  it("保存済みの small は small のまま・用語は保存される", () => {
    localStorage.setItem("graphium-settings", JSON.stringify({ meetingModelSize: "small" }));
    setMeetingSettings({ meetingVocabulary: "熱電, ZT" });
    expect(getMeetingSettings()).toMatchObject({ modelSize: "small", vocabulary: "熱電, ZT" });
  });

  it("setter は他の設定を壊さず 1 項目ずつ保存する", () => {
    localStorage.setItem("graphium-settings", JSON.stringify({ model: "keep" }));
    setMeetingSettings({ meetingModelSize: "base" });
    setMeetingSettings({ meetingLiveTranscribe: false });
    expect(getMeetingSettings()).toEqual({ modelSize: "base", language: "auto", liveTranscribe: false, vocabulary: "", aiModel: "", aiEnabled: true, maskTerms: "" });
    expect(loadSettings().model).toBe("keep");
  });
});

describe("features.sourceSummaries — 資料の要約ページ（オプトイン）", () => {
  it("キーが無い既存ユーザーも false（取り込みの AI 呼び出しを黙って増やさない）。保存値があればそれに従う", () => {
    localStorage.setItem("graphium-settings", JSON.stringify({ features: { claims: true } }));
    expect(loadSettings().features?.sourceSummaries).toBe(false);
    localStorage.setItem("graphium-settings", JSON.stringify({ features: { claims: true, sourceSummaries: true } }));
    expect(loadSettings().features?.sourceSummaries).toBe(true);
  });
});

describe("機能ごとのスイッチ（ナレッジ化・資料から作る・音声ノートの AI）", () => {
  beforeEach(() => localStorage.clear());
  const save = (v: Record<string, unknown>) =>
    localStorage.setItem("graphium-settings", JSON.stringify({ modelTiersV1: true, modelByFeatureV1: true, claimsOptInV1: true, features: { claims: true, insights: true }, ...v }));

  it("未保存（新規も既存も）はどれもオン。機能は今までどおり", () => {
    save({});
    expect(isStandardTierEnabled()).toBe(true);
    expect(isPreciseTierEnabled()).toBe(true);
    expect(isMeetingAiEnabled()).toBe(true);
    expect(isClaimsEnabled()).toBe(true);
    expect(isAtomLayerEnabled()).toBe(true);
  });

  it("ナレッジ化をオフにすると、知見とそれに乗る洞察も使わない", () => {
    save({ standardTierEnabled: false });
    expect(isStandardTierEnabled()).toBe(false);
    expect(isClaimsEnabled()).toBe(false);
    expect(isAtomLayerEnabled()).toBe(false);
  });

  it("資料から作るをオフにしても、洞察・「じっくり調べてから答える」・音声ノートの AI は変わらない", () => {
    save({ preciseTierEnabled: false, experimental: { agenticSearch: true } });
    expect(isPreciseTierEnabled()).toBe(false);
    expect(isClaimsEnabled()).toBe(true);
    expect(isAtomLayerEnabled()).toBe(true);
    expect(isAgenticSearchEnabled()).toBe(true);
    expect(isMeetingAiEnabled()).toBe(true);
  });

  it("「じっくり調べてから答える」は experimental.agenticSearch だけで決まる", () => {
    save({ experimental: { agenticSearch: false } });
    expect(isAgenticSearchEnabled()).toBe(false);
    save({ preciseTierEnabled: false, standardTierEnabled: false, experimental: { agenticSearch: true } });
    expect(isAgenticSearchEnabled()).toBe(true);
  });

  it("音声ノートの AI はそれ専用のスイッチで切る（資料から作る機能は変わらない）", () => {
    save({ meetingAiEnabled: false });
    expect(isMeetingAiEnabled()).toBe(false);
    expect(isPreciseTierEnabled()).toBe(true);
  });

  it("スイッチをオフにしてもモデル名は残る（オンに戻したとき選び直さなくてよい）", () => {
    save({ standardTierEnabled: false, standardModel: "mid", preciseTierEnabled: false, preciseModel: "strong", meetingAiEnabled: false, meetingAiModel: "voice" });
    expect(getStandardModelName()).toBe("mid");
    expect(getPreciseModelName()).toBe("strong");
    expect(getMeetingAiModelName()).toBe("voice");
  });
});

describe("migrateModelByFeature — 3 段から機能ごとの上書きへ（1 回だけ）", () => {
  const empty = {
    model: "",
    standardModel: "",
    preciseModel: "",
    meetingAiModel: "",
    chatModel: "",
    standardTierEnabled: true,
    preciseTierEnabled: true,
    meetingAiEnabled: true,
    memoConnectionsAi: true,
    agenticSearch: false,
    insights: false,
    modelByFeatureV1: false,
  };

  it("高度をオフにしていた人は、関連メモの AI がオフで引き継がれる（自動で送り始めない）。オンの人はそのまま", () => {
    expect(migrateModelByFeature({ ...empty, preciseTierEnabled: false }).memoConnectionsAi).toBe(false);
    expect(migrateModelByFeature({ ...empty }).memoConnectionsAi).toBe(true);
    expect(migrateModelByFeature({ ...empty, memoConnectionsAi: false }).memoConnectionsAi).toBe(false);
  });

  it("両方の段がオフの人は、選んであった高度のモデル名が残る", () => {
    const out = migrateModelByFeature({ ...empty, model: "B", standardModel: "S", preciseModel: "P", standardTierEnabled: false, preciseTierEnabled: false });
    expect(out.preciseModel).toBe("P");
    expect(out.preciseTierEnabled).toBe(false);
  });

  it("印が付いていれば何も変えない", () => {
    const done = { ...empty, model: "B", standardModel: "S", preciseTierEnabled: false, agenticSearch: true, insights: true, modelByFeatureV1: true };
    expect(migrateModelByFeature(done)).toBe(done);
  });

  it("高度が空で標準を決めていた人は、資料から作る欄と清書の欄が標準のモデルになる", () => {
    const m = migrateModelByFeature({ ...empty, model: "B", standardModel: "X" });
    expect(m).toMatchObject({ model: "B", standardModel: "X", preciseModel: "X", meetingAiModel: "X", modelByFeatureV1: true });
  });

  it("3 つとも空なら、すべて空のまま", () => {
    expect(migrateModelByFeature(empty)).toEqual({ ...empty, modelByFeatureV1: true });
  });

  it("高度と標準が別々なら、それぞれの欄に残る", () => {
    const m = migrateModelByFeature({ ...empty, model: "B", standardModel: "S", preciseModel: "P" });
    expect(m).toMatchObject({ preciseModel: "P", standardModel: "S" });
  });

  it("高度の段だけオフだった人は、標準のモデルで翻訳を残し、清書・じっくり調べる・洞察はオフにする", () => {
    const m = migrateModelByFeature({ ...empty, model: "B", standardModel: "S", preciseModel: "P", preciseTierEnabled: false, agenticSearch: true, insights: true });
    expect(m).toMatchObject({ preciseModel: "S", preciseTierEnabled: true, meetingAiEnabled: false, agenticSearch: false, insights: false, chatModel: "" });
  });

  it("高度の段だけオフだった人は、画像を AI で読むモデルが変わらない（自動で送る先を入れ替えない）", () => {
    // 画像の読みは、段のスイッチを見ずに高度の段のモデルを最初の候補にしていた
    const before = { ...empty, model: "B", standardModel: "S", preciseModel: "P", preciseTierEnabled: false };
    expect(migrateModelByFeature(before)).toMatchObject({ preciseModel: "S", imageReadModel: "P" });
    // 標準が空（＝基本のモデル）でも同じ
    expect(migrateModelByFeature({ ...before, standardModel: "" })).toMatchObject({ preciseModel: "", imageReadModel: "P" });
    // 自分で選んであった人はそのまま
    expect(migrateModelByFeature({ ...before, imageReadModel: "V" }).imageReadModel).toBe("V");
  });

  it("画像を読むモデルが変わらない人には、素材を読むモデルの欄を書かない", () => {
    const cases = [
      { ...empty, model: "B", standardModel: "S", preciseModel: "P" },
      { ...empty, model: "B", standardModel: "S" },
      { ...empty, model: "B", preciseModel: "P" },
      { ...empty, model: "B", standardModel: "S", preciseTierEnabled: false },
      { ...empty, model: "B", standardModel: "S", preciseModel: "S", preciseTierEnabled: false },
      { ...empty, model: "B", standardModel: "S", preciseModel: "P", standardTierEnabled: false, preciseTierEnabled: false },
      { ...empty, model: "B", standardModel: "S", preciseModel: "P", standardTierEnabled: false },
    ];
    for (const f of cases) {
      const m = migrateModelByFeature(f);
      expect(m).not.toHaveProperty("imageReadModel");
      // 画像を読むときの最初の候補: これまで 高度 → 標準 → 基本、これから 資料から作る欄 → 基本
      expect(m.preciseModel || m.model).toBe(f.preciseModel || f.standardModel || f.model);
    }
  });

  it("両方の段がオフだった人は、資料から作る機能もオフのまま", () => {
    const m = migrateModelByFeature({ ...empty, standardTierEnabled: false, preciseTierEnabled: false });
    expect(m).toMatchObject({ standardTierEnabled: false, preciseTierEnabled: false });
  });

  it("清書の専用モデルが空なら高度のモデルを書き、専用があればそのまま", () => {
    expect(migrateModelByFeature({ ...empty, model: "B", preciseModel: "P" }).meetingAiModel).toBe("P");
    expect(migrateModelByFeature({ ...empty, model: "B", preciseModel: "P", meetingAiModel: "M" }).meetingAiModel).toBe("M");
  });

  it("じっくり調べるがオンでチャットのモデルが空なら、高度のモデルをチャットの欄に書く（オフなら空のまま）", () => {
    const f = { ...empty, model: "B", preciseModel: "P" };
    expect(migrateModelByFeature({ ...f, agenticSearch: true }).chatModel).toBe("P");
    expect(migrateModelByFeature({ ...f, agenticSearch: false }).chatModel).toBe("");
  });

  it("2 回掛けても結果が同じ", () => {
    const once = migrateModelByFeature({ ...empty, model: "B", standardModel: "S", preciseModel: "P", agenticSearch: true, insights: true });
    expect(migrateModelByFeature(once)).toEqual(once);
  });
});

describe("loadSettings — 3 段のころの設定を引き継いでも、各機能のモデルは変わらない", () => {
  beforeEach(() => localStorage.clear());

  // 3 段のころの形（modelByFeatureV1 の印が無い）で置く
  const saveOld = (v: Record<string, unknown>) =>
    localStorage.setItem("graphium-settings", JSON.stringify({ modelTiersV1: true, claimsOptInV1: true, ...v }));
  const names = () => ({
    knowledge: getStandardModelName(),
    documents: getPreciseModelName(),
    procedure: getProcedureModelName(),
    translate: getTranslateModelName(),
    meeting: getMeetingAiModelName(),
    agentic: getAgenticSearchModelName(),
  });
  // 保存し直して読み直しても同じこと
  const expectAfterResave = (expected: ReturnType<typeof names>) => {
    saveSettings(loadSettings());
    expect(JSON.parse(localStorage.getItem("graphium-settings") ?? "{}").modelByFeatureV1).toBe(true);
    expect(names()).toEqual(expected);
  };

  it("高度の段だけオフにしていた人は、素材の画像を AI で読むモデルが変わらない（保存し直しても同じ）", () => {
    // 画像の読みは、段のスイッチを見ずに 高度 → 標準 → 基本 の順で選んでいた
    saveOld({ model: "B", standardModel: "S", preciseModel: "P", preciseTierEnabled: false });
    const firstChoice = () => loadSettings().imageReadModel || getPreciseModelName();
    expect(getPreciseModelName()).toBe("S");
    expect(firstChoice()).toBe("P");
    saveSettings(loadSettings());
    expect(firstChoice()).toBe("P");
    // ふつうの人（高度がオン）には、素材を読むモデルの欄を書かない
    localStorage.clear();
    saveOld({ model: "B", standardModel: "S", preciseModel: "P" });
    expect(loadSettings().imageReadModel).toBeUndefined();
    expect(firstChoice()).toBe("P");
  });

  it("標準だけ決めていた人は、高度で動いていた機能も標準のモデルのまま", () => {
    saveOld({ model: "B", standardModel: "S" });
    const expected = { knowledge: "S", documents: "S", procedure: "S", translate: "S", meeting: "S", agentic: "B" };
    expect(names()).toEqual(expected);
    expectAfterResave(expected);
  });

  it("高度を決めてじっくり調べるをオンにしていた人は、その回答も同じモデルのまま", () => {
    saveOld({ model: "B", preciseModel: "P", experimental: { agenticSearch: true } });
    const expected = { knowledge: "B", documents: "P", procedure: "P", translate: "P", meeting: "P", agentic: "P" };
    expect(names()).toEqual(expected);
    expect(isAgenticSearchEnabled()).toBe(true);
    expectAfterResave(expected);
    expect(isAgenticSearchEnabled()).toBe(true);
  });

  it("高度の段をオフにしていた人は、翻訳が標準のモデルで残り、止めていた機能はオフのまま", () => {
    saveOld({ model: "B", standardModel: "S", preciseModel: "P", preciseTierEnabled: false, experimental: { agenticSearch: true }, features: { claims: true, insights: true } });
    const check = () => {
      expect(getTranslateModelName()).toBe("S");
      expect(getProcedureModelName()).toBe("S");
      expect(isTranslateEnabled()).toBe(true);
      expect(isMeetingAiEnabled()).toBe(false);
      expect(isAgenticSearchEnabled()).toBe(false);
      expect(isClaimsEnabled()).toBe(true);
      expect(isAtomLayerEnabled()).toBe(false);
    };
    check();
    saveSettings(loadSettings());
    check();
  });
});

describe("厳選サーバーの確認の免除（skipApproval からの読み替え）", () => {
  beforeEach(() => localStorage.clear());

  const save = (mcpServers: unknown[]) => localStorage.setItem("graphium-settings", JSON.stringify({ mcpServers }));

  it("以前の版が skipApproval で保存した Tavily は、検索の道具だけの免除に読み替える", () => {
    save([{ type: "remote", id: "t", name: "tavily", url: "https://mcp.tavily.com/mcp/", transport: "streamable-http", apiKey: "k", enabled: true, skipApproval: true }]);
    const s = loadSettings().mcpServers[0];
    expect(s.skipApproval).toBeUndefined();
    expect(s.approvalFreeTools).toEqual(["tavily-search", "tavily_search"]);
    expect(s.type === "remote" && s.apiKey).toBe("k");
  });

  it("利用者が自分で付けた別サーバーの skipApproval はそのまま", () => {
    save([{ type: "remote", id: "x", name: "x", url: "https://other.example/mcp", transport: "sse", enabled: true, skipApproval: true }]);
    expect(loadSettings().mcpServers[0].skipApproval).toBe(true);
  });

  it("免除の一覧を持つサーバーに利用者が付けた skipApproval は残る", () => {
    save([{ type: "remote", id: "t", name: "tavily", url: "https://mcp.tavily.com/mcp/", transport: "streamable-http", enabled: true, skipApproval: true, approvalFreeTools: ["tavily-search"] }]);
    const s = loadSettings().mcpServers[0];
    expect(s.skipApproval).toBe(true);
    expect(s.approvalFreeTools).toEqual(["tavily-search"]);
  });
});

describe("文字起こしモデルの「自動では取り直さない」印", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("既定は印なし。付ける・外すが保存され、ほかの設定は変わらない", async () => {
    const { isMeetingModelAutoDownloadDeclined, setMeetingModelAutoDownloadDeclined } = await import("./store");
    setMeetingSettings({ meetingVocabulary: "ゼーベック" });
    expect(isMeetingModelAutoDownloadDeclined("large-v3-turbo")).toBe(false);
    setMeetingModelAutoDownloadDeclined("large-v3-turbo", true);
    expect(isMeetingModelAutoDownloadDeclined("large-v3-turbo")).toBe(true);
    expect(isMeetingModelAutoDownloadDeclined("small")).toBe(false);
    expect(getMeetingSettings().vocabulary).toBe("ゼーベック");
    // 読み直しても残る
    expect(loadSettings().meetingAutoDownloadDeclined).toEqual(["large-v3-turbo"]);
    setMeetingModelAutoDownloadDeclined("large-v3-turbo", false);
    expect(isMeetingModelAutoDownloadDeclined("large-v3-turbo")).toBe(false);
    // 空になったらキーごと持たない
    expect("meetingAutoDownloadDeclined" in loadSettings()).toBe(false);
  });

  it("壊れた値は無視する", async () => {
    const { isMeetingModelAutoDownloadDeclined } = await import("./store");
    localStorage.setItem("graphium-settings", JSON.stringify({ meetingAutoDownloadDeclined: ["huge", 3, "small"] }));
    expect(isMeetingModelAutoDownloadDeclined("small")).toBe(true);
    expect(isMeetingModelAutoDownloadDeclined("base")).toBe(false);
  });

  it("配列でない控えでは投げない", async () => {
    const { isMeetingModelAutoDownloadDeclined } = await import("./store");
    for (const value of [-1, 5, true, { toString: 1 }]) {
      localStorage.setItem("graphium-settings", JSON.stringify({ meetingAutoDownloadDeclined: value }));
      expect(isMeetingModelAutoDownloadDeclined("small")).toBe(false);
    }
  });
});

describe("aiImageRead — 入れた画像を AI でも読む", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("既定はオフ。保存された値が true そのもの以外（文字列・数・配列）ならオフのまま", async () => {
    const { isAiImageReadEnabled, setAiImageReadEnabled } = await import("./store");
    expect(isAiImageReadEnabled()).toBe(false);
    for (const bad of ["true", 1, [true], {}, null]) {
      localStorage.setItem("graphium-settings", JSON.stringify({ aiImageRead: bad }));
      expect(isAiImageReadEnabled()).toBe(false);
    }
    localStorage.setItem("graphium-settings", "{壊れた JSON");
    expect(isAiImageReadEnabled()).toBe(false);
    setAiImageReadEnabled(true);
    expect(isAiImageReadEnabled()).toBe(true);
    setAiImageReadEnabled(false);
    expect("aiImageRead" in loadSettings()).toBe(false);
  });
});

describe("imageReadModel — 素材の画像を AI で読むときのモデル", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("未設定は空（高度な処理のモデルを使う）。選ぶと残り、空に戻すとキーごと消える", async () => {
    const { getImageReadModel, setImageReadModel } = await import("./store");
    expect(getImageReadModel()).toBe("");
    setImageReadModel("Smart");
    expect(getImageReadModel()).toBe("Smart");
    setImageReadModel("");
    expect(getImageReadModel()).toBe("");
    expect("imageReadModel" in loadSettings()).toBe(false);
  });

  it("モデルの改名に追従する", async () => {
    const { getImageReadModel, setImageReadModel } = await import("./store");
    setImageReadModel("Old");
    saveSettings(mapModelNameSettings(loadSettings(), (v) => (v === "Old" ? "New" : v)));
    expect(getImageReadModel()).toBe("New");
  });
});

describe("features.termMentions（本文の用語の印・試作機能）", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("欄の無い保存済み設定では false", () => {
    localStorage.setItem("graphium-settings", JSON.stringify({ features: { worldGrounding: true } }));
    expect(loadSettings().features?.termMentions).toBe(false);
  });

  it("保存した true は読み戻せる。boolean 以外は false", () => {
    localStorage.setItem("graphium-settings", JSON.stringify({ features: { termMentions: true } }));
    expect(loadSettings().features?.termMentions).toBe(true);
    localStorage.setItem("graphium-settings", JSON.stringify({ features: { termMentions: "yes" } }));
    expect(loadSettings().features?.termMentions).toBe(false);
  });

  it("印を付けない語は id と title が文字列の要素だけ読む。文字列だけの古い要素と壊れた値は捨てる", () => {
    const load = (value: unknown) => {
      localStorage.setItem("graphium-settings", JSON.stringify({ termMentionsMuted: value }));
      return loadSettings().termMentionsMuted;
    };
    expect(loadSettings().termMentionsMuted).toBeUndefined();
    expect(load("sour")).toBeUndefined();
    expect(load({ sour: true })).toBeUndefined();
    expect(load(["sour", 1, null])).toEqual([]);
    expect(
      load([{ id: "sour", title: "サワー種", extra: 1 }, "rye", { id: "a" }, { id: 1, title: "x" }]),
    ).toEqual([{ id: "sour", title: "サワー種" }]);
  });

  it("印を付けない語は 1 つずつ戻せる。無い id なら変えない", () => {
    muteTermMention("sour", "サワー種");
    muteTermMention("rye", "ライ麦パン");
    unmuteTermMention("none");
    expect(loadSettings().termMentionsMuted).toHaveLength(2);
    unmuteTermMention("sour");
    expect(loadSettings().termMentionsMuted).toEqual([{ id: "rye", title: "ライ麦パン" }]);
  });

  it("印を付けない語は保存して読み戻せる。重ねて足さず、上限を超えたら古いものから捨てる", () => {
    muteTermMention("sour", "サワー種");
    muteTermMention("sour", "別の題");
    expect(loadSettings().termMentionsMuted).toEqual([{ id: "sour", title: "サワー種" }]);
    for (let i = 0; i < TERM_MENTIONS_MUTED_MAX; i++) muteTermMention(`t${i}`, `語${i}`);
    const ids = loadSettings().termMentionsMuted!.map((m) => m.id);
    expect(ids).toHaveLength(TERM_MENTIONS_MUTED_MAX);
    expect(ids[0]).toBe("t0");
    expect(ids[ids.length - 1]).toBe(`t${TERM_MENTIONS_MUTED_MAX - 1}`);
  });
});
