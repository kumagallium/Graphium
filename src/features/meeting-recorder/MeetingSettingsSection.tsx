// 設定 > AI タブの「音声ノート」節（ブロックの名前と同じ）。デスクトップ（Tauri）のときだけ呼び出し側が出す。
// 文字起こしは手元の音声モデルで動く。清書と要約に使う AI モデルだけは、AI を登録している人に出す。
// 見た目だけの MeetingSettingsView と、Rust とやり取りする MeetingSettingsSection に分ける。

import { useCallback, useEffect, useState } from "react";
import { ChevronDown } from "lucide-react";
import { useT } from "../../i18n";
import { useImeEnterGuard } from "../../hooks/use-ime-enter-guard";
import { SETTINGS_ITEM_BODY_CLASS, SettingsGroup } from "../settings/SettingsGroup";
import { SettingSection } from "../settings/SettingSection";
import { SettingToggle } from "../settings/SettingToggle";
import {
  MEETING_LANGUAGES,
  getMeetingSettings,
  isVoiceWritingAiEnabled,
  setVoiceWritingAiEnabled,
  type setMeetingSettings,
  type MeetingLanguage,
  type MeetingModelSize,
} from "../settings/store";
import * as api from "./api";
import { acceptAutoDownload, declineAutoDownload } from "./model-auto-download";
import type { MeetingModelStatus } from "./types";
import { ModelFitHint } from "../settings/ModelFitHint";

const SIZES: MeetingModelSize[] = ["large-v3-turbo", "small", "base"];
/** 状態が読めるまでの目安（FAQ の数値表と同じ） */
const FALLBACK_BYTES: Record<MeetingModelSize, number> = { "large-v3-turbo": 574_000_000, small: 488_000_000, base: 148_000_000 };

type MeetingPatch = Parameters<typeof setMeetingSettings>[0];

export type MeetingDownloadState = { received: number; total: number } | null;

export function formatMb(bytes: number): string {
  return `${Math.round(bytes / 1_000_000)} MB`;
}

