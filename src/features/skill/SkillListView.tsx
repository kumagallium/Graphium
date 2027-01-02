// Skill リストビュー（メインエリアに表示）
// プロンプトテンプレートの一覧表示・新規作成・削除

import { useMemo, useState } from "react";
import { Wrench, Search, Trash2, Plus, Lock, RotateCcw, Pencil, Sparkles } from "lucide-react";
import { getSystemSkillById, type SystemSkillId } from "./system-skills";
import type { GraphiumFile, SkillMeta } from "../../lib/document-types";
import type { SkillMetaSummary } from "./skill-service";
import { effectiveSkillPurposes, type SkillPurpose } from "./skill-purpose";
import { ListBackTitle } from "../../components/ListBackTitle";
import { useT } from "../../i18n";
import { confirmAction } from "../../ui/confirm-dialog";
import { listSearchInputProps } from "@/hooks/use-list-search-hotkey";
import type { GenerationLanguage } from "../../lib/language";
import { ownTable } from "../../lib/own-table";
import type { SkillFormValues } from "./SkillDialog";
import { SKILL_EXAMPLE_IDS, skillExampleValues } from "./skill-examples";

/** スキルの適用言語の表示名（i18n キー） */
// 同梱の文体スキルは、保存してある値は変えずに表示だけ訳す。
// 利用者が題や説明を書き換えていたら、書き換えた方を出す
const VOICE_SKILL_KEYS: Record<string, { title: string; description: string }> = ownTable({
  "default-voice-ja": { title: "skill.voiceJa", description: "skill.voiceJaDescription" },
  "default-voice-en": { title: "skill.voiceEn", description: "skill.voiceEnDescription" },
});

function systemSkillDisplay(
  meta: { systemSkillId?: string; title: string; description: string },
  t: (key: string) => string,
): { title: string; description: string } {
  const keys = meta.systemSkillId ? VOICE_SKILL_KEYS[meta.systemSkillId] : undefined;
  const def = keys ? getSystemSkillById(meta.systemSkillId as SystemSkillId) : undefined;
  if (!keys || !def) return { title: meta.title, description: meta.description };
  return {
    title: meta.title === def.title ? t(keys.title) : meta.title,
    // 起動時の自動更新は本文だけを差し替えるので、前の版の既定の説明が残っていることがある
    description:
      meta.description === def.description || def.formerDescriptions?.includes(meta.description)
        ? t(keys.description)
        : meta.description,
  };
}

const SKILL_LANGUAGE_LABEL_KEYS: Record<GenerationLanguage, string> = ownTable({
  ja: "skill.langJa",
  en: "skill.langEn",
  ko: "skill.langKo",
});

/** 日付を YYYY-MM-DD 形式でフォーマット */
function formatDate(isoDate: string): string {
  const d = new Date(isoDate);
  if (isNaN(d.getTime())) return "";
  return d.toLocaleDateString(undefined, { year: "numeric", month: "2-digit", day: "2-digit" });
}

type SkillEntry = {
  id: string;
  title: string;
  description: string;
  /** 効かせる用途（ナレッジスキーマは空。別の経路で常に渡るため） */
  purposes: SkillPurpose[];
  modifiedAt: string;
  systemSkillId?: string;
  language?: GenerationLanguage;
  hasNewerDefault?: boolean;
};

type Props = {
  skillFiles: GraphiumFile[];
  skillMetas: Map<string, SkillMetaSummary>;
  /** クリック時（サイドピーク or 編集表示） */
  onOpenSkill: (skillId: string) => void;
  /** ダブ���クリック or フルで開く */
  onOpenSkillFull?: (skillId: string) => void;
  onBack: () => void;
  onDeleteSkill: (skillId: string) => Promise<void>;
  /** 新規作成。例を渡すと、その内容を入れた状態で作成ダイアログを開く */
  onNewSkill: (example?: SkillFormValues) => void;
  /** 編集ダイアログを開く（説明・使う場面・言語・タイトルの修正） */
  onEditSkill: (skillId: string) => void;
  /** システムスキルをデフォルト内容に戻す */
  onResetSystemSkill?: (skillId: string) => Promise<void>;
};

