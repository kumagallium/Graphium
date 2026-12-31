// 取り込んだ直後など、まだ本文を読んでいない資料が残っているときの検索の見え方

import type { Meta, StoryObj } from "@storybook/react-vite";
import { useEffect, useState } from "react";
import type { GraphiumDocument } from "../../lib/document-types";
import { indexTrialNote, indexTrialPdfs, trialMediaIndex, trialNoteIndex } from "../intake/intake-search-fixture";
import { lexicalSearch, useLexicalIndexSync } from "../lexical-search";
import { Composer } from "./Composer";

type Stage = "zero" | "one" | "three" | "noMatch" | "live";
type Args = {
  /** どの時点の見え方か。live は本物の同期で 0 → 1 → 3 件と進む */
  stage: Stage;
  /** AI を設定してあるか */
  ai: boolean;
};

const noop = () => {};
const notes = trialNoteIndex("mixed");
const media = {
  ...trialMediaIndex,
  media: trialMediaIndex.media.map((m) => ({ ...m, ocrText: "試験番号 TGK417 の記録" })),
};
const meeting = {
  title: "0821-meeting",
  pages: [{ blocks: [{ id: "b1", type: "paragraph", content: [{ type: "text", text: "試験番号 TGK417 の結果を受け、プレス圧を 100 MPa に戻す。" }] }] }],
} as unknown as GraphiumDocument;

/** 途中の状態で止める。予約を取り消さないので、案内は出たままになる */
function useFrozenStage(stage: Stage): boolean {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      await lexicalSearch.ensureLoaded(`storybook:preparing-${stage}`);
      await lexicalSearch.reset();
      if (cancelled) return;
      if (stage !== "zero" && stage !== "live") indexTrialNote();
      if (stage === "three" || stage === "noMatch") indexTrialPdfs();
      if (stage !== "live") {
        lexicalSearch.expect([{ kind: "note", sourceId: "note-meeting", fingerprint: "" }], ["note", "wiki"]);
        lexicalSearch.expect(media.media.map((m) => ({ kind: "asset" as const, sourceId: m.fileId, fingerprint: "" })), ["asset"]);
      }
      setReady(true);
    })();
    return () => {
      cancelled = true;
    };
  }, [stage]);
  return ready;
}

function LiveSync() {
  useLexicalIndexSync({
    authenticated: true, noteIndex: notes, mediaIndex: media,
    getCachedDoc: () => meeting, loadDoc: async () => meeting,
  });
  return null;
}

function Trial({ stage, ai }: Args) {
  const [prompt, setPrompt] = useState(stage === "noMatch" ? "ZZZ999" : "TGK417");
  const ready = useFrozenStage(stage);
  return (
    <div className="h-screen bg-background">
      {ready && stage === "live" && <LiveSync />}
      <Composer
        open={ready} mode="ask" prompt={prompt} onPromptChange={setPrompt} onSubmit={noop} onClose={noop}
        noteIndex={notes} onNoteSelect={noop} mediaIndex={media} onMediaSelect={noop}
        canAskAi={ai} onSeeInRecords={noop}
      />
    </div>
  );
}

const meta: Meta<Args> = {
  title: "Molecules/Composer/Preparing notice",
  parameters: { layout: "fullscreen" },
  args: { stage: "zero", ai: false },
  argTypes: { stage: { control: "select", options: ["zero", "one", "three", "noMatch", "live"] } },
  render: (args) => <Trial key={`${args.stage}-${args.ai}`} {...args} />,
};
export default meta;
type Story = StoryObj<Args>;

/** 取り込んだ直後。0 件でも「一致するものはありません」とは言わない */
export const Zero: Story = { name: "取り込んだ直後（まだ 0 件）" };

/** 一部だけ見つかった。まだ増えることを知らせ続ける */
export const One: Story = { name: "一部だけ見つかった（1 件）", args: { stage: "one" } };

/** 準備が終わると案内は消える。結果の下に固定してあるので、行の位置は動かない */
export const Three: Story = { name: "準備が終わった（3 件）", args: { stage: "three" } };

/** 準備が終わってから 0 件なら、いつもの「一致するものはありません」 */
export const NoMatch: Story = { name: "準備が終わって、一致なし", args: { stage: "noMatch" } };

/** AI を設定してあるとき。「AI に聞く」の行は箱の下端のまま */
export const ZeroWithAi: Story = { name: "取り込んだ直後（AI 設定済み）", args: { ai: true } };

/** 本物の同期で 0 件 → 1 件 → 3 件と進む（約 3 秒）。開き直すと最初から */
export const Live: Story = { name: "本物の同期で進む様子", args: { stage: "live" } };
