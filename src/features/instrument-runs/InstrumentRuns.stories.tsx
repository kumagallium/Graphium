// 装置・ロボットから届いた実行の部品のストーリー。
//
//   - Section*: 取り込みの画面の「装置から届いた実行」区画
//   - Settings*: 設定 →「装置・ロボットから受け取る」
//
// 見本の題材はパン作り（オーブンと発酵庫が焼き・発酵の結果を送ってくる）。
// 設計: docs/internal/instrument-write-design-2026-12.md

import type { Meta, StoryObj } from "@storybook/react-vite";
import { InstrumentRunSection } from "./InstrumentRunSection";
import { InstrumentSettings } from "./InstrumentSettings";
import { groupRuns } from "./series-note";
import type { InstrumentDevice, InstrumentRun } from "./types";

const OVEN = "a1".repeat(16);
const PROOFER = "b2".repeat(16);

const run = (over: Partial<InstrumentRun>): InstrumentRun => ({
  id: Math.random().toString(16).slice(2).padEnd(32, "0"),
  deviceId: OVEN,
  deviceName: "Deck oven",
  series: "Rye bake temperature sweep",
  title: "",
  status: "succeeded",
  parameters: {},
  receivedAt: "2026-12-20T09:00:00Z",
  ...over,
});

const RUNS: InstrumentRun[] = [
  run({ title: "230 °C, 40 min", parameters: { temp_C: 230, time_min: 40 } }),
  run({ title: "240 °C, 38 min", parameters: { temp_C: 240, time_min: 38 } }),
  run({ title: "250 °C, 35 min", status: "failed", parameters: { temp_C: 250, time_min: 35 }, note: "Crust burnt" }),
  run({ title: "245 °C, 36 min", parameters: { temp_C: 245, time_min: 36 } }),
  run({
    deviceId: PROOFER,
    deviceName: "Proofing cabinet",
    series: "Cold proof",
    title: "4 °C, 48 h",
    parameters: { temp_C: 4, hours: 48 },
  }),
];

function Frame({ children }: { children: React.ReactNode }) {
  return <div className="max-w-xl p-4 bg-background">{children}</div>;
}

const meta: Meta = {
  title: "Features/InstrumentRuns",
  parameters: { layout: "fullscreen" },
};
export default meta;

export const Section: StoryObj = {
  render: () => (
    <Frame>
      <InstrumentRunSection groups={groupRuns(RUNS)} busy={null} onAdopt={() => {}} onDismiss={() => {}} />
    </Frame>
  ),
};

/** 待ち・実行中の実行が混ざった状態（終わった分だけ取り込める）。マニュアルの図にも使う */
export const SectionWithRunning: StoryObj = {
  render: () => (
    <Frame>
      <InstrumentRunSection
        groups={groupRuns([
          ...RUNS.slice(0, 3),
          run({ title: "245 °C, 36 min", status: "running", parameters: { temp_C: 245, time_min: 36 } }),
          run({
            deviceId: PROOFER,
            deviceName: "Proofing cabinet",
            series: "Cold proof",
            title: "4 °C, 48 h",
            status: "queued",
            parameters: { temp_C: 4, hours: 48 },
          }),
        ])}
        busy={null}
        onAdopt={() => {}}
        onDismiss={() => {}}
      />
    </Frame>
  ),
};

export const SectionNoteOpen: StoryObj = {
  render: () => {
    const groups = groupRuns(RUNS);
    return (
      <Frame>
        <InstrumentRunSection
          groups={groups}
          busy={null}
          onAdopt={() => {}}
          onDismiss={() => {}}
          notices={{ [groups[0].key]: "The series note \"Rye bake temperature sweep\" is open, so it cannot be extended now. Open another note, then import" }}
        />
      </Frame>
    );
  },
};

export const SectionBusy: StoryObj = {
  render: () => {
    const groups = groupRuns(RUNS);
    return (
      <Frame>
        <InstrumentRunSection groups={groups} busy={groups[0].key} onAdopt={() => {}} onDismiss={() => {}} />
      </Frame>
    );
  },
};

const DEVICES: InstrumentDevice[] = [
  { id: OVEN, name: "Deck oven", createdAt: "2026-12-01T00:00:00Z" },
  { id: PROOFER, name: "Proofing cabinet", createdAt: "2026-12-02T00:00:00Z" },
];

export const Settings: StoryObj = {
  render: () => (
    <Frame>
      <InstrumentSettings
        loadDevices={async () => DEVICES}
        register={async (name) => ({
          device: { id: "c3".repeat(16), name, createdAt: new Date().toISOString() },
          token: `${"c3".repeat(16)}.Zm9vYmFyYmF6cXV4cXV1eGZvb2JhcmJhenF1eHF1dXg`,
        })}
        remove={async () => {}}
        runsUrl={() => "http://127.0.0.1:3001/api/instrument/runs"}
      />
    </Frame>
  ),
};

export const SettingsUnavailable: StoryObj = {
  render: () => (
    <Frame>
      <InstrumentSettings loadDevices={async () => null} />
    </Frame>
  ),
};
