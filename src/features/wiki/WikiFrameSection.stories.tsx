// WikiFrameSection の「Asterism」ブロックのストーリー。
// 節を開くと末尾に出る。型の語は設定（受け口）で与えたものだけが選べる。
import { useState } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import type { WikiMeta } from "../../lib/document-types";
import { LocaleProvider, syncLocale } from "../../i18n";
import type { AsterismSettings } from "../settings/store";
import { WikiFrameSection } from "./WikiFrameSection";
import "../../app.css";

const meta: Meta = {
  title: "Molecules/WikiFrameSection/Asterism",
  parameters: {
    layout: "padded",
    docs: {
      description: {
        component:
          "知見ページ「構造」節の末尾にある Asterism ブロック。型（自動 / 手動の印つき）と根拠 IRI（1 行 1 IRI）を編集する。語は設定で与えたものだけで、Graphium は一覧を持たない。",
      },
    },
  },
  decorators: [
    (Story) => {
      syncLocale("ja");
      return (
        <LocaleProvider>
          <div style={{ background: "var(--paper-2)", padding: 16, maxWidth: 640 }}>
            <Story />
          </div>
        </LocaleProvider>
      );
    },
  ],
};
export default meta;

type Story = StoryObj;

const settings: AsterismSettings = {
  vocabBaseIri: "https://kumagallium.github.io/asterism/vocab/shared#",
  typeSlugs: { observation: "sosa:Observation", interpretation: "interpretation", rule: "rule", judgment: "judgment" },
};

const baseMeta: WikiMeta = {
  kind: "claim",
  statementForm: "general",
  epistemicStatus: "established",
  ruleFrame: {
    conditions: [{ text: "温度が高い" }],
    consequences: [{ text: "収率が下がる" }],
    reviewState: "confirmed",
  },
} as unknown as WikiMeta;

function Wrapper({ initial, conf = settings, enabled = true }: { initial: WikiMeta; conf?: AsterismSettings; enabled?: boolean }) {
  const [m, setM] = useState<WikiMeta>(initial);
  return (
    <WikiFrameSection
      wikiMeta={m}
      asterismSettings={conf}
      asterismEnabled={enabled}
      defaultOpen
      onUpdateWikiMeta={(patch) => setM((x) => ({ ...x, ...patch }))}
    />
  );
}

export const AutoAssigned: Story = {
  name: "自動割当あり",
  render: () => <Wrapper initial={{ ...baseMeta, asterism: { typeSlug: "rule", typeSlugBy: "auto" } }} />,
};

export const ManualOverride: Story = {
  name: "手動上書き（自動に戻せる）",
  render: () => <Wrapper initial={{ ...baseMeta, asterism: { typeSlug: "interpretation", typeSlugBy: "human" } }} />,
};

export const WithEvidence: Story = {
  name: "根拠あり",
  render: () => (
    <Wrapper
      initial={{
        ...baseMeta,
        asterism: {
          typeSlug: "rule",
          typeSlugBy: "auto",
          evidenceIris: ["https://example.org/observation/1", "ex:observation-2"],
        },
      }}
    />
  ),
};

export const TypeUnset: Story = {
  name: "型が未設定（語は設定済み）",
  render: () => <Wrapper initial={{ ...baseMeta, asterism: { evidenceIris: [] } }} />,
};

// frame の無い claim でも、設定に語があれば Asterism ブロックだけが出る
export const NoFrame: Story = {
  name: "frame 無し（設定に語があるだけ）",
  render: () => <Wrapper initial={{ kind: "claim" } as unknown as WikiMeta} />,
};

// 連携オフ: 書き込み済みの値があっても Asterism ブロックは出さない（値は残る）
export const IntegrationOff: Story = {
  name: "連携オフ（Asterism ブロックを出さない）",
  render: () => (
    <Wrapper enabled={false} initial={{ ...baseMeta, asterism: { typeSlug: "rule", typeSlugBy: "auto" } }} />
  ),
};

// 観測フレーム: 条件（任意）→ 結果。条件は規則と同じ行・同じラベルで、結果の前に出る
const observationMeta: WikiMeta = {
  kind: "claim",
  statementForm: "instance",
  epistemicStatus: "observation",
  observationFrame: {
    featureOfInterest: "食パン（3 回目の試作）",
    conditions: [
      { item: "室温", comparator: "eq", value: 22, unit: "℃", span: "室温 22 ℃で一次発酵 90 分、生地は 2 倍になった" },
      { item: "一次発酵", comparator: "eq", value: 90, unit: "分", span: "室温 22 ℃で一次発酵 90 分、生地は 2 倍になった" },
    ],
    results: [{ item: "生地", comparator: "eq", value: "2 倍", span: "室温 22 ℃で一次発酵 90 分、生地は 2 倍になった" }],
    reviewState: "extracted",
  },
} as unknown as WikiMeta;

export const ObservationWithConditions: Story = {
  name: "観測（条件つき）",
  render: () => <Wrapper enabled={false} initial={observationMeta} />,
};

// 条件が無い観測は、これまでと同じ表示（条件の行は出ない）
export const ObservationWithoutConditions: Story = {
  name: "観測（条件なし）",
  render: () => (
    <Wrapper
      enabled={false}
      initial={{ ...observationMeta, observationFrame: { ...observationMeta.observationFrame!, conditions: undefined } }}
    />
  ),
};