export function MeetingSettingsView({
  statuses,
  downloading,
  errors = {},
  notices = {},
  modelSize,
  language,
  liveTranscribe,
  vocabulary = "",
  onVocabulary,
  onVocabularyCommit,
  onModelSize,
  onLanguage,
  onLiveTranscribe,
  onDownload,
  onCancel,
  onDelete,
  voiceWritingAi = true,
  onVoiceWritingAi,
  voiceWritingAiAvailable,
  aiModelNames = null,
  aiModel = "",
  aiFallbackName = "",
  onAiModel,
  aiEnabled = true,
  onAiEnabled,
  maskTerms = "",
  onMaskTerms,
  onMaskTermsCommit,
  defaultOpen = false,
  forceOpen,
}: {
  /** 清書と要約・関連メモに AI を使うか（設定の値） */
  aiEnabled?: boolean;
  /** 渡さなければスイッチを出さない */
  onAiEnabled?: (on: boolean) => void;
  /** 束を最初から開いておくか（Storybook とマニュアルの図用。開閉はブラウザが覚える） */
  defaultOpen?: boolean;
  /** この束を目当てに開かれた（畳んでいても開く） */
  forceOpen?: boolean;
  /** 声で書くとき AI で整えるか（設定の値。AI が無くても値は保つ） */
  voiceWritingAi?: boolean;
  /** 渡さなければスイッチを出さない */
  onVoiceWritingAi?: (on: boolean) => void;
  /** AI のモデルがつながっているか。false ならスイッチを無効にして理由を出す（省略時は aiModelNames から判断） */
  voiceWritingAiAvailable?: boolean;
  /** 清書と要約に選べる AI モデルの名前。null（AI を使わない・未登録）なら欄を出さない */
  aiModelNames?: readonly string[] | null;
  /** 選んでいる AI モデル（空 = 基本のモデル） */
  aiModel?: string;
  /** 空のときに実際に使うモデルの名前（「基本のモデルと同じ（○○）」と見せる） */
  aiFallbackName?: string;
  onAiModel?: (name: string) => void;
  /** 「名前や連絡先を伏せる」にした音声ノートで必ず伏せる語（カンマ区切り）。AI モデルの欄と一緒に出す */
  maskTerms?: string;
  onMaskTerms?: (v: string) => void;
  /** 打ち終えた（欄を離れた・Enter）とき */
  onVocabularyCommit?: () => void;
  onMaskTermsCommit?: () => void;
  statuses: MeetingModelStatus[];
  /** 取得中のモデル（キーが無い = 取得していない） */
  downloading: Partial<Record<MeetingModelSize, MeetingDownloadState>>;
  errors?: Partial<Record<MeetingModelSize, string>>;
  /** 赤字にしない案内（すでに取得中など） */
  notices?: Partial<Record<MeetingModelSize, string>>;
  modelSize: MeetingModelSize;
  language: MeetingLanguage;
  liveTranscribe: boolean;
  /** 用語のヒント（カンマ区切り） */
  vocabulary?: string;
  onVocabulary?: (v: string) => void;
  onModelSize: (s: MeetingModelSize) => void;
  onLanguage: (l: MeetingLanguage) => void;
  onLiveTranscribe: (on: boolean) => void;
  onDownload: (s: MeetingModelSize) => void;
  onCancel: (s: MeetingModelSize) => void;
  onDelete: (s: MeetingModelSize) => void;
}) {
  const t = useT();
  const { compositionHandlers, isImeKey } = useImeEnterGuard();
  const langLabel: Record<MeetingLanguage, string> = {
    auto: t("meeting.languageAuto"),
    ja: t("meeting.languageJa"),
    en: t("meeting.languageEn"),
  };
  const btn =
    "rounded-lg border border-border px-2 py-0.5 text-xs text-foreground hover:bg-accent transition-colors";

  return (
    // 音声ノートは項目を束ねた「まとまり」なので、隣の「モデルの割り当て」「ナレッジ」と同じ見せ方にする。
    // SettingSection（項目用の text-xs 見出し）で包むと、中の「モデル」「言語」と同じ大きさ・同じ字下げになり、
    // どこまでが音声ノートか目がすべる
    // AI タブの大見出しはどれも畳める束にそろえる（2026-11-09）。畳んでいても今の音声モデルと言語が分かるように 1 行出す
    <SettingsGroup
      storageKey="ai-meeting"
      defaultOpen={defaultOpen}
      forceOpen={forceOpen}
      title={t("meeting.settingsTitle")}
      summary={t("meeting.groupSummary", {
        model: t(modelSize === "large-v3-turbo" ? "meeting.modelTurbo" : modelSize === "small" ? "meeting.modelSmall" : "meeting.modelBase"),
        language: langLabel[language],
      })}
    >
        <p className="-mt-2 text-xs text-muted-foreground">{t("meeting.settingsSummary")}</p>
        <div>
          <h4 className="mb-2 text-xs font-semibold text-foreground">{t("meeting.modelLabel")}</h4>
          <div className={SETTINGS_ITEM_BODY_CLASS}>
            <div className="space-y-2" role="radiogroup" aria-label={t("meeting.modelLabel")}>
              {SIZES.map((size) => {
                const st = statuses.find((s) => s.size === size);
                const present = st?.present === true;
                const dl = downloading[size];
                const percent = dl && dl.total > 0 ? Math.min(100, Math.round((dl.received / dl.total) * 100)) : 0;
                return (
                  <div key={size}>
                    <div className="flex items-center gap-2">
                      <label className="flex flex-1 min-w-0 items-center gap-2 text-sm text-foreground">
                        <input
                          type="radio"
                          name="meeting-model"
                          checked={modelSize === size}
                          onChange={() => onModelSize(size)}
                        />
                        <span>
                          {t(size === "large-v3-turbo" ? "meeting.modelTurbo" : size === "small" ? "meeting.modelSmall" : "meeting.modelBase")}
                        </span>
                        <span className="text-xs text-muted-foreground tabular-nums">
                          {formatMb(st?.expectedBytes ?? FALLBACK_BYTES[size])}
                        </span>
                      </label>
                      <span className="text-xs text-muted-foreground">
                        {dl ? t("meeting.modelDownloading", { percent: String(percent) }) : present ? t("meeting.modelPresent") : t("meeting.modelAbsent")}
                      </span>
                      {dl ? (
                        <button type="button" className={btn} onClick={() => onCancel(size)}>
                          {t("meeting.modelCancel")}
                        </button>
                      ) : present ? (
                        <button type="button" className={btn} onClick={() => onDelete(size)}>
                          {t("meeting.modelDelete")}
                        </button>
                      ) : (
                        <button type="button" className={btn} onClick={() => onDownload(size)}>
                          {t("meeting.modelDownload")}
                        </button>
                      )}
                    </div>
                    {dl && (
                      <div
                        className="mt-1 ml-6 h-1.5 overflow-hidden rounded-full bg-muted"
                        role="progressbar"
                        aria-valuenow={percent}
                        aria-valuemin={0}
                        aria-valuemax={100}
                      >
                        <div className="h-full rounded-full bg-primary transition-[width] duration-300" style={{ width: `${percent}%` }} />
                      </div>
                    )}
                    {notices[size] && <p className="mt-1 ml-6 text-xs text-muted-foreground">{notices[size]}</p>}
                    {errors[size] && (
                      <p className="mt-1 ml-6 text-xs text-destructive">{t("meeting.modelError", { message: errors[size] ?? "" })}</p>
                    )}
                  </div>
                );
              })}
            </div>
            {modelSize !== "large-v3-turbo" && statuses.length > 0 && !statuses.find((s) => s.size === "large-v3-turbo")?.present && (
              <p className="mt-2 text-xs text-muted-foreground">{t("meeting.modelTurboHint")}</p>
            )}
          </div>
        </div>

        <div>
          <h4 className="mb-2 text-xs font-semibold text-foreground">{t("meeting.languageLabel")}</h4>
          <div className={SETTINGS_ITEM_BODY_CLASS}>
            <div className="flex gap-4" role="radiogroup" aria-label={t("meeting.languageLabel")}>
              {MEETING_LANGUAGES.map((l) => (
                <label key={l} className="flex items-center gap-1.5 text-sm text-foreground">
                  <input type="radio" name="meeting-language" checked={language === l} onChange={() => onLanguage(l)} />
                  {langLabel[l]}
                </label>
              ))}
            </div>
          </div>
        </div>

        {onVocabulary && (
          <div>
            <h4 className="mb-1 text-xs font-semibold text-foreground">{t("meeting.vocabularyLabel")}</h4>
            <div className={SETTINGS_ITEM_BODY_CLASS}>
              <p className="mb-2 text-xs text-muted-foreground">{t("meeting.vocabularySummary")}</p>
              <input
                type="text"
                value={vocabulary}
                maxLength={200}
                onChange={(e) => onVocabulary(e.target.value)}
                {...compositionHandlers}
                onBlur={onVocabularyCommit}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !isImeKey(e)) onVocabularyCommit?.();
                }}
                placeholder={t("meeting.vocabularyPlaceholder")}
                aria-label={t("meeting.vocabularyLabel")}
                className="w-full rounded-lg border border-border bg-background px-2 py-1 text-sm text-foreground"
              />
            </div>
          </div>
        )}

        <SettingToggle
          checked={liveTranscribe}
          onChange={() => onLiveTranscribe(!liveTranscribe)}
          label={t("meeting.liveTranscribeLabel")}
          summary={t("meeting.liveTranscribeSummary")}
        />

        {onVoiceWritingAi && (() => {
          const available = voiceWritingAiAvailable ?? (!!aiModelNames && aiModelNames.length > 0);
          return (
            <SettingToggle
              checked={voiceWritingAi && available}
              onChange={() => onVoiceWritingAi(!voiceWritingAi)}
              label={t("meeting.voiceWritingAiLabel")}
              summary={t("meeting.voiceWritingAiSummary")}
              disabled={!available}
              disabledReason={t("meeting.voiceWritingAiNoModel")}
            />
          );
        })()}

        {aiModelNames && aiModelNames.length > 0 && (
          <MeetingAiFields
            modelNames={aiModelNames}
            aiModel={aiModel}
            fallbackName={aiFallbackName}
            onAiModel={onAiModel}
            aiEnabled={aiEnabled}
            onAiEnabled={onAiEnabled}
          />
        )}

        {aiModelNames && aiModelNames.length > 0 && onMaskTerms && (
          <div>
            <h4 className="mb-1 text-xs font-semibold text-foreground">{t("meeting.maskTermsLabel")}</h4>
            <div className={SETTINGS_ITEM_BODY_CLASS}>
              <p className="mb-2 text-xs text-muted-foreground">{t("meeting.maskTermsSummary")}</p>
              <input
                type="text"
                value={maskTerms}
                maxLength={300}
                onChange={(e) => onMaskTerms(e.target.value)}
                {...compositionHandlers}
                onBlur={onMaskTermsCommit}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !isImeKey(e)) onMaskTermsCommit?.();
                }}
                placeholder={t("meeting.maskTermsPlaceholder")}
                aria-label={t("meeting.maskTermsLabel")}
                className="w-full rounded-lg border border-border bg-background px-2 py-1 text-sm text-foreground"
              />
            </div>
          </div>
        )}
    </SettingsGroup>
  );
}

