// 設定モーダル（タブ構成: General / AI Setup）

import { FolderPathText } from "./FolderPathText";
import { OutboxRootRow } from "./OutboxRootRow";
import { isIphoneApp } from "../../lib/storage/shared/picker";
import { safeExternalHref } from "../../lib/safe-href";
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { ChevronLeft,
  Settings as SettingsIcon,
  ChevronDown,
  ChevronRight,
  Plus,
  Trash2,
  Pencil,
  CheckCircle,
  XCircle,
  AlertCircle,
  Loader2,
  Plug,
  X,
  RotateCcw,
  Tag,
  FolderOpen,
  Info,
  Download,
  Smartphone,
  Scissors,
  Cpu,
  Share2,
} from "lucide-react";
import { Modal, ModalHeader, ModalBody } from "@ui/modal";
import { Button } from "@ui/button";
import { Input } from "@ui/form-field";
import { applyTheme, THEME_SETTINGS, type ThemeSetting } from "../../lib/theme";
import { ApiKeyInput } from "./ApiKeyInput";
import { savedPublicValues, secureMcpEntries, secureMcpEntry } from "./secure-mcp-entry";
import { loadSettings, saveSettings, saveMcpServers, getMeetingSettings, type Settings, type CustomLabels, type ExperimentalSettings, type FeatureFlags, getLLMModels, getDefaultLLMModel, getSelectedModel, addLLMModel, removeLLMModel, type LLMModelConfig, type LatinFont, type JpFont, type ColorMode, LATIN_FONTS, JP_FONTS, COLOR_MODES, ATOMIZE_INGEST_BUDGET_MAX, applyFontMode, applyColorMode, type McpServerEntry, type McpStdioServer, type McpTransport, type SavedRegistry, type AsterismSettings, ASTERISM_RECOMMENDED, fillAsterismRecommendedIfEmpty, detectMcpTransport, parseMcpServersJson, inheritApprovalFields, keepFormlessStdioFields, uniqueMcpName, toMcpServersJson, getEmbeddingModel, followModelRename, followModelDeletion, mapModelNameSettings, isMissingModelName, isUnsupportedEmbeddingModelName, DUPLICATE_MODEL_NAME_ERROR, unmuteTermMention, type MutedTerm } from "./store";
import { isDuplicateModelName } from "../../lib/model-name-rules";
import { embeddingStore } from "../../lib/embedding-store";
import {
  fetchModels,
  type ModelInfo,
} from "../ai-assistant/api";
import {
  clearMcpConnectionFailure,
  mcpConnectionFailures,
  type McpConnectionFailure,
} from "../ai-assistant/mcp-connection-failures";
import { apiBase, isTauri } from "../../lib/platform";
import { getFrameTicketIssuer } from "../../lib/isolated-frame-tickets";
import { toAsciiJson } from "../../lib/ascii-json";
import { COPILOT_SETTINGS_URL, CopilotOneClick } from "./copilot-one-click/CopilotOneClick";
import { ChatGptPlanConnect } from "./chatgpt-plan/ChatGptPlanConnect";
import { ChatGptPlanRow } from "./chatgpt-plan/ChatGptPlanRow";
import type { ChatGptModel } from "./chatgpt-plan/state";
import { AssistantConnect } from "./assistant-connect/AssistantConnect";
import { AiConnectFlow, KEYLESS_PLACEHOLDER } from "./ai-connect/AiConnectFlow";
import { ConnectionFileExport, type ExportableGroup } from "./ai-connection-file/ConnectionFileExport";
import type { ImportModelSpec } from "./ai-connection-file/ConnectionFileImport";
import { isDistributableProvider } from "./ai-connection-file/format";
import { downloadBlob } from "@/lib/download-file";
import { aiErrorFromResponse, localizeAiError } from "../../lib/ai-error";
import {
  runInsightModelTest, getInsightTestClaims, getInsightTestReference,
  getLastInsightTestResult, setLastInsightTestResult, summarizeInsightTest,
  RESTATEMENT_BADGE_THRESHOLD, type InsightTestResult,
} from "../wiki/insight-model-test";
import {
  getAppVersion,
  checkForUpdates,
  hasDesktopUpdater,
  refreshAutoUpdateSchedule,
  toUpdaterErrorInfo,
  MANUAL_DOWNLOAD_URL,
  type CheckResult,
  type UpdateProgress,
  type UpdaterErrorInfo,
} from "../../lib/updater";
import { openExternalUrl } from "../../lib/external-link";
import { claimsMeasurementUrl } from "../app-help/manual-url";
import { securityUpdatesManualUrl } from "../../lib/update-security";
import { restartSidecar, getSidecarState, getRecentSidecarLog } from "../../lib/sidecar";
import {
  getGraphiumRoot,
  setGraphiumRoot,
  chooseGraphiumRoot,
  getGraphiumRootRestoreError,
  reloadsAfterRootChange,
  type GraphiumRootInfo,
} from "../../lib/graphium-root";
import { getEnabledLocales, getLocale, LOCALE_DISPLAY_NAMES, useLocale } from "../../i18n";
import { useImeEnterGuard } from "../../hooks/use-ime-enter-guard";
import { privacyPolicyUrl } from "../../lib/privacy-policy-url";
import { confirmAction } from "../../ui/confirm-dialog";
import { clearPanelStorage, cleanupRemovedPanelStorage } from "../mcp-apps/panel-origin-client";
import { toGenerationLanguage } from "../../lib/language";
import { findReachableAsterism, hasAsterismMcpServer } from "./asterism-mcp-preset";
import { McpConnectFlow, type McpRuntimeUvStatus } from "./mcp-connect/McpConnectFlow";
import type { RegistrySearchResponse } from "./mcp-connect/registry";
import { confirmStdioCommands } from "./confirm-stdio";
import { useMcpPackageUpdates } from "./mcp-package-updates";
import { argsWithVersion, parsePinnedPackage } from "../../lib/mcp-package-pin";
import { maskUrlQuery } from "./mcp-url-display";
import { needsStdioConfirm } from "./mcp-command-confirm";
import { formatShortcut } from "../../lib/shortcut-label";
import { LexicalIndexCard } from "../lexical-search/LexicalIndexCard";
import { SettingSection } from "./SettingSection";
import { useFolderBackup } from "../backup-folder/use-folder-backup";
import { backupOutcomeText, backupProgressText } from "../backup-folder/backup-result";
import { FeatureModelPicker } from "./FeatureModelPicker";
import { ModelFitSource } from "./ModelFitHint";
import { SharedFoldersSection } from "./SharedFoldersSection";
import { DataPlacesSection } from "./DataPlacesSection";
import { MeetingAiSettingsSection, MeetingSettingsSection } from "../meeting-recorder/MeetingSettingsSection";
import { ImageReadSettingsSection } from "../media-ocr/AiImageReadSettingSection";
import { LocalEmbeddingModelSection } from "../embedding/LocalEmbeddingModelSection";
import { DEFAULT_LOCAL_EMBEDDING_MODEL, LOCAL_EMBEDDING_MODELS, isLocalEmbeddingValue, localEmbeddingInfo, localEmbeddingValue, parseLocalEmbeddingValue } from "../embedding/engine";
import * as localEmbedding from "../embedding/api";
import { hasApiVectors, refreshEmbeddingDefaultProbe } from "../embedding/default-probe";
import { ZoomSettingSection } from "../ui-zoom/ZoomSetting";
import { QuickMemoSetting } from "../quick-memo-window/QuickMemoSetting";
import { MemoConnectionsAiSetting } from "../memo-connections/MemoConnectionsAiSetting";
import { BulkBodyWidthSection, type BulkBodyWidthSectionProps } from "./BulkBodyWidthSection";
import { SETTINGS_BLOCK_BAND_CLASS, SETTINGS_BLOCK_BODY_CLASS, SETTINGS_BLOCK_TITLE_CLASS, SETTINGS_BLOCK_TITLE_TEXT_CLASS, SETTINGS_CARD_CLASS, SETTINGS_HEADING_ICON_SIZE, SETTINGS_INNER_CARD_CLASS, SETTINGS_ITEM_BODY_CLASS, SettingsBlockTitle, SettingsGroup, usePersistentOpen } from "./SettingsGroup";
import { SettingsStatus } from "./SettingsStatus";
import {
  getCopilotAuthExpired, setCopilotAuthExpired, subscribeCopilotAuthExpired,
  getChatGptAuthExpired, setChatGptAuthExpired, subscribeChatGptAuthExpired,
} from "../../lib/ai-error";
import { SettingToggle } from "./SettingToggle";
import { StepPanelAutoOpenSetting } from "./StepPanelAutoOpenSetting";
import { modelAcceptsImages, visionToStore } from "../../lib/model-vision";
import { useIsDesktop } from "../../hooks/use-media-query";
// 共有ライブラリの読み直し通知（共有ルート・スイッチを変えたとき）。
// バレルではなくストア本体を直接読む（Library ビューを設定画面に持ち込まないため）
import { notifySharedLibraryChanged } from "../sharing/shared-library-store";
import { CORE_LABELS, CORE_LABEL_PROV, type CoreLabel } from "../context-label/labels";
import type { TopicType, WikiKind } from "../../lib/document-types";
import { fetchCapabilities, setServerStorageToken } from "../../lib/storage/providers/server-fs";
import { getActiveProvider } from "../../lib/storage/registry";
import {
  exportBackupZip,
  type BulkExportResult,
} from "../markdown-export";
import { ExportBundleHost } from "../export-bundle/ExportBundleHost";
import { AiUpgradeNotice } from "../../components/AiUpgradeNotice";
import { ExternalLink, Globe2 } from "lucide-react";
import {
  clearKbCache,
  loadKb,
  removeFromKbCache,
  type KbEntry,
  type KbFile,
} from "../world-grounding";
import type { GroundingValidityVerdict } from "../../lib/document-types";
import {
  loadAuthorIdentity,
  saveAuthorIdentity,
  validateAuthorIdentity,
} from "../identity";
import { UsageTab } from "./UsageTab";
import { lookupModelPrice, type PricingEntry } from "../../lib/model-pricing";
import {
  getSharedFolders,
  getSharedAiEnabled,
  setSharedAiEnabled,
  getShareIncludesPrivateHistory,
  setShareIncludesPrivateHistory,
  pickInboxRoot,
} from "../../lib/storage/shared";
// 本文の外部メディアゲート。設定トグルを保存した直後に、開いているノートへ即反映する。
import { refreshRemoteContentGate } from "../../blocks/remote-content/store";
// デスクトップ側のモバイル送信 = 受け取り専用。受信フォルダ（<root>/Inbox/ の親）の
// 指定と、スマホで開くための QR だけを持つ。OAuth 接続はスマホ側の仕事なのでここには無い
// （トークンは端末ごとの localStorage で、デスクトップで接続してもスマホには効かない）。
// inbox バレルは InboxView（受信箱ビュー一式）まで引き込むので、ここは個別 import。
import {
  getInboxKeepArchive,
  setInboxKeepArchive,
  setInboxRoot,
  useInboxConfig,
} from "../mobile-capture/inbox/config";
import { getMobileAppUrl } from "../mobile-capture/inbox/app-url";
import { MobileConnectQrCard } from "../mobile-capture/inbox/MobileConnectQrCard";
import { WebClipSettings } from "../web-clip/WebClipSettings";
import { InstrumentSettings } from "../instrument-runs/InstrumentSettings";
import { ownGet, ownSet, ownTable } from "../../lib/own-table";

/**
 * 設定モーダルの寸法。タブに依らず固定（中身で決めるとタブごとに動く）。
 * 高さは画面の高さ - 2rem で、大画面では 48rem で頭打ち。Modal 既定の max-h-[85dvh] が
 * 先に効いて高さを縮めないよう、max-h も同じ式で上書きする（tailwind-merge で後勝ち）。
 */
export const SETTINGS_MODAL_CLASS =
  "flex flex-col w-[min(48rem,calc(100vw-2rem))] h-[min(calc(100dvh-2rem),48rem)] max-h-[calc(100dvh-2rem)] overflow-hidden";

// ── プロバイダー定義 ──
const PROVIDERS = [
  { id: "anthropic", name: "Anthropic" },
  { id: "openai", name: "OpenAI" },
  { id: "google", name: "Google Gemini" },
  { id: "openai-compatible", name: "OpenAI Compatible (Groq, Ollama, etc.)" },
  { id: "copilot-subscription", name: "GitHub Copilot (Subscription · Copilot CLI)" },
  { id: "chatgpt-plan", name: "ChatGPT (your ChatGPT plan)" },
] as const;

// copilot-subscription は "default"（CLI の既定モデル）を即提示し、実 ID の一覧は
// 「モデル一覧を取得」ボタン（CLI の listModels）で補完する。Copilot のモデル ID は
// 入れ替わりが速く、固定ハードコードすると劣化するため静的リストは持たない。
const COPILOT_SUBSCRIPTION_MODELS = ["default"] as const;

const API_BASE_HINTS: Record<string, string> = ownTable({
  openai: "https://api.openai.com/v1",
  anthropic: "https://api.anthropic.com",
  google: "https://generativelanguage.googleapis.com",
  groq: "https://api.groq.com/openai/v1",
  ollama: "http://localhost:11434",
  "openai-compatible": "https://api.example.com/v1",
  // サブスク型では apiBase を「CLI の絶対パス」として流用する（通常は自動検出）。
  "copilot-subscription": "auto-detected — leave blank unless not found",
});

// ── ヘルスチェック型 ──
type HealthStatus = {
  status: string;
  components: Record<string, string>;
  /** 保存した API キーを読み出せないモデル（デスクトップ版の /health が返す） */
  missingKeyModels?: { name: string }[];
} | null;

// ── ツール型 ──
type ToolInfo = {
  name: string;
  display_name: string;
  description: string;
  tool_type: string;
  status: string;
  icon: string;
  /** mcp_server の解決済みエンドポイント URL（「レジストリから追加」のピック用） */
  mcp_url?: string;
  transport?: McpTransport;
};

type ToolsResponse = {
  tools: ToolInfo[];
  sources: {
    crucible: { url: string; status: string; server_count: number };
  };
};

type Tab = "display" | "storage" | "sharing" | "ai" | "connections" | "grounding" | "usage" | "about";

// ラベルタブで使う内部キーと i18n デフォルト名のマッピング
const LABEL_I18N_KEYS: Record<CoreLabel, string> = {
  procedure: "label.step",
  plan: "label.plan",
  result: "label.result",
  material: "label.material",
  tool: "label.tool",
  attribute: "label.attr",
  output: "label.output",
};

type SettingsModalProps = {
  isOpen: boolean;
  onClose: () => void;
  /** 開いたときに最初に表示するタブ（未指定なら前回のタブ / display）。 */
  initialTab?: string;
  /** 開いた後にスクロールする節の id（`settings-section-<id>`）。例: "asterism" */
  initialSection?: string;
  /** 埋め込みの作り直し（AI タブの「索引が古い」案内の横）で数えるナレッジのページ数 */
  knowledgePageCount?: number;
  /** 全 Wiki の embedding を再生成する。AI チャットでの引用検索（Retriever）の精度を回復させたい時に使う。 */
  onReembedAllWikis?: (onProgress: (done: number, total: number) => void) => Promise<void>;
  /** 「これまでのノートも A4 にする / A4 のノートをすべて標準に戻す」。未指定なら 2 つのボタンは出さない */
  bulkBodyWidth?: BulkBodyWidthSectionProps;
  /** 「AI のルール（スキル）」の件数 */
  skillCount?: number;
  /** 「AI のルール（スキル）」の一覧を開く（設定を閉じたあとに呼ぶ）。未指定なら行を出さない */
  onShowSkillList?: () => void;
};

