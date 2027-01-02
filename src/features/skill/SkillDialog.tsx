// Skill 作成 / 編集ダイアログ
// mode="create" で新規作成、mode="edit" で既存 Skill のメタ情報（説明・使う場面・
// 適用言語・タイトル）を後から修正する。本文（プロンプトテンプレート）はエディタ側で編集する。

import { DIALOG_LAYER } from "@/ui/z-layers";
import { useState } from "react";
import { X } from "lucide-react";
import { useT } from "../../i18n";
import type { GenerationLanguage } from "../../lib/language";
import { legacyAvailableForIngest, SKILL_PURPOSES, type SkillPurpose } from "./skill-purpose";
import { initialFormPurposes, resolveSubmittedPurposes } from "./skill-form-purposes";

export type SkillFormValues = {
  title: string;
  description: string;
  availableForIngest: boolean;
  /** 使う場面。利用者が変えたとき・元のスキルにあったときだけ返す（昔のスキルの範囲を黙って広げない） */
  purposes?: SkillPurpose[];
  /** 適用言語。undefined = 全言語に適用 */
  language?: GenerationLanguage;
  /** 作るノートの本文（AI が読む指示）。例から作るときだけ。渡すとダイアログに本文の欄を出す */
  prompt?: string;
};

type Props = {
  mode: "create" | "edit";
  /** 編集時の初期値。create のときは、例から作るときだけ渡す。 */
  initial?: SkillFormValues;
  systemSkillId?: string;
  onClose: () => void;
  onSubmit: (values: SkillFormValues) => void;
};

export function SkillDialog({ mode, initial, systemSkillId, onClose, onSubmit }: Props) {
  const t = useT();
  const [title, setTitle] = useState(initial?.title ?? "");
  const [description, setDescription] = useState(initial?.description ?? "");
  const [purposes, setPurposes] = useState<SkillPurpose[]>(() => initialFormPurposes(initial));
  // 適用言語: "all"（全言語）= language 未指定
  const [language, setLanguage] = useState<"all" | GenerationLanguage>(initial?.language ?? "all");

  const [prompt, setPrompt] = useState(initial?.prompt ?? "");

  const isEdit = mode === "edit";
  const isKnowledgeSchema = systemSkillId === "knowledge-schema";

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    const resolved = resolveSubmittedPurposes(initial, purposes);
    onSubmit({
      title: title.trim(),
      description: description.trim(),
      // purposes を返すときは旧い版が読む値を用途から決め、返さないときは元の値のまま
      availableForIngest: resolved.purposes
        ? legacyAvailableForIngest(resolved.purposes)
        : initial?.availableForIngest ?? true,
      ...resolved,
      ...(initial?.prompt !== undefined ? { prompt } : {}),
      language: isKnowledgeSchema
        ? initial?.language
        : language === "all" ? undefined : language,
    });
  };

  return (
    <div className={`fixed inset-0 ${DIALOG_LAYER} flex items-center justify-center bg-black/40`}>
      <div className="bg-background border border-border rounded-lg shadow-lg w-full max-w-md mx-4 max-h-[calc(100dvh-2rem)] overflow-y-auto">
        <div className="flex items-center justify-between px-4 py-3 border-b border-border">
          <h2 className="text-sm font-semibold">{isEdit ? t("skill.editTitle") : t("skill.new")}</h2>
          <button onClick={onClose} className="text-muted-foreground hover:text-foreground">
            <X size={16} />
          </button>
        </div>
        <form onSubmit={handleSubmit} className="p-4 space-y-4">
          <div>
            <label className="block text-xs font-medium text-foreground mb-1">
              {t("skill.titleLabel")}
            </label>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={t("skill.titlePlaceholder")}
              className="w-full px-3 py-2 text-sm rounded border border-border bg-background text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-primary"
              autoFocus
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-foreground mb-1">
              {t("skill.descriptionLabel")}
            </label>
            <input
              type="text"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder={t("skill.descriptionPlaceholder")}
              className="w-full px-3 py-2 text-sm rounded border border-border bg-background text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-primary"
            />
            <p className="mt-1 text-[10px] text-muted-foreground">
              {t("skill.descriptionHelp")}
            </p>
          </div>
          {!isKnowledgeSchema && (
            <div>
              <label className="block text-xs font-medium text-foreground mb-1">
                {t("skill.languageLabel")}
              </label>
              <select
                value={language}
                onChange={(e) => setLanguage(e.target.value as "all" | GenerationLanguage)}
                className="w-full px-3 py-2 text-sm rounded border border-border bg-background text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
              >
                <option value="all">{t("skill.langAll")}</option>
                <option value="ja">{t("skill.langJa")}</option>
                <option value="en">{t("skill.langEn")}</option>
                <option value="ko">{t("skill.langKo")}</option>
              </select>
              <p className="mt-1 text-[10px] text-muted-foreground">
                {t("skill.languageHelp")}
              </p>
            </div>
          )}
          {!isKnowledgeSchema && (
            <fieldset>
              <legend className="block text-xs font-medium text-foreground mb-1">
                {t("skill.purposesLabel")}
              </legend>
              <div className="flex flex-wrap gap-x-4 gap-y-1.5">
                {SKILL_PURPOSES.map((purpose) => (
                  <label key={purpose} className="flex items-center gap-1.5 text-xs text-foreground">
                    <input
                      type="checkbox"
                      checked={purposes.includes(purpose)}
                      onChange={(e) =>
                        setPurposes((prev) =>
                          e.target.checked ? [...prev, purpose] : prev.filter((p) => p !== purpose),
                        )
                      }
                      className="rounded border-border"
                    />
                    {t(`skill.purpose.${purpose}`)}
                  </label>
                ))}
              </div>
              <p className="mt-1 text-[10px] text-muted-foreground">
                {t("skill.purposesHelp")}
              </p>
            </fieldset>
          )}
          {initial?.prompt !== undefined && (
            <div>
              <label htmlFor="skill-dialog-prompt" className="block text-xs font-medium text-foreground mb-1">
                {t("skill.promptLabel")}
              </label>
              <textarea
                id="skill-dialog-prompt"
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                rows={6}
                className="w-full px-3 py-2 text-sm rounded border border-border bg-background text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
              />
              <p className="mt-1 text-[10px] text-muted-foreground">{t("skill.promptHelp")}</p>
            </div>
          )}
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-1.5 text-xs rounded border border-border hover:bg-muted transition-colors"
            >
              {t("common.cancel")}
            </button>
            <button
              type="submit"
              disabled={!title.trim()}
              className="px-3 py-1.5 text-xs rounded bg-primary text-primary-foreground hover:opacity-90 transition-opacity disabled:opacity-50"
            >
              {isEdit ? t("common.save") : t("common.create")}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