/** 清書とまとめに AI を使うかのスイッチと、そのモデルの欄（デスクトップ版の束と、ブラウザ版の束の両方で使う） */
function MeetingAiFields({
  modelNames,
  aiModel,
  fallbackName,
  onAiModel,
  aiEnabled,
  onAiEnabled,
}: {
  modelNames: readonly string[];
  aiModel: string;
  fallbackName: string;
  onAiModel?: (name: string) => void;
  aiEnabled: boolean;
  onAiEnabled?: (on: boolean) => void;
}) {
  const t = useT();
  const missing = !!aiModel && !modelNames.includes(aiModel);
  return (
    <>
      {onAiEnabled && (
        <SettingToggle
          checked={aiEnabled}
          onChange={() => onAiEnabled(!aiEnabled)}
          label={t("meeting.aiEnabledLabel")}
          summary={t(aiEnabled ? "meeting.aiEnabledSummary" : "meeting.aiEnabledOff")}
        />
      )}
      {onAiModel && (
        <SettingSection title={t("meeting.aiModelLabel")} summary={t("meeting.aiModelSummary")} details={<p>{t("meeting.aiModelHelp")}</p>}>
          <div className="relative">
            <select
              value={aiModel}
              onChange={(e) => onAiModel(e.target.value)}
              aria-label={t("meeting.aiModelLabel")}
              className="w-full appearance-none rounded-md border border-border bg-background px-3 py-2 pr-8 text-sm text-foreground transition-colors focus:border-primary focus:outline-none"
            >
              <option value="">
                {fallbackName ? t("meeting.aiModelSameAsPreciseNamed", { name: fallbackName }) : t("meeting.aiModelSameAsPrecise")}
              </option>
              {missing && <option value={aiModel}>{t("settings.modelMissingOption", { name: aiModel })}</option>}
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
          <ModelFitHint slot="meeting" />
        </SettingSection>
      )}
    </>
  );
}