export function SkillListView({
  skillFiles,
  skillMetas,
  onOpenSkill,
  onOpenSkillFull,
  onBack,
  onDeleteSkill,
  onNewSkill,
  onEditSkill,
  onResetSystemSkill,
}: Props) {
  const t = useT();
  const [searchQuery, setSearchQuery] = useState("");
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [examplesOpen, setExamplesOpen] = useState(false);
  // 自分で作ったスキルがあれば、例のボタンは「例から作る」1 つに畳む
  const hasOwnSkill = skillFiles.some((f) => {
    const meta = skillMetas.get(f.id);
    return !!meta && !meta.systemSkillId;
  });

  const skillEntries = useMemo<SkillEntry[]>(() => {
    return skillFiles
      .filter((f) => skillMetas.has(f.id))
      .map((f) => {
        const meta = skillMetas.get(f.id)!;
        const isKnowledgeSchema = meta.systemSkillId === "knowledge-schema";
        const shown = systemSkillDisplay(meta, t);
        return {
          id: f.id,
          title: isKnowledgeSchema ? t("skill.knowledgeSchema") : shown.title,
          description: isKnowledgeSchema ? t("skill.knowledgeSchemaDescription") : shown.description,
          purposes: isKnowledgeSchema ? [] : effectiveSkillPurposes(meta),
          modifiedAt: f.modifiedTime,
          systemSkillId: meta.systemSkillId,
          language: meta.language,
          hasNewerDefault: meta.hasNewerDefault,
        };
      })
      .sort((a, b) => {
        // システムスキルを上に表示
        const aSys = a.systemSkillId ? 0 : 1;
        const bSys = b.systemSkillId ? 0 : 1;
        if (aSys !== bSys) return aSys - bSys;
        return new Date(b.modifiedAt).getTime() - new Date(a.modifiedAt).getTime();
      });
  }, [skillFiles, skillMetas, t]);

  const filtered = useMemo(() => {
    if (!searchQuery) return skillEntries;
    const q = searchQuery.toLowerCase();
    return skillEntries.filter(
      (e) => e.title.toLowerCase().includes(q) || e.description.toLowerCase().includes(q),
    );
  }, [skillEntries, searchQuery]);

  // スキルの削除はゴミ箱を通らず保存領域から直接消える（元に戻せない）ので、必ず確認してから消す
  const handleDelete = async (e: React.MouseEvent, skillId: string, title: string) => {
    e.stopPropagation();
    if (deletingId) return;
    if (!(await confirmAction(t("skill.deleteConfirm", { name: title }), { destructive: true }))) return;
    setDeletingId(skillId);
    try {
      await onDeleteSkill(skillId);
    } finally {
      setDeletingId(null);
    }
  };

  const handleReset = async (e: React.MouseEvent, skillId: string) => {
    e.stopPropagation();
    if (!onResetSystemSkill) return;
    if (!(await confirmAction(t("skill.resetConfirm"), { destructive: true }))) return;
    await onResetSystemSkill(skillId);
  };

  return (
    <div className="flex flex-col h-full">
      {/* ヘッダー */}
      <div className="flex items-center gap-3 px-4 py-3 border-b border-border">
        <ListBackTitle onBack={onBack} title={t("sidebar.skill")} />
        <div className="flex items-center gap-2">
          <Wrench size={16} className="text-primary" />
          <span className="text-xs text-muted-foreground">({filtered.length})</span>
        </div>
        <div className="flex-1" />
        <button
          onClick={() => onNewSkill()}
          className="flex items-center gap-1 px-2.5 py-1 text-xs rounded border border-border bg-background hover:bg-muted transition-colors"
        >
          <Plus size={12} />
          <span>{t("skill.new")}</span>
        </button>
        <div className="relative">
          <Search size={14} className="absolute left-2 top-1/2 -translate-y-1/2 text-muted-foreground" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            {...listSearchInputProps}
            placeholder={t("common.search")}
            className="pl-7 pr-3 py-1 text-xs rounded border border-border bg-background text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-primary w-48"
          />
        </div>
      </div>

      {/* 使い方の案内と、例から作る入口 */}
      <div className="px-4 py-2 border-b border-border space-y-1.5">
        <p className="text-xs text-muted-foreground leading-relaxed">{t("skill.guide")}</p>
        <div className="flex flex-wrap items-center gap-1.5">
          {hasOwnSkill ? (
            <button
              type="button"
              aria-expanded={examplesOpen}
              onClick={() => setExamplesOpen((v) => !v)}
              className="px-2 py-0.5 text-xs rounded border border-border bg-background hover:bg-muted transition-colors"
            >
              {t("skill.examples")}
            </button>
          ) : (
            <span className="text-xs text-muted-foreground">{t("skill.examples")}</span>
          )}
          {(!hasOwnSkill || examplesOpen) &&
            SKILL_EXAMPLE_IDS.map((id) => (
              <button
                key={id}
                type="button"
                onClick={() => onNewSkill(skillExampleValues(id, t))}
                className="px-2 py-0.5 text-xs rounded border border-border bg-background hover:bg-muted transition-colors"
              >
                {t(`skill.example.${id}.title`)}
              </button>
            ))}
        </div>
      </div>

      {/* リスト */}
      <div className="flex-1 overflow-y-auto">
        {filtered.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-32 text-xs text-muted-foreground gap-2">
            <Wrench size={24} className="opacity-30" />
            <span>
              {searchQuery ? t("skill.noMatching") : t("skill.empty")}
            </span>
          </div>
        ) : (
          <div className="divide-y divide-border">
            {filtered.map((entry) => (
              // 行の中に編集・削除ボタンを置くため、行自体は button にしない（button 入れ子は HTML 仕様違反）
              <div
                key={entry.id}
                role="button"
                tabIndex={0}
                onClick={() => onOpenSkill(entry.id)}
                onDoubleClick={() => onOpenSkillFull?.(entry.id)}
                onKeyDown={(e) => {
                  // 内側のボタンからバブリングしてきたキー入力では行を開かない
                  if (e.target !== e.currentTarget) return;
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    onOpenSkill(entry.id);
                  }
                }}
                className="w-full text-left px-4 py-3 hover:bg-muted/50 transition-colors group cursor-pointer"
              >
                <div className="flex items-start gap-3">
                  <Wrench size={14} className="text-primary mt-0.5 shrink-0" />
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-medium text-foreground truncate">
                        {entry.title}
                      </span>
                      {entry.systemSkillId && (
                        <span data-tooltip={t("skill.systemBadgeTooltip")} className="flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[9px] bg-muted text-muted-foreground">
                          <Lock size={9} />
                          <span>{t("skill.systemBadge")}</span>
                        </span>
                      )}
                      {entry.language && (
                        <span data-tooltip={t("skill.languageTooltip", { language: SKILL_LANGUAGE_LABEL_KEYS[entry.language] ? t(SKILL_LANGUAGE_LABEL_KEYS[entry.language]) : String(entry.language) })} className="px-1.5 py-0.5 rounded text-[9px] bg-muted text-muted-foreground uppercase">
                          {entry.language}
                        </span>
                      )}
                      {entry.hasNewerDefault && (
                        <span data-tooltip={t("skill.newerDefaultTooltip")} className="flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[9px] border bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/30 dark:text-amber-400 dark:border-amber-800">
                          <Sparkles size={9} />
                          <span>{t("skill.newerDefaultBadge")}</span>
                        </span>
                      )}
                      {entry.purposes.map((purpose) => (
                        <span key={purpose} className="px-1.5 py-0.5 rounded text-[9px] bg-amber-50 text-amber-700 border border-amber-200 dark:bg-amber-950/30 dark:text-amber-400 dark:border-amber-800">
                          {t(`skill.purpose.${purpose}`)}
                        </span>
                      ))}
                    </div>
                    <div className="flex items-center gap-2 mt-0.5">
                      <span className="text-[10px] text-muted-foreground">
                        {formatDate(entry.modifiedAt)}
                      </span>
                      {entry.description && (
                        <span className="text-[10px] text-muted-foreground truncate">
                          {entry.description}
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="gph-touch-actions flex items-center gap-1 shrink-0">
                    <button
                      onClick={(e) => { e.stopPropagation(); onEditSkill(entry.id); }}
                      className="gph-touch-show gph-touch-target opacity-0 group-hover:opacity-100 text-muted-foreground hover:text-foreground transition-all p-1"
                      data-tooltip={t("skill.editTooltip")}
                      aria-label={t("skill.editTooltip")}
                    >
                      <Pencil size={14} />
                    </button>
                    {entry.systemSkillId ? (
                      onResetSystemSkill && (
                        <button
                          onClick={(e) => handleReset(e, entry.id)}
                          className="flex items-center gap-1 text-muted-foreground hover:text-foreground transition-colors px-2 py-1 rounded border border-border bg-background text-[10px]"
                          data-tooltip={t("skill.resetTooltip")}
                        >
                          <RotateCcw size={12} />
                          <span>{t("skill.resetToDefault")}</span>
                        </button>
                      )
                    ) : (
                      <button
                        onClick={(e) => handleDelete(e, entry.id, entry.title)}
                        disabled={deletingId === entry.id}
                        className="gph-touch-show gph-touch-target opacity-0 group-hover:opacity-100 text-muted-foreground hover:text-destructive transition-all p-1"
                        data-tooltip={t("common.delete")}
                        aria-label={t("common.delete")}
                      >
                        <Trash2 size={14} />
                      </button>
                    )}
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
