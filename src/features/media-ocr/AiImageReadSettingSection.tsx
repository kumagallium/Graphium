// 設定 > AI タブの「画像の文字を読むモデル」の束。見出しを増やさないよう、
// 端末内モデルの設定（デスクトップのみ）と「入れた画像を AI でも読む」（AI のモデルを登録しているときだけ）を
// 同じ束に並べる。ブラウザ版は端末内モデルの設定が無いので、AI の行だけの束になる。
// 「入れた画像を AI でも読む」の既定はオフ。オンにすると、これから入れる画像が、端末で読んだあとに
// 設定したモデルへ送られる（use-auto-ai-read）。読むモデルは、チャットや音声ノートのモデルの欄と同じ形で選ぶ
// （空欄なら高度な処理のモデル）。

import { useState } from "react";
import { ChevronDown } from "lucide-react";
import { useT } from "../../i18n";
import { SettingsGroup } from "../settings/SettingsGroup";
import { SettingSection } from "../settings/SettingSection";
import { SettingToggle } from "../settings/SettingToggle";
import { getImageReadModel, isAiImageReadEnabled, setAiImageReadEnabled, setImageReadModel } from "../settings/store";
import { OcrModelSettingsSection } from "./OcrModelSettingsSection";

/** 束の中の 1 行（トグルと説明）。束そのものは持たない */
export function AiImageReadToggleView({ enabled, onToggle }: { enabled: boolean; onToggle: () => void }) {
  const t = useT();
  return (
    <div data-testid="ai-image-read-settings">
      <SettingToggle
        checked={enabled}
        onChange={onToggle}
        label={t("settings.aiImageRead.toggle")}
        summary={t("settings.aiImageRead.help")}
        details={t("settings.aiImageRead.details")}
      />
    </div>
  );
}

/** AI で読むときのモデルの欄。チャット・音声ノートのモデルの欄と同じ形（空欄 = 高度な処理のモデル） */
export function AiImageReadModelView({
  value,
  modelNames,
  fallbackName = "",
  onChange,
}: {
  value: string;
  modelNames: readonly string[];
  /** 空欄のときに使われるモデルの名前（選択肢に添える） */
  fallbackName?: string;
  onChange: (name: string) => void;
}) {
  const t = useT();
  const missing = !!value && !modelNames.includes(value);
  return (
    <SettingSection
      title={t("settings.imageReadModel.label")}
      summary={t("settings.imageReadModel.summary")}
      details={<p>{t("settings.imageReadModel.help")}</p>}
    >
      <div className="relative" data-testid="ai-image-read-model">
        <select
          value={value}
          onChange={(e) => onChange(e.target.value)}
          aria-label={t("settings.imageReadModel.label")}
          className="w-full appearance-none rounded-md border border-border bg-background px-3 py-2 pr-8 text-sm text-foreground transition-colors focus:border-primary focus:outline-none"
        >
          <option value="">
            {fallbackName ? t("meeting.aiModelSameAsPreciseNamed", { name: fallbackName }) : t("meeting.aiModelSameAsPrecise")}
          </option>
          {missing && <option value={value}>{t("settings.modelMissingOption", { name: value })}</option>}
          {modelNames.map((name) => (
            <option key={name} value={name}>
              {name}
            </option>
          ))}
        </select>
        <ChevronDown size={14} className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
      </div>
      {missing && (
        <p className="mt-2 text-xs text-amber-700 dark:text-amber-400">
          {t("settings.modelMissingHint", { fallback: t("meeting.aiModelSameAsPrecise") })}
        </p>
      )}
    </SettingSection>
  );
}

export function ImageReadSettingsSection({
  native,
  modelNames,
  fallbackName,
  defaultOpen,
}: {
  /** 端末内モデルの設定を出すか（デスクトップ版） */
  native: boolean;
  /** 登録している AI のモデルの名前。1 つ以上あるときだけ「入れた画像を AI でも読む」とモデルの欄を出す */
  modelNames: readonly string[];
  /** モデルの欄が空のときに使われるモデルの名前 */
  fallbackName?: string;
  /** 束を最初から開いておくか（Storybook とマニュアルの図用） */
  defaultOpen?: boolean;
}) {
  const t = useT();
  const [enabled, setEnabled] = useState(isAiImageReadEnabled);
  const [modelName, setModelName] = useState(getImageReadModel);
  const ai = modelNames.length > 0;
  if (!native && !ai) return null;
  const toggle = (
    <>
      <AiImageReadToggleView
        enabled={enabled}
        onToggle={() => {
          const next = !enabled;
          setAiImageReadEnabled(next);
          setEnabled(next);
        }}
      />
      <AiImageReadModelView
        value={modelName}
        modelNames={modelNames}
        fallbackName={fallbackName}
        onChange={(name) => {
          setImageReadModel(name);
          setModelName(name);
        }}
      />
    </>
  );
  const aiSummary = enabled ? t("settings.aiImageRead.summaryOn") : t("settings.aiImageRead.summaryOff");
  if (native) {
    return (
      <OcrModelSettingsSection
        defaultOpen={defaultOpen}
        extra={ai ? toggle : undefined}
        extraSummary={ai ? aiSummary : undefined}
      />
    );
  }
  return (
    <SettingsGroup storageKey="ai-ocr" defaultOpen={defaultOpen} title={t("settings.ocrModel.title")} summary={aiSummary}>
      {toggle}
    </SettingsGroup>
  );
}