/**
 * ブラウザ版の音声ノートの束。録音と文字起こしはデスクトップ版だけだが、同期したノートの
 * 音声ノートを清書・要約することはできるので、AI のスイッチとモデルの欄だけを出す
 * （3 段のころは高度な処理の欄がその役だった。ここが無いと、ブラウザ版で変えられない設定になる）
 */
export function MeetingAiSettingsSection({
  modelNames,
  fallbackName,
  save,
}: {
  modelNames: readonly string[];
  fallbackName: string;
  save: (patch: MeetingPatch) => void;
}) {
  const t = useT();
  const [settings, setSettings] = useState(getMeetingSettings);
  const update = (patch: MeetingPatch) => {
    save(patch);
    setSettings(getMeetingSettings());
  };
  const state = settings.aiEnabled ? settings.aiModel || fallbackName : t("settings.group.stateOff");
  return (
    <SettingsGroup storageKey="ai-meeting" title={t("meeting.settingsTitle")} summary={t("settings.group.stateLine", { name: t("meeting.aiModelLabel"), state })}>
      <MeetingAiFields
        modelNames={modelNames}
        aiModel={settings.aiModel}
        fallbackName={fallbackName}
        onAiModel={(name) => update({ meetingAiModel: name })}
        aiEnabled={settings.aiEnabled}
        onAiEnabled={(on) => update({ meetingAiEnabled: on })}
      />
    </SettingsGroup>
  );
}

