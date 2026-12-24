// 設定 → AI: モデルを機能の見出しの中で選ぶ形（画面全体に入った姿の見本）。
// 基本のモデルを 1 つ決め、変えたい機能だけ、その見出しの中で選ぶ。
// 文言は見本用の直書き（実物の文言は i18n の settings.* にある）。

import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { FeatureModelPicker } from "./FeatureModelPicker";
import { SettingSection } from "./SettingSection";
import { SettingToggle } from "./SettingToggle";
import { SettingsGroup } from "./SettingsGroup";

const meta: Meta = {
  title: "Organisms/AiTabByFeature",
  parameters: { layout: "padded" },
};
export default meta;

const MODELS = ["gemma-4-31B-it", "GLM-5.3-Flash", "claude-opus-5"];

type Init = {
  /** ストーリーごとに開閉の記憶を分ける */
  id: string;
  chat?: string;
  knowledge?: string;
  documents?: string;
  voice?: string;
  /** 見出しを初めから開く */
  open?: boolean;
};

function AiTab({ id, chat = "", knowledge = "", documents = "", voice = "", open = false }: Init) {
  const [base, setBase] = useState(MODELS[0]);
  const [chatModel, setChatModel] = useState(chat);
  const [knowledgeModel, setKnowledgeModel] = useState(knowledge);
  const [documentsModel, setDocumentsModel] = useState(documents);
  const [voiceModel, setVoiceModel] = useState(voice);
  const [agentic, setAgentic] = useState(false);
  const [knowledgeOn, setKnowledgeOn] = useState(true);
  const [documentsOn, setDocumentsOn] = useState(true);

  const same = `基本のモデルと同じ（${base}）`;
  const shown = (v: string) => v || "基本と同じ";
  const others = [
    chatModel && `チャット: ${chatModel}`,
    knowledgeModel && `ナレッジ化: ${knowledgeModel}`,
    documentsModel && `資料: ${documentsModel}`,
    voiceModel && `音声ノート: ${voiceModel}`,
  ].filter(Boolean) as string[];

  return (
    <div className="max-w-xl space-y-4">
      <SettingsGroup
        storageKey={`story-${id}-base`}
        defaultOpen
        title="モデル"
        summary={others.length === 0 ? `すべて ${base}` : `基本は ${base}／${others.join("／")}`}
      >
        <SettingSection
          title="基本のモデル"
          summary="AI の機能はすべて、このモデルで動きます。機能ごとに変えたいときは、下のそれぞれの見出しの中で選びます"
        >
          <select
            value={base}
            onChange={(e) => setBase(e.target.value)}
            aria-label="基本のモデル"
            className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm text-foreground"
          >
            {MODELS.map((m) => (
              <option key={m}>{m}</option>
            ))}
          </select>
        </SettingSection>
      </SettingsGroup>

      <SettingsGroup storageKey={`story-${id}-chat`} defaultOpen={open} title="チャット" summary={`モデル: ${shown(chatModel)}`}>
        <FeatureModelPicker
          title="チャットのモデル"
          summary="チャットの回答と、回答をページに残すときの書き直しに使います"
          value={chatModel}
          sameAsBaseLabel={same}
          modelNames={MODELS}
          onChange={setChatModel}
        />
        <SettingToggle
          checked={agentic}
          onChange={() => setAgentic((v) => !v)}
          label="じっくり調べてから答える"
          summary="最初の検索で足りないとき、探し直してから答えます"
        />
      </SettingsGroup>

      <SettingsGroup storageKey={`story-${id}-voice`} defaultOpen={open} title="音声ノート" summary={`清書と要約のモデル: ${shown(voiceModel)}`}>
        <FeatureModelPicker
          title="清書と要約のモデル"
          summary="文字起こしの清書・会議の要約・声で書くときに使います"
          value={voiceModel}
          sameAsBaseLabel={same}
          modelNames={MODELS}
          onChange={setVoiceModel}
        />
      </SettingsGroup>

      <SettingsGroup
        storageKey={`story-${id}-knowledge`}
        defaultOpen={open}
        title="ナレッジ"
        summary={knowledgeOn ? `ナレッジ化のモデル: ${shown(knowledgeModel)}` : "ナレッジ化: オフ"}
      >
        <SettingToggle
          checked={knowledgeOn}
          onChange={() => setKnowledgeOn((v) => !v)}
          label="ナレッジ化を使う"
          summary={knowledgeOn ? "取り込んだ資料から、トピックのページを作って整理します" : "使っていません（作ったページは残ります）"}
        />
        {knowledgeOn && (
          <FeatureModelPicker
            title="ナレッジ化のモデル"
            summary="資料を読んでトピックのページを書く処理に使います。点検と出典照合は、基本のモデルで動きます"
            value={knowledgeModel}
            sameAsBaseLabel={same}
            modelNames={MODELS}
            onChange={setKnowledgeModel}
          />
        )}
      </SettingsGroup>

      <SettingsGroup
        storageKey={`story-${id}-documents`}
        defaultOpen={open}
        title="資料から作る"
        summary={documentsOn ? `翻訳・手順・計画のモデル: ${shown(documentsModel)}` : "翻訳・手順・計画: オフ"}
      >
        <SettingToggle
          checked={documentsOn}
          onChange={() => setDocumentsOn((v) => !v)}
          label="翻訳・手順の抽出・計画を使う"
          summary={documentsOn ? "論文や資料を訳す、手順ノートにする、回答から実験計画を作る" : "使っていません（作ったものは残ります）"}
        />
        {documentsOn && (
          <FeatureModelPicker
            title="翻訳・手順・計画のモデル"
            summary="PDF や URL の翻訳、手順の抽出、実験計画づくりに使います"
            value={documentsModel}
            sameAsBaseLabel={same}
            modelNames={MODELS}
            onChange={setDocumentsModel}
          />
        )}
      </SettingsGroup>

      <SettingsGroup storageKey={`story-${id}-experimental`} title="試作機能" summary="世界照合・自動の出典照合・知見・洞察・Asterism 連携（すべてオフ）">
        <p className="text-xs text-muted-foreground">（今のまま。基本のモデルで動きます）</p>
      </SettingsGroup>
    </div>
  );
}

/** 初めの姿: 選ぶのは基本のモデル 1 つ。見出しは畳んだままで、どのモデルで動くかが 1 行で読める */
export const AllSameModel: StoryObj = { render: () => <AiTab id="same" /> };

/** 見出しを開いたところ: それぞれの中に、その機能のモデルの欄がある */
export const AllSameModelOpened: StoryObj = { render: () => <AiTab id="opened" open /> };

/** ナレッジ化と翻訳だけ別のモデルにしたところ: 畳んでいても、どこを変えたかが見える */
export const SomeFeaturesChanged: StoryObj = {
  render: () => <AiTab id="changed" knowledge="GLM-5.3-Flash" documents="claude-opus-5" />,
};