export function SettingsModal({ isOpen, onClose, initialTab, initialSection, knowledgePageCount = 0, onReembedAllWikis, bulkBodyWidth, skillCount = 0, onShowSkillList }: SettingsModalProps) {
  const { locale, setLocale, t } = useLocale();
  const [tab, setTab] = useState<Tab>("display");
  // 設定は変えた時点で保存・適用する（下の「保存」は持たない）。触った項目だけを書き、
  // ほかの項目は保存済みの値のまま残す（見つからないモデル名を黙って空に戻したりしない）
  const [saveError, setSaveError] = useState("");
  const reportSaveError = useCallback((e: unknown) => setSaveError(e instanceof Error ? e.message : String(e)), []);
  // 失敗したときは理由を返す（打つ欄の確定で、閉じる前に知らせるかどうかに使う）
  const persist = useCallback((patch: Partial<Settings>): string | null => {
    try {
      saveSettings({ ...loadSettings(), ...patch });
      setSaveError("");
      return null;
    } catch (e) {
      reportSaveError(e);
      return e instanceof Error ? e.message : String(e);
    }
  }, [reportSaveError]);
  // 打つ欄は打っている途中の値を保存せず、欄を離れる・Enter・閉じるときに保存する
  // （Esc で閉じると欄の blur が起きないので、閉じる側でも流す）
  const pendingRef = useRef(new Map<string, () => string | null>());
  // 確定して保存できなかった欄（理由と、閉じるときに知らせたか）
  const failedRef = useRef(new Map<string, { reason: string; warned: boolean }>());
  const dropPending = useCallback((key: string) => {
    pendingRef.current.delete(key);
    failedRef.current.delete(key);
  }, []);
  const stagePending = useCallback((key: string, commit: () => string | null) => {
    failedRef.current.delete(key);
    pendingRef.current.set(key, commit);
  }, []);
  const commitPending = useCallback((key: string) => {
    const commit = pendingRef.current.get(key);
    if (!commit) return;
    pendingRef.current.delete(key);
    const reason = commit();
    if (reason) failedRef.current.set(key, { reason, warned: false });
    else failedRef.current.delete(key);
  }, []);
  const flushPending = useCallback(() => {
    for (const key of [...pendingRef.current.keys()]) commitPending(key);
  }, [commitPending]);
  // 音声ノートの節の保存（打つ欄は確定まで持ち、選ぶ欄はその場で書く）
  const stageMeeting = (key: string, patch: Partial<Settings>) => stagePending(key, () => persist(patch));
  const { compositionHandlers, isImeKey } = useImeEnterGuard();
  const commitProps = (key: string) => ({
    ...compositionHandlers,
    onBlur: () => commitPending(key),
    onKeyDown: (e: React.KeyboardEvent) => {
      if (e.key === "Enter" && !isImeKey(e)) commitPending(key);
    },
  });
  // どの経路で閉じても（× / Esc / 外側 / 呼び出し元）、打ちかけの欄を保存する
  useEffect(() => {
    if (!isOpen) return;
    pendingRef.current.clear();
    failedRef.current.clear();
    setSaveError("");
    return () => flushPending();
  }, [isOpen, flushPending]);
  // 打った値を保存できなかったときは、一度だけ閉じずに理由を出す（もう一度閉じれば、保存せずに閉じる）。
  // 閉じる操作で欄の blur が先に起きても、黙って値が消えないようにする
  const handleClose = useCallback(() => {
    flushPending();
    const unseen = [...failedRef.current.values()].filter((f) => !f.warned);
    if (unseen.length > 0) {
      for (const f of unseen) f.warned = true;
      setSaveError(t("settings.saveFailedCloseAgain", { reason: unseen[0].reason }));
      return false;
    }
    onClose();
    return true;
  }, [flushPending, onClose, t]);
  // タブを替えると欄が消えるので、先に保存する
  useEffect(() => {
    flushPending();
  }, [tab, flushPending]);
  // initialTab 指定で開かれたら、そのタブに切り替える（AI 未設定バナーの「Set up AI」等）。
  useEffect(() => {
    // 消えたタブ（2026-11-25 に手入れ画面へ移した "maintenance"）を指定されたら表示タブで開く
    if (isOpen && initialTab) setTab(initialTab === "maintenance" ? "display" : (initialTab as Tab));
  }, [isOpen, initialTab]);
  // 本文はモーダル内でスクロールする。タブを替えたら先頭から読めるよう位置を戻す
  // （前のタブのスクロール位置が残ると、短いタブで中身が見えない位置から始まる）
  const bodyRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (bodyRef.current) bodyRef.current.scrollTop = 0;
  }, [tab]);

  // 設定値
  const [model, setModel] = useState("");
  // 登録済みモデル一覧は登録後にほぼ見返さないので、既定で畳んで名前だけ出す
  const [modelsListOpen, toggleModelsList] = usePersistentOpen("ai-models", false);
  const [embeddingModel, setEmbeddingModel] = useState("");
  // 埋め込みモデル接続テストの結果。保存前に、選んだモデルが実際に
  // /v1/embeddings に対応するかを 1 リクエストで確認できる。
  const [embTestState, setEmbTestState] = useState<{
    status: "idle" | "running" | "success" | "error";
    message?: string;
    dimensions?: number;
  }>({ status: "idle" });
  // 洞察（Atom）の抽象化・転移判定用モデル。空ならチャットモデルにフォールバック
  const [standardModel, setStandardModel] = useState("");
  // 段を使うか（オフの段の機能は UI から隠す）。未保存はオン
  const [standardTierEnabled, setStandardTierEnabled] = useState(true);
  const [preciseTierEnabled, setPreciseTierEnabled] = useState(true);
  const [preciseModel, setPreciseModel] = useState("");
  const [chatModel, setChatModel] = useState("");
  // 取り込み時の洞察スキャン予算（LLM 呼び出し回数上限、0 = 取り込み時は探さない）
  const [atomizeIngestBudget, setAtomizeIngestBudget] = useState(3);
  // 洞察モデルの能力テスト。同梱のテスト用知見（パン作り・3 件）で 1 回だけ atomize し、
  // 結果をその場に表示する。ノート・ナレッジ・インデックスにはどこにも保存しない。
  // モーダルは閉じると unmount されるので、直近の結果はモジュール内キャッシュから復元する
  // （LLM 1 回ぶんを無駄にしない。ページリロードで揮発）。
  const [insightTestState, setInsightTestState] = useState<{
    status: "idle" | "running" | "done" | "error";
    result?: InsightTestResult;
    error?: string;
  }>(() => {
    const cached = getLastInsightTestResult();
    return cached ? { status: "done", result: cached } : { status: "idle" };
  });
  const insightTestAbortRef = useRef<AbortController | null>(null);
  // 実行中の経過秒。テストは本番と同じ多段パイプライン（抽象化→ジャッジ→書き直し）を
  // 通るため数十秒〜数分かかる。無反応に見えないよう経過を見せる。
  const [insightTestElapsed, setInsightTestElapsed] = useState(0);
  useEffect(() => {
    if (insightTestState.status !== "running") return;
    setInsightTestElapsed(0);
    const timer = setInterval(() => setInsightTestElapsed((s) => s + 1), 1000);
    return () => clearInterval(timer);
  }, [insightTestState.status]);
  // Asterism 連携の受け口（既定は Asterism 側の推奨値。空にした欄は型を付けない）
  // 本文の用語の印で「この語には印を付けない」にした語
  const [mutedTerms, setMutedTerms] = useState<MutedTerm[]>([]);
  const [asterism, setAsterism] = useState<AsterismSettings>({
    ...ASTERISM_RECOMMENDED,
    typeSlugs: { ...ASTERISM_RECOMMENDED.typeSlugs },
  });
  // 手動登録の MCP サーバー（Crucible 非依存の接続経路）
  const [mcpServers, setMcpServers] = useState<McpServerEntry[]>([]);
  // MCP の登録はその場で保存する（下の useEffect）。開いた直後の読み込みが済むまでは保存しない
  const mcpHydratedRef = useRef(false);
  const [showMcpForm, setShowMcpForm] = useState(false);
  // 追加フォームの入力モード（paste = JSON コピペ / manual = フォーム / registry = レジストリから選ぶ）
  const [mcpAddMode, setMcpAddMode] = useState<"paste" | "manual" | "registry">("paste");
  // 追加は「何をつなぎますか？」（McpConnectFlow）から始める。true で今の JSON・手入力・レジストリのフォーム
  const [mcpAdvanced, setMcpAdvanced] = useState(false);
  const [mcpJson, setMcpJson] = useState("");
  // 接続先の登録（OS のシート）で断られた理由。iPadだけ
  const [mcpSecureError, setMcpSecureError] = useState("");
  const [mcpJsonError, setMcpJsonError] = useState<"" | "invalid-json" | "no-servers">("");
  // 登録済みサーバーごとの接続テスト結果。id → 進行中 / 成功（ツール数）/ 失敗（理由）
  type McpTestState = "testing" | { ok: true; count: number } | { ok: false; message: string };
  const [mcpTestResults, setMcpTestResults] = useState<Record<string, McpTestState>>({});
  // 前回のチャットでつながらなかったサーバー（名前 → 理由）。回答には出さず、ここの一覧の行に出す
  const [mcpChatFailures, setMcpChatFailures] = useState<Record<string, McpConnectionFailure>>({});
  useEffect(() => {
    if (isOpen) setMcpChatFailures(mcpConnectionFailures());
  }, [isOpen]);
  // 設定を直した・テストが通った・消したサーバーの記録は、もう今の設定のものではない
  const forgetMcpChatFailure = useCallback((name: string) => {
    clearMcpConnectionFailure(name);
    setMcpChatFailures(mcpConnectionFailures());
  }, []);
  // 「画面の保存領域を消す」の結果（サーバー id → 数秒だけ出す一言）
  const [panelClearNotes, setPanelClearNotes] = useState<Record<string, string>>({});
  // 「Asterism と連携する」preset の進み具合（候補を順に握手している間は押せない）
  const [asterismPreset, setAsterismPreset] = useState<"idle" | "probing" | "notFound">("idle");
  // 追加/編集フォーム: 供給源の種別（stdio = ローカル spawn / remote = HTTP）
  const [mcpType, setMcpType] = useState<"stdio" | "remote">(__GRAPHIUM_IN_PROCESS_CORE__ ? "remote" : "stdio");
  const [mcpEditingId, setMcpEditingId] = useState<string | null>(null); // null = 新規追加
  const [mcpName, setMcpName] = useState("");
  // stdio 用フィールド
  const [mcpCommand, setMcpCommand] = useState("");
  const [mcpArgs, setMcpArgs] = useState("");   // 1 行 1 引数
  const [mcpEnv, setMcpEnv] = useState("");     // 1 行 KEY=value
  // remote 用フィールド
  const [mcpUrl, setMcpUrl] = useState("");
  const [mcpTransport, setMcpTransport] = useState<McpTransport>("sse");
  const [mcpTransportTouched, setMcpTransportTouched] = useState(false);
  const [mcpApiKey, setMcpApiKey] = useState("");
  // 「レジストリから追加」ブラウズ用
  const [savedRegistries, setSavedRegistries] = useState<SavedRegistry[]>([]);
  const [mcpBrowseUrl, setMcpBrowseUrl] = useState("");
  const [mcpBrowseKey, setMcpBrowseKey] = useState("");
  const [mcpCandidates, setMcpCandidates] = useState<ToolInfo[] | "loading" | "error" | null>(null);
  const [customLabels, setCustomLabels] = useState<CustomLabels>({});
  const [latinFont, setLatinFont] = useState<LatinFont>("");
  const [jpFont, setJpFont] = useState<JpFont>("");
  const [colorMode, setColorMode] = useState<ColorMode>("");
  const [theme, setTheme] = useState<ThemeSetting>("");
  // 新しいノートを A4 の幅で始める（個人の設定・既定 OFF）。A4 はモバイルの幅では表示しないので、
  // 設定の行もデスクトップの幅のときだけ出す
  const [newNotesOnA4, setNewNotesOnA4] = useState(false);
  // MCP サーバーの画面を専用の場所で開くか（既定 ON。OFF なら今までの不透明な枠だけ）
  const [panelOriginEnabled, setPanelOriginEnabled] = useState(true);
  const isDesktopViewport = useIsDesktop();
  const [experimental, setExperimental] = useState<ExperimentalSettings>({ atomLayer: false, synthesis: false, autoGrounding: false, autoSourceCheck: false, agenticSearch: false });
  // AI 機能ごとの表示切り替え（既定 ON）。loadSettings() は常に両方 boolean で返すので undefined は来ない
  const [features, setFeatures] = useState<FeatureFlags>({ claims: true, insights: true, worldGrounding: true, autoFullCheck: false, asterism: false });
  // 来歴ラベル機能（手順の PROV 化のためのラベルづけ）の有効/無効

  // サーバーデータ
  const [models, setModels] = useState<ModelInfo[]>([]);
  const [defaultModel, setDefaultModel] = useState("");
  const [modelsLoading, setModelsLoading] = useState(false);
  // 一覧を読めたか（読み込み中・失敗は false）。見つからないモデル名の判定はこれが true の
  // ときだけ — 読めていない一覧を理由に「見つからない」と扱うと、保存で設定を消してしまう
  const [modelsLoaded, setModelsLoaded] = useState(false);
  // 埋め込みモデル欄で選んでいるモデルと、索引を作ったモデルが違うか。
  // モデルを変えるのはこの AI タブなので、変えたその場で気づけるようここで判定し、作り直しも
  // ここから押せるようにする（変えずに開いたときも、既にずれていれば出る）。物差しは
  // models の model_id（/wiki/embed が保存に使う modelVersion）で、索引の件数を見るだけの軽い処理。
  const [embeddingIndexStale, setEmbeddingIndexStale] = useState(false);

  // ヘルスチェック
  const [health, setHealth] = useState<HealthStatus>(null);
  const [healthLoading, setHealthLoading] = useState(false);
  // initialSection 指定なら、タブ描画後（health 取得完了後）にその節へスクロールする（Asterism 連携の「設定を開く」等）
  useEffect(() => {
    if (!isOpen || !initialSection) return;
    const timer = window.setTimeout(() => {
      document.getElementById(`settings-section-${initialSection}`)?.scrollIntoView({ block: "start" });
    }, 50);
    return () => window.clearTimeout(timer);
  }, [isOpen, initialSection, healthLoading]);

  // sidecar 再起動（Tauri 環境のみ）
  const [restartingSidecar, setRestartingSidecar] = useState(false);
  const [sidecarError, setSidecarError] = useState<string | null>(null);
  const [sidecarLog, setSidecarLog] = useState<string[]>([]);
  const [showSidecarLog, setShowSidecarLog] = useState(false);

  // ローカル保存先（Tauri 環境のみ）
  const [graphiumRoot, setGraphiumRootState] = useState<GraphiumRootInfo | null>(null);
  const [rootBusy, setRootBusy] = useState(false);
  const [rootError, setRootError] = useState<string | null>(null);

  // AuthorIdentity（team-shared-storage Phase 0）
  const [authorName, setAuthorName] = useState("");
  const [authorEmail, setAuthorEmail] = useState("");
  const [identitySaved, setIdentitySaved] = useState(false);
  const [identityError, setIdentityError] = useState<string | null>(null);

  // Shared / Blob storage（team-shared-storage Phase 1c、Tauri 専用）
  // 共有フォルダが 1 件でもあるか（スイッチを出すかどうか）。一覧そのものは SharedFoldersSection が持つ
  const [hasSharedFolders, setHasSharedFolders] = useState<boolean>(false);
  // 共有ライブラリを ⌘K / AI チャットの対象にするか（既定 ON）
  const [sharedAiEnabled, setSharedAiEnabledState] = useState<boolean>(() => getSharedAiEnabled());
  // 共有コピーに AI チャットと編集来歴を含めるか（既定 OFF）
  const [shareIncludesPrivateHistory, setShareIncludesPrivateHistoryState] = useState<boolean>(() =>
    getShareIncludesPrivateHistory(),
  );

  // モバイル送信（デスクトップ = 受け取り側）— ストレージタブ。
  // 受信フォルダと「処理済みを _imported/ に残す」は受信箱ビューのフォルダ設定メニューと
  // 同じ localStorage を読む。useInboxConfig が CustomEvent を購読するので、
  // どちらで変えてももう片方に即反映される。
  const { root: inboxRoot, keepArchive: inboxKeepArchive } = useInboxConfig();
  const [inboxRootError, setInboxRootError] = useState<string | null>(null);
  // スマホで開く URL（web は配信元から / Tauri は公開 URL）。QR の中身。
  const mobileAppUrl = useMemo(() => getMobileAppUrl(), []);

  // エクスポート / バックアップ（ストレージタブ）
  const [exportBusy, setExportBusy] = useState<"backup" | null>(null);
  // 全ノートの書き出し（中身を選ぶ画面）を開いているか
  const [exportAllOpen, setExportAllOpen] = useState(false);
  const [exportResult, setExportResult] = useState<BulkExportResult | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  // フォルダへの丸ごとの控え（デスクトップ版のみ）
  const folderBackup = useFolderBackup();

  // サーバーストレージ機能（Docker / セルフホスト Web）
  const [serverCaps, setServerCaps] = useState<{ serverStorage: boolean; requiresAuth: boolean } | null>(null);
  const [serverToken, setServerTokenInput] = useState<string>(() => {
    if (typeof localStorage === "undefined") return "";
    return localStorage.getItem("graphium_server_token") ?? "";
  });
  const [serverTokenSaved, setServerTokenSaved] = useState(false);

  // ツール

  // 埋め込みの作り直し（AI タブの「索引が古い」案内の横。もとは「ナレッジ管理」タブ）。
  // モーダルは閉じても載ったままなので、閉じても作り直しは続く
  const [reembedRunning, setReembedRunning] = useState(false);
  const [reembedProgress, setReembedProgress] = useState<{ done: number; total: number } | null>(null);
  const [reembedError, setReembedError] = useState<string | null>(null);
  // 作り直したあとに索引の版ずれを判定し直すための合図
  const [staleCheckTick, setStaleCheckTick] = useState(0);

  // モデル追加フォーム
  const [showAddForm, setShowAddForm] = useState(false);
  // copilot-subscription 1-click（desktop のみ。接続の流れは CopilotOneClick が持つ）
  const [subscriptionError, setSubscriptionError] = useState("");
  // Copilot のログイン切れ（localizeAiError が立てるフラグ）と、再ログインの部品の開閉
  const copilotAuthExpired = useSyncExternalStore(subscribeCopilotAuthExpired, getCopilotAuthExpired, () => false);
  const [reloginOpen, setReloginOpen] = useState(false);
  // ChatGPT のプラン（chatgpt-plan）: サインイン切れのフラグ、再サインインの部品、選択画面から始めた初回の接続
  const chatgptAuthExpired = useSyncExternalStore(subscribeChatGptAuthExpired, getChatGptAuthExpired, () => false);
  const [chatgptReloginOpen, setChatgptReloginOpen] = useState(false);
  const [chatgptFlowOpen, setChatgptFlowOpen] = useState(false);
  const [addMode, setAddMode] = useState<"new" | "existing">("new");
  const [sourceModelId, setSourceModelId] = useState<string | null>(null);
  const [addProvider, setAddProvider] = useState("anthropic");
  const [addApiKey, setAddApiKey] = useState("");
  const [addApiBase, setAddApiBase] = useState("");
  const [availableModels, setAvailableModels] = useState<string[]>([]);
  const [fetchingAvailable, setFetchingAvailable] = useState(false);
  const [selectedModelId, setSelectedModelId] = useState("");
  const [customModelId, setCustomModelId] = useState("");
  const [modelDisplayName, setModelDisplayName] = useState("");
  const [addError, setAddError] = useState("");
  const [adding, setAdding] = useState(false);
  // つなぎ先を選ぶ流れ（ai-connect）。legacyForm は「URL を指定してつなぐ」で
  // URL から入れる入力欄を出しているとき、copilotFlowOpen は選択画面から Copilot の接続を始めたとき
  const [legacyForm, setLegacyForm] = useState(false);
  const [copilotFlowOpen, setCopilotFlowOpen] = useState(false);
  // 選択画面から「URL を指定してつなぐ」・登録済みの接続先へ切り替えると高さが縮み、追加欄が画面の上に
  // 外れることがある。切り替わったら見える位置に戻す（見えていれば動かさない）
  const addFormRef = useRef<HTMLDivElement>(null);
  const addFormStep = useRef(`${addMode}:${legacyForm}`);
  useEffect(() => {
    const step = `${addMode}:${legacyForm}`;
    if (addFormStep.current === step) return;
    addFormStep.current = step;
    addFormRef.current?.scrollIntoView?.({ block: "nearest" });
  }, [addMode, legacyForm]);

  // 既存プロバイダーグループ（provider + apiBase でグループ化）
  type ProviderGroup = { provider: string; apiBase: string; label: string; representativeId: string };
  const providerGroups: ProviderGroup[] = (() => {
    const seen = new Map<string, ProviderGroup>();
    for (const m of models) {
      const key = `${m.provider}::${m.api_base}`;
      if (!seen.has(key)) {
        const providerName = PROVIDERS.find((p) => p.id === m.provider)?.name ?? m.provider;
        const label = m.api_base ? `${providerName} (${m.api_base})` : providerName;
        seen.set(key, { provider: m.provider, apiBase: m.api_base, label, representativeId: m.id });
      }
    }
    return Array.from(seen.values());
  })();

  // 削除確認
  const [deleteConfirm, setDeleteConfirm] = useState<string | null>(null);

  // 編集
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState("");
  const [editApiKey, setEditApiKey] = useState("");
  const [editApiBase, setEditApiBase] = useState("");
  // 単価入力。空文字なら「未設定」扱い（コスト計算スキップ）。
  const [editRateInput, setEditRateInput] = useState("");
  const [editRateOutput, setEditRateOutput] = useState("");
  // 単価の通貨。デフォルト USD。さくら AI 等の円建てモデルでは JPY を選ぶ。
  const [editRateCurrency, setEditRateCurrency] = useState<"usd" | "jpy">("usd");
  // 既知モデルの参考価格。プロバイダー API では取れないので、内蔵テーブルから引く。
  const [editSuggestedRate, setEditSuggestedRate] = useState<PricingEntry | null>(null);
  // 画像を読めるか。初期値は保存済みの値、無ければ名前から推し量った値
  const [editVision, setEditVision] = useState(false);
  const [editSaving, setEditSaving] = useState(false);
  const [editError, setEditError] = useState("");

  // 保存

  // Web モード判定（非 Tauri = Web）
  const isWebMode = !isTauri();

  // LLMModelConfig → ModelInfo 変換（Web モード用）
  // rate を落とすと handleStartEdit で既存値が読み出せず「保存しても反映されない」ように見えるため、
  // localStorage 側の camelCase → ModelInfo 側の snake_case に変換して必ず引き継ぐ。
  const toModelInfo = (m: LLMModelConfig): ModelInfo => ({
    name: m.name,
    provider: m.provider,
    model_id: m.modelId,
    api_base: m.apiBase ?? "",
    supports_function_calling: true,
    id: m.id,
    ...(typeof m.vision === "boolean" ? { vision: m.vision } : {}),
    rate: m.rate
      ? {
          input: m.rate.input,
          output: m.rate.output,
          cache_read: m.rate.cacheRead,
          cache_write: m.rate.cacheWrite,
          currency: m.rate.currency ?? "usd",
        }
      : undefined,
  });

  // ── データ取得 ──
  const refreshModels = useCallback(() => {
    if (isWebMode) {
      // Web モード: localStorage から読み込み
      const llmModels = getLLMModels();
      setModels(llmModels.map(toModelInfo));
      setDefaultModel(llmModels[0]?.name ?? "");
      setModelsLoaded(true);
      return;
    }
    setModelsLoading(true);
    setModelsLoaded(false);
    fetchModels()
      .then((res) => {
        setModels(res.models);
        setDefaultModel(res.default);
        setModelsLoaded(true);
      })
      .catch(() => {
        setModels([]);
        setDefaultModel("");
      })
      .finally(() => setModelsLoading(false));
  }, [isWebMode]);

  // モデルの改名・削除を、設定のモデル名（5 項目）に追従させる。保存済みの設定と画面の選択の
  // 両方に当てる。
  const followModelNameChange = useCallback((fn: (value: string) => string) => {
    const stored = loadSettings();
    const next = mapModelNameSettings(stored, fn);
    if (next !== stored) persist(next);
    setModel(fn);
    setEmbeddingModel(fn);
    setStandardModel(fn);
    setPreciseModel(fn);
    setChatModel(fn);
  }, [persist]);

  // ── 見つからないモデル名（改名・削除のあとで残った古い名前）──
  // 選択欄は一致する選択肢が無いと先頭（「サーバーデフォルト (X)」など）を選んで見せるので、
  // 古い名前が隠れたままになる。見つからない名前は選択欄に
  // 「（見つかりません）」として出し、選び直してもらう。
  // 埋め込みの選択欄は OpenAI 互換だけを並べるが、判定は全モデルで行う（一覧にあるモデルを
  // 「見つからない」と扱って保存で消さないため）。
  const availableModelNames = modelsLoaded ? models.map((m) => m.name) : null;
  const modelMissing = isMissingModelName(model, availableModelNames);
  // "local:<name>"（このパソコンで動くモデル）は一覧のモデルではないので、見つからない・非対応の判定から外す
  const embeddingLocalName = parseLocalEmbeddingValue(embeddingModel);
  // 設定が空のときデスクトップで既定になる端末内モデル（API 製のベクトルが残っていない人だけ）。
  // 開いたときに下調べを読み直す（作り直しのあとなど）
  const [localByDefault, setLocalByDefault] = useState(() => isTauri() && !hasApiVectors());
  useEffect(() => {
    if (!isOpen || !isTauri()) return;
    let cancelled = false;
    refreshEmbeddingDefaultProbe().then((api) => { if (!cancelled) setLocalByDefault(!api); }).catch(() => {});
    return () => { cancelled = true; };
  }, [isOpen]);
  const embeddingDefaultLocalName = embeddingModel === "" && localByDefault ? DEFAULT_LOCAL_EMBEDDING_MODEL : null;
  /** 取得行・テスト・版ずれ判定で実際に使う端末内モデル（明示の選択か、空のときの既定） */
  const embeddingEffectiveLocalName = embeddingLocalName ?? embeddingDefaultLocalName;
  const embeddingModelMissing = !isLocalEmbeddingValue(embeddingModel) && isMissingModelName(embeddingModel, availableModelNames);
  const standardModelMissing = isMissingModelName(standardModel, availableModelNames);
  const preciseModelMissing = isMissingModelName(preciseModel, availableModelNames);
  const chatModelMissing = isMissingModelName(chatModel, availableModelNames);
  // 埋め込みの選択欄だけの追加状態: 一覧には実在するが、埋め込みに使えるプロバイダー
  // （OpenAI / OpenAI 互換）ではないモデル名（手で編集した設定など）。一覧が読めていない
  // 間は null にし、判定しない（#1076 の不変条件を継承）。
  const embeddingCapableModelNames = modelsLoaded
    ? models.filter((m) => m.provider === "openai" || m.provider === "openai-compatible").map((m) => m.name)
    : null;
  const embeddingModelUnsupported = isUnsupportedEmbeddingModelName(
    embeddingModel,
    embeddingCapableModelNames,
    availableModelNames,
  );
  // Copilot のモデルが登録済みか（再ログインの入口を出す条件）と、ログイン切れの帯を出すか
  const hasCopilotModel = !isWebMode && models.some((m) => m.provider === "copilot-subscription");
  const copilotExpiredShown = copilotAuthExpired && hasCopilotModel;
  const hasChatGptModel = !isWebMode && models.some((m) => m.provider === "chatgpt-plan");
  const chatgptExpiredShown = chatgptAuthExpired && hasChatGptModel;
  // 認証切れの帯は 1 つだけ出す（Copilot を先に）
  const authExpiredShown = copilotExpiredShown || chatgptExpiredShown;
  const missingModelNames = [...new Set([
    modelMissing ? model : "",
    embeddingModelMissing || embeddingModelUnsupported ? embeddingModel : "",
    standardModelMissing ? standardModel : "",
    preciseModelMissing ? preciseModel : "",
    chatModelMissing ? chatModel : "",
  ].filter(Boolean))];
  const quoteModelName = (name: string) => (locale === "ja" ? `「${name}」` : `"${name}"`);
  // 選択欄の下の注意。埋め込み索引の注意（staleHint）と同じ見た目で出す
  const renderMissingModelHint = (fallback: string) => (
    <p className="mt-2 text-xs text-amber-700 dark:text-amber-400">
      {t("settings.modelMissingHint", { fallback })}
    </p>
  );
  // AI タブの「試作機能」の束: 畳んだままでも、オンにしているものの名前を要約に出す
  // （試作機能を使っている人が「消えた」と思わないように）
  const experimentalOn = [
    features.worldGrounding ? t("settings.features.worldGrounding.short") : "",
    experimental.autoSourceCheck ? t("settings.autoSourceCheck.short") : "",
    features.claims ? t("settings.features.claims.short") : "",
    features.claims && features.insights ? t("settings.features.insights.short") : "",
    features.asterism ? t("settings.features.asterism.short") : "",
  ].filter(Boolean);
  const experimentalGroupSummary =
    experimentalOn.length > 0
      ? t("settings.group.experimental.summaryOn", { names: experimentalOn.join(locale === "ja" ? "・" : ", ") })
      : t("settings.group.experimental.summary");
  // MCP の束: 登録しているサーバーの数を出す
  const mcpGroupSummary =
    mcpServers.length > 0
      ? t("settings.group.mcp.summaryCount", { count: String(mcpServers.length) })
      : t("settings.group.mcp.summary");
  // 音声ノート（録音と文字起こし・清書と要約のモデル）。ローカル処理なので AI バックエンドに繋がらないときも出す（デスクトップのみ）
  // 畳んだ束の 1 行（いまの状態）。モデルの割り当ては、空欄のとき実際に使われるモデルの名前を出す
  const offLabel = t("settings.group.stateOff");
  const sep = locale === "ja" ? "／" : " / ";
  // 音声ノートのモデルは、その束がその場で保存する。描き直しのたびに保存済みの値を読む
  const voiceModel = getMeetingSettings().aiModel;
  // 基本のモデル。機能ごとの欄が空なら、いつもこれで動く
  const baseName = model || defaultModel || "—";
  const sameAsBase = models.length === 0 ? t("settings.modelNone") : t("settings.sameAsBase", { name: baseName });
  // 見出しごとに「実際に使うモデル」を 1 行で出す。基本と違うものだけ、モデルの束の 1 行にも並べる
  const overrides = [
    ...(chatModel ? [t("settings.group.stateLine", { name: t("settings.ai.sectionChat"), state: chatModel })] : []),
    ...(voiceModel ? [t("settings.group.stateLine", { name: t("meeting.settingsTitle"), state: voiceModel })] : []),
    ...(standardTierEnabled && standardModel ? [t("settings.group.stateLine", { name: t("settings.ai.sectionKnowledge"), state: standardModel })] : []),
    ...(preciseTierEnabled && preciseModel ? [t("settings.group.stateLine", { name: t("settings.ai.sectionDocuments"), state: preciseModel })] : []),
  ];
  const assignGroupSummary = overrides.length === 0
    ? t("settings.group.assign.summaryAll", { name: baseName })
    : [t("settings.group.assign.summaryBase", { name: baseName }), ...overrides].join(sep);
  const stateWord = (on: boolean) => t(on ? "settings.group.stateOn" : "settings.group.stateOff");
  // チャットの束の 1 行: 回答に使うモデル（空欄なら基本のモデルの名前）と、じっくり調べるの状態
  const chatGroupSummary = [
    t("settings.group.stateLine", { name: t("settings.chatModel"), state: chatModel || baseName }),
    t("settings.group.stateLine", { name: t("settings.agenticSearch.title"), state: stateWord(experimental.agenticSearch) }),
  ].join(sep);
  const knowledgeGroupSummary = [
    t("settings.group.stateLine", { name: t("settings.standardModel"), state: standardTierEnabled ? (standardModel || baseName) : offLabel }),
    ...(standardTierEnabled ? [t("settings.group.stateLine", { name: t("settings.features.sourceSummaries.title"), state: stateWord(!!features.sourceSummaries) })] : []),
    t("settings.group.stateLine", { name: t("settings.features.autoFullCheck.title"), state: stateWord(!!features.autoFullCheck) }),
  ].join(sep);
  const documentsGroupSummary = t("settings.group.stateLine", { name: t("settings.preciseModel"), state: preciseModel || baseName });
  // ブラウザ版は録音できないが、清書とまとめの AI のスイッチとモデルは変えられるようにする
  const meetingAiWebSection = !isTauri() && models.length > 0 ? (
    <MeetingAiSettingsSection
      modelNames={models.map((m) => m.name)}
      fallbackName={model || defaultModel || models[0]?.name || ""}
      save={persist}
    />
  ) : null;
  const meetingSection = isTauri() ? (
    <div id="settings-section-meeting">
      <MeetingSettingsSection
        forceOpen={initialSection === "meeting"}
        aiModelNames={models.length > 0 ? models.map((m) => m.name) : null}
        aiFallbackName={model || defaultModel || models[0]?.name || ""}
        aiConnected={models.length > 0}
        save={persist}
        stage={stageMeeting}
        commit={commitPending}
      />
    </div>
  ) : null;
  // 画像の文字を読む端末内モデル。AI を使わない機能なので、モデル登録の有無・バックエンドの接続に依らず音声ノートと並べて出す（デスクトップのみ）
  const ocrSection = isTauri() || models.length > 0 ? (
    <div>
      {/* 端末内モデル（デスクトップのみ）と「入れた画像を AI でも文字にする」（モデルを登録しているときだけ）を 1 つの束に並べる */}
      <ImageReadSettingsSection
        native={isTauri()}
        modelNames={models.map((m) => m.name)}
        fallbackName={preciseModel || model || defaultModel || models[0]?.name || ""}
      />
    </div>
  ) : null;
  const toggleStandardTier = () => {
    setStandardTierEnabled(!standardTierEnabled);
    persist({ standardTierEnabled: !standardTierEnabled });
  };
  const togglePreciseTier = () => {
    setPreciseTierEnabled(!preciseTierEnabled);
    persist({ preciseTierEnabled: !preciseTierEnabled });
  };
  const changeExperimental = (next: ExperimentalSettings) => {
    setExperimental(next);
    persist({ experimental: next });
  };
  const changeFeatures = (next: FeatureFlags) => {
    setFeatures(next);
    persist({ features: next });
  };
  // Asterism の欄は打ち終えてから保存する
  const stageAsterism = (next: AsterismSettings) => {
    setAsterism(next);
    stagePending("asterism", () => persist({ asterism: next }));
  };
  // このモデルを選んでいる項目の名前（削除の確認で、どれが既定に戻るかを見せる）。
  // 同じ名前のモデルがほかにも残るなら、項目はそちらを指し続けるので出さない
  const modelSlotLabelsUsing = (target: ModelInfo): string[] => {
    if (models.some((m) => m.id !== target.id && m.name === target.name)) return [];
    const slots: Array<[string, string]> = [
      [model, t("settings.model")],
      [embeddingModel, t("settings.embeddingModel.label")],
      [standardModel, t("settings.standardModel")],
      [preciseModel, t("settings.preciseModel")],
      [chatModel, t("settings.chatModel")],
    ];
    return slots.filter(([value]) => value === target.name).map(([, label]) => label);
  };

  const refreshHealth = useCallback((headers?: HeadersInit) => {
    setHealthLoading(true);
    fetch(`${apiBase()}/health`, { headers })
      .then((r) => r.json())
      .then((data) => setHealth(data))
      .catch(() => setHealth(null))
      .finally(() => setHealthLoading(false));
  }, []);

  const handleRestartSidecar = useCallback(async () => {
    if (!isTauri()) return;
    setRestartingSidecar(true);
    setSidecarError(null);
    setSidecarLog([]);
    setShowSidecarLog(false);
    try {
      const ok = await restartSidecar();
      if (ok) {
        const regUrl = loadSettings().registryUrl ?? "";
        const regHeaders: HeadersInit = regUrl ? { "X-Registry-URL": regUrl } : {};
        refreshHealth(regHeaders);
      } else {
        const s = getSidecarState();
        setSidecarError(s.lastError ?? t("settings.health.unknownError"));
        setSidecarLog(getRecentSidecarLog());
      }
    } catch (e) {
      setSidecarError(e instanceof Error ? e.message : String(e));
    } finally {
      setRestartingSidecar(false);
    }
  }, [refreshHealth, t]);

  // 選択中の埋め込みモデルで索引が作られているか（上の embeddingIndexStale の判定）
  useEffect(() => {
    if (!isOpen) return;
    const selectedName = embeddingModel || model || defaultModel;
    const selectedId = embeddingEffectiveLocalName
      ? localEmbeddingInfo(embeddingEffectiveLocalName).version
      : models.find((m) => m.name === selectedName)?.model_id;
    if (!selectedId) {
      setEmbeddingIndexStale(false);
      return;
    }
    let cancelled = false;
    embeddingStore.isEmbeddingIndexStale(selectedId).then((stale) => {
      if (!cancelled) setEmbeddingIndexStale(stale);
    }).catch(() => {});
    return () => { cancelled = true; };
  }, [isOpen, embeddingModel, embeddingEffectiveLocalName, model, defaultModel, models, staleCheckTick]);

  useEffect(() => {
    if (!isOpen) return;
    const settings = loadSettings();
    setModel(settings.model);
    setEmbeddingModel(settings.embeddingModel ?? "");
    setStandardModel(settings.standardModel ?? "");
    setPreciseModel(settings.preciseModel ?? "");
    setChatModel(settings.chatModel ?? "");
    setStandardTierEnabled(settings.standardTierEnabled !== false);
    setPreciseTierEnabled(settings.preciseTierEnabled !== false);
    setAsterism(settings.asterism);
    setMutedTerms(settings.termMentionsMuted ?? []);
    // 読み込んだ値が画面に入るまで、MCP のその場保存を止める（前回開いたときの古い一覧で上書きしない）
    mcpHydratedRef.current = false;
    setMcpServers(settings.mcpServers ?? []);
    setSavedRegistries(settings.savedRegistries ?? []);
    setShowMcpForm(false);
    setMcpAddMode("paste");
    setMcpAdvanced(false);
    setMcpJson("");
    setMcpJsonError("");
    setMcpSecureError("");
    setMcpType(__GRAPHIUM_IN_PROCESS_CORE__ ? "remote" : "stdio");
    setMcpEditingId(null);
    setMcpName("");
    setMcpCommand("");
    setMcpArgs("");
    setMcpEnv("");
    setMcpUrl("");
    setMcpTransport("sse");
    setMcpTransportTouched(false);
    setMcpApiKey("");
    setMcpBrowseUrl("");
    setMcpBrowseKey("");
    setMcpCandidates(null);
    setCustomLabels(settings.customLabels ?? {});
    setLatinFont(settings.latinFont ?? "");
    setJpFont(settings.jpFont ?? "");
    setColorMode(settings.colorMode ?? "");
    setTheme(settings.theme ?? "");
    setNewNotesOnA4(settings.newNotesOnA4 === true);
    setPanelOriginEnabled(settings.panelOriginEnabled !== false);
    setExperimental(settings.experimental ?? { atomLayer: false, synthesis: false, autoGrounding: false, autoSourceCheck: false, agenticSearch: false });
    setFeatures(settings.features ?? { claims: true, insights: true, worldGrounding: true, autoFullCheck: false, asterism: false });
    setAtomizeIngestBudget(settings.atomizeIngestBudget ?? 3);
    setShowAddForm(false);
    setDeleteConfirm(null);
    setAddError("");

    refreshModels();

    refreshHealth();

    // Tauri 環境: ローカル保存先を取得
    if (isTauri()) {
      setRootError(null);
      getGraphiumRoot()
        .then((info) => setGraphiumRootState(info))
        .then(() => getGraphiumRootRestoreError())
        .then((reason) => {
          if (reason) setRootError(t("settings.saveDir.restoreFailed", { reason }));
        })
        .catch((err) => {
          setGraphiumRootState(null);
          setRootError(err instanceof Error ? err.message : String(err));
        });
    } else {
      setGraphiumRootState(null);
    }

    // AuthorIdentity を読み込む
    const identity = loadAuthorIdentity();
    setAuthorName(identity?.name ?? "");
    setAuthorEmail(identity?.email ?? "");
    setIdentitySaved(false);
    setIdentityError(null);

    // 共有フォルダがあるか（一覧は SharedFoldersSection が開くたびに読み直す）
    setHasSharedFolders(getSharedFolders().length > 0);

    // Web/Docker: サーバーストレージ機能を検出
    if (!isTauri()) {
      fetchCapabilities()
        .then((caps) => setServerCaps(caps))
        .catch(() => setServerCaps(null));
    }
  }, [isOpen, refreshModels]);

  const saveIdentity = useCallback((name: string, email: string): string | null => {
    setIdentityError(null);
    setIdentitySaved(false);
    const validation = validateAuthorIdentity({ name, email });
    if (!validation.ok) {
      const reason = t(`settings.identity.error.${validation.field}`);
      setIdentityError(reason);
      return reason;
    }
    try {
      saveAuthorIdentity({ name, email });
      setIdentitySaved(true);
      return null;
    } catch (e) {
      const reason = e instanceof Error ? e.message : String(e);
      setIdentityError(reason);
      return reason;
    }
  }, [t]);
  const handleSaveIdentity = useCallback(() => {
    stagePending("identity", () => saveIdentity(authorName, authorEmail));
    commitPending("identity");
  }, [authorName, authorEmail, saveIdentity, stagePending, commitPending]);
  // 両方そろうまでは保存しない（片方だけの途中の状態でエラーを出さない）
  const stageIdentity = (name: string, email: string) => {
    if (!name.trim() || !email.trim()) {
      dropPending("identity");
      return;
    }
    stagePending("identity", () => saveIdentity(name, email));
  };

  const handleToggleSharedAi = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const next = e.target.checked;
    setSharedAiEnabled(next);
    setSharedAiEnabledState(next);
    // OFF にした瞬間に索引から共有分を外したいので、ここでも同じ通知を使う
    notifySharedLibraryChanged();
  }, []);

  // 共有コピーに AI チャットと編集来歴を含めるか。
  // 次に共有・更新したときの中身が変わるだけで、既に置いてある共有コピーには
  // 触らない（索引にも影響しないので notifySharedLibraryChanged は呼ばない）
  const handleToggleSharePrivateHistory = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const next = e.target.checked;
    setShareIncludesPrivateHistory(next);
    setShareIncludesPrivateHistoryState(next);
  }, []);

  const handleSaveServerToken = useCallback(() => {
    setServerStorageToken(serverToken.trim() || null);
    setServerTokenSaved(true);
    // 自動でリロードして新トークンで初期化させる
    setTimeout(() => {
      window.location.reload();
    }, 600);
  }, [serverToken]);

  // ── モバイル受信フォルダ ── 共有フォルダ（handlePickSharedRoot）と同じ作法。
  // setInboxRoot / setInboxKeepArchive が CustomEvent を流すので、useInboxConfig を
  // 使う受信箱ビュー側もリロード無しで追従する（state は持たない）。
  const handlePickInboxRoot = useCallback(async () => {
    setInboxRootError(null);
    try {
      const picked = await pickInboxRoot(inboxRoot ?? undefined);
      if (!picked) return;
      setInboxRoot(picked);
    } catch (err) {
      setInboxRootError(err instanceof Error ? err.message : String(err));
    }
  }, [inboxRoot]);

  const handleClearInboxRoot = useCallback(() => {
    setInboxRootError(null);
    setInboxRoot(null);
  }, []);

  const handleToggleInboxKeepArchive = useCallback(() => {
    setInboxKeepArchive(!getInboxKeepArchive());
  }, []);

  // ── エクスポート / バックアップ（ストレージタブ） ──
  // バックアップ: アクティブな StorageProvider から全データを読み出して zip を組み立てる。
  // 個々のノートの失敗は BulkExportResult.failed に集計され、全体は続行する。
  // Markdown・来歴・素材の書き出しは、中身を選ぶ画面（ExportBundleHost）から行う
  const handleBulkExport = useCallback(async (kind: "backup") => {
    setExportBusy(kind);
    setExportResult(null);
    setExportError(null);
    try {
      const provider = getActiveProvider();
      const result = await exportBackupZip(provider);
      setExportResult(result);
    } catch (err) {
      setExportError(err instanceof Error ? err.message : String(err));
    } finally {
      setExportBusy(null);
    }
  }, []);

  const handlePickGraphiumRoot = useCallback(async () => {
    setRootBusy(true);
    setRootError(null);
    try {
      const info = await chooseGraphiumRoot(graphiumRoot?.current);
      if (!info) return;
      setGraphiumRootState(info);
      // iPad: 読み直して、新しい保存先のノートで開き直す
      if (reloadsAfterRootChange()) window.location.reload();
    } catch (err) {
      setRootError(err instanceof Error ? err.message : String(err));
    } finally {
      setRootBusy(false);
    }
  }, [graphiumRoot]);

  const handleResetGraphiumRoot = useCallback(async () => {
    setRootBusy(true);
    setRootError(null);
    try {
      const info = await setGraphiumRoot(null);
      setGraphiumRootState(info);
      if (reloadsAfterRootChange()) window.location.reload();
    } catch (err) {
      setRootError(err instanceof Error ? err.message : String(err));
    } finally {
      setRootBusy(false);
    }
  }, []);

  // ── モデル追加フロー ──
  // 埋め込みモデルへの接続テスト。/api/embeddings/test に 1 リクエスト送って、
  // 成功なら次元数を、失敗ならプロバイダーが返したエラー文をそのまま表示する。
  // モデル設定が未保存でも、UI の選択値を直接 X-LLM-API-Key として注入してテストする。
  // 洞察モデルの能力テスト実行。ドロップダウンで選択中（未保存でも可）のモデルを使う —
  // 「これから保存しようとしているモデル」を試せるのが自然なため（embedding テストと同じ作法）。
  const handleRunInsightTest = useCallback(async () => {
    if (insightTestState.status === "running") return;
    const controller = new AbortController();
    insightTestAbortRef.current = controller;
    setInsightTestState({ status: "running" });
    try {
      const result = await runInsightModelTest(
        locale,
        preciseModel || standardModel || model || undefined,
        controller.signal,
      );
      setInsightTestState({ status: "done", result });
    } catch (err) {
      if (controller.signal.aborted) {
        setInsightTestState({ status: "idle" });
        return;
      }
      setInsightTestState({ status: "error", error: localizeAiError(err) });
    } finally {
      insightTestAbortRef.current = null;
    }
  }, [insightTestState.status, locale, preciseModel, standardModel, model]);

  const handleTestEmbedding = useCallback(async () => {
    setEmbTestState({ status: "running" });
    try {
      const localName = parseLocalEmbeddingValue(embeddingModel) ?? (embeddingModel === "" && localByDefault ? DEFAULT_LOCAL_EMBEDDING_MODEL : null);
      if (localName) {
        // このパソコンで動くモデル: Rust で 1 文埋め込む（未取得なら EMBEDDING_MODEL_NOT_DOWNLOADED で失敗する）
        const r = await localEmbedding.embed(localName, ["test"], "query");
        setEmbTestState({ status: "success", dimensions: r.vectors[0]?.length });
        return;
      }
      const headers: Record<string, string> = { "Content-Type": "application/json" };
      if (embeddingModel) {
        const cfg = getLLMModels().find((m) => m.name === embeddingModel);
        if (cfg) {
          headers["X-LLM-API-Key"] = toAsciiJson({
            provider: cfg.provider,
            modelId: cfg.modelId,
            apiKey: cfg.apiKey,
            apiBase: cfg.apiBase,
            name: cfg.name,
            rate: cfg.rate,
          });
        }
      }
      // embeddingModel 未選択 (= chat と同じ) の場合は header を付けず、サーバー側の
      // default model でテストする。Tauri モードでは models.json から取られる。

      const res = await fetch(`${apiBase()}/embeddings/test`, {
        method: "POST",
        headers,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        throw new Error(data.error || `Error ${res.status}`);
      }
      setEmbTestState({
        status: "success",
        dimensions: typeof data.dimensions === "number" ? data.dimensions : undefined,
      });
    } catch (err) {
      setEmbTestState({
        status: "error",
        message: err instanceof Error ? err.message : "Unknown error",
      });
    }
  }, [embeddingModel, localByDefault]);

  // embedding モデル選択を変えたら、過去のテスト結果は無効化する。
  useEffect(() => {
    if (embTestState.status !== "idle") setEmbTestState({ status: "idle" });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [embeddingModel]);

  const handleFetchAvailable = useCallback(async () => {
    // 既存プロバイダーモードの場合
    if (addMode === "existing" && sourceModelId) {
      setFetchingAvailable(true);
      setAddError("");
      setAvailableModels([]);
      try {
        // Web モード: localStorage からキーを取得してリクエストに含める
        let reqBody: Record<string, string | undefined>;
        if (isWebMode) {
          const source = getLLMModels().find((m) => m.id === sourceModelId);
          if (!source) throw new Error(t("settings.ai.modelNotFound"));
          reqBody = { provider: source.provider, api_key: source.apiKey, api_base: source.apiBase ?? undefined };
        } else {
          reqBody = { source_model_id: sourceModelId };
        }
        const res = await fetch(`${apiBase()}/models/available`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(reqBody),
        });
        if (!res.ok) {
          // { error, code } を code 付き Error に変換（INVALID_API_KEY 等を i18n 表示するため）
          throw await aiErrorFromResponse(res, `Error ${res.status}`);
        }
        const data = await res.json();
        setAvailableModels(data.models ?? []);
        if (data.models?.length > 0) {
          setSelectedModelId(data.models[0]);
          // copilot は先頭が "default"。プリセット済みの表示名（"GitHub Copilot (subscription)"）を
          // "default" で上書きしない。
          const prov = providerGroups.find((g) => g.representativeId === sourceModelId)?.provider;
          if (prov !== "copilot-subscription" || !modelDisplayName.trim()) {
            setModelDisplayName(data.models[0]);
          }
        }
      } catch (err) {
        setAddError(localizeAiError(err));
      } finally {
        setFetchingAvailable(false);
      }
      return;
    }

    // URL を指定してつなぐ（OpenAI 互換）。URL は必須、キーは無い接続先もあるので任意
    if (!addApiBase.trim()) {
      setAddError(t("settings.addModel.apiBaseRequired"));
      return;
    }
    setFetchingAvailable(true);
    setAddError("");
    setAvailableModels([]);
    try {
      const body: Record<string, string> = {
        provider: addProvider,
        // 一覧取得の API はキーを求めるので、空なら中身のない値を送る（このパソコンで動かすときと同じ）
        api_key: addApiKey.trim() || KEYLESS_PLACEHOLDER,
      };
      if (addApiBase.trim()) body.api_base = addApiBase.trim();
      const res = await fetch(`${apiBase()}/models/available`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        // { error, code } を code 付き Error に変換（INVALID_API_KEY 等を i18n 表示するため）
        throw await aiErrorFromResponse(res, `Error ${res.status}`);
      }
      const data = await res.json();
      setAvailableModels(data.models ?? []);
      if (data.models?.length > 0) {
        setSelectedModelId(data.models[0]);
        if (addProvider !== "copilot-subscription" || !modelDisplayName.trim()) {
          setModelDisplayName(data.models[0]);
        }
      }
    } catch (err) {
      setAddError(localizeAiError(err));
    } finally {
      setFetchingAvailable(false);
    }
  }, [isWebMode, addMode, sourceModelId, addProvider, addApiKey, addApiBase, modelDisplayName, providerGroups, t]);

  const handleAddModel = useCallback(async () => {
    const modelId = customModelId.trim() || selectedModelId;
    if (!modelId) {
      setAddError(t("settings.addModel.selectModel"));
      return;
    }
    const finalName = modelDisplayName.trim() || modelId;
    // サーバー/store 側でも同じ規則で断るが、ここで先に確かめると通信なしで即座に理由を出せる
    if (isDuplicateModelName(finalName, "", models)) {
      setAddError(t("settings.addModel.duplicateName"));
      return;
    }
    setAdding(true);
    setAddError("");
    try {
      if (isWebMode) {
        // Web モード: localStorage に保存
        // 既存プロバイダーモードでは既存モデルの API キーを再利用
        let apiKey = addApiKey.trim() || KEYLESS_PLACEHOLDER;
        let apiBaseVal = addApiBase.trim() || null;
        if (addMode === "existing" && sourceModelId) {
          const source = getLLMModels().find((m) => m.id === sourceModelId);
          if (source) {
            apiKey = source.apiKey;
            apiBaseVal = apiBaseVal || source.apiBase;
          }
        }
        addLLMModel({
          name: finalName,
          provider: addProvider,
          modelId: modelId,
          apiKey,
          apiBase: apiBaseVal,
        });
      } else {
        // Desktop/Docker: サーバー API 経由
        const reqBody: Record<string, string | undefined> = {
          model_name: finalName,
          provider: addProvider,
          model_id: modelId,
        };
        if (addMode === "existing" && sourceModelId) {
          reqBody.source_model_id = sourceModelId;
        } else {
          reqBody.api_key = addApiKey.trim() || KEYLESS_PLACEHOLDER;
          reqBody.api_base = addApiBase.trim() || undefined;
        }

        const res = await fetch(`${apiBase()}/models`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(reqBody),
        });
        if (!res.ok) {
          const data = await res.json().catch(() => ({}));
          // code が重複名なら、サーバーの英語文言でなく共有トークンに揃える
          // （下の catch が message === DUPLICATE_MODEL_NAME_ERROR で日英を判定する）
          throw new Error(
            data.code === "DUPLICATE_MODEL_NAME"
              ? DUPLICATE_MODEL_NAME_ERROR
              : data.code === "API_KEY_REENTRY_REQUIRED"
                ? t("aiError.apiKeyReentryRequired")
                : data.code === "COPILOT_CLI_PATH_INVALID"
                  ? t("aiError.copilotCliPathInvalid")
                  : data.error || `Error ${res.status}`,
          );
        }
      }
      // 成功 → フォームリセット、一覧更新
      setShowAddForm(false);
      setAddMode("new");
      setSourceModelId(null);
      setAddProvider("anthropic");
      setAddApiKey("");
      setAddApiBase("");
      setAvailableModels([]);
      setSelectedModelId("");
      setCustomModelId("");
      setModelDisplayName("");
      refreshModels();
    } catch (err) {
      const message = err instanceof Error ? err.message : "Unknown error";
      setAddError(message === DUPLICATE_MODEL_NAME_ERROR ? t("settings.addModel.duplicateName") : message);
    } finally {
      setAdding(false);
    }
  }, [isWebMode, addMode, sourceModelId, addProvider, addApiKey, addApiBase, selectedModelId, customModelId, modelDisplayName, models, refreshModels, t]);

  // つなぎ先を選ぶ流れ（ai-connect）の一覧取得と登録。URL から入れる入力欄と同じ経路を使う
  const connectFetchModels = useCallback(async (provider: string, apiKey: string, apiBaseUrl: string) => {
    const body: Record<string, string> = { provider, api_key: apiKey };
    if (apiBaseUrl) body.api_base = apiBaseUrl;
    try {
      const res = await fetch(`${apiBase()}/models/available`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!res.ok) throw await aiErrorFromResponse(res, `Error ${res.status}`);
      const data = await res.json();
      return (data.models ?? []) as string[];
    } catch (err) {
      throw new Error(localizeAiError(err));
    }
  }, []);

  const connectAddModel = useCallback(
    async (spec: { name: string; provider: string; modelId: string; apiKey: string; apiBase: string }) => {
      if (isDuplicateModelName(spec.name, "", models)) throw new Error(t("settings.addModel.duplicateName"));
      if (isWebMode) {
        addLLMModel({ name: spec.name, provider: spec.provider, modelId: spec.modelId, apiKey: spec.apiKey, apiBase: spec.apiBase || null });
      } else {
        const res = await fetch(`${apiBase()}/models`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            model_name: spec.name,
            provider: spec.provider,
            model_id: spec.modelId,
            api_key: spec.apiKey,
            api_base: spec.apiBase || undefined,
          }),
        });
        if (!res.ok) {
          const data = await res.json().catch(() => ({}));
          throw new Error(data.code === "DUPLICATE_MODEL_NAME" ? t("settings.addModel.duplicateName") : data.code === "API_KEY_REENTRY_REQUIRED" ? t("aiError.apiKeyReentryRequired") : data.code === "COPILOT_CLI_PATH_INVALID" ? t("aiError.copilotCliPathInvalid") : data.error || `Error ${res.status}`);
        }
      }
      setShowAddForm(false);
      setLegacyForm(false);
      refreshModels();
    },
    [isWebMode, models, refreshModels, t],
  );

  // 配られた接続のファイルを読み込む: まとめて登録し、最後に一覧を 1 度だけ読み直す。
  // 重複と名前の衝突は ConnectionFileImport 側（planImport）で避けてある
  const connectImportModels = useCallback(
    async (specs: ImportModelSpec[]) => {
      let added = 0;
      try {
      for (const spec of specs) {
        if (isWebMode) {
          addLLMModel({ name: spec.name, provider: spec.provider, modelId: spec.modelId, apiKey: spec.apiKey, apiBase: spec.apiBase || null });
        } else {
          const res = await fetch(`${apiBase()}/models`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              model_name: spec.name,
              provider: spec.provider,
              model_id: spec.modelId,
              api_key: spec.apiKey,
              api_base: spec.apiBase || undefined,
            }),
          });
          if (!res.ok) {
            const data = await res.json().catch(() => ({}));
            throw new Error(data.code === "DUPLICATE_MODEL_NAME" ? t("settings.addModel.duplicateName") : data.error || `Error ${res.status}`);
          }
        }
        added++;
      }
      } catch (e) {
        // 途中で止まったら、何件入ったかを伝える（もう一度読み込めば、入った分はとばして続きを足す）
        const reason = e instanceof Error ? (e.message === DUPLICATE_MODEL_NAME_ERROR ? t("settings.addModel.duplicateName") : e.message) : String(e);
        throw new Error(added > 0 ? t("settings.connectionFile.import.partial", { n: String(added), error: reason }) : reason);
      } finally {
        // 成否にかかわらず一覧を読み直す（古い一覧のまま再試行すると、入った分を重複として断られる）
        refreshModels();
      }
      setShowAddForm(false);
      setLegacyForm(false);
    },
    [isWebMode, refreshModels, t],
  );

  // 接続を配る: キーで呼ぶ接続を、種類と送り先でまとめる（GitHub Copilot・ChatGPT のプランは本人のサインインなので除く）
  const [exportOpen, setExportOpen] = useState(false);
  const exportGroups: ExportableGroup[] = (() => {
    const byKey = new Map<string, ExportableGroup>();
    for (const m of models) {
      if (!isDistributableProvider(m.provider)) continue;
      const key = `${m.provider}::${m.api_base ?? ""}`;
      let g = byKey.get(key);
      if (!g) {
        const providerName = PROVIDERS.find((p) => p.id === m.provider)?.name ?? m.provider;
        g = { id: key, label: m.api_base ? `${providerName} (${m.api_base})` : providerName, provider: m.provider, apiBase: m.api_base || null, models: [] };
        byKey.set(key, g);
      }
      // 同じモデルを別の名前で 2 度登録していることがある。ファイルには 1 度だけ入れる
      if (!g.models.some((x) => x.modelId === m.model_id)) g.models.push({ name: m.name, modelId: m.model_id });
    }
    return Array.from(byKey.values());
  })();

  const aiConnectProps = {
    importModels: connectImportModels,
    existingModels: models.map((m) => ({ name: m.name, provider: m.provider, apiBase: m.api_base || null, modelId: m.model_id })),
    onPickCustom: () => {
      setShowAddForm(true);
      setAddMode("new" as const);
      setLegacyForm(true);
      // ここから入るのは OpenAI 互換だけ（ほかの接続先は選択画面のカードにある）
      setAddProvider("openai-compatible");
      setAddApiBase("");
      setAddApiKey("");
      setAvailableModels([]);
      setSelectedModelId("");
      setCustomModelId("");
      setModelDisplayName("");
      setAddError("");
    },
    fetchModels: connectFetchModels,
    addModel: connectAddModel,
    openExternal: (url: string) => void openExternalUrl(url),
    comparisonUrl: `https://kumagallium.github.io/Graphium/manual/${locale === "ja" ? "ja/" : ""}ai-usage-limits`,
    existingGroups: providerGroups.map((g) => ({ id: g.representativeId, label: g.label })),
    onPickExisting: (id: string) => {
      setShowAddForm(true);
      setAddMode("existing" as const);
      setLegacyForm(false);
      setSourceModelId(id);
      // 選んだ接続先のプロバイダーに揃える（揃えないと初期値の anthropic のまま登録しに行き、
      // キーの無い ChatGPT・Copilot は「Required fields are missing」で断られる）
      const picked = providerGroups.find((g) => g.representativeId === id);
      if (picked) setAddProvider(picked.provider);
      setAvailableModels([]);
      setSelectedModelId("");
      setCustomModelId("");
      setAddError("");
    },
    onOpenCopilotSettings: () => void openExternalUrl(COPILOT_SETTINGS_URL),
    onOpenDesktopDownload: () => void openExternalUrl(MANUAL_DOWNLOAD_URL),
  };

  // copilot-subscription（default = CLI の既定モデル）を 1 件登録する。API キー不要。
  const handleUseCopilotSubscription = useCallback(async () => {
    setSubscriptionError("");
    try {
      const res = await fetch(`${apiBase()}/models`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          model_name: t("settings.models.copilotSubscriptionName"),
          provider: "copilot-subscription",
          model_id: "default",
        }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        // code が重複名なら共有トークンに揃える（下の catch で日英を判定する）
        throw new Error(
          data.code === "DUPLICATE_MODEL_NAME"
            ? DUPLICATE_MODEL_NAME_ERROR
            : data.error || `Error ${res.status}`,
        );
      }
      refreshModels();
    } catch (err) {
      const message = err instanceof Error ? err.message : "Unknown error";
      setSubscriptionError(message === DUPLICATE_MODEL_NAME_ERROR ? t("settings.addModel.duplicateName") : message);
    }
  }, [t, refreshModels]);

  // ChatGPT のプラン: 確認が済んだモデルを 1 件登録する。API キー・エンドポイントは持たない。
  // 表示名が既存のモデル名と重なるときは、名前を変えて登録する（Copilot の行と違い、ここでは断らない）
  const handleUseChatGptPlan = useCallback(async (model: ChatGptModel) => {
    setSubscriptionError("");
    let name = model.name.trim() || model.id;
    if (isDuplicateModelName(name, "", models)) {
      const base = `${name} (ChatGPT)`;
      name = base;
      for (let n = 2; isDuplicateModelName(name, "", models); n++) name = `${base} ${n}`;
    }
    try {
      const res = await fetch(`${apiBase()}/models`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ model_name: name, provider: "chatgpt-plan", model_id: model.id, api_key: "" }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(
          data.code === "DUPLICATE_MODEL_NAME" ? DUPLICATE_MODEL_NAME_ERROR : data.error || `Error ${res.status}`,
        );
      }
      setChatgptFlowOpen(false);
      setChatGptAuthExpired(false);
      refreshModels();
    } catch (err) {
      const message = err instanceof Error ? err.message : "Unknown error";
      setSubscriptionError(message === DUPLICATE_MODEL_NAME_ERROR ? t("settings.addModel.duplicateName") : message);
    }
  }, [t, refreshModels, models]);

  // ChatGPT の再サインインが済んだ: モデルは登録し直さず、フラグを下ろして部品を閉じ、AI の状態を読み直す
  const handleChatGptReloggedIn = useCallback(() => {
    setChatGptAuthExpired(false);
    setChatgptReloginOpen(false);
    refreshModels();
  }, [refreshModels]);

  // 再ログインが済んだ: モデルは登録し直さず、フラグを下ろして部品を閉じ、AI の状態を読み直す
  const handleCopilotReloggedIn = useCallback(() => {
    setCopilotAuthExpired(false);
    setReloginOpen(false);
    refreshModels();
  }, [refreshModels]);

  const handleDeleteModel = useCallback(async (id: string) => {
    const target = models.find((m) => m.id === id);
    try {
      let deleted = true;
      if (isWebMode) {
        removeLLMModel(id);
      } else {
        const res = await fetch(`${apiBase()}/models/${id}`, { method: "DELETE" });
        deleted = res.ok;
      }
      // このモデルを選んでいた項目は空（その項目の既定）に戻す。確認のときに、どの項目が
      // 戻るかを行の中に出している（deleteUsedBy）
      if (deleted && target) {
        const otherNames = models.filter((m) => m.id !== id).map((m) => m.name);
        followModelNameChange((value) => followModelDeletion(value, target.name, otherNames));
      }
      setDeleteConfirm(null);
      refreshModels();
    } catch {
      // 静かに失敗
    }
  }, [isWebMode, models, refreshModels, followModelNameChange]);

  const handleStartEdit = useCallback((m: ModelInfo) => {
    setEditingId(m.id);
    setEditName(m.name);
    setEditApiKey("");
    setEditApiBase(m.api_base);
    setEditRateInput(m.rate ? String(m.rate.input) : "");
    setEditRateOutput(m.rate ? String(m.rate.output) : "");
    setEditRateCurrency(m.rate?.currency === "jpy" ? "jpy" : "usd");
    setEditSuggestedRate(lookupModelPrice(m.provider, m.model_id));
    setEditVision(modelAcceptsImages({ provider: m.provider, modelId: m.model_id, apiBase: m.api_base || null, vision: m.vision }));
    setEditError("");
  }, []);

  const handleSaveEdit = useCallback(async () => {
    if (!editingId) return;
    const target = models.find((m) => m.id === editingId);
    const newName = editName.trim();
    let updated = false;
    setEditError("");
    // 名前を変えるときだけ重複を確認する（変えない編集は、既に重複した名前を持っている
    // 利用者が API キーだけ直す操作を止めないよう必ず通す）
    if (target && newName && newName !== target.name && isDuplicateModelName(newName, editingId, models)) {
      setEditError(t("settings.addModel.duplicateName"));
      return;
    }
    setEditSaving(true);
    try {
      // 単価入力をパース。両方未入力なら rate 未設定として保存（コスト計算スキップ）。
      const rateInputNum = editRateInput.trim() ? Number(editRateInput) : NaN;
      const rateOutputNum = editRateOutput.trim() ? Number(editRateOutput) : NaN;
      const hasValidRate =
        Number.isFinite(rateInputNum) &&
        Number.isFinite(rateOutputNum) &&
        rateInputNum >= 0 &&
        rateOutputNum >= 0;

      if (isWebMode) {
        // Web モード: localStorage を直接更新
        const allModels = getLLMModels();
        const idx = allModels.findIndex((m) => m.id === editingId);
        if (idx >= 0) {
          if (editName.trim()) allModels[idx].name = editName.trim();
          if (editApiKey.trim()) allModels[idx].apiKey = editApiKey.trim();
          allModels[idx].apiBase = editApiBase.trim() || null;
          if (hasValidRate) {
            allModels[idx].rate = {
              input: rateInputNum,
              output: rateOutputNum,
              currency: editRateCurrency,
            };
          } else {
            delete allModels[idx].rate;
          }
          // 推し量った値と同じなら保存しない（決めていない状態のまま）
          const vision = visionToStore(allModels[idx], editVision);
          if (vision === undefined) delete allModels[idx].vision;
          else allModels[idx].vision = vision;
          localStorage.setItem("graphium-llm-models", JSON.stringify(allModels));
          updated = true;
        }
      } else {
        const body: Record<string, unknown> = {};
        if (editName.trim()) body.model_name = editName.trim();
        if (editApiKey.trim()) body.api_key = editApiKey.trim();
        body.api_base = editApiBase.trim();
        if (hasValidRate) {
          body.rate = {
            input: rateInputNum,
            output: rateOutputNum,
            currency: editRateCurrency,
          };
        }
        // 推し量った値と同じなら null（決めていない状態に戻す）
        if (target) {
          body.vision =
            visionToStore({ provider: target.provider, modelId: target.model_id, apiBase: editApiBase.trim() || null }, editVision) ?? null;
        }
        const res = await fetch(`${apiBase()}/models/${editingId}`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });
        if (!res.ok) {
          const data = await res.json().catch(() => ({}));
          // code が重複名なら共有トークンに揃える（下の catch で日英を判定する）
          throw new Error(
            data.code === "DUPLICATE_MODEL_NAME"
              ? DUPLICATE_MODEL_NAME_ERROR
              : data.code === "API_KEY_REENTRY_REQUIRED"
                ? t("aiError.apiKeyReentryRequired")
                : data.code === "COPILOT_CLI_PATH_INVALID"
                  ? t("aiError.copilotCliPathInvalid")
                  : data.error || `Error ${res.status}`,
          );
        }
        updated = true;
      }
      // 表示名を変えたら、その名前を選んでいた項目も新しい名前にする（同じモデルを使い続ける）
      if (updated && target && newName && newName !== target.name) {
        const otherNames = models.filter((m) => m.id !== target.id).map((m) => m.name);
        followModelNameChange((value) => followModelRename(value, target.name, newName, otherNames));
      }
      setEditingId(null);
      refreshModels();
    } catch (err) {
      const message = err instanceof Error ? err.message : "Unknown error";
      setEditError(message === DUPLICATE_MODEL_NAME_ERROR ? t("settings.addModel.duplicateName") : message);
    } finally {
      setEditSaving(false);
    }
  }, [isWebMode, models, editingId, editName, editApiKey, editApiBase, editRateInput, editRateOutput, editRateCurrency, editVision, refreshModels, followModelNameChange, t]);

  // MCP の登録（追加・編集・削除・有効の切り替え・確認の切り替え）は、変わったらその場で保存する。
  // 開いた直後は読み込んだ値が入るまで待つ（前回の古い一覧で上書きしない）。保存済みと同じなら書かない
  useEffect(() => {
    if (!isOpen) return;
    if (!mcpHydratedRef.current) {
      mcpHydratedRef.current = true;
      return;
    }
    const stored = loadSettings().mcpServers ?? [];
    if (JSON.stringify(stored) === JSON.stringify(mcpServers)) return;
    try {
      saveMcpServers(mcpServers);
      setSaveError("");
    } catch (e) {
      reportSaveError(e);
      return;
    }
    // 設定から削除したサーバーの画面の保存領域: 開いている画面を畳み、掃除ページで消してから、登録簿の行を消す
    // （残りが 0 件なら all: true）。専用オリジンを使わない環境は掃除を飛ばして prune だけ
    const liveIds = new Set(mcpServers.map((s) => s.id));
    const removedIds = stored.filter((s) => !liveIds.has(s.id)).map((s) => s.id);
    if (removedIds.length > 0) void cleanupRemovedPanelStorage(removedIds, [...liveIds]);
  }, [isOpen, mcpServers, reportSaveError]);

  // ── MCP 供給源（stdio / remote / registry）の操作 ──
  const resetMcpForm = useCallback(() => {
    setMcpAddMode("paste");
    setMcpAdvanced(false);
    setMcpJson("");
    setMcpJsonError("");
    setMcpType(__GRAPHIUM_IN_PROCESS_CORE__ ? "remote" : "stdio");
    setMcpEditingId(null);
    setMcpName("");
    setMcpCommand("");
    setMcpArgs("");
    setMcpEnv("");
    setMcpUrl("");
    setMcpTransport("sse");
    setMcpTransportTouched(false);
    setMcpApiKey("");
    setShowMcpForm(false);
  }, []);

  // 名前で upsert（同名は置き換え、無ければ末尾に追加）して mcpServers に反映する
  const upsertMcpServers = useCallback((entries: McpServerEntry[]) => {
    setMcpServers((prev) => {
      const next = [...prev];
      for (const s of entries) {
        const i = next.findIndex((e) => e.name === s.name);
        if (i >= 0) next[i] = s;
        else next.push(s);
      }
      return next;
    });
  }, []);

  // README からコピペした mcpServers JSON を取り込む。
  // 編集中なら 1 件目で対象を置き換える（内部 id と enabled は引き継ぐので、
  // 名前を変えても一覧の位置とトグル状態は保たれる）。2 件目以降は追加扱い。
  const handleImportMcpJson = useCallback(async () => {
    const { servers: parsed, error } = parseMcpServersJson(mcpJson);
    let servers = parsed;
    if (error) {
      setMcpJsonError(error);
      return;
    }
    // stdio は接続テストやチャットでこのパソコン上でそのまま実行されるので、足す前に
    // 実行されるコマンドを見せて確認する（新しく入る・command/args/env が変わるものだけ。まとめて 1 回）
    const needConfirm: McpStdioServer[] = [];
    // この 1 件が置き換える保存済みの接続先
    const savedOf = (s: McpServerEntry, i: number) =>
      mcpEditingId && i === 0 ? mcpServers.find((o) => o.id === mcpEditingId) : mcpServers.find((o) => o.name === s.name);
    servers.forEach((s, i) => {
      const old = savedOf(s, i);
      if (needsStdioConfirm(old, s)) needConfirm.push(s);
    });
    if (!(await confirmStdioCommands(needConfirm))) return;
    if (__GRAPHIUM_IN_PROCESS_CORE__) {
      try {
        // プログラムを起動する型は、この端末では動かない
        if (servers.some((s) => s.type === "stdio")) throw new Error(t("settings.mcp.connect.notOnThisDevice"));
        const secured = await secureMcpEntries(servers, savedOf);
        if (!secured) return;
        servers = secured;
      } catch (e) {
        setMcpSecureError(e instanceof Error ? e.message : String(e));
        return;
      }
    }
    if (mcpEditingId) {
      const [first, ...rest] = servers;
      setMcpServers((prev) =>
        prev.map((s) =>
          s.id === mcpEditingId
            ? {
                ...first,
                // 他のエントリと同名にしない（確認の免除は名前で照合されるため）
                name: uniqueMcpName(prev.filter((o) => o.id !== mcpEditingId), first.name),
                id: mcpEditingId,
                enabled: s.enabled,
                ...inheritApprovalFields(s, first),
              }
            : s,
        ),
      );
      // 設定を変えたら前回のテスト結果は当てにならないので捨てる
      setMcpTestResults((prev) => {
        const next = { ...prev };
        delete next[mcpEditingId];
        return next;
      });
      // 前回のチャットの失敗も、直す前の設定のもの
      const edited = mcpServers.find((s) => s.id === mcpEditingId);
      if (edited) forgetMcpChatFailure(edited.name);
      if (rest.length > 0) upsertMcpServers(rest);
    } else {
      upsertMcpServers(servers);
    }
    resetMcpForm();
  }, [mcpJson, mcpEditingId, mcpServers, upsertMcpServers, resetMcpForm, forgetMcpChatFailure, t]);

  /**
   * 1 サーバーに実際に接続してツール一覧が取れるかを確かめる。
   * 検証範囲は MCP の握手までなので、どのサーバーでも同じように効く
   * （トークンの権限や向き先が正しいかまでは分からない）。
   */
  /** 1 サーバーに握手して道具の数を返す。通らなければ null（例外も null に畳む） */
  const probeMcpToolCount = useCallback(async (entry: McpServerEntry): Promise<number | null> => {
    try {
      const res = await fetch(`${apiBase()}/mcp/test`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ server: entry }),
      });
      const data = (await res.json()) as { ok?: boolean; tools?: string[] };
      return data.ok && Array.isArray(data.tools) ? data.tools.length : null;
    } catch {
      return null;
    }
  }, []);

  // 「Asterism と連携する」: 起動中の Asterism の /mcp を候補の順に探し、最初に
  // 答えたものを登録して接続テスト済みの状態にする。見つからなければ案内を出す。
  const handleConnectAsterism = useCallback(async () => {
    setAsterismPreset("probing");
    const found = await findReachableAsterism(probeMcpToolCount);
    if (!found) {
      setAsterismPreset("notFound");
      return;
    }
    upsertMcpServers([found.entry]);
    setMcpTestResults((prev) => ({ ...prev, [found.entry.id]: { ok: true, count: found.toolCount } }));
    setAsterismPreset("idle");
  }, [probeMcpToolCount, upsertMcpServers]);

  // 「何をつなぎますか？」の流れ: 公式レジストリを探す（サーバーが中継する）
  const searchMcpRegistry = useCallback(async (query: string, opts?: { exact?: boolean }): Promise<RegistrySearchResponse> => {
    const res = await fetch(`${apiBase()}/mcp/registry?q=${encodeURIComponent(query)}${opts?.exact ? "&exact=1" : ""}`);
    if (!res.ok) throw new Error(`registry ${res.status}`);
    const data = (await res.json()) as Partial<RegistrySearchResponse>;
    return { servers: Array.isArray(data.servers) ? data.servers : [], more: data.more === true };
  }, []);

  // 説明の言葉（「図を書くもの」など）を、名前に出やすい英語の語に言い換える。軽い処理なのでデフォルトモデル
  const suggestMcpTerms = useCallback(
    async (query: string): Promise<{ terms: string[] } | { error: "no-model" | "failed" }> => {
      const headers: Record<string, string> = { "Content-Type": "application/json" };
      if (!isTauri()) {
        const model = getDefaultLLMModel();
        if (!model) return { error: "no-model" };
        headers["X-LLM-API-Key"] = toAsciiJson({
          provider: model.provider,
          modelId: model.modelId,
          apiKey: model.apiKey,
          apiBase: model.apiBase,
          name: model.name,
          rate: model.rate,
        });
      }
      try {
        const res = await fetch(`${apiBase()}/mcp/registry/terms`, {
          method: "POST",
          headers,
          body: JSON.stringify({ query, ...(getSelectedModel() ? { model: getSelectedModel() } : {}) }),
        });
        const data = (await res.json().catch(() => ({}))) as { terms?: unknown; code?: unknown };
        if (data.code === "NO_MODEL_REGISTERED") return { error: "no-model" };
        if (!res.ok || !Array.isArray(data.terms)) return { error: "failed" };
        return { terms: data.terms.filter((x): x is string => typeof x === "string") };
      } catch {
        return { error: "failed" };
      }
    },
    [],
  );

  // 「何をつなぎますか？」の流れ: 登録前に握手して、通ったものだけを足す
  const testMcpBeforeAdd = useCallback(
    async (
      entry: McpServerEntry,
      opts?: { timeoutMs?: number },
    ): Promise<{ ok: true; count: number } | { ok: false; message: string }> => {
      try {
        const res = await fetch(`${apiBase()}/mcp/test`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ server: entry, ...(opts?.timeoutMs ? { timeout_ms: opts.timeoutMs } : {}) }),
        });
        const data = (await res.json()) as { ok?: boolean; tools?: string[]; error?: string };
        if (data.ok && Array.isArray(data.tools)) return { ok: true, count: data.tools.length };
        return { ok: false, message: data.error || "unknown error" };
      } catch (err) {
        return { ok: false, message: err instanceof Error ? err.message : String(err) };
      }
    },
    [],
  );

  // 「何をつなぎますか？」の流れ: npx / uvx がこのパソコンのどこにあるか（無ければ null）
  const getMcpRuntimes = useCallback(async () => {
    const res = await fetch(`${apiBase()}/mcp/runtimes`);
    if (!res.ok) throw new Error(`runtimes ${res.status}`);
    const data = (await res.json()) as { npx?: string | null; uvx?: string | null; uv?: McpRuntimeUvStatus };
    return { npx: data.npx ?? null, uvx: data.uvx ?? null, uv: data.uv };
  }, []);

  // Graphium 専用の uv の取得を始める・やめる（サーバーは application/json だけ受ける）
  const postMcpUv = useCallback(async (path: "install" | "install/cancel") => {
    const res = await fetch(`${apiBase()}/mcp/runtimes/uv/${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    });
    if (!res.ok) {
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      throw new Error(data.error ?? `uv ${res.status}`);
    }
  }, []);
  const installMcpUv = useCallback(() => postMcpUv("install"), [postMcpUv]);
  const cancelMcpUvInstall = useCallback(() => postMcpUv("install/cancel"), [postMcpUv]);

  const handleMcpConnected = useCallback(
    (entry: McpServerEntry, toolCount: number) => {
      upsertMcpServers([entry]);
      setMcpTestResults((prev) => ({ ...prev, [entry.id]: { ok: true, count: toolCount } }));
      resetMcpForm();
    },
    [upsertMcpServers, resetMcpForm],
  );

  const handleTestMcpServer = useCallback(async (entry: McpServerEntry) => {
    setMcpTestResults((prev) => ({ ...prev, [entry.id]: "testing" }));
    try {
      const res = await fetch(`${apiBase()}/mcp/test`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ server: entry }),
      });
      const data = (await res.json()) as
        | { ok: true; tools: string[] }
        | { ok: false; error: string }
        | { error: string };
      if ("ok" in data && data.ok) {
        setMcpTestResults((prev) => ({ ...prev, [entry.id]: { ok: true, count: data.tools.length } }));
        forgetMcpChatFailure(entry.name);
      } else {
        const message = "error" in data && data.error ? data.error : "unknown error";
        setMcpTestResults((prev) => ({ ...prev, [entry.id]: { ok: false, message } }));
      }
    } catch (err) {
      // バックエンドが無い（ブラウザ単体）場合もここに来る
      setMcpTestResults((prev) => ({
        ...prev,
        [entry.id]: { ok: false, message: err instanceof Error ? err.message : String(err) },
      }));
    }
  }, [forgetMcpChatFailure]);

  // フォーム入力からエントリを組み立てる（追加・編集共通）。不正なら null。
  const buildMcpEntryFromForm = useCallback((id: string, enabled: boolean): McpServerEntry | null => {
    if (mcpType === "stdio") {
      const command = mcpCommand.trim();
      if (!command) return null;
      const args = mcpArgs.split("\n").map((a) => a.trim()).filter(Boolean);
      const env: Record<string, string> = {};
      for (const line of mcpEnv.split("\n")) {
        const idx = line.indexOf("=");
        if (idx <= 0) continue;
        const k = line.slice(0, idx).trim();
        const v = line.slice(idx + 1).trim();
        if (k) ownSet(env, k, v);
      }
      return {
        type: "stdio",
        id,
        name: mcpName.trim() || command,
        command,
        args,
        env: Object.keys(env).length > 0 ? env : undefined,
        enabled,
      };
    }
    const url = mcpUrl.trim();
    if (!url) return null;
    let fallbackName = url;
    try {
      fallbackName = new URL(url).host;
    } catch {
      /* URL でなければそのまま名前に使う */
    }
    return {
      type: "remote",
      id,
      name: mcpName.trim() || fallbackName,
      url,
      transport: mcpTransport,
      apiKey: mcpApiKey.trim() || undefined,
      enabled,
    };
  }, [mcpType, mcpCommand, mcpArgs, mcpEnv, mcpUrl, mcpName, mcpTransport, mcpApiKey]);

  // フォーム送信（追加 or 編集）
  const handleSubmitMcpForm = useCallback(async () => {
    // stdio は足す前（接続テストより前）に実行されるコマンドを見せて確認する。
    // 新規、または command/args/env が変わる編集だけ。名前だけの編集は出さない
    const preview = buildMcpEntryFromForm(
      mcpEditingId ?? "preview",
      true,
    );
    const oldEntry = mcpEditingId ? mcpServers.find((s) => s.id === mcpEditingId) : undefined;
    const previewWithCwd = preview ? keepFormlessStdioFields(oldEntry, preview) : null;
    if (previewWithCwd && needsStdioConfirm(oldEntry, previewWithCwd)) {
      if (!(await confirmStdioCommands([previewWithCwd]))) return;
    }
    let secured: McpServerEntry | null = null;
    if (__GRAPHIUM_IN_PROCESS_CORE__ && preview) {
      const oldHeaders = preview.type === "remote" && oldEntry?.type === "remote" ? oldEntry.headers : undefined;
      try {
        const next = oldHeaders ? ({ ...preview, headers: oldHeaders } as McpServerEntry) : preview;
        secured = await secureMcpEntry(next, savedPublicValues(oldEntry, next));
      } catch (e) {
        setMcpSecureError(e instanceof Error ? e.message : String(e));
        return;
      }
      if (!secured) return;
    }
    if (mcpEditingId) {
      // 編集: 既存の enabled を引き継いで同 id を置き換える
      setMcpServers((prev) => {
        const old = prev.find((s) => s.id === mcpEditingId);
        const formBuilt = secured ? { ...secured, enabled: old ? old.enabled : true } : buildMcpEntryFromForm(mcpEditingId, old ? old.enabled : true);
        if (!formBuilt) return prev;
        // フォームに欄の無い作業フォルダ（cwd）は前の値を引き継ぐ
        const built = keepFormlessStdioFields(old, formBuilt);
        // フォームに欄の無いもの（追加のヘッダー・「今後確認しない」）は前の値を引き継ぐ
        const entry: McpServerEntry = {
          ...built,
          name: uniqueMcpName(prev.filter((o) => o.id !== mcpEditingId), built.name),
          ...(!secured && built.type === "remote" && old?.type === "remote" && old.headers ? { headers: old.headers } : {}),
          ...inheritApprovalFields(old, built),
        };
        return prev.map((s) => (s.id === mcpEditingId ? entry : s));
      });
    } else {
      const entry = secured ? { ...secured, id: crypto.randomUUID() } : buildMcpEntryFromForm(crypto.randomUUID(), true);
      if (!entry) return;
      setMcpServers((prev) => [...prev, entry]);
    }
    resetMcpForm();
  }, [mcpEditingId, mcpServers, buildMcpEntryFromForm, resetMcpForm, t]);

  // 既存エントリを編集フォームに読み込む。
  // 登録は README からのコピペ（JSON）なので、編集も同じ JSON で行う。
  // 手動フォームの各項目も同時に埋めておき、「手動入力」タブに切り替えても
  // 続きから編集できるようにする。
  const handleEditMcpServer = useCallback((entry: McpServerEntry) => {
    setShowMcpForm(true);
    setMcpAddMode("paste");
    setMcpJson(toMcpServersJson(entry));
    setMcpJsonError("");
    setMcpEditingId(entry.id);
    setMcpType(entry.type);
    setMcpName(entry.name);
    if (entry.type === "stdio") {
      setMcpCommand(entry.command);
      setMcpArgs(entry.args.join("\n"));
      setMcpEnv(entry.env ? Object.entries(entry.env).map(([k, v]) => `${k}=${v}`).join("\n") : "");
      setMcpUrl("");
      setMcpApiKey("");
    } else {
      setMcpUrl(entry.url);
      setMcpApiKey(entry.apiKey ?? "");
      setMcpTransport(entry.transport);
      setMcpTransportTouched(true);
      setMcpCommand("");
      setMcpArgs("");
      setMcpEnv("");
    }
  }, []);

  // その MCP サーバーの画面の保存領域（読んだ位置・設定など）を消す。確認してから、専用オリジンの乱数を回す。
  // 開いている画面は作り直される（panel-origin-client の通知）
  const handleClearPanelStorage = useCallback(
    async (server: McpServerEntry) => {
      if (!(await confirmAction(t("settings.mcp.clearPanelStorageConfirm", { name: server.name })))) return;
      const result = await clearPanelStorage(server.id);
      const key =
        result === "cleared" ? "settings.mcp.clearPanelStorageDone"
        : result === "hidden" ? "settings.mcp.clearPanelStorageHidden"
        : result === "unavailable" ? "settings.mcp.clearPanelStorageUnavailable"
        : result === "none" ? "settings.mcp.clearPanelStorageNone"
        : "settings.mcp.clearPanelStorageFailed";
      setPanelClearNotes((prev) => ({ ...prev, [server.id]: t(key) }));
      setTimeout(() => setPanelClearNotes((prev) => {
        const { [server.id]: _gone, ...rest } = prev;
        return rest;
      }), 4000);
    },
    [t],
  );

  const handleRemoveMcpServer = useCallback((id: string) => {
    const removed = mcpServers.find((s) => s.id === id);
    if (removed) forgetMcpChatFailure(removed.name);
    setMcpServers((prev) => prev.filter((s) => s.id !== id));
  }, [mcpServers, forgetMcpChatFailure]);

  const handleToggleMcpServer = useCallback((id: string) => {
    setMcpServers((prev) => prev.map((s) => (s.id === id ? { ...s, enabled: !s.enabled } : s)));
  }, []);

  // 「書き換える道具は実行前に確認する」の切り替え（オフ = skipApproval）
  // 版を固定して起動するサーバーの新しい版（設定を開いているときだけ聞く。プログラムを起動しない端末では聞かない）
  const mcpPackageUpdates = useMcpPackageUpdates(mcpServers, isOpen && !__GRAPHIUM_IN_PROCESS_CORE__);

  // 「更新」: 版だけを差し替える。起動するコマンドが変わるので、足すときと同じ確認を出してから書く
  const handleUpdateMcpPackage = useCallback(
    async (id: string) => {
      const found = mcpServers.find((s) => s.id === id);
      const update = ownGet(mcpPackageUpdates, id)!;
      if (!found || found.type !== "stdio" || !update) return;
      // 知らせを出したあとで引数が変わっていたら、同じ所を指しているときだけ書き換える
      const now = parsePinnedPackage(found.command, found.args);
      if (!now || now.registry !== update.pin.registry || now.name !== update.pin.name || now.argIndex !== update.pin.argIndex) return;
      const args = argsWithVersion(found.args, now, update.latest);
      if (!args) return;
      const next: McpStdioServer = { ...found, args };
      if (!(await confirmStdioCommands([next], { update: { from: now.version, to: update.latest } }))) return;
      setMcpServers((prev) => prev.map((s) => (s.id === id ? next : s)));
      // 前の版での接続テストの結果は、今の設定のものではなくなる
      setMcpTestResults((prev) => {
        const { [id]: _drop, ...rest } = prev;
        return rest;
      });
      forgetMcpChatFailure(found.name);
    },
    [mcpServers, mcpPackageUpdates, forgetMcpChatFailure],
  );

  const handleToggleMcpApproval = useCallback((id: string) => {
    setMcpServers((prev) =>
      prev.map((s) => {
        if (s.id !== id) return s;
        const { skipApproval, ...rest } = s;
        return (skipApproval ? rest : { ...rest, skipApproval: true }) as McpServerEntry;
      }),
    );
  }, []);

  // ── 「レジストリから追加」: URL を入れて候補を取得 → 選んで remote 登録 ──
  const handleFetchCandidates = useCallback(() => {
    const url = mcpBrowseUrl.trim().replace(/(?<!\/)\/+$/, "");
    if (!url) return;
    setMcpCandidates("loading");
    const headers: Record<string, string> = { "X-Registry-URL": url };
    if (mcpBrowseKey.trim()) headers["X-Registry-Key"] = mcpBrowseKey.trim();
    fetch(`${apiBase()}/tools`, { headers })
      .then((r) => r.json())
      .then((data: ToolsResponse) => {
        const candidates = (data.tools ?? []).filter((t) => t.tool_type === "mcp_server" && t.mcp_url);
        setMcpCandidates(candidates);
        // 取得成功 → そのレジストリを記憶（同 URL が無ければ追加）
        const stored = loadSettings().savedRegistries ?? [];
        if (!stored.some((r) => r.url === url)) {
          const next = [...stored, { id: crypto.randomUUID(), url, apiKey: mcpBrowseKey.trim() || undefined }];
          setSavedRegistries(next);
          persist({ savedRegistries: next });
        }
      })
      .catch(() => setMcpCandidates("error"));
  }, [mcpBrowseUrl, mcpBrowseKey, persist]);

  // 候補（レジストリのサーバー）を remote エントリとしてリストに追加する
  const handleAddCandidate = useCallback(async (tool: ToolInfo) => {
    if (!tool.mcp_url) return;
    const built: McpServerEntry = {
      type: "remote",
      id: crypto.randomUUID(),
      name: tool.display_name || tool.name,
      url: tool.mcp_url,
      transport: tool.transport ?? "sse",
      enabled: true,
    };
    const entry = await secureMcpEntry(built).catch(() => null);
    if (!entry || entry.type !== "remote") return;
    setMcpServers((prev) =>
      prev.some((s) => s.type === "remote" && s.url === entry.url) ? prev : [...prev, entry],
    );
  }, []);

  // 記憶したレジストリを選んでブラウズ欄に流し込む
  const handleSelectSavedRegistry = useCallback((reg: SavedRegistry) => {
    setMcpBrowseUrl(reg.url);
    setMcpBrowseKey(reg.apiKey ?? "");
    setMcpCandidates(null);
  }, []);

  const handleRemoveSavedRegistry = useCallback((id: string) => {
    const next = savedRegistries.filter((r) => r.id !== id);
    setSavedRegistries(next);
    persist({ savedRegistries: next });
  }, [savedRegistries, persist]);

  // URL 入力に追従して transport を自動推定（remote のみ。ユーザーが手動で触ったら追従しない）
  const handleMcpUrlChange = useCallback((value: string) => {
    setMcpUrl(value);
    if (mcpType === "remote" && !mcpTransportTouched) setMcpTransport(detectMcpTransport(value));
  }, [mcpType, mcpTransportTouched]);

  // 送信ボタンの有効条件
  const mcpAddDisabled = mcpType === "stdio" ? !mcpCommand.trim() : !mcpUrl.trim();

  // ── ステータスアイコン ──
  function StatusIcon({ status }: { status: string }) {
    if (status === "ok") return <CheckCircle size={14} className="text-green-600" />;
    if (status === "degraded") return <AlertCircle size={14} className="text-amber-500" />;
    return <XCircle size={14} className="text-red-500" />;
  }

  return (
    // 寸法はタブに依らず固定する。中身で大きさが決まると、タブを替えるたびに幅・高さが
    // 変わって中央に置き直され、タブ列ごと動いて次のタブを押そうとした先から逃げる。
    // 幅は最も広いタブに合わせた max-w-3xl（48rem）、高さは画面の高さ - 2rem（大画面では 48rem で
    // 頭打ち）。ヘッダー・タブ列・フッターは動かさず、本文だけが中でスクロールする。
    // 高さの低い画面（Windows 150% の 1280x660 など）ではヘッダー・タブ・フッターの約 166px が
    // 固定なので、85dvh のままだと本文が 200px 台まで縮む。画面いっぱいに近づけて本文を確保する。
    // Modal 既定の max-h-[85dvh] が先に効いてしまうので、max-h も同じ式で上書きする。
    <Modal
      open={isOpen}
      onClose={handleClose}
      className={`gph-touch ${SETTINGS_MODAL_CLASS}`}
    >
      <ModalHeader onClose={handleClose} className="shrink-0">
        <span className="flex items-center gap-2">
          <SettingsIcon size={16} className="text-muted-foreground" />
          {t("settings.title")}
        </span>
      </ModalHeader>

      {/* タブ。タブ名は折り返さない（日本語の長いタブが縮められて 2 行になるのを防ぐ）。
       *  はみ出した場合のみ overflow-x-auto で横スクロール可能にする。 */}
      <div className="flex shrink-0 border-b border-border px-6 overflow-x-auto">
        {(["display", "storage", "sharing", "ai", "connections", "grounding", "usage", "about"] as Tab[])
          // 照合データタブは世界照合のマスタースイッチが OFF のとき隠す
          .filter((tabId) => tabId !== "grounding" || features.worldGrounding)
          .map((tabId) => {
          const labelKey =
            tabId === "display" ? "settings.section.display"
            : tabId === "storage" ? "settings.section.storage"
            : tabId === "sharing" ? "settings.section.sharing"
            : tabId === "ai" ? "settings.section.ai"
            : tabId === "connections" ? "settings.tab.connections"
            : tabId === "grounding" ? "settings.tab.grounding"
            : tabId === "usage" ? "settings.tab.usage"
            : "settings.tab.about";
          return (
            <button
              key={tabId}
              onClick={() => setTab(tabId)}
              className={`px-4 py-2.5 text-xs font-medium transition-colors border-b-2 -mb-px whitespace-nowrap shrink-0 ${
                tab === tabId
                  ? "border-primary text-primary"
                  : "border-transparent text-muted-foreground hover:text-foreground"
              }`}
            >
              {t(labelKey)}
            </button>
          );
        })}
      </div>

      {saveError && (
        <p role="alert" className="shrink-0 px-6 pt-2 text-xs text-red-500 flex items-center gap-1">
          <AlertCircle size={12} /> {t("settings.saveFailed", { reason: saveError })}
        </p>
      )}

      {/* 幅はモーダル側で固定しているので、本文は残りの高さを埋めてスクロールするだけ。
          スマホ幅（<640px）でも画面幅 - 2rem に収まる — 固定の最小幅を持たせると 390px 端末で
          横にはみ出し、ストレージタブのモバイル連携トグルなどが操作できなくなる。 */}
      <ModalBody
        ref={bodyRef}
        className="flex-1 min-h-0 overflow-y-auto"
      >
        {/* ── Display タブ ── */}
        {tab === "display" && (
          <div className="space-y-6">
            {/* 言語 */}
            <SettingSection band title={t("settings.language")}>
              <div>
                <div className="flex gap-2">
                  {getEnabledLocales().map((loc) => (
                    <button
                      key={loc}
                      onClick={() => setLocale(loc)}
                      className={`px-3 py-1.5 text-xs rounded-md border transition-colors ${
                        locale === loc
                          ? "border-primary bg-primary/10 text-primary font-medium"
                          : "border-border text-muted-foreground hover:text-foreground"
                      }`}
                    >
                      {LOCALE_DISPLAY_NAMES[loc]}
                    </button>
                  ))}
                </div>
                {toGenerationLanguage(locale) !== locale && (
                  <p className="mt-2 text-xs text-muted-foreground">{t("settings.language.generationNotice")}</p>
                )}
              </div>
            </SettingSection>

            {/* 画面の大きさ（拡大縮小）— デスクトップは選んだ時点で反映・記憶する。
                Settings には入れず、端末に直接覚える */}
            <ZoomSettingSection />

            {/* ステップのあるノートを開いたら右パネルにステップを出すか — 選んだ時点で保存する
                （自動で開いたパネルを閉じたときにも、この設定がオフになる） */}
            <StepPanelAutoOpenSetting />
            {/* 本文の用語の印（試作・既定オフ）。AI を使わない見た目の機能なので、AI タブではなくここに置く
                （AI タブにあると「AI が要る」と読める）。ノートの中身は変えない */}
            <SettingToggle
              checked={!!features.termMentions}
              onChange={() => {
                changeFeatures({ ...features, termMentions: !features.termMentions });
              }}
              label={t("settings.features.termMentions.title")}
              experimental
              summary={t("settings.features.termMentions.summary")}
              details={
                <div className="space-y-1.5">
                  <p>{t("settings.features.termMentions.help")}</p>
                  {mutedTerms.length > 0 && (
                    <>
                      <div className="flex flex-wrap items-center gap-2">
                        <span>{t("settings.features.termMentions.mutedCount", { count: String(mutedTerms.length) })}</span>
                        <button
                          type="button"
                          onClick={() => {
                            setMutedTerms([]);
                            persist({ termMentionsMuted: [] });
                          }}
                          className="gph-touch-inline text-primary hover:underline"
                        >
                          {t("settings.features.termMentions.unmuteAll")}
                        </button>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        {mutedTerms.map((term) => {
                          const label = t("settings.features.termMentions.unmute", { title: term.title });
                          return (
                            <span key={term.id} className="inline-flex max-w-full items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-xs text-foreground">
                              <span className="max-w-[200px] truncate">{term.title}</span>
                              <button
                                type="button"
                                onClick={() => {
                                  try {
                                    unmuteTermMention(term.id);
                                    setMutedTerms((cur) => cur.filter((m) => m.id !== term.id));
                                  } catch (e) {
                                    reportSaveError(e);
                                  }
                                }}
                                aria-label={label}
                                data-tooltip={label}
                                className="gph-touch-target shrink-0 text-muted-foreground hover:text-foreground"
                              >
                                <X size={11} />
                              </button>
                            </span>
                          );
                        })}
                      </div>
                    </>
                  )}
                </div>
              }
            />

            {/* 新しいノートを A4 の幅で始める — 自分で始めるノート全般に効く。
                すぐ下に、これまでのノートの幅をまとめて変える 2 つのボタン（押すと確認 → 1 件ずつ実行） */}
            {isDesktopViewport && (
              <SettingSection
                band
                title={t("settings.noteWidth.title")}
                details={
                  <div className="space-y-1.5">
                    <p>{t("settings.newNotesOnA4.help")}</p>
                    <p>{t("settings.bulkWidth.help")}</p>
                  </div>
                }
              >
                <div className="space-y-3">
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={newNotesOnA4}
                      onChange={(e) => {
                        setNewNotesOnA4(e.target.checked);
                        persist({ newNotesOnA4: e.target.checked });
                      }}
                      className="accent-primary"
                    />
                    <span className="text-xs text-foreground">{t("settings.newNotesOnA4")}</span>
                  </label>
                  {bulkBodyWidth && <BulkBodyWidthSection {...bulkBodyWidth} />}
                </div>
              </SettingSection>
            )}

            {/* 読みやすさ（フォント） — ラテン用と日本語用を独立に設定 */}
            <SettingSection band
              title={t("settings.font")}
              summary={t("settings.font.summary")}
              details={<p>{t("settings.fontHelp")}</p>}
            >
              <div className="space-y-2">
                {/* ラテン文字用 */}
                <div>
                  <div className="text-xs text-muted-foreground mb-1">{t("settings.fontLatin")}</div>
                  <div className="relative">
                    <select
                      value={latinFont}
                      onChange={(e) => {
                        const next = e.target.value as LatinFont;
                        setLatinFont(next);
                        applyFontMode(next, jpFont);
                        persist({ latinFont: next });
                      }}
                      className="w-full appearance-none rounded-md border border-border bg-background px-3 py-2 pr-8 text-sm text-foreground transition-colors focus:border-primary focus:outline-none"
                      style={{
                        fontFamily: latinFont === "lexend"
                          ? "'Lexend', system-ui, sans-serif"
                          : latinFont === "atkinson-next"
                            ? "'Atkinson Hyperlegible Next', system-ui, sans-serif"
                            : latinFont === "atkinson-next-mixed"
                              ? "'Inter Numerals', 'Atkinson Hyperlegible Next', system-ui, sans-serif"
                              : "'Inter', system-ui, sans-serif",
                      }}
                    >
                      {LATIN_FONTS.map((mode) => {
                        const labelKey = mode === ""
                          ? "settings.fontLatinDefault"
                          : mode === "atkinson-next-mixed"
                            ? "settings.fontAtkinsonNextMixed"
                            : mode === "atkinson-next"
                              ? "settings.fontAtkinsonNext"
                              : "settings.fontLexend";
                        return (
                          <option key={mode || "default"} value={mode}>
                            {t(labelKey)}
                          </option>
                        );
                      })}
                    </select>
                    <ChevronDown size={14} className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
                  </div>
                </div>
                {/* 日本語用 */}
                <div>
                  <div className="text-xs text-muted-foreground mb-1">{t("settings.fontJp")}</div>
                  <div className="relative">
                    <select
                      value={jpFont}
                      onChange={(e) => {
                        const next = e.target.value as JpFont;
                        setJpFont(next);
                        applyFontMode(latinFont, next);
                        persist({ jpFont: next });
                      }}
                      className="w-full appearance-none rounded-md border border-border bg-background px-3 py-2 pr-8 text-sm text-foreground transition-colors focus:border-primary focus:outline-none"
                      style={{
                        fontFamily: jpFont === "biz-udp"
                          ? "'BIZ UDPGothic', system-ui, sans-serif"
                          : jpFont === "zen-kaku"
                            ? "'Zen Kaku Gothic New', system-ui, sans-serif"
                            : "system-ui, sans-serif",
                      }}
                    >
                      {JP_FONTS.map((mode) => {
                        const labelKey = mode === ""
                          ? "settings.fontJpDefault"
                          : mode === "zen-kaku"
                            ? "settings.fontZenKaku"
                            : "settings.fontBizUDP";
                        return (
                          <option key={mode || "default"} value={mode}>
                            {t(labelKey)}
                          </option>
                        );
                      })}
                    </select>
                    <ChevronDown size={14} className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
                  </div>
                </div>
              </div>
            </SettingSection>

            {/* 明るさ（明暗） — 選んだ時点で画面に反映する（色・フォントと同じ） */}
            <SettingSection band
              title={t("settings.theme")}
              summary={t("settings.theme.summary")}
              details={<p>{t("settings.themeHelp")}</p>}
            >
              <div className="relative">
                <select
                  aria-label={t("settings.theme")}
                  value={theme}
                  onChange={(e) => {
                    const next = e.target.value as ThemeSetting;
                    setTheme(next);
                    applyTheme(next);
                    persist({ theme: next });
                  }}
                  className="w-full appearance-none rounded-md border border-border bg-background px-3 py-2 pr-8 text-sm text-foreground transition-colors focus:border-primary focus:outline-none"
                >
                  {THEME_SETTINGS.map((v) => (
                    <option key={v || "light"} value={v}>
                      {t(v === "" ? "settings.themeLight" : v === "dark" ? "settings.themeDark" : "settings.themeSystem")}
                    </option>
                  ))}
                </select>
                <ChevronDown size={14} className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
              </div>
            </SettingSection>

            {/* 読みやすさ（色） — 文字と紙色のプリセット。onChange で即時プレビュー（フォントと同じ） */}
            <SettingSection band
              title={t("settings.colorMode")}
              summary={t("settings.colorMode.summary")}
              details={<p>{t("settings.colorModeHelp")}</p>}
            >
              <div className="relative">
                <select
                  value={colorMode}
                  onChange={(e) => {
                    const next = e.target.value as ColorMode;
                    setColorMode(next);
                    applyColorMode(next);
                    persist({ colorMode: next });
                  }}
                  className="w-full appearance-none rounded-md border border-border bg-background px-3 py-2 pr-8 text-sm text-foreground transition-colors focus:border-primary focus:outline-none"
                >
                  {COLOR_MODES.map((mode) => {
                    const labelKey = mode === ""
                      ? "settings.colorModeDefault"
                      : mode === "high-contrast"
                        ? "settings.colorModeHighContrast"
                        : "settings.colorModeWhitePaper";
                    return (
                      <option key={mode || "default"} value={mode}>
                        {t(labelKey)}
                      </option>
                    );
                  })}
                </select>
                <ChevronDown size={14} className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
              </div>
            </SettingSection>

            {/* どのアプリからでもメモ（OS 全体のショートカット）。デスクトップ版だけ出る。
                画面の大きさと同じく、選んだ時点で反映・記憶する */}
            <QuickMemoSetting />

            {/* 来歴ラベルの表記 — PROV コアラベルの表示名カスタマイズ。
                既定の呼び名のまま使う人が大半なので畳んでおく。 */}
            <SettingsGroup
              storageKey="display-labels"
              title={t("settings.labels.title")}
              summary={t("settings.labels.summary")}
            >
              <p className="text-xs text-muted-foreground">{t("settings.labels.help")}</p>
              <div className="space-y-2">
                {/* plan / result は概念ごと撤廃済み（工程は step ブロック）なので
                    表示名カスタマイズからも外す。procedure(ステップ) はチップ・
                    グラフ凡例・# 検索で表示名が生きているため残す。 */}
                {CORE_LABELS.filter((l) => l !== "plan" && l !== "result").map((label) => (
                  <div key={label} className="flex items-center gap-3">
                    <div className="w-28 shrink-0">
                      <span className="text-xs text-muted-foreground font-mono">
                        {CORE_LABEL_PROV[label]}
                      </span>
                    </div>
                    <Input
                      type="text"
                      value={customLabels[label] ?? ""}
                      onChange={(e) => {
                        const next = { ...customLabels };
                        if (e.target.value.trim()) {
                          next[label] = e.target.value.trim();
                        } else {
                          delete next[label];
                        }
                        setCustomLabels(next);
                        stagePending("customLabels", () => persist({ customLabels: next }));
                      }}
                      {...commitProps("customLabels")}
                      placeholder={t(LABEL_I18N_KEYS[label])}
                      className="flex-1"
                    />
                  </div>
                ))}
              </div>

              {Object.keys(customLabels).length > 0 && (
                <button
                  onClick={() => {
                    dropPending("customLabels");
                    setCustomLabels({});
                    persist({ customLabels: {} });
                  }}
                  className="flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground mt-3 transition-colors"
                >
                  <RotateCcw size={12} /> {t("settings.labels.reset")}
                </button>
              )}
            </SettingsGroup>
          </div>
        )}

        {/* ── ストレージタブ ──
         *  上から「自分のノートがどこにあるか」「取り出し方」、その下にスマホやブラウザから
         *  送る口と、人と共有するための設定、一番下に索引などの道具。初めて開いた人が最初に知りたいのは
         *  置き場所と取り出し方なので、そこだけ畳まずに出す。 */}
        {tab === "storage" && (
          <div className="space-y-6">
            {/* ローカル保存先（デスクトップ版のみ） */}
            {isTauri() && (
              <SettingSection band
                icon={FolderOpen}
                title={t("settings.saveDir.title")}
                summary={t("settings.saveDir.summary")}
                details={
                  <div className="space-y-1.5">
                    <p>{t("settings.saveDir.help")}</p>
                    <p className="flex items-start gap-1">
                      <AlertCircle size={12} className="mt-0.5 shrink-0" />
                      <span>{t("settings.saveDir.warning")}</span>
                    </p>
                    <p>{t("settings.saveDir.restartNote")}</p>
                  </div>
                }
              >
                {graphiumRoot ? (
                  <div className={`${SETTINGS_CARD_CLASS} px-3 py-2 space-y-2`}>
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <div className="text-xs text-muted-foreground">
                          {t("settings.saveDir.currentLabel")}
                        </div>
                        <div className="text-xs text-foreground">
                          <FolderPathText path={graphiumRoot.current} defaultRoot={graphiumRoot.defaultRoot} />
                        </div>
                      </div>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={handlePickGraphiumRoot}
                        disabled={rootBusy}
                        className="shrink-0"
                      >
                        {rootBusy ? (
                          <Loader2 size={12} className="animate-spin" />
                        ) : (
                          t("settings.saveDir.change")
                        )}
                      </Button>
                    </div>
                    {graphiumRoot.isCustom && (
                      <div className="flex items-center justify-between gap-2 pt-1">
                        <div className="min-w-0 flex-1">
                          <div className="text-xs text-muted-foreground">
                            {t("settings.saveDir.defaultLabel")}
                          </div>
                          <div className="text-xs text-muted-foreground">
                            <FolderPathText path={graphiumRoot.defaultRoot} defaultRoot={graphiumRoot.defaultRoot} />
                          </div>
                        </div>
                        <button
                          onClick={handleResetGraphiumRoot}
                          disabled={rootBusy}
                          className="shrink-0 text-xs text-muted-foreground hover:text-foreground flex items-center gap-1 disabled:opacity-50"
                        >
                          <RotateCcw size={12} />
                          {t("settings.saveDir.reset")}
                        </button>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="text-xs text-muted-foreground py-1">
                    <Loader2 size={12} className="inline animate-spin mr-1" />
                    ...
                  </div>
                )}
                {rootError && (
                  <p className="text-xs text-red-500 mt-1 flex items-center gap-1">
                    <AlertCircle size={12} /> {rootError}
                  </p>
                )}
              </SettingSection>
            )}

            {/* サーバーストレージ（Docker / セルフホスト Web のみ）。
                この構成ではこれがノートの置き場所そのものなので、保存先と同じ高さに置く。 */}
            {!isTauri() && serverCaps?.serverStorage && (
              <SettingSection band
                icon={FolderOpen}
                title={t("settings.serverStorage.title")}
                summary={t("settings.serverStorage.summary")}
                details={
                  <div className="space-y-1.5">
                    <p>{t("settings.serverStorage.help")}</p>
                    <p>{t("settings.serverStorage.envNote")}</p>
                  </div>
                }
              >
                {serverCaps.requiresAuth ? (
                  <div className="space-y-2">
                    <Input
                      type="password"
                      value={serverToken}
                      onChange={(e) => { setServerTokenInput(e.target.value); setServerTokenSaved(false); }}
                      placeholder={t("settings.serverStorage.tokenPlaceholder")}
                      autoComplete="off"
                    />
                    <div className="flex items-center gap-2">
                      <Button size="sm" onClick={handleSaveServerToken} disabled={!serverToken}>
                        {t("settings.serverStorage.save")}
                      </Button>
                      {serverTokenSaved && (
                        <span className="text-xs text-muted-foreground">
                          {t("settings.serverStorage.savedReloading")}
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-muted-foreground">
                      {t("settings.serverStorage.tokenHelp")}
                    </p>
                  </div>
                ) : (
                  <p className="text-xs text-muted-foreground">
                    {t("settings.serverStorage.noAuth")}
                  </p>
                )}
              </SettingSection>
            )}

            {/* データの置き場（デスクトップ版のみ）。組織の同期フォルダなどの中のファイルを、
                写さず・中身も読まずにリンクするための登録。一覧は DataPlacesSection が持つ */}
            {isTauri() && (
              <SettingSection band
                icon={FolderOpen}
                title={t("places.title")}
                summary={t("places.summary")}
                details={<p>{t("places.help")}</p>}
              >
                <DataPlacesSection />
              </SettingSection>
            )}

            {/* エクスポート / バックアップ — 「自分のデータを取り出せる」は
                置き場所とひと続きの話なので、共有より前に置く。 */}
            <SettingSection band
              icon={Download}
              title={t("settings.export.title")}
              summary={t("settings.export.summary")}
              details={<p>{t("settings.export.help")}</p>}
            >
              {/* 目的は 2 つだけ: 人や AI に渡す（書き出し）と、自分用に残す（バックアップ）。
                  バックアップは環境ごとに 1 つ。デスクトップ版はフォルダへ全データを写す（素材・メモ・会話も入る）。
                  ブラウザ版は生データの zip（IndexedDB から取り出せる唯一の形）。デスクトップ版で zip も並べると、
                  同じ目的のボタンが 2 つになり、どれを使えばよいか分からなくなる */}
              <div className="space-y-2">
                <div className="flex items-center gap-2 flex-wrap">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => setExportAllOpen(true)}
                    disabled={exportBusy !== null || folderBackup.busy}
                  >
                    {t("settings.export.allNotes")}
                  </Button>
                  <span className="text-xs text-muted-foreground">{t("settings.export.allNotesHint")}</span>
                  <ExportBundleHost target={exportAllOpen ? "all" : null} onClose={() => setExportAllOpen(false)} />
                </div>
                <div className="flex items-center gap-2 flex-wrap">
                  {isTauri() ? (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => void folderBackup.start()}
                      disabled={exportBusy !== null || folderBackup.busy}
                    >
                      {t("settings.export.folderBackup.button")}
                    </Button>
                  ) : (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => handleBulkExport("backup")}
                      disabled={exportBusy !== null}
                    >
                      {exportBusy === "backup" ? (
                        <Loader2 size={12} className="animate-spin" />
                      ) : (
                        t("settings.export.backupZip")
                      )}
                    </Button>
                  )}
                  <span className="text-xs text-muted-foreground">
                    {t(isTauri() ? "settings.export.folderBackup.hint" : "settings.export.backupZipHint")}
                  </span>
                </div>
              </div>
              {isTauri() && folderBackup.busy && (
                <div className="text-xs text-muted-foreground mt-2 flex items-center gap-2 flex-wrap">
                  <Loader2 size={12} className="animate-spin" />
                  {folderBackup.progress && <span>{backupProgressText(folderBackup.progress, t)}</span>}
                  <Button size="sm" variant="ghost" onClick={() => void folderBackup.cancel()}>
                    {t("settings.export.folderBackup.cancel")}
                  </Button>
                </div>
              )}
              {isTauri() && folderBackup.outcome && (
                folderBackup.outcome.kind === "error" || folderBackup.outcome.kind === "insideRoot" || folderBackup.outcome.kind === "running" ? (
                  <p className="text-xs text-red-500 mt-2 flex items-center gap-1">
                    <AlertCircle size={12} /> {backupOutcomeText(folderBackup.outcome, t)}
                  </p>
                ) : (
                  <div className="text-xs text-muted-foreground mt-2">
                    <p className="flex items-center gap-1">
                      <CheckCircle size={12} className="text-green-600" />
                      {backupOutcomeText(folderBackup.outcome, t)}
                    </p>
                    {folderBackup.outcome.kind !== "cancelled" && (
                      <p className="mt-1">{t("settings.export.folderBackup.doneHint")}</p>
                    )}
                  </div>
                )
              )}
              {exportResult && (
                <p className="text-xs text-muted-foreground mt-2 flex items-center gap-1">
                  <CheckCircle size={12} className="text-green-600" />
                  {exportResult.failed > 0
                    ? t("settings.export.doneWithFailures", {
                        count: String(exportResult.exported),
                        failed: String(exportResult.failed),
                      })
                    : t("settings.export.done", { count: String(exportResult.exported) })}
                </p>
              )}
              {exportError && (
                <p className="text-xs text-red-500 mt-2 flex items-center gap-1">
                  <AlertCircle size={12} /> {t("settings.export.failed")}: {exportError}
                </p>
              )}
            </SettingSection>

            {/* ── 詳しい設定 ──
             *  索引は端末ローカルの再構築可能なキャッシュで、普段は触らない。 */}
            <SettingsGroup
              storageKey="storage-advanced"
              title={t("settings.group.advanced.title")}
              summary={t("settings.group.storageAdvanced.summary")}
            >
              {/* 検索インデックス（BM25）— 端末ローカルの再構築可能なキャッシュ */}
              <LexicalIndexCard />
            </SettingsGroup>
          </div>
        )}

        {/* ── 共有タブ ──
         *  名前（共有の作者情報）→ 共有フォルダ → 大きなファイルの置き場の順。
         *  以前は「ストレージ」タブの畳んだ塊だったが、自分の保存先と人との共有が同じタブに並ぶと
         *  呼び名がぶれて見えるため独立させた（docs/internal/team-shared-storage-design.md §26）。 */}
        {tab === "sharing" && (
          <div className="space-y-6">
            {/* AuthorIdentity（team-shared-storage Phase 0）。
                共有ノート・PROV 来歴の author 情報なので、共有フォルダの直前に置く。 */}
            <SettingSection band
              title={t("settings.identity.title")}
              summary={t("settings.identity.summary")}
              details={<p>{t("settings.identity.help")}</p>}
            >
              <div className="space-y-2">
                <div>
                  <div className="text-xs text-muted-foreground mb-1">
                    {t("settings.identity.name")}
                  </div>
                  <Input
                    type="text"
                    value={authorName}
                    onChange={(e) => {
                      setAuthorName(e.target.value);
                      setIdentitySaved(false);
                      setIdentityError(null);
                      stageIdentity(e.target.value, authorEmail);
                    }}
                    {...commitProps("identity")}
                    placeholder={t("settings.identity.namePlaceholder")}
                    autoComplete="name"
                  />
                </div>
                <div>
                  <div className="text-xs text-muted-foreground mb-1">
                    {t("settings.identity.email")}
                  </div>
                  <Input
                    type="email"
                    value={authorEmail}
                    onChange={(e) => {
                      setAuthorEmail(e.target.value);
                      setIdentitySaved(false);
                      setIdentityError(null);
                      stageIdentity(authorName, e.target.value);
                    }}
                    {...commitProps("identity")}
                    placeholder={t("settings.identity.emailPlaceholder")}
                    autoComplete="email"
                  />
                </div>
                <div className="flex items-center gap-2">
                  <Button
                    size="sm"
                    onClick={handleSaveIdentity}
                    disabled={!authorName.trim() || !authorEmail.trim()}
                  >
                    {t("settings.identity.save")}
                  </Button>
                  {identitySaved && (
                    <span className="text-xs text-muted-foreground inline-flex items-center gap-1">
                      <CheckCircle size={12} className="text-green-600" />
                      {t("settings.identity.saved")}
                    </span>
                  )}
                </div>
                {identityError && (
                  <p className="text-xs text-red-500 flex items-center gap-1">
                    <AlertCircle size={12} /> {identityError}
                  </p>
                )}
              </div>
            </SettingSection>

            {/* Shared storage（team-shared-storage Phase 1c、Tauri 専用） */}
            {isTauri() ? (
              <SettingSection band
                icon={FolderOpen}
                title={t("settings.shared.title")}
                summary={t("settings.shared.summary")}
                details={
                  <div className="space-y-1.5">
                    <p>{t("settings.shared.help")}</p>
                    <p>{t("settings.shared.note")}</p>
                  </div>
                }
              >
                {/* 共有フォルダの一覧（§26）。1 件ごとに場所・大きなファイルの置き場・接続テストを持つ */}
                <SharedFoldersSection onChange={(list) => setHasSharedFolders(list.length > 0)} />

                {/* ⌘K / AI チャットの対象に含めるか（共有フォルダがあるときのみ） */}
                {hasSharedFolders && (
                  <label className={`${SETTINGS_CARD_CLASS} px-3 py-2 mt-2 flex items-start gap-2 cursor-pointer`}>
                    <input
                      type="checkbox"
                      checked={sharedAiEnabled}
                      onChange={handleToggleSharedAi}
                      className="mt-0.5 accent-primary"
                    />
                    <span className="text-xs text-foreground">
                      <span>{t("settings.shared.aiEnabled.title", { shortcut: formatShortcut(["mod", "K"]) })}</span>
                      <span className="block text-[11px] text-muted-foreground mt-0.5">
                        {t("settings.shared.aiEnabled.help")}
                      </span>
                    </span>
                  </label>
                )}

                {/* 共有コピーに AI チャットと編集来歴を含めるか（既定 OFF・§24） */}
                {hasSharedFolders && (
                  <label className={`${SETTINGS_CARD_CLASS} px-3 py-2 mt-2 flex items-start gap-2 cursor-pointer`}>
                    <input
                      type="checkbox"
                      checked={shareIncludesPrivateHistory}
                      onChange={handleToggleSharePrivateHistory}
                      className="mt-0.5 accent-primary"
                    />
                    <span className="text-xs text-foreground">
                      <span>{t("settings.shared.includePrivateHistory.title")}</span>
                      <span className="block text-[11px] text-muted-foreground mt-0.5">
                        {t("settings.shared.includePrivateHistory.help")}
                      </span>
                    </span>
                  </label>
                )}
              </SettingSection>
            ) : (
              <SettingSection band
                icon={FolderOpen}
                title={t("settings.shared.title")}
                summary={t("settings.shared.desktopOnly")}
              />
            )}
          </div>
        )}

        {/* ── AI タブ ──
         *  流れ: モデル登録 → 役割への割り当て → 音声ノート → ナレッジ → チャット → MCP（畳む）→ 試作機能（畳む・いちばん下）。
         *  初回セットアップの順（登録が先、割り当てが後）に上から並べ、試作のものは最後にまとめる。 */}
        {tab === "ai" && (
          <div className="space-y-6">
            {/* AI バックエンド未接続時はアップグレード CTA を表示 */}
            {!healthLoading && !health && (
              <AiUpgradeNotice variant="card" />
            )}

            {/* バックエンド未接続時は案内のみ。詳細はメンテナンスタブで確認・再起動 */}
            {!healthLoading && !health ? (
              <>
              <div className={`${SETTINGS_CARD_CLASS} p-4`}>
                <p className="text-xs text-muted-foreground text-center">
                  {/* デスクトップ版では「デスクトップ版が必要」と出すと、入れ直しが要ると誤解される */}
                  {t(isTauri() ? "settings.health.unavailableDesktopAiTab" : "settings.health.unavailable")}
                </p>
              </div>
              {meetingSection}
              {ocrSection}
              </>
            ) : <>
            {/* いまの状態と、次にやること 1 つ。設定を並べる前に結論を出す。
                モデルが 1 つも無い状態でモデル一覧・割り当て・MCP を見せても、
                どこから始めればいいのかは画面から読み取れないため。 */}
            {/* 選んでいたモデルが見つからない（改名・削除のあと）ときは「使えます」と言わず、
                あと一手（選び直す）の状態で出す。以前は古い名前のまま「〜を使っています」と出ていた */}
            {!modelsLoading && (
              <SettingsStatus
                state={models.length > 0 && missingModelNames.length === 0 && !authExpiredShown ? "ready" : "setup"}
                title={
                  copilotExpiredShown
                    ? t("settings.aiStatus.copilotExpiredTitle")
                    : chatgptExpiredShown
                    ? t("settings.aiStatus.chatgptExpiredTitle")
                    : models.length === 0
                    ? t("settings.aiStatus.setupTitle")
                    : missingModelNames.length > 0
                      ? t("settings.aiStatus.missingTitle")
                      : t("settings.aiStatus.readyTitle")
                }
                description={
                  copilotExpiredShown
                    ? t("settings.aiStatus.copilotExpiredDesc")
                    : chatgptExpiredShown
                    ? t("settings.aiStatus.chatgptExpiredDesc")
                    : models.length === 0
                    ? t("settings.aiStatus.setupDesc")
                    : missingModelNames.length > 0
                      ? t("settings.aiStatus.missingDesc", {
                          names: missingModelNames.map(quoteModelName).join(locale === "ja" ? "、" : ", "),
                        })
                      : t("settings.aiStatus.readyDesc", { name: model || defaultModel })
                }
                action={
                  copilotExpiredShown
                    ? { label: t("settings.aiStatus.copilotExpiredAction"), onClick: () => setReloginOpen(true), disabled: reloginOpen }
                    : chatgptExpiredShown
                    ? { label: t("settings.aiStatus.chatgptExpiredAction"), onClick: () => setChatgptReloginOpen(true), disabled: chatgptReloginOpen }
                    : // 未登録のときはボタンを出さない。すぐ下の「いま使っている AI はありますか？」が入口（入口を 1 つにする）
                      undefined
                }
              />
            )}

            {/* 再ログイン: 帯のすぐ下に出し、開いたらすぐ流れを始める */}
            {hasCopilotModel && reloginOpen && (
              <CopilotOneClick
                mode="relogin"
                autoStart
                onConnected={handleCopilotReloggedIn}
                onCancel={() => setReloginOpen(false)}
                onAddManually={() => {}}
              />
            )}

            {/* ChatGPT のプラン: 再サインイン（帯のすぐ下。開いたらすぐ流れを始める） */}
            {hasChatGptModel && chatgptReloginOpen && (
              <ChatGptPlanConnect
                mode="relogin"
                autoStart
                onConnected={handleChatGptReloggedIn}
                onCancel={() => setChatgptReloginOpen(false)}
              />
            )}

            {/* ChatGPT のプラン: すでにモデルがあるときに、追加の選択画面から始めた初回の接続（空の状態では下の一覧の位置に出す） */}
            {chatgptFlowOpen && models.length > 0 && (
              <>
                <ChatGptPlanConnect
                  mode="embedded"
                  autoStart
                  onConnected={handleUseChatGptPlan}
                  onCancel={() => setChatgptFlowOpen(false)}
                />
                {subscriptionError && <p className="text-xs text-destructive">{subscriptionError}</p>}
              </>
            )}

            {/* 登録済みモデル一覧 */}
            <div>
              <div className={`flex items-center justify-between mb-2 ${SETTINGS_BLOCK_BAND_CLASS}`}>
                {models.length > 0 ? (
                  <button
                    type="button"
                    onClick={toggleModelsList}
                    aria-expanded={modelsListOpen}
                    className={`flex items-center gap-1 ${SETTINGS_BLOCK_TITLE_TEXT_CLASS}`}
                  >
                    <span className="shrink-0 text-muted-foreground">
                      {modelsListOpen ? <ChevronDown size={SETTINGS_HEADING_ICON_SIZE} /> : <ChevronRight size={SETTINGS_HEADING_ICON_SIZE} />}
                    </span>
                    {t("settings.models.title")}
                  </button>
                ) : (
                  <h3 className={SETTINGS_BLOCK_TITLE_TEXT_CLASS}>{t("settings.models.title")}</h3>
                )}
                {/* 未登録のあいだは、すぐ下に 1 問が出ているので「モデルを追加」は出さない（入口を 1 つにする） */}
                {!showAddForm && models.length > 0 && (
                  <div className="flex items-center gap-2">
                    {/* 研究室で 1 人がつないだ接続を、ファイルにしてほかの人へ渡す。
                        鍵が画面の JS に載るので、鍵を画面に渡さない端末（iPad）では出さない */}
                    {exportGroups.length > 0 && !exportOpen && !__GRAPHIUM_IN_PROCESS_CORE__ && (
                      <Button size="sm" variant="outline" className="h-7 bg-background" onClick={() => setExportOpen(true)}>
                        <Share2 size={14} /> {t("settings.connectionFile.export.button")}
                      </Button>
                    )}
                    {/* 帯の右端の文字リンクだと見落とされたので、ボタンの形にする */}
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-7 bg-background"
                      onClick={() => { setShowAddForm(true); setAddMode("new"); setLegacyForm(false); setExportOpen(false); }}
                    >
                      <Plus size={14} /> {t("settings.models.add")}
                    </Button>
                  </div>
                )}
              </div>

              {exportOpen && !showAddForm && !__GRAPHIUM_IN_PROCESS_CORE__ && (
                <div className={`mb-3 ${SETTINGS_BLOCK_BODY_CLASS}`}>
                  <ConnectionFileExport
                    groups={exportGroups}
                    defaultFrom={authorName}
                    save={(blob, filename) => downloadBlob(blob, filename)}
                    onClose={() => setExportOpen(false)}
                  />
                </div>
              )}

              {modelsLoading ? (
                <div className="flex items-center gap-2 text-xs text-muted-foreground py-2">
                  <Loader2 size={14} className="animate-spin" /> {t("settings.models.loading")}
                </div>
              ) : models.length === 0 && !showAddForm ? (
                // 中身は見出しの文字にそろえる（下の一覧と同じ字下げ）
                <div className={`text-center ${SETTINGS_BLOCK_BODY_CLASS}`}>
                  {!isWebMode ? (
                    // デスクトップ: 「GitHub アカウントで使う」「API キーやサーバーを指定して使う」の 2 行
                    <>
                      {chatgptFlowOpen ? (
                        <ChatGptPlanConnect
                          mode="embedded"
                          autoStart
                          onConnected={handleUseChatGptPlan}
                          onCancel={() => setChatgptFlowOpen(false)}
                        />
                      ) : copilotFlowOpen ? (
                        <CopilotOneClick
                          mode="embedded"
                          autoStart
                          onConnected={handleUseCopilotSubscription}
                          onCancel={() => setCopilotFlowOpen(false)}
                          onAddManually={() => {}}
                        />
                      ) : (
                        <AiConnectFlow
                          {...aiConnectProps}
                          simpleFirst
                          // ChatGPT・Copilot の接続は iPad の中核に無い（models-subscriptions）ので出さない
                          onConnectChatGpt={__GRAPHIUM_IN_PROCESS_CORE__ ? undefined : () => setChatgptFlowOpen(true)}
                          onConnectCopilot={__GRAPHIUM_IN_PROCESS_CORE__ ? undefined : () => setCopilotFlowOpen(true)}
                        />
                      )}
                      {subscriptionError && (
                        <p className="text-xs text-destructive mt-2">{subscriptionError}</p>
                      )}
                    </>
                  ) : (
                    <>
                      <AiConnectFlow {...aiConnectProps} simpleFirst />
                    </>
                  )}
                </div>
              ) : !modelsListOpen && editingId === null ? (
                // 畳んでいても何が登録されているかは 1 行で分かるようにする
                <p className="text-xs text-muted-foreground ml-7 truncate">
                  {t("settings.models.collapsedSummary", {
                    count: String(models.length),
                    names: models.map((m) => m.name).join(locale === "ja" ? "、" : ", "),
                  })}
                </p>
              ) : (
                <div className={`space-y-2 ${SETTINGS_BLOCK_BODY_CLASS}`}>
                  {models.map((m) => editingId === m.id ? (
                    <div key={m.id} className="rounded-md border border-primary/30 bg-primary/5 p-3 space-y-2">
                      <div>
                        <label className="text-xs font-medium text-foreground mb-2 block">{t("settings.addModel.displayName")}</label>
                        <Input type="text" value={editName} onChange={(e) => setEditName(e.target.value)} />
                      </div>
                      {/* 接続先 → 認証の順（どこへ繋ぐかが先） */}
                      <div>
                        <label className="text-xs font-medium text-foreground mb-2 block">API Base URL</label>
                        <Input type="url" value={editApiBase} onChange={(e) => setEditApiBase(e.target.value)} placeholder={API_BASE_HINTS[m.provider] ?? ""} />
                      </div>
                      <div>
                        <label className="text-xs font-medium text-foreground mb-2 block">{t("settings.models.editApiKey")}</label>
                        <ApiKeyInput value={editApiKey} onChange={setEditApiKey} provider={m.provider} apiBase={editApiBase} placeholder={t("settings.models.editApiKeyPlaceholder")} />
                      </div>
                      <div>
                        <label className="text-xs font-medium text-foreground mb-2 block">
                          {t("settings.models.rate.label")}
                          <span className="text-muted-foreground font-normal ml-1">{t("settings.models.rate.hint")}</span>
                        </label>
                        <div className="flex gap-2">
                          {/* 通貨セグメント */}
                          <div className="flex gap-1 p-1 bg-muted/50 rounded-md shrink-0 h-fit">
                            {(["usd", "jpy"] as const).map((c) => (
                              <button
                                key={c}
                                type="button"
                                onClick={() => setEditRateCurrency(c)}
                                className={`px-2.5 py-1 text-xs rounded transition-colors ${
                                  editRateCurrency === c
                                    ? "bg-background text-foreground shadow-sm font-medium"
                                    : "text-muted-foreground hover:text-foreground"
                                }`}
                              >
                                {c === "usd" ? "USD" : "JPY"}
                              </button>
                            ))}
                          </div>
                          <div className="grid grid-cols-2 gap-2 flex-1">
                            <Input
                              type="number"
                              step="0.001"
                              min="0"
                              value={editRateInput}
                              onChange={(e) => setEditRateInput(e.target.value)}
                              placeholder={
                                editSuggestedRate
                                  ? `${t("settings.models.rate.inputShort")}: ${editSuggestedRate.input}`
                                  : t("settings.models.rate.inputPlaceholder")
                              }
                            />
                            <Input
                              type="number"
                              step="0.001"
                              min="0"
                              value={editRateOutput}
                              onChange={(e) => setEditRateOutput(e.target.value)}
                              placeholder={
                                editSuggestedRate
                                  ? `${t("settings.models.rate.outputShort")}: ${editSuggestedRate.output}`
                                  : t("settings.models.rate.outputPlaceholder")
                              }
                            />
                          </div>
                        </div>
                        {editSuggestedRate && (
                          <div className="flex items-center justify-between gap-2 mt-2">
                            <span className="text-xs text-muted-foreground">
                              {t("settings.models.rate.knownNote")}
                            </span>
                            <button
                              type="button"
                              onClick={() => {
                                setEditRateInput(String(editSuggestedRate.input));
                                setEditRateOutput(String(editSuggestedRate.output));
                                // 内蔵テーブルは USD ベース。
                                setEditRateCurrency("usd");
                              }}
                              className="text-xs text-primary hover:text-primary/80 font-medium whitespace-nowrap"
                            >
                              {t("settings.models.rate.useKnown", {
                                input: `$${editSuggestedRate.input}`,
                                output: `$${editSuggestedRate.output}`,
                              })}
                            </button>
                          </div>
                        )}
                      </div>
                      <SettingToggle
                        checked={editVision}
                        onChange={() => setEditVision((v) => !v)}
                        label={t("settings.models.vision.label")}
                        summary={t("settings.models.vision.help")}
                      />
                      {editError && (
                        <p className="text-xs text-red-500 flex items-center gap-1">
                          <AlertCircle size={12} /> {editError}
                        </p>
                      )}
                      <div className="flex gap-2 justify-end">
                        <button onClick={() => { setEditingId(null); setEditError(""); }} className="text-xs text-muted-foreground hover:text-foreground px-2 py-1">{t("common.cancel")}</button>
                        <Button size="sm" onClick={handleSaveEdit} disabled={editSaving}>
                          {editSaving ? <Loader2 size={12} className="animate-spin" /> : t("common.save")}
                        </Button>
                      </div>
                    </div>
                  ) : (
                    <div key={m.id} className={`flex items-center justify-between ${SETTINGS_CARD_CLASS} px-3 py-2`}>
                      <div className="min-w-0 mr-2">
                        <span className="text-sm font-medium text-foreground">{m.name}</span>
                        <span className="text-xs text-muted-foreground ml-2">{m.provider} / {m.model_id}</span>
                        {/* サブスクは認証が CLI 側にあり Graphium から制御できないため、
                            切替手順をここで見える化する */}
                        {m.provider === "copilot-subscription" && (
                          <div className="mt-1">
                            <p className="text-xs text-muted-foreground">
                              {t("settings.models.copilotSubscriptionSwitchHint")}
                            </p>
                            {!isWebMode && (
                              <button
                                type="button"
                                onClick={() => setReloginOpen(true)}
                                disabled={reloginOpen}
                                className="mt-1 text-xs text-primary hover:text-primary/80 font-medium disabled:opacity-60"
                              >
                                {t("settings.models.copilotRelogin")}
                              </button>
                            )}
                          </div>
                        )}
                        {/* ChatGPT のプラン: 使用中の表示・使用量の確認・サインアウト（Copilot の行と同じ位置） */}
                        {m.provider === "chatgpt-plan" && !isWebMode && (
                          <ChatGptPlanRow
                            expired={chatgptAuthExpired}
                            onSignInAgain={() => setChatgptReloginOpen(true)}
                          />
                        )}
                        {/* 削除の確認中だけ、このモデルを選んでいる項目と、削除すると既定に戻ることを出す */}
                        {deleteConfirm === m.id && modelSlotLabelsUsing(m).length > 0 && (
                          <p className="mt-1 text-xs text-amber-700 dark:text-amber-400">
                            {t("settings.models.deleteUsedBy", {
                              slots: modelSlotLabelsUsing(m).join(locale === "ja" ? "・" : ", "),
                            })}
                          </p>
                        )}
                      </div>
                      {deleteConfirm === m.id ? (
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            onClick={() => handleDeleteModel(m.id)}
                            className="text-xs text-red-600 hover:text-red-700 font-medium px-2 py-0.5"
                          >
                            {t("settings.models.confirmDelete")}
                          </button>
                          <button
                            onClick={() => setDeleteConfirm(null)}
                            className="text-xs text-muted-foreground hover:text-foreground px-2 py-0.5"
                          >
                            {t("common.cancel")}
                          </button>
                        </div>
                      ) : (
                        <div className="flex items-center gap-0.5 shrink-0">
                          <button
                            onClick={() => handleStartEdit(m)}
                            className="text-muted-foreground hover:text-primary transition-colors p-1"
                            aria-label={t("settings.models.edit")}
                            data-tooltip={t("settings.models.edit")}
                          >
                            <Pencil size={14} />
                          </button>
                          <button
                            onClick={() => setDeleteConfirm(m.id)}
                            className="text-muted-foreground hover:text-red-500 transition-colors p-1"
                            aria-label={t("settings.models.delete")}
                            data-tooltip={t("settings.models.delete")}
                          >
                            <Trash2 size={14} />
                          </button>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* モデル追加フォーム */}
            {showAddForm && (
              <div ref={addFormRef} className="rounded-lg border border-primary/30 bg-primary/5 p-4 space-y-3">
                <h4 className="text-xs font-semibold text-foreground">{t("settings.addModel.title")}</h4>

                {/* 選択画面以外（登録済みの接続先にモデルを足す・URL を自分で指定する）では、選択に戻れるようにする */}
                {(addMode === "existing" || legacyForm) && (
                  <button
                    type="button"
                    onClick={() => {
                      setAddMode("new");
                      setLegacyForm(false);
                      setSourceModelId(null);
                      setAvailableModels([]);
                      setSelectedModelId("");
                      setCustomModelId("");
                      setAddError("");
                    }}
                    className="inline-flex items-center gap-0.5 text-xs text-muted-foreground hover:text-foreground"
                  >
                    <ChevronLeft size={12} /> {t("settings.aiConnect.back")}
                  </button>
                )}

                {/* 既存プロバイダーモード */}
                {addMode === "existing" && providerGroups.length > 0 ? (
                  <>
                    <div>
                      <label className="text-xs font-medium text-foreground mb-2 block">{t("settings.addModel.selectProvider")}</label>
                      <div className="relative">
                        <select
                          value={sourceModelId ?? ""}
                          onChange={(e) => {
                            const id = e.target.value;
                            const g = providerGroups.find((g) => g.representativeId === id);
                            setSourceModelId(id || null);
                            if (g) setAddProvider(g.provider);
                            setCustomModelId("");
                            setAddError("");
                            if (g?.provider === "copilot-subscription") {
                              // "default"（CLI 既定モデル）を即提示。実 ID 一覧は
                              // 「モデル一覧を取得」（CLI の listModels）で補完できる。
                              setAvailableModels([...COPILOT_SUBSCRIPTION_MODELS]);
                              setSelectedModelId(COPILOT_SUBSCRIPTION_MODELS[0]);
                              setModelDisplayName(t("settings.models.copilotSubscriptionName"));
                            } else {
                              setAvailableModels([]);
                              setSelectedModelId("");
                            }
                          }}
                          className="w-full appearance-none rounded-md border border-border bg-background px-3 py-2 pr-8 text-sm text-foreground focus:border-primary focus:outline-none"
                        >
                          <option value="">{t("settings.addModel.selectProviderPlaceholder")}</option>
                          {providerGroups.map((g) => (
                            <option key={g.representativeId} value={g.representativeId}>
                              {g.label}
                            </option>
                          ))}
                        </select>
                        <ChevronDown size={14} className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
                      </div>
                    </div>

                    <Button
                      size="sm"
                      onClick={handleFetchAvailable}
                      disabled={fetchingAvailable || !sourceModelId}
                      className="w-full"
                    >
                      {fetchingAvailable ? (
                        <><Loader2 size={14} className="animate-spin mr-1" /> {t("settings.addModel.fetching")}</>
                      ) : (
                        t("settings.addModel.fetchModels")
                      )}
                    </Button>
                  </>
                ) : !legacyForm ? (
                  <AiConnectFlow
                    {...aiConnectProps}
                    onConnectChatGpt={isWebMode || __GRAPHIUM_IN_PROCESS_CORE__ ? undefined : () => { setShowAddForm(false); setChatgptFlowOpen(true); }}
                    onConnectCopilot={isWebMode || __GRAPHIUM_IN_PROCESS_CORE__ ? undefined : () => { setShowAddForm(false); setCopilotFlowOpen(true); }}
                  />
                ) : (
                  <>
                    {/* URL を指定してつなぐ: OpenAI 互換の接続先だけを受ける。
                        Anthropic・OpenAI・Google は「API キーでつなぐ」（URL は詳しい設定で変えられる）、
                        Copilot は「GitHub アカウントで使う」にあるので、ここでは選ばせない。
                        社内・研究室のサーバーはキーが無いこともあるので、キーは任意にする。 */}
                    <div>
                      <label className="text-xs font-medium text-foreground mb-2 block">
                        API Base URL
                        <span className="text-red-500 ml-1">*</span>
                      </label>
                      <Input
                        type="text"
                        value={addApiBase}
                        onChange={(e) => setAddApiBase(e.target.value)}
                        placeholder={API_BASE_HINTS["openai-compatible"]}
                      />
                      <p className="mt-1 text-xs text-muted-foreground">{t("settings.addModel.openaiCompatibleHint")}</p>
                    </div>
                    <div>
                      <label className="text-xs font-medium text-foreground mb-2 block">{t("settings.addModel.apiKeyOptional")}</label>
                      <ApiKeyInput
                        value={addApiKey}
                        onChange={setAddApiKey}
                        provider={addProvider}
                        apiBase={addApiBase}
                        placeholder="sk-..."
                      />
                    </div>

                    <Button
                      size="sm"
                      onClick={handleFetchAvailable}
                      disabled={fetchingAvailable || !addApiBase.trim()}
                      className="w-full"
                    >
                      {fetchingAvailable ? (
                        <><Loader2 size={14} className="animate-spin mr-1" /> {t("settings.addModel.fetching")}</>
                      ) : (
                        t("settings.addModel.fetchModels")
                      )}
                    </Button>
                  </>
                )}

                {/* ステップ2: モデル選択 */}
                {availableModels.length > 0 && (
                  <>
                    <div>
                      <label className="text-xs font-medium text-foreground mb-2 block">{t("settings.addModel.selectModel")}</label>
                      <div className="relative">
                        <select
                          value={selectedModelId}
                          onChange={(e) => {
                            setSelectedModelId(e.target.value);
                            setModelDisplayName(e.target.value);
                            setCustomModelId("");
                          }}
                          className="w-full appearance-none rounded-md border border-border bg-background px-3 py-2 pr-8 text-sm"
                        >
                          {availableModels.map((m) => (
                            <option key={m} value={m}>{m}</option>
                          ))}
                        </select>
                        <ChevronDown size={14} className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
                      </div>
                    </div>

                    <div>
                      <label className="text-xs font-medium text-foreground mb-2 block">{t("settings.addModel.customId")}</label>
                      <Input
                        type="text"
                        value={customModelId}
                        onChange={(e) => {
                          setCustomModelId(e.target.value);
                          if (e.target.value) setModelDisplayName(e.target.value);
                        }}
                        placeholder={t("settings.addModel.customIdPlaceholder")}
                      />
                    </div>

                    <div>
                      <label className="text-xs font-medium text-foreground mb-2 block">{t("settings.addModel.displayName")}</label>
                      <Input
                        type="text"
                        value={modelDisplayName}
                        onChange={(e) => setModelDisplayName(e.target.value)}
                        placeholder={selectedModelId}
                      />
                    </div>

                    <Button
                      size="sm"
                      onClick={handleAddModel}
                      disabled={adding || !(customModelId.trim() || selectedModelId)}
                      className="w-full"
                    >
                      {adding ? (
                        <><Loader2 size={14} className="animate-spin mr-1" /> {t("settings.addModel.adding")}</>
                      ) : (
                        t("settings.addModel.addButton")
                      )}
                    </Button>
                  </>
                )}

                {addError && (
                  <p className="text-xs text-red-500 flex items-center gap-1">
                    <AlertCircle size={12} /> {addError}
                  </p>
                )}

                <button
                  onClick={() => {
                    setShowAddForm(false);
                    setAddMode("new");
                    setSourceModelId(null);
                    setAddError("");
                    setAvailableModels([]);
                    setLegacyForm(false);
                  }}
                  className="text-xs text-muted-foreground hover:text-foreground w-full text-center"
                >
                  {t("common.cancel")}
                </button>
              </div>
            )}

            {/* モデルが 1 つも登録されていないうちは、機能のオンオフもモデルの
                割り当ても効かない。「まず 1 つ登録してください」と上で言っている以上、
                効かない設定を並べて見せない。登録すると下がまとめて現れる。 */}
            {models.length > 0 && (
              <>
            {/* モデルの割り当て — 最初から開いた束（2026-11-09。それまでは畳まない 2026-09-17 決定）。
                AI を使い始めた人が最初に触るのがここなので既定で開く。AI タブが長くなったので、
                ほかの大見出しと同じく畳めるようにし、畳んだら 3 段のいまのモデルを 1 行で出す。 */}
            <SettingsGroup
              storageKey="ai-assign"
              defaultOpen
              title={t("settings.ai.sectionAssign")}
              summary={assignGroupSummary}
            >
                {/* 基本のモデル 1 つ。機能ごとに変えたいときは、それぞれの見出し（チャット・音声ノート・ナレッジ・資料から作る）の中で選ぶ */}
                <SettingSection
                  title={t("settings.model")}
                  summary={t("settings.model.summary")}
                  details={<><p>{t("settings.modelHelp")}</p><div className="mt-1"><ModelFitSource /></div></>}
                >
                  <div className="relative">
                    <select
                      value={model}
                      onChange={(e) => { setModel(e.target.value); persist({ model: e.target.value }); }}
                      disabled={modelsLoading || models.length === 0}
                      aria-label={t("settings.model")}
                      className="w-full appearance-none rounded-md border border-border bg-background px-3 py-2 pr-8 text-sm text-foreground transition-colors focus:border-primary focus:outline-none disabled:opacity-50"
                    >
                      <option value="">
                        {modelsLoading ? t("settings.modelLoading") : models.length === 0 ? t("settings.modelNone") : t("settings.modelDefault", { name: defaultModel })}
                      </option>
                      {modelMissing && (
                        <option value={model}>{t("settings.modelMissingOption", { name: model })}</option>
                      )}
                      {models.map((m) => (
                        <option key={m.name} value={m.name}>
                          {m.name}{m.name === defaultModel ? ` (${t("settings.modelDefaultLabel")})` : ""}
                        </option>
                      ))}
                    </select>
                    <ChevronDown size={14} className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
                  </div>
                  {modelMissing && renderMissingModelHint(t("settings.modelDefault", { name: defaultModel }))}
                </SettingSection>


                <SettingSection
                  title={t("settings.embeddingModel.label")}
                  summary={t("settings.embeddingModel.summary")}
                  details={
                    <>
                      <p>{t("settings.embeddingModel.help")}</p>
                      <p className="mt-1">{t("settings.embeddingModel.note")}</p>
                    </>
                  }
                >
                  <div className="relative">
                    <select
                      value={embeddingModel}
                      onChange={(e) => { setEmbeddingModel(e.target.value); persist({ embeddingModel: e.target.value }); }}
                      disabled={modelsLoading || models.length === 0}
                      aria-label={t("settings.embeddingModel.label")}
                      className="w-full appearance-none rounded-md border border-border bg-background px-3 py-2 pr-8 text-sm text-foreground transition-colors focus:border-primary focus:outline-none disabled:opacity-50"
                    >
                      <option value="">
                        {models.length === 0
                          ? t("settings.modelNone")
                          : localByDefault
                            ? t("settings.embeddingModel.defaultLocal")
                            : t("settings.embeddingModel.noneFallback")}
                      </option>
                      {embeddingModelMissing && (
                        <option value={embeddingModel}>{t("settings.modelMissingOption", { name: embeddingModel })}</option>
                      )}
                      {embeddingModelUnsupported && (
                        <option value={embeddingModel}>{t("settings.embeddingModel.unsupportedOption", { name: embeddingModel })}</option>
                      )}
                      {/* このパソコンで動くモデル（デスクトップだけ。Web 版には Rust が無い） */}
                      {isTauri() && (
                        <optgroup label={t("settings.embeddingModel.localGroup")}>
                          {LOCAL_EMBEDDING_MODELS.map((m) => (
                            <option key={m.name} value={localEmbeddingValue(m.name)}>
                              {t(m.name === "bge-m3" ? "settings.embeddingModel.localBgeM3" : "settings.embeddingModel.localE5Small")}
                            </option>
                          ))}
                        </optgroup>
                      )}
                      <optgroup label={t("settings.embeddingModel.apiGroup")}>
                        {models.filter((m) => m.provider === "openai" || m.provider === "openai-compatible").map((m) => (
                          <option key={m.name} value={m.name}>
                            {m.name}
                          </option>
                        ))}
                      </optgroup>
                    </select>
                    <ChevronDown size={14} className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
                  </div>
                  {(embeddingModelMissing || embeddingModelUnsupported) && renderMissingModelHint(t("settings.embeddingModel.noneFallback"))}
                  {embeddingEffectiveLocalName && isTauri() && <LocalEmbeddingModelSection name={embeddingEffectiveLocalName} />}
                  {/* 埋め込みの作り直し。案内は索引を作ったモデルと違うときだけ横に出す（自動では作り直さない —
                      費用がユーザーの API キーに乗るため）。ボタンは常に出す: API が使えず text-only に落ちたページは
                      起動時の後追い（embedding-backfill）の対象外で、直す手段はこのボタンだけ。
                      選んだモデルを保存できなかったときは、作り直しても古いモデルで作られるので押せなくする */}
                  {onReembedAllWikis && knowledgePageCount > 0 && (
                    <div className="mt-2 space-y-1.5">
                      <div className="flex items-start gap-2 flex-wrap">
                        {embeddingIndexStale && !reembedRunning && (
                          <p className="text-xs text-amber-700 dark:text-amber-400 flex-1 min-w-0">
                            {t("settings.embeddingModel.staleHint")}
                          </p>
                        )}
                        <button
                          type="button"
                          disabled={reembedRunning || embeddingModel !== getEmbeddingModel()}
                          onClick={async () => {
                            const total = knowledgePageCount;
                            if (!(await confirmAction(t("settings.maintenance.reembedConfirm", { count: String(total) })))) return;
                            setReembedRunning(true);
                            setReembedError(null);
                            setReembedProgress({ done: 0, total });
                            try {
                              await onReembedAllWikis((done, tot) => setReembedProgress({ done, total: tot }));
                            } catch (e) {
                              setReembedError(e instanceof Error ? e.message : String(e));
                            } finally {
                              setReembedRunning(false);
                              // embed API が全滅しても例外にならない（text-only に落ちる）ので、
                              // 「呼べたら消す」ではなく索引の実体を判定し直して案内の表示を決める
                              setStaleCheckTick((n) => n + 1);
                            }
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-border bg-background text-xs font-medium hover:bg-accent transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                        >
                          {reembedRunning ? (
                            <><Loader2 size={12} className="animate-spin" />{t("settings.maintenance.reembedRunning")}</>
                          ) : (
                            t("settings.maintenance.reembedRun", { count: String(knowledgePageCount) })
                          )}
                        </button>
                      </div>
                      {reembedProgress && reembedRunning && (
                        <p className="text-xs text-muted-foreground">
                          {t("settings.maintenance.reembedProgress", { done: String(reembedProgress.done), total: String(reembedProgress.total) })}
                        </p>
                      )}
                      {reembedProgress && !reembedRunning && !reembedError && (
                        <p className="text-xs text-emerald-600 dark:text-emerald-400">
                          {t("settings.maintenance.reembedDone", { done: String(reembedProgress.done), total: String(reembedProgress.total) })}
                        </p>
                      )}
                      {reembedError && <p className="text-xs text-red-600 dark:text-red-400">{reembedError}</p>}
                    </div>
                  )}
                  <div className="mt-2 flex items-center gap-2 flex-wrap">
                    <button
                      type="button"
                      onClick={handleTestEmbedding}
                      disabled={embTestState.status === "running" || (models.length === 0)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-border bg-background text-xs font-medium hover:bg-accent transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                      {embTestState.status === "running"
                        ? t("settings.embeddingModel.testing")
                        : t("settings.embeddingModel.test")}
                    </button>
                    {embTestState.status === "success" && (
                      <span className="text-xs text-emerald-700 dark:text-emerald-400">
                        <CheckCircle size={12} aria-hidden className="mr-1 inline-block align-[-2px]" />{embTestState.dimensions
                          ? t("settings.embeddingModel.testSuccess", { dimensions: String(embTestState.dimensions) })
                          : t("settings.embeddingModel.testSuccessNoDim")}
                      </span>
                    )}
                    {embTestState.status === "error" && (
                      <span className="text-xs text-amber-700 dark:text-amber-400 break-all">
                        <AlertCircle size={12} aria-hidden className="mr-1 inline-block align-[-2px]" />{embTestState.message ?? "Unknown error"}
                      </span>
                    )}
                  </div>
                </SettingSection>
            </SettingsGroup>

              </>
            )}

            {/* チャット — じっくり調べてから答える（agentic search・既定 OFF）。
                試作の束から出した普通の設定（時間と利用量が増える選択肢なので既定はオフのまま）。
                内部参照・外部参照のチャットで、AI が自分でノート・トピックを検索し直す道具を渡す。
                保存先は互換のため experimental.agenticSearch のまま。
                チャットのモデル — 回答に使うモデルをここで選ぶ（空欄 = 基本のモデル）。
                モデルを探す人は基本のモデルを見るので、束はそのすぐ下に置く */}
            {models.length > 0 && (
            <SettingsGroup
              storageKey="ai-chat"
              title={t("settings.ai.sectionChat")}
              summary={chatGroupSummary}
            >
                <SettingSection
                  title={t("settings.chatModel")}
                  summary={t("settings.chatModel.summary")}
                  details={<p>{t("settings.chatModelHelp")}</p>}
                >
                  <div className="relative">
                    <select
                      value={chatModel}
                      onChange={(e) => { setChatModel(e.target.value); persist({ chatModel: e.target.value }); }}
                      disabled={modelsLoading || models.length === 0}
                      aria-label={t("settings.chatModel")}
                      className="w-full appearance-none rounded-md border border-border bg-background px-3 py-2 pr-8 text-sm text-foreground transition-colors focus:border-primary focus:outline-none disabled:opacity-50"
                    >
                      <option value="">{sameAsBase}</option>
                      {chatModelMissing && (
                        <option value={chatModel}>{t("settings.modelMissingOption", { name: chatModel })}</option>
                      )}
                      {models.map((m) => (
                        <option key={m.name} value={m.name}>
                          {m.name}
                        </option>
                      ))}
                    </select>
                    <ChevronDown size={14} className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
                  </div>
                  {chatModelMissing && renderMissingModelHint(sameAsBase)}
                </SettingSection>
                <SettingToggle
                  checked={experimental.agenticSearch}
                  onChange={() => {
                    changeExperimental({ ...experimental, agenticSearch: !experimental.agenticSearch });
                  }}
                  label={t("settings.agenticSearch.title")}
                  summary={t("settings.agenticSearch.summary")}
                  details={<p>{t("settings.agenticSearch.help")}</p>}
                />
            </SettingsGroup>
            )}

            {/* AI のルール（スキル）の入口。一覧はモーダルの外の画面なので、閉じてから開く。
                モデルが 1 つも無ければ出さない（AI に渡すものなので） */}
            {models.length > 0 && onShowSkillList && (
              <div className={`${SETTINGS_CARD_CLASS} px-3 py-2 flex items-center gap-3`}>
                <div className="flex-1 min-w-0">
                  <div className="text-sm font-medium text-foreground">{t("sidebar.skill")}</div>
                  <div className="text-xs text-muted-foreground">{t("settings.aiRules.desc")}</div>
                </div>
                {skillCount > 0 && <span className="text-xs text-muted-foreground tabular-nums">{skillCount}</span>}
                <Button
                  size="sm"
                  variant="outline"
                  aria-label={t("settings.aiRules.openAria")}
                  onClick={() => { if (handleClose()) onShowSkillList(); }}
                >
                  {t("settings.aiRules.open")}
                </Button>
              </div>
            )}

            {/* 音声ノート（録音と文字起こし・清書と要約のモデル）。ローカル処理なのでモデル登録の有無に依らず出す（デスクトップのみ）。
                試作ではない機能なので、モデルの割り当てとチャットのすぐ下に置く */}
            {meetingSection}
            {meetingAiWebSection}

            {/* 画像の文字を読む端末内モデル（AI を使わないので、音声ノートと同じくモデル登録の有無に依らず出す。デスクトップのみ） */}
            {ocrSection}

            {/* ナレッジ — 試作ではない取り込み・点検の設定。試作のもの（知見・洞察・世界照合）は下の束へ */}
            {models.length > 0 && (
            <SettingsGroup
              storageKey="ai-knowledge"
              title={t("settings.ai.sectionKnowledge")}
              summary={knowledgeGroupSummary}
            >
                {/* ナレッジ化を使うか（オフなら、ナレッジ化・トピックの整理を画面に出さない）と、そのモデル */}
                <SettingToggle
                  checked={standardTierEnabled}
                  onChange={toggleStandardTier}
                  label={t("settings.tier.useStandard")}
                  summary={t(standardTierEnabled ? "settings.tier.standardOn" : "settings.tier.standardOff")}
                />
                {/* オフでも、使えないモデル名が残っているときは選び直せるように欄を出す */}
                {(standardTierEnabled || standardModelMissing) && (
                  <>
                    <FeatureModelPicker
                      title={t("settings.standardModel")}
                      summary={t("settings.standardModel.summary")}
                      details={<p>{t("settings.standardModelHelp")}</p>}
                      value={standardModel}
                      sameAsBaseLabel={sameAsBase}
                      missingLabel={standardModelMissing ? t("settings.modelMissingOption", { name: standardModel }) : undefined}
                      modelNames={models.map((m) => m.name)}
                      onChange={(name) => { setStandardModel(name); persist({ standardModel: name }); }}
                      disabled={modelsLoading || models.length === 0}
                    />
                    {standardModelMissing && renderMissingModelHint(sameAsBase)}
                  </>
                )}
                {/* 資料の要約ページ — カーパシー LLM Wiki の summary page。外部資料（PDF / URL / Word）
                    の取り込みで資料 1 本につき 1 ページ書く。取り込みの AI 呼び出しが 1 回増えるので
                    オプトイン（既定オフ。autoFullCheck と同じ作法）。ノートには作らない。 */}
                {standardTierEnabled && (
                <SettingToggle
                  checked={!!features.sourceSummaries}
                  onChange={() => {
                    changeFeatures({ ...features, sourceSummaries: !features.sourceSummaries });
                  }}
                  label={t("settings.features.sourceSummaries.title")}
                  summary={t("settings.features.sourceSummaries.summary")}
                  details={<p>{t("settings.features.sourceSummaries.help")}</p>}
                />
                )}
                {/* 自動で走る点検（取り込み直後・起動時 24h）を AI 解析（フル）まで行うかどうか。
                OFF は機械判定のみのクイック点検（既存の挙動）。ON でも自動の手当て
                （冗長の自動統合・孤立の自動リンク）は追加しない — 直すのは人のまま
                （2026-09-18 決定）。手入れ画面からの手動フル点検はこの設定に関わらず動く。 */}
                <SettingToggle
                  checked={!!features.autoFullCheck}
                  onChange={() => {
                    changeFeatures({ ...features, autoFullCheck: !features.autoFullCheck });
                  }}
                  label={t("settings.features.autoFullCheck.title")}
                  summary={t("settings.features.autoFullCheck.summary")}
                  details={<p>{t("settings.features.autoFullCheck.help")}</p>}
                />
                {/* 関連メモを、ワクワクの付いたメモについて AI にも探してもらう（既定オン・押した時点で保存）。
                    声の記録のモデルに送る。音声ノートの AI をオフにしていれば動かない */}
                <MemoConnectionsAiSetting />
            </SettingsGroup>
            )}

            {/* 資料から作る — 翻訳・手順の抽出・計画。使うかどうかと、そのモデル */}
            {models.length > 0 && (
            <SettingsGroup
              storageKey="ai-documents"
              title={t("settings.ai.sectionDocuments")}
              summary={documentsGroupSummary}
            >
                <SettingToggle
                  checked={preciseTierEnabled}
                  onChange={togglePreciseTier}
                  label={t("settings.tier.usePrecise")}
                  summary={t(preciseTierEnabled ? "settings.tier.preciseOn" : "settings.tier.preciseOff")}
                />
                {/* 欄はスイッチがオフでも出す（紙の書き込みの読み取りと洞察が、オフでもこのモデルを使うため） */}
                  <>
                    <FeatureModelPicker
                      title={t("settings.preciseModel")}
                      summary={t("settings.preciseModel.summary")}
                      details={<p>{t("settings.preciseModelHelp")}</p>}
                      value={preciseModel}
                      sameAsBaseLabel={sameAsBase}
                      missingLabel={preciseModelMissing ? t("settings.modelMissingOption", { name: preciseModel }) : undefined}
                      modelNames={models.map((m) => m.name)}
                      onChange={(name) => { setPreciseModel(name); persist({ preciseModel: name }); }}
                      disabled={modelsLoading || models.length === 0}
                    />
                    {preciseModelMissing && renderMissingModelHint(sameAsBase)}
                  </>
            </SettingsGroup>
            )}

            {/* ── 試作機能 ──
             *  いちばん下に畳んでまとめる。オンにしているものがあれば、畳んだままでも要約に名前を出す */}
            <SettingsGroup
              storageKey="ai-experimental"
              title={t("settings.group.experimental.title")}
              summary={experimentalGroupSummary}
            >
            {models.length > 0 && (
              <>
            {/* 世界照合 — マスタースイッチ + 自動照合トグルと専用モデル */}
            <div>
              <h3 className={`${SETTINGS_BLOCK_TITLE_CLASS} mb-3`}>{t("settings.ai.sectionGrounding")}</h3>
              <div className={`space-y-4 ${SETTINGS_BLOCK_BODY_CLASS}`}>
                {/* マスタースイッチ。OFF は無効化ではなく UI から隠すだけ — 照合済みの
                    結果（grounding.validity）は消えず、再度 ON にすれば見える。 */}
                <SettingToggle
                  checked={!!features.worldGrounding}
                  onChange={() => {
                    changeFeatures({ ...features, worldGrounding: !features.worldGrounding });
                  }}
                  label={t("settings.features.worldGrounding.title")}
                  experimental
                  summary={t("settings.features.worldGrounding.summary")}
                  details={<p>{t("settings.features.worldGrounding.help")}</p>}
                />

                {features.worldGrounding && (
                  <>
                    {/* 自動 world-grounding（opt-in / 既定 OFF）。
                        既存の "user-triggered only" を覆すので明示トグル。 */}
                    <SettingToggle
                      checked={experimental.autoGrounding}
                      onChange={() => {
                        changeExperimental({ ...experimental, autoGrounding: !experimental.autoGrounding });
                      }}
                      label={t("settings.autoGrounding.title")}
                      summary={t("settings.autoGrounding.summary")}
                      details={<p>{t("settings.autoGrounding.help")}</p>}
                    />


                  </>
                )}
              </div>
            </div>


            {/* 出典照合の自動実行（opt-in / 既定 OFF）。世界照合と別レーンなのでマスタースイッチは
                持たず、autoGrounding と同じ「自動化トグルだけ」の作りにする。 */}
            <div>
              <h3 className={`${SETTINGS_BLOCK_TITLE_CLASS} mb-3`}>{t("settings.ai.sectionSourceCheck")}</h3>
              <div className={`space-y-4 ${SETTINGS_BLOCK_BODY_CLASS}`}>
                <SettingToggle
                  checked={experimental.autoSourceCheck}
                  onChange={() => {
                    changeExperimental({ ...experimental, autoSourceCheck: !experimental.autoSourceCheck });
                  }}
                  label={t("settings.autoSourceCheck.title")}
                  experimental
                  summary={t("settings.autoSourceCheck.summary")}
                  details={<p>{t("settings.autoSourceCheck.help")}</p>}
                />
              </div>
            </div>

              </>
            )}

            {/* 知見（Claims）— トピック（Karpathy 方式・資料から直接作る）が既定の知識層で、
                知見・洞察は Graphium 独自の拡張として ON/OFF できる（2026-09-17 決定）。
                OFF のときは取り込みが知見を抽出せず、トピック段だけが資料本文から走る。
                作成済みの知見・洞察ページは消えず、再度 ON にすれば取り込みが再開する。
                スイッチは、AI が未登録でも段がオフでも出す。隠したページを表示に戻す場所がここしか無いため。 */}
            <div>
              <h3 className={`${SETTINGS_BLOCK_TITLE_CLASS} mb-3`}>{t("settings.ai.sectionClaims")}</h3>
              <div className={`space-y-4 ${SETTINGS_BLOCK_BODY_CLASS}`}>
                <SettingToggle
                  checked={!!features.claims}
                  onChange={() => {
                    // 知見を OFF にする瞬間、洞察は知見に依存するため一緒に OFF へ倒す
                    // （store.ts の loadSettings と同じ規則を UI 側でも保つ）。
                    changeFeatures({
                      ...features,
                      claims: !features.claims,
                      insights: !features.claims ? features.insights : false,
                    });
                  }}
                  label={t("settings.features.claims.title")}
                  experimental
                  summary={<>{t("settings.features.claims.summary")}<MeasuredNote text={t("settings.features.claims.measured")} /></>}
                  details={<p>{t("settings.features.claims.help")}</p>}
                />

              </div>
            </div>

            {/* 洞察の発見 — マスタースイッチ + 取り込み時のスキャン予算（LLM 呼び出し回数上限）。
                「1 クラスタで何件拾えるか」の見積もり係数は置かず、ユーザーが決めるのは
                コスト（回数）だけ。実際に視野へ入った件数は結果に実測値で表示される。 */}
            <div>
              <h3 className={`${SETTINGS_BLOCK_TITLE_CLASS} mb-3`}>{t("settings.ai.sectionDiscovery")}</h3>
              <div className={`space-y-4 ${SETTINGS_BLOCK_BODY_CLASS}`}>
                {/* マスタースイッチ。OFF は無効化ではなく UI から隠すだけ —
                    作成済みの洞察（atom）は消えず、再度 ON にすれば見える。
                    知見（claims）が OFF のときは洞察も作れないため無効化し、理由を出す。 */}
                <SettingToggle
                  checked={!!features.claims && !!features.insights}
                  disabled={!features.claims}
                  disabledReason={!features.claims ? t("settings.features.insights.disabledByClaimsOff") : undefined}
                  onChange={() => {
                    changeFeatures({ ...features, insights: !features.insights });
                  }}
                  label={t("settings.features.insights.title")}
                  experimental
                  summary={<>{t("settings.features.insights.summary")}<MeasuredNote text={t("settings.features.insights.measured")} /></>}
                  details={<p>{t("settings.features.insights.help")}</p>}
                />

                {features.insights && models.length > 0 && standardTierEnabled && (
                  <>
                    {/* 洞察は「資料から作る」のモデル（preciseModel → 基本）で動く（v0.125 で洞察モデルを吸収）。
                        ここではそのモデルの力量を試すテストだけを置く。 */}
                    <SettingSection
                      title={t("settings.insightTest.sectionTitle")}
                      summary={t("settings.insightTest.sectionSummary", { name: preciseModel || baseName })}
                      details={<p>{t("settings.insightTest.sectionHelp")}</p>}
                    >

                      {/* 精密な処理のモデルの能力テスト — 同梱のテスト用知見で 1 回 atomize。
                          入力も結果もユーザーデータには一切保存しない（ephemeral）。 */}
                      <div className="mt-2 flex items-center gap-2 flex-wrap">
                        <button
                          type="button"
                          onClick={handleRunInsightTest}
                          disabled={insightTestState.status === "running" || models.length === 0}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-border bg-background text-xs font-medium hover:bg-accent transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                        >
                          {insightTestState.status === "running"
                            ? t("settings.insightTest.runningFor", { sec: String(insightTestElapsed) })
                            : t("settings.insightTest.button")}
                        </button>
                        {insightTestState.status === "running" && (
                          <button
                            type="button"
                            onClick={() => insightTestAbortRef.current?.abort()}
                            className="text-xs text-muted-foreground hover:text-foreground transition-colors"
                          >
                            {t("common.cancel")}
                          </button>
                        )}
                      </div>
                      {/* 常時表示は 1 行だけ（design.md: 常設の長文説明は置かない）。
                          知見の中身・期待される答え・所要時間はトグルの中へ。 */}
                      <p className="text-xs text-muted-foreground mt-1">
                        {t("settings.insightTest.help")}
                      </p>
                      <details className="mt-1 text-xs text-muted-foreground">
                        <summary className="cursor-pointer select-none">
                          {t("settings.insightTest.detailsTitle")}
                        </summary>
                        {/* 中身は 1 つの箱に束ねて ml-4 でインデントする（既存 DiscoveryCard の
                            details と同じ量）。トグルに属することを字下げで示す。 */}
                        <div className="mt-1 ml-4 space-y-2">
                          <ol className="space-y-1.5">
                            {getInsightTestClaims(locale).map((c, i) => (
                              <li key={c.id} className="break-words">
                                <span className="text-foreground">{i + 1}. {c.title}</span>
                                <span className="block ml-4 opacity-80">{c.body}</span>
                              </li>
                            ))}
                          </ol>
                          {/* 期待される答えの実体（参考洞察）。モデルには知見しか送らないので、
                              実行前にここで見せてもテストは汚れない。答え合わせもこの 1 箇所に集約。 */}
                          <div>
                            <div className="font-medium text-foreground mb-1">
                              {t("settings.insightTest.expectedTitle")}
                            </div>
                            <ul className="space-y-2">
                              {getInsightTestReference(locale).map((r, i) => (
                                <li key={`${i}-${r.title}`} className="border-l-2 border-dashed border-border pl-2">
                                  <div className="text-foreground break-words">{r.title}</div>
                                  <div className="break-words">{r.body}</div>
                                  <div className="mt-0.5">
                                    <span className="px-1.5 py-0.5 rounded bg-muted">
                                      {t("settings.insightTest.referenceFolds", { nums: r.foldsClaimNumbers.join(" · ") })}
                                    </span>
                                  </div>
                                </li>
                              ))}
                            </ul>
                          </div>
                          <p>{t("settings.insightTest.referenceNote")}</p>
                        </div>
                      </details>
                      {insightTestState.status === "error" && (
                        <p className="text-xs text-amber-700 dark:text-amber-400 mt-1 break-words">
                          <AlertCircle size={12} aria-hidden className="mr-1 inline-block align-[-2px]" />{insightTestState.error}
                        </p>
                      )}
                      {insightTestState.status === "done" && insightTestState.result && (
                        <div className={`mt-2 ${SETTINGS_CARD_CLASS} px-3 py-2 text-xs space-y-3`}>
                          <div>
                            <div className="flex items-center gap-2 mb-1">
                              <div className="font-medium text-foreground flex-1 min-w-0">
                                {t("settings.insightTest.resultTitle", { count: String(insightTestState.result.candidates.length) })}
                                {insightTestState.result.model && (
                                  <span className="ml-2 text-text-tertiary">
                                    ({insightTestState.result.model})
                                  </span>
                                )}
                              </div>
                              {/* 結果はモーダルを閉じても残る（メモリキャッシュ）ので、明示的に消す導線を置く */}
                              <button
                                type="button"
                                onClick={() => {
                                  setLastInsightTestResult(null);
                                  setInsightTestState({ status: "idle" });
                                }}
                                className="shrink-0 text-muted-foreground hover:text-foreground transition-colors"
                              >
                                {t("settings.insightTest.clear")}
                              </button>
                            </div>
                            {/* 1 行サマリ — 候補が多くても全体像を先に掴めるようにする（目視検証の負担軽減）。
                                数えられる量だけで、合否判定はしない。 */}
                            {insightTestState.result.candidates.length > 0 && (() => {
                              const s = summarizeInsightTest(insightTestState.result.candidates);
                              return (
                                <p className="text-muted-foreground mb-1.5">
                                  {t("settings.insightTest.summary", {
                                    folds: String(s.foldCount),
                                    restates: String(s.restatementCount),
                                    covered: String(s.coveredNumbers.length),
                                    total: String(getInsightTestClaims(locale).length),
                                  })}
                                  {/* 一回性知見の引用は中立情報（持ち上げて拾うのは仕様上許容 — #459）。
                                      警告色は「言い換えのまま拾った」ときだけ。 */}
                                  {s.oneOffRestated ? (
                                    <span className="ml-2 text-amber-700 dark:text-amber-400">
                                      {t("settings.insightTest.oneOffRestated")}
                                    </span>
                                  ) : s.citesOneOffFact ? (
                                    <span className="ml-2">{t("settings.insightTest.oneOffCited")}</span>
                                  ) : null}
                                </p>
                              );
                            })()}
                            {insightTestState.result.candidates.length === 0 ? (
                              <p className="text-muted-foreground">{t("settings.insightTest.empty")}</p>
                            ) : (
                              <ul className="space-y-2 max-h-64 overflow-y-auto pr-1">
                                {insightTestState.result.candidates.map((cand, i) => (
                                  <li key={`${i}-${cand.title}`} className="border-l-2 border-border pl-2">
                                    <div className="text-foreground break-words">{cand.title}</div>
                                    <div className="text-muted-foreground break-words">{cand.body}</div>
                                    <div className="mt-0.5 flex items-center gap-1.5 flex-wrap">
                                      {/* 引用番号チップ — 参考例の「折り畳む知見: 1 · 2」と直接突き合わせられる */}
                                      <span
                                        className={`px-1.5 py-0.5 rounded ${
                                          cand.sourceNumbers.length >= 2
                                            ? "bg-emerald-100 dark:bg-emerald-900/40 text-emerald-700 dark:text-emerald-300"
                                            : "bg-muted text-muted-foreground"
                                        }`}
                                      >
                                        {cand.sourceNumbers.length > 0
                                          ? t("settings.insightTest.sourcesNums", { nums: cand.sourceNumbers.join(" · ") })
                                          : t("settings.insightTest.sources", { count: String(cand.sourceTitles.length) })}
                                      </span>
                                      {cand.restatement >= RESTATEMENT_BADGE_THRESHOLD && (
                                        <span className="px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-900/40 text-amber-700 dark:text-amber-300">
                                          {t("settings.insightTest.restatement")}
                                        </span>
                                      )}
                                    </div>
                                  </li>
                                ))}
                              </ul>
                            )}
                          </div>
                        </div>
                      )}
                    </SettingSection>

                    <SettingSection
                      title={t("settings.atomizeIngestBudget")}
                      summary={t("settings.atomizeIngestBudget.summary")}
                      details={<p>{t("settings.atomizeIngestBudget.help")}</p>}
                    >
                      <input
                        id="atomize-ingest-budget"
                        type="number"
                        min={0}
                        max={ATOMIZE_INGEST_BUDGET_MAX}
                        step={1}
                        value={atomizeIngestBudget}
                        aria-label={t("settings.atomizeIngestBudget")}
                        onChange={(e) => {
                          const v = Number(e.target.value);
                          const next = Number.isFinite(v) ? Math.min(ATOMIZE_INGEST_BUDGET_MAX, Math.max(0, Math.round(v))) : 3;
                          setAtomizeIngestBudget(next);
                          stagePending("atomizeIngestBudget", () => persist({ atomizeIngestBudget: next }));
                        }}
                        {...commitProps("atomizeIngestBudget")}
                        className="w-24 rounded-md border border-border bg-background px-3 py-2 text-sm text-foreground transition-colors focus:border-primary focus:outline-none"
                      />
                    </SettingSection>
                  </>
                )}
              </div>
            </div>

            {/* Asterism 連携（受け口・書き出し）。Graphium 単体で使う人には見せない — 既定オフ。
                オフでも書き込み済みの型・根拠は残る（UI から隠すだけ） */}
            <div>
              <h3 className={`${SETTINGS_BLOCK_TITLE_CLASS} mb-3`}>{t("settings.ai.sectionAsterism")}</h3>
              <div className={`space-y-4 ${SETTINGS_BLOCK_BODY_CLASS}`}>
                <SettingToggle
                  checked={!!features.asterism}
                  onChange={() => {
                    const turningOn = !features.asterism;
                    changeFeatures({ ...features, asterism: turningOn });
                    // オンにした時点で語が空なら推奨値で埋める（以前の版で空のまま保存された設定の救済）
                    if (turningOn) {
                      const filled = fillAsterismRecommendedIfEmpty(asterism);
                      dropPending("asterism");
                      setAsterism(filled);
                      persist({ asterism: filled });
                    }
                  }}
                  label={t("settings.features.asterism.title")}
                  experimental
                  summary={t("settings.features.asterism.summary")}
                  details={<p>{t("settings.features.asterism.help")}</p>}
                />

            {/* Asterism 連携の使い方と詳しい設定（トグルの直下。オンのときだけ）。
                入力欄は推奨値が入った状態で、語を変えるときだけ「詳しい設定」を開く。
                見出しの節の中に入れて、トグルと同じ字下げにそろえる */}
            {features.asterism && (
            <div id="settings-section-asterism" className="-mt-2 space-y-3">
              <p className="text-xs text-muted-foreground">{t("settings.asterism.summary")}</p>
              <div>
                <h3 className="text-xs font-semibold text-foreground">{t("settings.asterism.howto.title")}</h3>
                <ol className="mt-1 ml-4 list-decimal space-y-0.5 text-xs text-muted-foreground">
                  <li>{t("settings.asterism.howto.step1")}</li>
                  <li>{t("settings.asterism.howto.step2")}</li>
                  <li>{t("settings.asterism.howto.step3")}</li>
                </ol>
              </div>
              {/* 書き出しダイアログの「設定を開く」で来たときは、直すべき入力欄が見えるよう開いておく */}
              <details className="text-xs text-muted-foreground" open={initialSection === "asterism" ? true : undefined}>
                <summary className="cursor-pointer select-none">{t("settings.asterism.advanced")}</summary>
                <p className="mt-1 ml-4">{t("settings.asterism.help")}</p>
                    <div className="mt-2 ml-4 flex flex-col gap-2">
                    <label className="block text-xs text-muted-foreground">
                      {t("settings.asterism.vocabBaseIri")}
                      <input
                        type="text"
                        value={asterism.vocabBaseIri}
                        onChange={(e) => stageAsterism({ ...asterism, vocabBaseIri: e.target.value })}
                        {...commitProps("asterism")}
                        placeholder={t("settings.asterism.placeholder.vocab")}
                        spellCheck={false}
                        className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm text-foreground transition-colors focus:border-primary focus:outline-none"
                      />
                    </label>
                    <label className="block text-xs text-muted-foreground">
                      {t("settings.asterism.claimBaseIri")}
                      <input
                        type="text"
                        value={asterism.claimBaseIri ?? ""}
                        onChange={(e) => stageAsterism({ ...asterism, claimBaseIri: e.target.value })}
                        {...commitProps("asterism")}
                        placeholder={t("settings.asterism.placeholder.claim")}
                        spellCheck={false}
                        className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm text-foreground transition-colors focus:border-primary focus:outline-none"
                      />
                    </label>
                    <label className="block text-xs text-muted-foreground">
                      {t("settings.asterism.type.observation")}
                      <input
                        type="text"
                        value={asterism.typeSlugs.observation}
                        onChange={(e) => stageAsterism({ ...asterism, typeSlugs: { ...asterism.typeSlugs, observation: e.target.value } })}
                        {...commitProps("asterism")}
                        placeholder={t("settings.asterism.placeholder")}
                        spellCheck={false}
                        className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm text-foreground transition-colors focus:border-primary focus:outline-none"
                      />
                    </label>
                    <label className="block text-xs text-muted-foreground">
                      {t("settings.asterism.type.interpretation")}
                      <input
                        type="text"
                        value={asterism.typeSlugs.interpretation}
                        onChange={(e) => stageAsterism({ ...asterism, typeSlugs: { ...asterism.typeSlugs, interpretation: e.target.value } })}
                        {...commitProps("asterism")}
                        placeholder={t("settings.asterism.placeholder")}
                        spellCheck={false}
                        className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm text-foreground transition-colors focus:border-primary focus:outline-none"
                      />
                    </label>
                    <label className="block text-xs text-muted-foreground">
                      {t("settings.asterism.type.rule")}
                      <input
                        type="text"
                        value={asterism.typeSlugs.rule}
                        onChange={(e) => stageAsterism({ ...asterism, typeSlugs: { ...asterism.typeSlugs, rule: e.target.value } })}
                        {...commitProps("asterism")}
                        placeholder={t("settings.asterism.placeholder")}
                        spellCheck={false}
                        className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm text-foreground transition-colors focus:border-primary focus:outline-none"
                      />
                    </label>
                    <label className="block text-xs text-muted-foreground">
                      {t("settings.asterism.type.judgment")}
                      <input
                        type="text"
                        value={asterism.typeSlugs.judgment}
                        onChange={(e) => stageAsterism({ ...asterism, typeSlugs: { ...asterism.typeSlugs, judgment: e.target.value } })}
                        {...commitProps("asterism")}
                        placeholder={t("settings.asterism.placeholder")}
                        spellCheck={false}
                        className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm text-foreground transition-colors focus:border-primary focus:outline-none"
                      />
                    </label>
                    </div>
                <div className="mt-2 ml-4">
                  <button
                    type="button"
                    onClick={() => {
                      const next = { ...ASTERISM_RECOMMENDED, typeSlugs: { ...ASTERISM_RECOMMENDED.typeSlugs } };
                      dropPending("asterism");
                      setAsterism(next);
                      persist({ asterism: next });
                    }}
                    className="rounded-md border border-border px-2.5 py-1 text-xs text-foreground transition-colors hover:bg-muted"
                  >
                    {t("settings.asterism.reset")}
                  </button>
                </div>
              </details>
            </div>
            )}
              </div>
            </div>

            </SettingsGroup>

            </>}
          </div>
        )}

        {/* ── 連携タブ ──
         *  外部ツール（MCP）と、外の AI からノートを使う口。どちらも AI のモデルが無くても使う
         *  （ノートの「つないだツール」は AI なしで動く）ので、AI タブから分けて常に出す。
         *  バックエンドが無いと、どちらも動かないので案内だけにする */}
        {tab === "connections" && (
          <div className="space-y-6">
            {/* ── スマホやブラウザから送る ──
             *  自分のスマホ・自分の Chrome から、この Graphium へ取り込む口。
             *  人との共有ではないので「人と共有する」とは分ける。一人で使う人も
             *  触る。バックエンドが無くても使えるので、下の health の分岐の外に置く。
             *  iPhone は自分が「スマホ」なので、受け取りの設定と QR は出さず、
             *  パソコンへ送る行だけを畳まずに出す。 */}
            {isIphoneApp() ? <OutboxRootRow /> : (
            <SettingsGroup
              storageKey="storage-send-in"
              title={t("settings.group.sendIn.title")}
              summary={t("settings.group.sendIn.summary")}
            >
              {/* モバイル送信 — デスクトップの役割は**受け取り**（同期フォルダを
                  読む）だけ。だからここにあるのは受信フォルダの指定と、スマホで開く
                  ための QR。OAuth 接続はここに置かない: トークンは端末ごとの
                  localStorage なのでデスクトップで接続してもスマホには効かず、しかも
                  GIS の認可は window.open を使うため Tauri の WebView では必ず失敗する。 */}
              <SettingSection
                icon={Smartphone}
                title={t("settings.mobilePush.title")}
                summary={t("settings.mobilePush.summary")}
                details={<p>{t("settings.mobilePush.help")}</p>}
              >
                {/* 受信フォルダ（<root>/Inbox/ の親）— 共有フォルダのピッカーと同じ様式。
                    受信箱ビューのフォルダ設定メニューと同じ localStorage を読み書きする。
                    Tauri 専用（web にはフォルダを列挙する手段が無い）。 */}
                {isTauri() ? (
                  <div className={`${SETTINGS_CARD_CLASS} px-3 py-2 space-y-2 mb-2`}>
                    <div className="text-xs text-muted-foreground">
                      {t("settings.mobilePush.inboxRootLabel")}
                    </div>
                    {inboxRoot ? (
                      <div className="text-xs text-foreground"><FolderPathText path={inboxRoot} /></div>
                    ) : (
                      <div className="text-xs text-muted-foreground italic">
                        {t("settings.shared.notSet")}
                      </div>
                    )}
                    <div className="flex items-center gap-2 flex-wrap">
                      <Button size="sm" variant="ghost" onClick={handlePickInboxRoot}>
                        {inboxRoot ? t("settings.shared.change") : t("settings.shared.pick")}
                      </Button>
                      {inboxRoot && (
                        <button
                          onClick={handleClearInboxRoot}
                          className="text-xs text-muted-foreground hover:text-foreground flex items-center gap-1"
                        >
                          <RotateCcw size={12} />
                          {t("settings.shared.clear")}
                        </button>
                      )}
                    </div>
                    {inboxRootError && (
                      <p className="text-xs text-red-500 flex items-start gap-1">
                        <AlertCircle size={12} className="mt-0.5 shrink-0" />
                        <span className="break-all">{inboxRootError}</span>
                      </p>
                    )}
                    <p className="text-xs text-muted-foreground">
                      {t("settings.mobilePush.inboxRootHelp")}
                    </p>

                    {/* 取り込み後の後処理（受信箱ビューのフォルダ設定と同じ設定・同じ文言） */}
                    <label className="pt-1 flex items-start gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={inboxKeepArchive}
                        onChange={handleToggleInboxKeepArchive}
                        className="mt-0.5 accent-primary"
                      />
                      <span className="text-xs text-foreground">
                        <span>{t("mobile.keepArchive")}</span>
                        <span className="block text-[11px] text-muted-foreground mt-0.5">
                          {t("mobile.keepArchiveHint")}
                        </span>
                      </span>
                    </label>
                  </div>
                ) : (
                  <p className="text-xs text-muted-foreground mb-2">
                    {t("settings.mobilePush.inboxRootDesktopOnly")}
                  </p>
                )}

                {/* 接続はスマホ側で — QR + URL（接続ボタンは意図的に置かない） */}
                <MobileConnectQrCard url={mobileAppUrl} />
              </SettingSection>

              {/* iPad・iPhone のアプリだけ: この端末で残したものをパソコンの受信フォルダへ送る */}
              <OutboxRootRow />

              {/* Web クリップと装置からの受け取りは、どちらも外から sidecar に送ってもらう。
                  iPad 版には外から届く口が無いので出さない */}
              {!__GRAPHIUM_IN_PROCESS_CORE__ && (
              <>
              {/* Web クリップ — ブラウザ拡張機能に貼るペアリングコード（sidecar の /api/clip） */}
              <SettingSection
                icon={Scissors}
                title={t("webClip.settings.title")}
                summary={t("webClip.settings.summary")}
                details={<p>{t("webClip.settings.help")}</p>}
              >
                <WebClipSettings />
              </SettingSection>

              {/* 装置・ロボットから受け取る — 装置ごとの合言葉と送る先の URL（sidecar の /api/instrument） */}
              <SettingSection
                icon={Cpu}
                title={t("instrument.settings.title")}
                summary={t("instrument.settings.summary")}
                details={<p>{t("instrument.settings.help")}</p>}
              >
                <InstrumentSettings />
              </SettingSection>
              </>
              )}
            </SettingsGroup>
            )}

            {!healthLoading && !health ? (
              <div className={`${SETTINGS_CARD_CLASS} p-4`}>
                <p className="text-xs text-muted-foreground text-center">
                  {t(isTauri() ? "settings.health.unavailableDesktopAiTab" : "settings.health.unavailable")}
                </p>
              </div>
            ) : (
              <>
            {/* ── 外部ツールとの接続（MCP） ──
             *  外部ツールを足すための口。追加ボタンが畳んだ中に隠れて見つからなかったので既定で開く。試験的な機能ではないので、そちらの束とは分ける。
             *  見出しに MCP と書く（「詳しい設定」では探しものがここにあると分からない）。 */}
            <SettingsGroup
              storageKey="ai-advanced"
              title={t("settings.group.mcp.title")}
              summary={mcpGroupSummary}
              defaultOpen
            >
            {/* 手動 MCP サーバー（Crucible 非依存の主接続経路） */}
            <SettingSection
              icon={Plug}
              title={t("settings.mcp.title")}
              summary={t("settings.mcp.summary")}
              details={<p>{t("settings.mcp.help")}</p>}
            >
              <div>

                {mcpServers.length > 0 ? (
                  <div className="space-y-2 mb-2">
                    {mcpServers.map((s) => {
                      const detail = s.type === "stdio" ? `${s.command} ${s.args.join(" ")}`.trim() : maskUrlQuery(s.url);
                      const test = ownGet(mcpTestResults, s.id)!;
                      // オフにしたサーバーはチャットで試さないので、前の失敗は出さない
                      const chatFailure = s.enabled ? ownGet(mcpChatFailures, s.name) : undefined;
                      const badge = s.type === "stdio" ? "local" : s.transport;
                      return (
                        <div key={s.id} className="text-xs text-foreground">
                          <div className="flex items-center gap-2">
                            <button
                              onClick={() => handleToggleMcpServer(s.id)}
                              role="switch"
                              aria-checked={s.enabled}
                              aria-label={s.enabled ? t("settings.mcp.disable") : t("settings.mcp.enable")}
                              className={`shrink-0 inline-flex items-center rounded-full border border-border transition-colors w-8 h-[18px] ${s.enabled ? "bg-primary" : "bg-input"}`}
                            >
                              <span
                                className="block w-3.5 h-3.5 rounded-full bg-white shadow-sm transition-transform duration-200"
                                style={{ transform: s.enabled ? "translateX(15px)" : "translateX(1px)" }}
                              />
                            </button>
                            <span className={`min-w-0 flex-1 truncate ${s.enabled ? "" : "opacity-50"}`}>
                              <span className="font-medium">{s.name}</span>
                              <span className="text-muted-foreground"> — {detail}</span>
                            </span>
                            <span className="shrink-0 text-xs text-muted-foreground px-1.5 py-0.5 rounded bg-muted">{badge}</span>
                            <button
                              onClick={() => void handleTestMcpServer(s)}
                              disabled={test === "testing"}
                              className="shrink-0 rounded border border-border px-1.5 py-0.5 text-xs text-muted-foreground transition-colors hover:text-foreground hover:bg-muted disabled:opacity-50"
                            >
                              {t("settings.mcp.test")}
                            </button>
                            <button
                              onClick={() => handleEditMcpServer(s)}
                              aria-label={t("settings.mcp.edit")}
                              data-tooltip={t("settings.mcp.edit")}
                              className="shrink-0 text-muted-foreground hover:text-foreground transition-colors"
                            >
                              <Pencil size={13} />
                            </button>
                            <button
                              onClick={() => handleRemoveMcpServer(s.id)}
                              aria-label={t("settings.mcp.remove")}
                              data-tooltip={t("settings.mcp.remove")}
                              className="shrink-0 text-muted-foreground hover:text-red-500 transition-colors"
                            >
                              <Trash2 size={14} />
                            </button>
                          </div>
                          {/* 接続テストの結果。設定を直すたびに消えるので、常に「今の設定」の結果だけが出る */}
                          {test === "testing" ? (
                            <p className="mt-1 ml-10 text-xs text-muted-foreground">{t("settings.mcp.testing")}</p>
                          ) : test && test.ok ? (
                            <p className="mt-1 ml-10 text-xs text-primary">
                              {test.count > 0
                                ? t("settings.mcp.testOk", { count: String(test.count) })
                                : t("settings.mcp.testOkNoTools")}
                            </p>
                          ) : test ? (
                            <p className="mt-1 ml-10 text-xs text-red-500 break-words">
                              {t("settings.mcp.testFailed", { message: test.message })}
                            </p>
                          ) : chatFailure ? (
                            <p className="mt-1 ml-10 text-xs text-red-500 break-words" data-test="mcpChatFailure">
                              {t("settings.mcp.chatFailed", { message: chatFailure.message })}
                            </p>
                          ) : null}
                          {/* 版を固定したサーバーの新しい版。押すまでは何も変えない */}
                          {ownGet(mcpPackageUpdates, s.id) && (
                            <div className="mt-1 ml-10 flex flex-wrap items-center gap-2 text-xs text-foreground" data-test="mcpPackageUpdate">
                              <span>
                                {t("settings.mcp.packageUpdate", {
                                  current: ownGet(mcpPackageUpdates, s.id)!.pin.version,
                                  latest: ownGet(mcpPackageUpdates, s.id)!.latest,
                                })}
                              </span>
                              <button
                                type="button"
                                onClick={() => void handleUpdateMcpPackage(s.id)}
                                data-test="mcpPackageUpdateButton"
                                className="rounded border border-border px-1.5 py-0.5 text-xs text-foreground transition-colors hover:bg-muted"
                              >
                                {t("settings.mcp.packageUpdateButton")}
                              </button>
                            </div>
                          )}
                          {/* 書き換えるかもしれない道具を呼ぶ前に聞くか。チャットの「今後確認しない」はここで戻せる */}
                          <label className="mt-1 ml-10 flex items-center gap-1.5 text-xs text-muted-foreground">
                            <input
                              type="checkbox"
                              checked={!s.skipApproval}
                              onChange={() => handleToggleMcpApproval(s.id)}
                            />
                            {t("settings.mcp.confirmBeforeRun")}
                          </label>
                          {/* オフ（今後確認しない）にしても残る確認。オフの意味を取り違えないよう、オフのときだけ添える */}
                          {s.skipApproval && (
                            <p className="mt-0.5 ml-10 text-xs text-muted-foreground">{t("settings.mcp.confirmBeforeRunHelp")}</p>
                          )}
                          {/* この画面が覚えているもの（読んだ位置など）を消す。目立たない文字のボタン＋確認。
                              専用の場所が無い端末では、画面は何も覚えないので出さない */}
                          {!getFrameTicketIssuer() && <div className="mt-0.5 ml-10 flex items-center gap-2 text-xs text-muted-foreground">
                            <button
                              type="button"
                              onClick={() => void handleClearPanelStorage(s)}
                              data-test="clearPanelStorage"
                              className="underline-offset-2 hover:text-foreground hover:underline"
                            >
                              {t("settings.mcp.clearPanelStorage")}
                            </button>
                            {ownGet(panelClearNotes, s.id) && <span role="status">{ownGet(panelClearNotes, s.id)!}</span>}
                          </div>}
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <p className="text-xs text-muted-foreground mb-2">{t("settings.mcp.empty")}</p>
                )}
                {/* 接続テストで何が分かって何が分からないかを明示する。
                    「繋がった＝設定が正しい」と読まれると、権限不足を見落とす。 */}
                {mcpServers.length > 0 && (
                  <p className="text-xs text-muted-foreground mb-2">{t("settings.mcp.testHelp")}</p>
                )}
                {/* MCP サーバーの画面を専用の場所で開くか（既定オン）。オフなら今までどおりの制限付きの枠だけ。
                    専用の場所が無い端末（隔離ページを切符で受け取る iPad）では、効かないので出さない */}
                {!getFrameTicketIssuer() && <label className="mb-2 flex items-start gap-1.5 text-xs text-foreground">
                  <input
                    type="checkbox"
                    className="mt-0.5"
                    data-test="panelOriginToggle"
                    checked={panelOriginEnabled}
                    onChange={(e) => {
                      setPanelOriginEnabled(e.target.checked);
                      // false のときだけ書く（既定 ON は項目なし）
                      persist({ panelOriginEnabled: e.target.checked ? undefined : false });
                    }}
                  />
                  <span>
                    {t("settings.mcp.panelOrigin")}
                    <span className="block text-muted-foreground">{t("settings.mcp.panelOriginHelp")}</span>
                  </span>
                </label>}

                {showMcpForm && !mcpEditingId && !mcpAdvanced ? (
                  <McpConnectFlow
                    existingNames={mcpServers.map((s) => s.name)}
                    searchRegistry={searchMcpRegistry}
                    suggestTerms={suggestMcpTerms}
                    testServer={testMcpBeforeAdd}
                    getRuntimes={getMcpRuntimes}
                    installUv={installMcpUv}
                    cancelUvInstall={cancelMcpUvInstall}
                    onAdded={handleMcpConnected}
                    onAdvanced={() => setMcpAdvanced(true)}
                    onCancel={resetMcpForm}
                    openExternal={(url) => void openExternalUrl(url)}
                  />
                ) : showMcpForm ? (
                  <div className={`space-y-2 ${SETTINGS_CARD_CLASS} p-3`}>
                    {mcpSecureError && <p className="text-xs text-red-500">{mcpSecureError}</p>}
                    {/* 入力モード: JSON コピペ / 手動 / レジストリから選ぶ。
                        編集中はレジストリ（候補ブラウズ）を外し、JSON と手動だけにする。
                        登録が JSON コピペなのに編集だけフォーム、では貼った内容との
                        対応が分からなくなるので、編集も既定は JSON。 */}
                    <div className="flex gap-1 rounded-md bg-muted p-0.5">
                      {(mcpEditingId
                        ? (["paste", "manual"] as const)
                        // レジストリの鍵は画面の保存領域に入る作りなので、iPadでは出さない
                        : __GRAPHIUM_IN_PROCESS_CORE__ ? (["paste", "manual"] as const)
                        : (["paste", "manual", "registry"] as const)
                      ).map((m) => (
                          <button
                            key={m}
                            onClick={() => { setMcpAddMode(m); setMcpJsonError(""); }}
                            className={`flex-1 rounded px-2 py-1 text-xs font-medium transition-colors ${
                              mcpAddMode === m ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"
                            }`}
                          >
                            {t(m === "paste" ? "settings.mcp.mode.paste" : m === "manual" ? "settings.mcp.mode.manual" : "settings.mcp.mode.registry")}
                          </button>
                      ))}
                    </div>

                    {mcpAddMode === "paste" ? (
                      <>
                        <textarea
                          value={mcpJson}
                          onChange={(e) => { setMcpJson(e.target.value); setMcpJsonError(""); }}
                          rows={8}
                          placeholder={'{\n  "mcpServers": {\n    "tavily": {\n      "command": "npx",\n      "args": ["-y", "tavily-mcp"],\n      "env": { "TAVILY_API_KEY": "tvly-…" }\n    },\n    "my-api": {\n      "url": "https://example.com/mcp",\n      "type": "http"\n    }\n  }\n}'}
                          className="w-full rounded-md border border-border bg-background px-3 py-2 text-xs text-foreground transition-colors focus:border-primary focus:outline-none font-mono"
                        />
                        {mcpJsonError && (
                          <p className="text-xs text-red-500">
                            {t(mcpJsonError === "invalid-json" ? "settings.mcp.jsonError.invalid" : "settings.mcp.jsonError.empty")}
                          </p>
                        )}
                        <p className="text-xs text-muted-foreground">
                          {t(mcpEditingId ? "settings.mcp.editJsonHelp" : "settings.mcp.jsonHelp")}
                        </p>
                        <div className="flex gap-2 pt-1">
                          <button
                            onClick={handleImportMcpJson}
                            disabled={!mcpJson.trim()}
                            className="flex-1 rounded-md bg-primary px-3 py-2 text-xs font-semibold text-primary-foreground transition-colors hover:opacity-90 disabled:opacity-50"
                          >
                            {t(mcpEditingId ? "settings.mcp.update" : "settings.mcp.import")}
                          </button>
                          <button
                            onClick={resetMcpForm}
                            className="rounded-md px-3 py-2 text-xs text-muted-foreground hover:text-foreground"
                          >
                            {t("common.cancel")}
                          </button>
                        </div>
                      </>
                    ) : mcpAddMode === "registry" && !mcpEditingId ? (
                      <>
                        {/* 記憶済みレジストリのショートカット */}
                        {savedRegistries.length > 0 && (
                          <div className="flex flex-wrap gap-1">
                            {savedRegistries.map((reg) => (
                              <span key={reg.id} className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-xs">
                                <button onClick={() => handleSelectSavedRegistry(reg)} className="max-w-[160px] truncate hover:text-primary">
                                  {(() => { try { return new URL(reg.url).host; } catch { return reg.url; } })()}
                                </button>
                                <button onClick={() => handleRemoveSavedRegistry(reg.id)} aria-label={t("settings.mcp.remove")} data-tooltip={t("settings.mcp.remove")} className="text-muted-foreground hover:text-red-500">
                                  <X size={11} />
                                </button>
                              </span>
                            ))}
                          </div>
                        )}
                        <div className="flex gap-2">
                          <div className="flex-1">
                            <label className="text-xs text-muted-foreground mb-1 block">{t("settings.mcp.registryUrl")}</label>
                            <Input
                              type="url"
                              value={mcpBrowseUrl}
                              onChange={(e) => { setMcpBrowseUrl(e.target.value); setMcpCandidates(null); }}
                              placeholder={t("settings.mcp.registryUrlPlaceholder")}
                            />
                          </div>
                          <div className="w-32">
                            <label className="text-xs text-muted-foreground mb-1 block">{t("settings.mcp.registryKey")}</label>
                            <Input
                              type="password"
                              value={mcpBrowseKey}
                              onChange={(e) => setMcpBrowseKey(e.target.value)}
                              placeholder={t("settings.mcp.apiKeyPlaceholder")}
                            />
                          </div>
                        </div>
                        <button
                          onClick={handleFetchCandidates}
                          disabled={!mcpBrowseUrl.trim()}
                          className="rounded-md border border-border px-3 py-1.5 text-xs text-foreground hover:bg-muted disabled:opacity-50"
                        >
                          {t("settings.mcp.fetchCandidates")}
                        </button>

                        {/* 候補一覧 */}
                        {mcpCandidates === "loading" ? (
                          <p className="text-xs text-muted-foreground">{t("settings.tools.loading")}</p>
                        ) : mcpCandidates === "error" ? (
                          <p className="text-xs text-red-500">{t("settings.mcp.registryError")}</p>
                        ) : mcpCandidates && mcpCandidates.length === 0 ? (
                          <p className="text-xs text-muted-foreground">{t("settings.tools.empty")}</p>
                        ) : mcpCandidates ? (
                          <div className="space-y-1 max-h-48 overflow-y-auto">
                            {mcpCandidates.map((tool) => {
                              const added = mcpServers.some((s) => s.type === "remote" && s.url === tool.mcp_url);
                              return (
                                <div key={tool.name} className="flex items-center gap-2 text-xs">
                                  <span className="min-w-0 flex-1 truncate">{tool.icon ? `${tool.icon} ` : ""}{tool.display_name || tool.name}</span>
                                  {added ? (
                                    <span className="shrink-0 text-xs text-muted-foreground">{t("settings.mcp.added")}</span>
                                  ) : (
                                    <button
                                      onClick={() => handleAddCandidate(tool)}
                                      className="shrink-0 flex items-center gap-0.5 text-xs text-primary hover:opacity-80"
                                    >
                                      <Plus size={12} /> {t("settings.mcp.save")}
                                    </button>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        ) : null}

                        <div className="flex gap-2 pt-1">
                          <button onClick={resetMcpForm} className="rounded-md px-3 py-2 text-xs text-muted-foreground hover:text-foreground">
                            {t("common.close")}
                          </button>
                        </div>
                      </>
                    ) : (
                    <>
                    {/* 供給源の種別: stdio（ローカル spawn）/ remote（HTTP） */}
                    <div className="flex gap-1 rounded-md bg-muted p-0.5">
                      {(__GRAPHIUM_IN_PROCESS_CORE__ ? (["remote"] as const) : (["stdio", "remote"] as const)).map((ty) => (
                        <button
                          key={ty}
                          onClick={() => setMcpType(ty)}
                          className={`flex-1 rounded px-2 py-1 text-xs font-medium transition-colors ${
                            mcpType === ty ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"
                          }`}
                        >
                          {t(ty === "stdio" ? "settings.mcp.type.stdio" : "settings.mcp.type.remote")}
                        </button>
                      ))}
                    </div>

                    {mcpType === "stdio" ? (
                      <>
                        <div className="flex gap-2">
                          <div className="w-32">
                            <label className="text-xs text-muted-foreground mb-1 block">{t("settings.mcp.command")}</label>
                            <Input
                              type="text"
                              value={mcpCommand}
                              onChange={(e) => setMcpCommand(e.target.value)}
                              placeholder="npx"
                            />
                          </div>
                          <div className="flex-1">
                            <label className="text-xs text-muted-foreground mb-1 block">{t("settings.mcp.name")}</label>
                            <Input
                              type="text"
                              value={mcpName}
                              onChange={(e) => setMcpName(e.target.value)}
                              placeholder={t("settings.mcp.namePlaceholder")}
                            />
                          </div>
                        </div>
                        <div>
                          <label className="text-xs text-muted-foreground mb-1 block">{t("settings.mcp.args")}</label>
                          <textarea
                            value={mcpArgs}
                            onChange={(e) => setMcpArgs(e.target.value)}
                            rows={3}
                            placeholder={"-y\n@modelcontextprotocol/server-filesystem\n~/notes"}
                            className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm text-foreground transition-colors focus:border-primary focus:outline-none font-mono"
                          />
                        </div>
                        <div>
                          <label className="text-xs text-muted-foreground mb-1 block">{t("settings.mcp.env")}</label>
                          <textarea
                            value={mcpEnv}
                            onChange={(e) => setMcpEnv(e.target.value)}
                            rows={2}
                            placeholder={"API_KEY=xxxx"}
                            className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm text-foreground transition-colors focus:border-primary focus:outline-none font-mono"
                          />
                        </div>
                      </>
                    ) : (
                      <>
                        <div>
                          <label className="text-xs text-muted-foreground mb-1 block">{t("settings.mcp.url")}</label>
                          <Input
                            type="url"
                            value={mcpUrl}
                            onChange={(e) => handleMcpUrlChange(e.target.value)}
                            placeholder={t("settings.mcp.urlPlaceholder")}
                          />
                        </div>
                        <div className="flex gap-2">
                          <div className="flex-1">
                            <label className="text-xs text-muted-foreground mb-1 block">{t("settings.mcp.name")}</label>
                            <Input
                              type="text"
                              value={mcpName}
                              onChange={(e) => setMcpName(e.target.value)}
                              placeholder={t("settings.mcp.namePlaceholder")}
                            />
                          </div>
                          <div className="w-40">
                            <label className="text-xs text-muted-foreground mb-1 block">{t("settings.mcp.transport")}</label>
                            <div className="relative">
                              <select
                                value={mcpTransport}
                                onChange={(e) => { setMcpTransport(e.target.value as McpTransport); setMcpTransportTouched(true); }}
                                className="w-full appearance-none rounded-md border border-border bg-background px-3 py-2 pr-8 text-sm text-foreground transition-colors focus:border-primary focus:outline-none"
                              >
                                <option value="sse">SSE</option>
                                <option value="streamable-http">Streamable HTTP</option>
                              </select>
                              <ChevronDown size={14} className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
                            </div>
                          </div>
                        </div>
                        <div>
                          <label className="text-xs text-muted-foreground mb-1 block">{t("settings.mcp.apiKey")}</label>
                          {__GRAPHIUM_IN_PROCESS_CORE__ ? (
                            <ApiKeyInput
                              value={mcpApiKey}
                              onChange={setMcpApiKey}
                              provider="mcp"
                              apiBase={mcpUrl}
                              sse={mcpTransport === "sse"}
                            />
                          ) : (
                          <Input
                            type="password"
                            value={mcpApiKey}
                            onChange={(e) => setMcpApiKey(e.target.value)}
                            placeholder={t("settings.mcp.apiKeyPlaceholder")}
                          />
                          )}
                        </div>
                      </>
                    )}

                    <div className="flex gap-2 pt-1">
                      <button
                        onClick={handleSubmitMcpForm}
                        disabled={mcpAddDisabled}
                        className="flex-1 rounded-md bg-primary px-3 py-2 text-xs font-semibold text-primary-foreground transition-colors hover:opacity-90 disabled:opacity-50"
                      >
                        {t(mcpEditingId ? "settings.mcp.update" : "settings.mcp.save")}
                      </button>
                      <button
                        onClick={resetMcpForm}
                        className="rounded-md px-3 py-2 text-xs text-muted-foreground hover:text-foreground"
                      >
                        {t("common.cancel")}
                      </button>
                    </div>
                    </>
                    )}
                  </div>
                ) : (
                  // 束を開いた人が真っ先に探すのはこのボタンなので、文字リンクでなくボタンの形にする
                  <Button size="sm" variant="outline" onClick={() => setShowMcpForm(true)}>
                    <Plus size={14} /> {t("settings.mcp.add")}
                  </Button>
                )}

                {/* Asterism 連携（試作機能）がオンで、まだ asterism を登録していないときだけの近道 */}
                {features.asterism && !showMcpForm && !hasAsterismMcpServer(mcpServers) && (
                  <div className="mt-2">
                    <button
                      type="button"
                      onClick={() => void handleConnectAsterism()}
                      disabled={asterismPreset === "probing"}
                      className="flex items-center gap-1 text-xs text-primary hover:opacity-80 disabled:opacity-50"
                    >
                      <Plus size={14} />{" "}
                      {t(asterismPreset === "probing" ? "settings.mcp.asterism.probing" : "settings.mcp.asterism.connect")}
                    </button>
                    <p className="text-xs text-muted-foreground mt-1">{t("settings.mcp.asterism.help")}</p>
                    {asterismPreset === "notFound" && (
                      <p className="text-xs text-red-500 mt-1">{t("settings.mcp.asterism.notFound")}</p>
                    )}
                  </div>
                )}
              </div>
            </SettingSection>
            </SettingsGroup>

            {/* ── 外の AI からノートを使う ──
             *  上の「外部ツールとの接続」とは向きが逆（Graphium がサーバーになり、外のアシスタントが
             *  ノートを見に来る）。混ぜると取り違えるので別の束にする。登録の流れは AssistantConnect が持つ。
             *  iPad 版はサーバーになれない（外のアプリから呼ばれる口が無い）ので出さない */}
            {!__GRAPHIUM_IN_PROCESS_CORE__ && (
            <SettingsGroup
              storageKey="ai-assistant-connect"
              title={t("settings.group.assistantConnect.title")}
              summary={t("settings.group.assistantConnect.summary")}
            >
              <AssistantConnect />
            </SettingsGroup>
            )}

              </>
            )}
          </div>
        )}

        {/* ── Grounding KB タブ（world-model-grounding Phase 2 / PR 2A） ── */}
        {tab === "grounding" && features.worldGrounding && <GroundingKbTab />}

        {/* ── About タブ ── */}
        {tab === "usage" && <UsageTab />}

        {/* 接続状態と、つながらないときの再起動（2026-11-25 に「ナレッジ管理」タブから移した） */}
        {tab === "about" && (
          <div className="space-y-6">
            {/* 接続状態パネル */}
            <div className={`${SETTINGS_CARD_CLASS} p-3`}>
              <h3 className="text-xs font-semibold text-foreground mb-2">{t("settings.health.title")}</h3>
              {healthLoading ? (
                <div className="flex items-center gap-2 text-xs text-muted-foreground">
                  <Loader2 size={14} className="animate-spin" /> {t("settings.health.checking")}
                </div>
              ) : health ? (
                Object.values(health.components).every((v) => v === "ok") ? (
                  <div className="flex items-center gap-1.5 text-xs text-foreground">
                    <StatusIcon status="ok" />
                    {t("settings.health.ok")}
                  </div>
                ) : (
                  <div className="space-y-1.5 text-xs">
                    <div className="flex items-start gap-1.5 text-foreground">
                      <span className="mt-0.5 shrink-0"><StatusIcon status="degraded" /></span>
                      <span>
                        {health.components.auth === "keys-missing"
                          ? t("settings.health.keysMissing", {
                              names: (health.missingKeyModels ?? []).map((m) => quoteModelName(m.name)).join(locale === "ja" ? "、" : ", "),
                            })
                          : t("settings.health.degraded")}
                      </span>
                    </div>
                    <details className="text-muted-foreground">
                      <summary className="cursor-pointer select-none">{t("settings.detailsShow")}</summary>
                      <div className="mt-1 ml-4 space-y-0.5 font-mono">
                        {Object.entries(health.components).map(([name, status]) => (
                          <div key={name}>{name}: {status}</div>
                        ))}
                      </div>
                    </details>
                  </div>
                )
              ) : (
                <div className="flex items-center gap-2 text-xs text-red-500">
                  <XCircle size={14} />
                  {t(isTauri() ? "settings.health.unavailableDesktop" : "settings.health.unavailable")}
                </div>
              )}
            </div>

            {/* バックエンド未接続時の再起動オプション (Tauri のみ) */}
            {!healthLoading && !health && isTauri() && (
              <div className={`${SETTINGS_CARD_CLASS} p-4 space-y-3`}>
                <div className="flex flex-col items-center gap-2">
                  <Button
                    size="sm"
                    onClick={handleRestartSidecar}
                    disabled={restartingSidecar}
                  >
                    {restartingSidecar ? (
                      <><Loader2 size={12} className="animate-spin mr-1.5" />{t("settings.health.restarting")}</>
                    ) : (
                      <><RotateCcw size={12} className="mr-1.5" />{t("settings.health.restart")}</>
                    )}
                  </Button>
                  {sidecarError && (
                    <div className="w-full rounded-md border border-red-500/30 bg-red-500/5 p-2 text-xs">
                      <div className="flex items-start gap-1.5 text-red-600 dark:text-red-400">
                        <AlertCircle size={12} className="mt-0.5 shrink-0" />
                        <div className="min-w-0 flex-1">
                          <div className="font-medium mb-1">{t("settings.health.restartFailed")}</div>
                          <div className="text-foreground/80 break-words">{sidecarError}</div>
                          {sidecarLog.length > 0 && (
                            <button
                              onClick={() => setShowSidecarLog((v) => !v)}
                              className="mt-1 text-xs text-muted-foreground hover:text-foreground underline"
                            >
                              {showSidecarLog ? t("settings.health.hideLog") : t("settings.health.showLog")}
                            </button>
                          )}
                          {showSidecarLog && sidecarLog.length > 0 && (
                            <pre className="mt-2 text-xs bg-background/50 rounded p-1.5 overflow-auto max-h-32 font-mono whitespace-pre-wrap">{sidecarLog.join("\n")}</pre>
                          )}
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            )}

            <AboutTab persist={persist} />
          </div>
        )}
      </ModalBody>

    </Modal>
  );
}

// ─────────────────────────────────────────────────────────────
// Grounding KB タブ（world-model-grounding Phase 2 / PR 2C）
// 蒸留 KB の中身を確認・チューニング用のビューアー。
// - PR 2C: domain 分割を廃止。entry の分野ラベルは tags (多値) で表現
// - 沈殿 entry には削除ボタンが付く。seed entry は読み取り専用
// ─────────────────────────────────────────────────────────────

const VERDICT_FILTERS: Array<"all" | GroundingValidityVerdict> = [
  "all",
  "established",
  "supported",
  "weak",
  "contested",
];

/** seed (手キュレーション) か model 沈殿かを判定する */
function isSeedEntry(entry: KbEntry): boolean {
  return !entry.generatedByModel || entry.generatedByModel === "manual-curated@v1";
}

function GroundingKbTab() {
  const { t } = useLocale();
  const [kb, setKb] = useState<KbFile | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [verdictFilter, setVerdictFilter] = useState<"all" | GroundingValidityVerdict>("all");
  const [query, setQuery] = useState("");
  const [reloadTick, setReloadTick] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    const baseUrl =
      typeof import.meta !== "undefined" && import.meta.env?.BASE_URL
        ? import.meta.env.BASE_URL
        : "/";
    loadKb(baseUrl)
      .then((file) => {
        if (cancelled) return;
        if (!file) {
          setError("KB not found or invalid");
          setKb(null);
        } else {
          setKb(file);
        }
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : String(err));
        setKb(null);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [reloadTick]);

  const filtered: KbEntry[] = useMemo(() => {
    if (!kb) return [];
    const q = query.trim().toLowerCase();
    return kb.entries.filter((e) => {
      if (verdictFilter !== "all" && e.verdict !== verdictFilter) return false;
      if (!q) return true;
      const hay = `${e.id} ${e.claim} ${e.rationale} ${e.keywords.join(" ")}`.toLowerCase();
      return hay.includes(q);
    });
  }, [kb, verdictFilter, query]);

  // 沈殿（cache）エントリの件数。seed は read-only なので一括クリアの対象外。
  const cacheCount = useMemo(
    () => (kb ? kb.entries.filter((e) => !isSeedEntry(e)).length : 0),
    [kb],
  );

  const handleDelete = async (entry: KbEntry) => {
    if (isSeedEntry(entry)) return; // UI で既に disabled、念のため
    const confirmed = await confirmAction(
      t("settings.grounding.confirmDelete", { id: entry.id }),
      { destructive: true },
    );
    if (!confirmed) return;
    const ok = await removeFromKbCache(entry.id);
    if (!ok) {
      setError(t("settings.grounding.deleteFailed"));
      return;
    }
    setError(null);
    // KB を再ロード（seed + 残存 cache を merge し直す）
    setReloadTick((n) => n + 1);
  };

  const handleClearCache = async () => {
    if (cacheCount === 0) return;
    const confirmed = await confirmAction(
      t("settings.grounding.clearCacheConfirm", { count: String(cacheCount) }),
      { destructive: true },
    );
    if (!confirmed) return;
    const ok = await clearKbCache();
    if (!ok) {
      setError(t("settings.grounding.deleteFailed"));
      return;
    }
    setError(null);
    // KB を再ロード（seed のみ残る）
    setReloadTick((n) => n + 1);
  };

  return (
    <div className="space-y-6">
      <div className="text-xs text-muted-foreground">
        {t("settings.grounding.intro")}
      </div>

      {kb && (
        <div className="flex items-center gap-2 text-xs text-muted-foreground tabular-nums">
          <span>
            {t("settings.grounding.count", { count: String(kb.entries.length) })}
          </span>
          <button
            type="button"
            onClick={handleClearCache}
            disabled={cacheCount === 0}
            data-tooltip={
              cacheCount === 0
                ? t("settings.grounding.clearCacheEmpty")
                : t("settings.grounding.clearCacheTooltip")
            }
            className={`ml-auto inline-flex items-center gap-1 px-2 py-1 rounded border transition-colors ${
              cacheCount === 0
                ? "border-border text-muted-foreground/40 cursor-not-allowed"
                : "border-border text-muted-foreground hover:text-red-500 hover:border-red-500/40 hover:bg-red-500/10"
            }`}
          >
            <Trash2 size={12} />
            {t("settings.grounding.clearCache", { count: String(cacheCount) })}
          </button>
        </div>
      )}

      {/* verdict フィルタ chips */}
      <div className="flex items-center gap-2 flex-wrap">
        {VERDICT_FILTERS.map((v) => (
          <button
            key={v}
            onClick={() => setVerdictFilter(v)}
            className={`px-2 py-1 text-xs rounded border transition-colors ${
              verdictFilter === v
                ? "border-primary text-primary bg-primary/10"
                : "border-border text-muted-foreground hover:text-foreground"
            }`}
          >
            {v === "all"
              ? t("settings.grounding.filterAll")
              : t(`wikiBanner.worldVerdict.${v}` as any)}
          </button>
        ))}
      </div>

      {/* 検索ボックス（独立行で全幅） */}
      <div>
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t("settings.grounding.searchPlaceholder")}
          className="w-full px-2 py-1 text-xs rounded border border-border bg-background"
        />
      </div>

      {loading && (
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <Loader2 size={14} className="animate-spin" />
          {t("settings.grounding.loading")}
        </div>
      )}
      {error && (
        <div className="text-xs text-red-500">
          {t("settings.grounding.loadError")}: {error}
        </div>
      )}

      {/* KB 自体が空のときとフィルタで 0 件のときを区別する（フィルタが原因と誤読させない） */}
      {kb && !loading && filtered.length === 0 && (
        <div className="text-xs text-muted-foreground py-4">
          {t(kb.entries.length === 0 ? "settings.grounding.emptyKb" : "settings.grounding.empty")}
        </div>
      )}

      <div className="space-y-2 max-h-[420px] overflow-auto">
        {filtered.map((entry) => (
          <KbEntryRow key={entry.id} entry={entry} onDelete={handleDelete} />
        ))}
      </div>
    </div>
  );
}

function KbEntryRow({
  entry,
  onDelete,
}: {
  entry: KbEntry;
  onDelete: (entry: KbEntry) => void;
}) {
  const { t } = useLocale();
  const palette: Record<GroundingValidityVerdict, string> = ownTable({
    established: "text-emerald-700 bg-emerald-500/10",
    supported: "text-emerald-600 bg-emerald-500/5",
    weak: "text-amber-700 bg-amber-500/10",
    contested: "text-rose-700 bg-rose-500/10",
  });
  const seed = isSeedEntry(entry);
  return (
    <div className={`${SETTINGS_INNER_CARD_CLASS} p-2 text-xs`}>
      <div className="flex items-center gap-2 mb-1 flex-wrap">
        <span
          className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-xs font-medium ${
            palette[entry.verdict]
          }`}
        >
          <Globe2 size={9} />
          {t(`wikiBanner.worldVerdict.${entry.verdict}` as any)}
        </span>
        <code className="text-xs text-muted-foreground">{entry.id}</code>
        <span
          className={`text-xs px-1 py-0.5 rounded ${
            seed
              ? "bg-muted text-muted-foreground"
              : "bg-blue-500/10 text-blue-600"
          }`}
          data-tooltip={
            seed
              ? t("settings.grounding.seedBadgeTooltip")
              : t("settings.grounding.cacheBadgeTooltip", {
                  model: entry.generatedByModel ?? "",
                })
          }
        >
          {seed
            ? t("settings.grounding.seedBadge")
            : t("settings.grounding.cacheBadge")}
        </span>
        <button
          type="button"
          onClick={() => onDelete(entry)}
          disabled={seed}
          aria-label={t("settings.grounding.deleteAria")}
          data-tooltip={
            seed
              ? t("settings.grounding.seedBadgeTooltip")
              : t("settings.grounding.deleteTooltip")
          }
          className={`ml-auto p-1 rounded transition-colors ${
            seed
              ? "text-muted-foreground/40 cursor-not-allowed"
              : "text-muted-foreground hover:text-red-500 hover:bg-red-500/10"
          }`}
        >
          <Trash2 size={12} />
        </button>
      </div>
      <div className="text-foreground mb-1">{entry.claim}</div>
      <div className="text-muted-foreground mb-1">{entry.rationale}</div>
      <div className="flex items-start gap-1 flex-wrap">
        <span className="text-xs text-muted-foreground">keywords:</span>
        {entry.keywords.map((k, i) => (
          <code key={k + i} className="text-xs bg-muted px-1 rounded">
            {k}
          </code>
        ))}
      </div>
      {entry.sources && entry.sources.length > 0 && (
        <div className="flex items-start gap-1 flex-wrap mt-1">
          <span className="text-xs text-muted-foreground">sources:</span>
          {entry.sources.map((s, i) => (
            <span key={i} className="text-xs">
              {s.url ? (
                <a
                  href={safeExternalHref(s.url)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-primary hover:underline"
                  title={s.url}
                >
                  {s.ref}
                </a>
              ) : (
                s.ref
              )}
              {i < entry.sources!.length - 1 && (
                <span className="text-muted-foreground">; </span>
              )}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

// ─────────────────────────────────────────────────────────────
// About タブ — 現在バージョン表示と更新確認
// ・Tauri 環境: Tauri の getVersion() / updater プラグインを使う
// ・Web 環境: package.json の version を表示、更新確認はサポート外
// ─────────────────────────────────────────────────────────────

/** 効果を測った結果の 1 行と、測定の記録（マニュアル）へのリンク。スイッチの説明のすぐ下に出す */
function MeasuredNote({ text }: { text: string }) {
  const { t, locale } = useLocale();
  return (
    <span className="block mt-0.5">
      {text}{" "}
      <button
        type="button"
        className="inline-flex items-center gap-0.5 underline underline-offset-2 hover:text-foreground"
        onClick={() => void openExternalUrl(claimsMeasurementUrl(locale))}
      >
        {t("settings.features.measuredLink")}
        <ExternalLink size={11} aria-hidden="true" />
      </button>
    </span>
  );
}

/**
 * 更新の失敗を「何が起きたか」と「次に何ができるか」で見せる。
 *
 * updater が返す生の文字列（reqwest の `error decoding response body` 等）は
 * それ単体では行動につながらないので、分類済みの説明を主役にし、生の文字列は
 * 問い合わせ用に下に添える。自動更新が使えないケースでは手動ダウンロードに逃がす。
 */
function UpdaterErrorNotice({ error }: { error: UpdaterErrorInfo }) {
  const { t } = useLocale();
  return (
    <div className="flex items-start gap-1.5 text-xs text-red-600 dark:text-red-400">
      <XCircle size={14} className="mt-0.5 shrink-0" />
      <div className="min-w-0 flex-1 break-words space-y-1">
        <div>{t(error.key)}</div>
        {error.offerManualDownload && (
          <button
            type="button"
            onClick={() => void openExternalUrl(MANUAL_DOWNLOAD_URL)}
            className="underline hover:no-underline"
          >
            {t("updater.manualDownload")}
          </button>
        )}
        <div className="text-foreground/70 font-mono select-text">
          <div>
            {t("updater.errorRawLabel")}: {error.raw}
          </div>
          {error.detail && <div>{error.detail}</div>}
        </div>
      </div>
    </div>
  );
}

const ReleaseNotesPanel = lazy(() => import("../release-notes").then((m) => ({ default: m.ReleaseNotesPanel })));

function AboutTab({ persist }: { persist: (patch: Partial<Settings>) => void }) {
  const [showReleaseNotes, setShowReleaseNotes] = useState(false);
  const { t, locale } = useLocale();
  const [version, setVersion] = useState<string>("");
  const [checkState, setCheckState] = useState<
    | { status: "idle" }
    | { status: "checking" }
    | CheckResult
  >({ status: "idle" });
  const [installing, setInstalling] = useState(false);
  const [progress, setProgress] = useState<UpdateProgress | null>(null);
  const [installError, setInstallError] = useState<UpdaterErrorInfo | null>(null);
  // 自動更新チェックの ON/OFF（既定 ON）。変えた時点で保存する
  const [autoUpdateCheck, setAutoUpdateCheck] = useState<boolean>(() => loadSettings().autoUpdateCheck);
  // 見つけた更新を裏で取得し、次の起動で入れ替えるか（既定 ON）
  const [autoUpdateInstall, setAutoUpdateInstall] = useState<boolean>(
    () => loadSettings().autoUpdateInstall,
  );
  // ノート本文の外部メディアを常に読み込むか（既定 OFF = 読み込まない）。
  // 同じ「何が勝手に外へ出るか」の設定なので更新チェックの隣に置く。
  const [allowRemoteContent, setAllowRemoteContent] = useState<boolean>(
    () => loadSettings().allowRemoteContent,
  );

  useEffect(() => {
    let cancelled = false;
    getAppVersion()
      .then((v) => {
        if (!cancelled) setVersion(v);
      })
      .catch(() => {
        // 取得失敗時は空のまま
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const handleCheck = useCallback(async () => {
    setCheckState({ status: "checking" });
    setInstallError(null);
    const result = await checkForUpdates();
    setCheckState(result);
  }, []);

  const handleInstall = useCallback(async () => {
    if (checkState.status !== "available") return;
    setInstalling(true);
    setInstallError(null);
    try {
      await checkState.install((p) => setProgress(p));
    } catch (e) {
      console.error("[updater] Install failed:", e);
      setInstallError(toUpdaterErrorInfo(e));
      setInstalling(false);
      setProgress(null);
    }
  }, [checkState]);

  // 保存した上で updater の予約を張り直す（OFF: 予約済みタイマーを取り消す /
  // ON: 再起動を待たずに再予約する）
  const handleToggleAutoUpdate = useCallback(() => {
    const next = !autoUpdateCheck;
    setAutoUpdateCheck(next);
    persist({ autoUpdateCheck: next });
    refreshAutoUpdateSchedule();
  }, [autoUpdateCheck, persist]);

  // オフにしたら、取得済みの更新も捨てる（refreshAutoUpdateSchedule が行う）
  const handleToggleAutoInstall = useCallback(() => {
    const next = !autoUpdateInstall;
    setAutoUpdateInstall(next);
    persist({ autoUpdateInstall: next });
    refreshAutoUpdateSchedule();
  }, [autoUpdateInstall, persist]);

  // 保存したうえで、開いているノートのゲートに即反映する（再読み込みを待たせない）
  const handleToggleRemoteContent = useCallback(() => {
    const next = !allowRemoteContent;
    setAllowRemoteContent(next);
    persist({ allowRemoteContent: next });
    refreshRemoteContentGate();
  }, [allowRemoteContent, persist]);

  // iPad 版は App Store が更新を配るので、デスクトップ版の更新の確認は出さない
  const tauri = hasDesktopUpdater();
  const storeUpdates = isTauri() && !tauri;

  // installing 中のボタンラベルは進捗の有無・種類で出し分ける（UpdateBanner と同じ規則）
  let installLabel = t("updater.installing");
  if (progress?.phase === "downloading" && progress.total) {
    const percent = Math.round((progress.downloaded / progress.total) * 100);
    installLabel = t("updater.downloading", { percent: String(percent) });
  } else if (progress?.phase === "downloading") {
    const mb = (progress.downloaded / 1024 / 1024).toFixed(1);
    installLabel = t("updater.downloadingBytes", { mb });
  } else if (progress?.phase === "installing") {
    installLabel = t("updater.installingNow");
  }

  return (
    <div className="space-y-6">
      {/* アプリ情報パネル。どの枠も設定画面のまとまりと同じく、見出しを一段大きくして中身を字下げする */}
      <div>
        <SettingsBlockTitle icon={Info} className="mb-3">{t("settings.about.title")}</SettingsBlockTitle>
        <div className={`space-y-2 text-sm ${SETTINGS_BLOCK_BODY_CLASS}`}>
          <div className="flex items-center justify-between">
            <span className="text-muted-foreground">{t("settings.about.appName")}</span>
            <span className="font-medium text-foreground">Graphium</span>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-muted-foreground">{t("settings.about.version")}</span>
            <span className="flex items-baseline gap-3">
              {/* リリースノート。見る人が少ないので、左ナビには置かず版の番号の隣に置く */}
              <button
                type="button"
                onClick={() => setShowReleaseNotes(true)}
                className="text-xs text-foreground underline underline-offset-2"
              >
                {t("sidebar.releaseNotes")}
              </button>
              <span className="font-mono text-xs text-foreground">{version || "—"}</span>
            </span>
          </div>
        </div>
        {showReleaseNotes && (
          <Suspense fallback={null}>
            <ReleaseNotesPanel onClose={() => setShowReleaseNotes(false)} />
          </Suspense>
        )}
      </div>

      {/* 更新確認パネル */}
      <div className="space-y-3">
        <SettingsBlockTitle>{t("settings.about.updates")}</SettingsBlockTitle>
        <div className={`space-y-3 ${SETTINGS_BLOCK_BODY_CLASS}`}>
          <p className="text-xs text-muted-foreground">
            {storeUpdates
              ? t("settings.about.storeNote")
              : !tauri
              ? t("settings.about.webNote")
              : autoUpdateCheck
                ? t("settings.about.autoCheckNote")
                : t("settings.about.autoCheckDisabledNote")}
          </p>
          {tauri && (
            <>
              {/* 自動チェックの ON/OFF（既定 ON）。OFF でも下の手動チェックは動く。 */}
              <div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleToggleAutoUpdate}
                    role="switch"
                    aria-checked={autoUpdateCheck}
                    aria-label={t("settings.about.autoCheckToggle")}
                    className={`shrink-0 inline-flex items-center rounded-full border border-border transition-colors w-8 h-[18px] ${autoUpdateCheck ? "bg-primary" : "bg-input"}`}
                  >
                    <span
                      className="block w-3.5 h-3.5 rounded-full bg-white shadow-sm transition-transform duration-200"
                      style={{ transform: autoUpdateCheck ? "translateX(15px)" : "translateX(1px)" }}
                    />
                  </button>
                  <label className="text-sm font-medium text-foreground">
                    {t("settings.about.autoCheckToggle")}
                  </label>
                </div>
                <p className="text-xs text-muted-foreground mt-2">
                  {t("settings.about.autoCheckToggleHelp")}
                </p>
              </div>

              {/* 裏で取得して次の起動で入れ替える。確認がオフなら働かないので出さない */}
              {autoUpdateCheck && (
                <div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={handleToggleAutoInstall}
                      role="switch"
                      aria-checked={autoUpdateInstall}
                      aria-label={t("settings.about.autoInstallToggle")}
                      className={`shrink-0 inline-flex items-center rounded-full border border-border transition-colors w-8 h-[18px] ${autoUpdateInstall ? "bg-primary" : "bg-input"}`}
                    >
                      <span
                        className="block w-3.5 h-3.5 rounded-full bg-white shadow-sm transition-transform duration-200"
                        style={{ transform: autoUpdateInstall ? "translateX(15px)" : "translateX(1px)" }}
                      />
                    </button>
                    <label className="text-sm font-medium text-foreground">
                      {t("settings.about.autoInstallToggle")}
                    </label>
                  </div>
                  <p className="text-xs text-muted-foreground mt-2">
                    {t("settings.about.autoInstallToggleHelp")}
                  </p>
                </div>
              )}

              <div className="flex items-center gap-2">
                <Button
                  size="sm"
                  onClick={handleCheck}
                  disabled={checkState.status === "checking" || installing}
                >
                  {checkState.status === "checking" ? (
                    <>
                      <Loader2 size={12} className="animate-spin mr-1.5" />
                      {t("settings.about.checking")}
                    </>
                  ) : (
                    <>
                      <RotateCcw size={12} className="mr-1.5" />
                      {t("settings.about.checkNow")}
                    </>
                  )}
                </Button>
              </div>
              {checkState.status === "up-to-date" && (
                <div className="flex items-center gap-1.5 text-xs text-green-700 dark:text-green-400">
                  <CheckCircle size={14} />
                  {t("settings.about.upToDate")}
                </div>
              )}
              {checkState.status === "available" && (
                <div className="space-y-2">
                  <div className="flex items-center gap-1.5 text-xs text-foreground">
                    <AlertCircle size={14} className="text-amber-500" />
                    {t("settings.about.available", { version: checkState.version })}
                  </div>
                  {checkState.security && (
                    // 説明の文の続きにリンクを置き、操作ボタンとは行を分ける。
                    // リンクは OS のブラウザで開く（別のモニターに出ることもある）ので ↗ で示す
                    <p className="text-xs text-muted-foreground">
                      {t("updater.securityNote")}{" "}
                      <button
                        type="button"
                        className="inline-flex items-center gap-0.5 underline underline-offset-2 hover:text-foreground"
                        onClick={() => void openExternalUrl(securityUpdatesManualUrl(locale))}
                      >
                        {t("updater.securityLearnMore")}
                        <ExternalLink size={11} aria-hidden="true" />
                      </button>
                    </p>
                  )}
                  <Button size="sm" onClick={handleInstall} disabled={installing}>
                    {installing ? (
                      <>
                        <Loader2 size={12} className="animate-spin mr-1.5" />
                        {installLabel}
                      </>
                    ) : (
                      <>
                        <Download size={12} className="mr-1.5" />
                        {t("updater.install")}
                      </>
                    )}
                  </Button>
                  {installError && <UpdaterErrorNotice error={installError} />}
                </div>
              )}
              {checkState.status === "manual" && (
                <div className="space-y-2">
                  <div className="flex items-center gap-1.5 text-xs text-foreground">
                    <AlertCircle size={14} className="text-amber-500" />
                    {t("updater.manualAvailable", { version: checkState.version })}
                  </div>
                  {checkState.security && (
                    // 説明の文の続きにリンクを置き、操作ボタンとは行を分ける。
                    // リンクは OS のブラウザで開く（別のモニターに出ることもある）ので ↗ で示す
                    <p className="text-xs text-muted-foreground">
                      {t("updater.securityNote")}{" "}
                      <button
                        type="button"
                        className="inline-flex items-center gap-0.5 underline underline-offset-2 hover:text-foreground"
                        onClick={() => void openExternalUrl(securityUpdatesManualUrl(locale))}
                      >
                        {t("updater.securityLearnMore")}
                        <ExternalLink size={11} aria-hidden="true" />
                      </button>
                    </p>
                  )}
                  <UpdaterErrorNotice error={checkState.error} />
                </div>
              )}
              {checkState.status === "error" && (
                <UpdaterErrorNotice error={checkState.error} />
              )}
              {checkState.status === "unsupported" && (
                <div className="text-xs text-muted-foreground">
                  {t("settings.about.unsupported")}
                </div>
              )}
            </>
          )}
        </div>
      </div>

      {/* ご意見を送るパネル。Web 版でも使えるので tauri の分岐の外に置く。
          アプリは何も送らず、押したときにブラウザでフォームを開くだけ（版と OS を入れて開く） */}
      <div className="space-y-3">
        <SettingsBlockTitle>{t("settings.about.feedback")}</SettingsBlockTitle>
        <div className={`space-y-3 ${SETTINGS_BLOCK_BODY_CLASS}`}>
          <p className="text-xs text-muted-foreground">{t("settings.about.feedbackHelp")}</p>
          <Button
            size="sm"
            variant="outline"
            onClick={() => void import("../app-help/feedback-url").then((m) => m.openFeedbackForm())}
          >
            {t("settings.about.feedbackButton")}
            <ExternalLink size={12} aria-hidden="true" className="ml-1" />
          </Button>
        </div>
      </div>

      {/* プライバシーパネル。更新チェックと同じ「何が勝手に外へ出るか」の設定だが、
          こちらは Web 版でも効くので tauri の分岐の外に置く。 */}
      <div className="space-y-3">
        <SettingsBlockTitle>{t("settings.about.privacy")}</SettingsBlockTitle>
        <div className={SETTINGS_BLOCK_BODY_CLASS}>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleToggleRemoteContent}
              role="switch"
              aria-checked={allowRemoteContent}
              aria-label={t("settings.about.remoteContentToggle")}
              className={`shrink-0 inline-flex items-center rounded-full border border-border transition-colors w-8 h-[18px] ${allowRemoteContent ? "bg-primary" : "bg-input"}`}
            >
              <span
                className="block w-3.5 h-3.5 rounded-full bg-white shadow-sm transition-transform duration-200"
                style={{ transform: allowRemoteContent ? "translateX(15px)" : "translateX(1px)" }}
              />
            </button>
            <label className="text-sm font-medium text-foreground">
              {t("settings.about.remoteContentToggle")}
            </label>
          </div>
          <p className="text-xs text-muted-foreground mt-2">
            {t("settings.about.remoteContentToggleHelp")}
          </p>
          {/* App Store の決まり（5.1.1）: アプリの中から読めるところにポリシーを置く */}
          <a
            href={privacyPolicyUrl(getLocale())}
            target="_blank"
            rel="noreferrer"
            className="inline-block text-xs text-primary underline underline-offset-2 mt-2"
          >
            {t("settings.about.privacyPolicyLink")}
          </a>
        </div>
      </div>
    </div>
  );
}