export function MeetingSettingsSection({
  aiModelNames = null,
  aiFallbackName = "",
  aiConnected,
  save,
  stage,
  commit,
  forceOpen,
}: {
  /** 音声ノートの設定を目当てに開かれた: 束を開いて見せる */
  forceOpen?: boolean;
  /** 選んだ時点で保存する（失敗の表示は設定画面が持つ） */
  save: (patch: MeetingPatch) => void;
  /** 打つ欄の値を、確定まで持っておく */
  stage: (key: string, patch: MeetingPatch) => void;
  /** 打ち終えた欄を保存する */
  commit: (key: string) => void;
  /** AI のモデルがつながっているか（声で書くの AI スイッチを有効にする条件） */
  aiConnected?: boolean;
  /** 清書と要約に選べる AI モデルの名前（設定画面が読んだ一覧）。null なら欄を出さない */
  aiModelNames?: readonly string[] | null;
  /** 空のときに実際に使うモデルの名前 */
  aiFallbackName?: string;
}) {
  const [statuses, setStatuses] = useState<MeetingModelStatus[]>([]);
  const [downloading, setDownloading] = useState<Partial<Record<MeetingModelSize, MeetingDownloadState>>>({});
  const [errors, setErrors] = useState<Partial<Record<MeetingModelSize, string>>>({});
  const t = useT();
  const [notices, setNotices] = useState<Partial<Record<MeetingModelSize, string>>>({});
  const [settings, setSettings] = useState(getMeetingSettings);
  const [voiceWritingAi, setVoiceWritingAi] = useState(isVoiceWritingAiEnabled);

  const refresh = useCallback(() => {
    api.getModelStatus().then(setStatuses).catch(() => {});
  }, []);

  // 開いたとき・done / error のあとに状態を読み直す。進捗はイベントで受ける
  useEffect(() => {
    refresh();
    const stops: Array<() => void> = [];
    let disposed = false;
    const keep = (p: Promise<() => void>) => {
      p.then((u) => (disposed ? u() : stops.push(u))).catch(() => {});
    };
    keep(api.onModelProgress((e) => setDownloading((d) => ({ ...d, [e.size]: { received: e.received, total: e.total } }))));
    keep(
      api.onModelDone((e) => {
        setDownloading((d) => ({ ...d, [e.size]: undefined }));
        setNotices((x) => ({ ...x, [e.size]: undefined }));
        refresh();
      }),
    );
    keep(
      api.onModelCancelled((e) => {
        // 取り消しは失敗ではない: 静かに「取得」へ戻す
        setDownloading((d) => ({ ...d, [e.size]: undefined }));
        setNotices((x) => ({ ...x, [e.size]: undefined }));
        refresh();
      }),
    );
    keep(
      api.onModelError((e) => {
        setDownloading((d) => ({ ...d, [e.size]: undefined }));
        setErrors((x) => ({ ...x, [e.size]: e.message }));
        refresh();
      }),
    );
    return () => {
      disposed = true;
      stops.forEach((u) => u());
    };
  }, [refresh]);

  const update = (patch: MeetingPatch) => {
    save(patch);
    setSettings(getMeetingSettings());
  };

  const download = (size: MeetingModelSize) => {
    // 利用者が自分で押した「取得」。取り消し・削除したときの「自動では取り直さない」印は外す
    acceptAutoDownload(size);
    setErrors((x) => ({ ...x, [size]: undefined }));
    setNotices((x) => ({ ...x, [size]: undefined }));
    setDownloading((d) => ({ ...d, [size]: { received: 0, total: 0 } }));
    // 完了 / 失敗はイベントでも届くが、取り消し・例外で届かない場合に備えて戻り値側でも整える
    // 完了 / 失敗 / 取り消しはイベントで届く。例外はここで受ける
    api
      .downloadModel(size)
      .catch((err) => {
        if (/already downloading/i.test(String(err))) {
          // 別の場所で取得中（モーダルを開き直したときなど）。進捗イベントをそのまま受ける
          setDownloading((d) => ({ ...d, [size]: d[size] ?? { received: 0, total: 0 } }));
          setNotices((x) => ({ ...x, [size]: t("meeting.modelAlreadyDownloading") }));
          // done / cancelled / error が届かないまま終わっていた場合に固着しないよう、1 回だけ読み直す
          api
            .getModelStatus()
            .then((list) => {
              setStatuses(list);
              if (list.find((m) => m.size === size)?.present) {
                setDownloading((d) => ({ ...d, [size]: undefined }));
                setNotices((x) => ({ ...x, [size]: undefined }));
              }
            })
            .catch(() => {});
          return;
        }
        setDownloading((d) => ({ ...d, [size]: undefined }));
        setErrors((x) => ({ ...x, [size]: String(err) }));
      })
      .finally(refresh);
  };

  return (
    <MeetingSettingsView
      forceOpen={forceOpen}
      statuses={statuses}
      downloading={downloading}
      errors={errors}
      notices={notices}
      modelSize={settings.modelSize}
      language={settings.language}
      liveTranscribe={settings.liveTranscribe}
      vocabulary={settings.vocabulary}
      onVocabulary={(v) => {
        setSettings((s) => ({ ...s, vocabulary: v }));
        stage("meetingVocabulary", { meetingVocabulary: v });
      }}
      onVocabularyCommit={() => commit("meetingVocabulary")}
      onModelSize={(s) => update({ meetingModelSize: s })}
      onLanguage={(l) => update({ meetingLanguage: l })}
      onLiveTranscribe={(on) => update({ meetingLiveTranscribe: on })}
      voiceWritingAi={voiceWritingAi}
      voiceWritingAiAvailable={aiConnected}
      onVoiceWritingAi={(on) => {
        setVoiceWritingAiEnabled(on);
        setVoiceWritingAi(isVoiceWritingAiEnabled());
      }}
      aiModelNames={aiModelNames}
      aiModel={settings.aiModel}
      aiFallbackName={aiFallbackName}
      onAiModel={(name) => update({ meetingAiModel: name })}
      aiEnabled={settings.aiEnabled}
      onAiEnabled={(on) => update({ meetingAiEnabled: on })}
      maskTerms={settings.maskTerms}
      onMaskTerms={(v) => {
        setSettings((s) => ({ ...s, maskTerms: v }));
        stage("meetingMaskTerms", { meetingMaskTerms: v });
      }}
      onMaskTermsCommit={() => commit("meetingMaskTerms")}
      onDownload={download}
      onCancel={(s) => {
        // 利用者が取得を取り消した: 受信箱や録音の開始から、自動では取り直さない
        declineAutoDownload(s);
        void api.cancelModelDownload(s).catch(() => {});
      }}
      onDelete={(s) => {
        // 利用者がモデルを削除した: 自動では取り直さない
        declineAutoDownload(s);
        void api.deleteModel(s).then(refresh).catch(() => {});
      }}
    />
  );
}
