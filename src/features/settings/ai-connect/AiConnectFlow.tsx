// AI のつなぎ先を選んで登録するまでの流れ。
//
// 1. ConnectChooserView で「どこにつなぐか」を選ぶ
// 2. KeyConnectView で必要な欄だけ埋める。キーを貼ると自動で一覧を取り、おすすめを選んでおく
// 3. 「追加する」で登録する
//
// 一覧の取得と登録は設定画面（modal.tsx）の既存の経路を props で受けて使う（デスクトップは
// サーバー経由、Web は localStorage。今の追加フォームと同じ）。

import { useEffect, useRef, useState, type ReactNode } from "react";
import { useLocale } from "../../../i18n";
import {
  CLOUD_PROVIDERS,
  needsAccountId as templateNeedsAccountId,
  pickConnectModel,
  providerName,
  resolveApiBase,
  type FreeProvider,
} from "../free-providers/catalog";
import { ConnectChooserView, type LocalProviderId } from "./ConnectChooserView";
import { SimpleAiEntryView } from "./SimpleAiEntryView";
import { KeyConnectView, type KeyConnectPhase } from "./KeyConnectView";
import { ConnectionFileImport, type ImportModelSpec } from "../ai-connection-file/ConnectionFileImport";
import { lanBaseFromInput } from "./lan-base";
import type { ExistingModel } from "../ai-connection-file/format";

/** 入力画面に渡す、つなぎ先の決まりごと */
type Target = {
  /** Graphium のプロバイダー ID（anthropic / openai / google / openai-compatible） */
  provider: string;
  name: string;
  /** 空ならプロバイダーの既定。{accountId} を含むことがある */
  apiBaseTemplate: string;
  keyHelpUrl: string;
  keyless?: boolean;
  /** 手元のモデルのアプリ（iPad では同じネットワークのパソコンの番地を聞くときの案内とポートに使う） */
  localApp?: LocalProviderId;
  /** 一覧にあれば最初に選んでおくモデル */
  preferredModel?: string;
  /** ふだん使いの系統（正規表現） */
  preferPattern?: string;
};

const LOCAL_TARGETS: Record<LocalProviderId, Target> = {
  lmstudio: { provider: "openai-compatible", name: "LM Studio", apiBaseTemplate: "http://localhost:1234/v1", keyHelpUrl: "", keyless: true, localApp: "lmstudio" },
  ollama: { provider: "openai-compatible", name: "Ollama", apiBaseTemplate: "http://localhost:11434/v1", keyHelpUrl: "", keyless: true, localApp: "ollama" },
};

/** キーの要らない接続先にも、一覧取得の API はキーを求めるので中身のない値を送る（LM Studio・Ollama は見ない） */
export const KEYLESS_PLACEHOLDER = "local";
const LOCAL_PORTS: Record<LocalProviderId, number> = { lmstudio: 1234, ollama: 11434 };

/**
 * iPad では中核が画面の中にあり、外への通信は Rust が登録した宛先にだけ出す。鍵の要らない接続先も、
 * OS のシートで宛先を確かめてもらって鍵なしの札（引換券）を作る。iPad の中では AI は動かないので、
 * 宛先は同じネットワークのパソコンの番地を聞く
 */
const LAN_ONLY = __GRAPHIUM_IN_PROCESS_CORE__;

/** キーを貼ってから確かめに行くまでの待ち（打ち間違いの途中で何度も呼ばない） */
const CHECK_DELAY_MS = 600;

export type AiConnectFlowProps = {
  /** ChatGPT のプランでつなぐ流れを始める（デスクトップのみ。無ければ行を出さない） */
  onConnectChatGpt?: () => void;
  /** GitHub Copilot のワンクリック接続を始める（デスクトップのみ。無ければ行を出さない） */
  onConnectCopilot?: () => void;
  /** URL を自分で入れる今のフォームへ */
  onPickCustom: () => void;
  fetchModels: (provider: string, apiKey: string, apiBase: string) => Promise<string[]>;
  addModel: (spec: { name: string; provider: string; modelId: string; apiKey: string; apiBase: string }) => Promise<void>;
  openExternal: (url: string) => void;
  comparisonUrl: string;
  existingGroups?: { id: string; label: string }[];
  onPickExisting?: (id: string) => void;
  onOpenCopilotSettings?: () => void;
  /** 配られた接続のファイルをまとめて登録する。無ければ「配られたファイルを読み込む」の行を出さない */
  importModels?: (specs: ImportModelSpec[]) => Promise<void>;
  /** 読み込みで重複を避けるための、今の接続の一覧 */
  existingModels?: ExistingModel[];
  /**
   * 最初に「いま使っている AI」を 1 問だけ聞く簡易表示を出す（まだ何もつないでいないとき）。
   * 「その他のつなぎ方」で今の選択画面へ移る
   */
  simpleFirst?: boolean;
  /** デスクトップ版の入手先を開く（簡易表示の Web 版で ChatGPT・Copilot を選んだとき） */
  onOpenDesktopDownload?: () => void;
};

export function AiConnectFlow({
  onConnectChatGpt,
  onConnectCopilot,
  onPickCustom,
  fetchModels,
  addModel,
  openExternal,
  comparisonUrl,
  existingGroups,
  onPickExisting,
  onOpenCopilotSettings,
  importModels,
  existingModels = [],
  simpleFirst = false,
  onOpenDesktopDownload,
}: AiConnectFlowProps) {
  const [importing, setImporting] = useState(false);
  // iPad では簡易画面を飛ばす。簡易画面の 3 つの答えのうち、ChatGPT と Copilot は iPad の中核に無い道
  // （models-subscriptions）で動かず、残る 1 つだけでは問いにならないため
  const simple = simpleFirst && !__GRAPHIUM_IN_PROCESS_CORE__;
  const [showAll, setShowAll] = useState(!simple);
  const { locale, t } = useLocale();
  const [target, setTarget] = useState<Target | null>(null);
  const [apiKey, setApiKey] = useState("");
  const [accountId, setAccountId] = useState("");
  const [apiBase, setApiBase] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [phase, setPhase] = useState<KeyConnectPhase>({ kind: "idle" });
  const [adding, setAdding] = useState(false);
  // iPad: 入力中の番地と、宛先を確かめてもらって受け取った鍵なしの引換券
  const [lanAddress, setLanAddress] = useState("");
  const [lanTicket, setLanTicket] = useState("");
  const requestId = useRef(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const shownTarget = useRef(target);

  // 選択（長い一覧）と入力欄（短い）を行き来すると高さが大きく変わる。一覧の下の方
  // （さくらの AI Engine など）を選ぶと、スクロール位置はそのままで中身だけ縮み、
  // 入力欄が画面の上に外れてしまう。段が変わったら見える位置に戻す（見えていれば動かさない）。
  // 前回の値と比べるのは、StrictMode の二度目の実行や開いた直後に動かさないため
  useEffect(() => {
    if (shownTarget.current === target) return;
    shownTarget.current = target;
    rootRef.current?.scrollIntoView?.({ block: "nearest" });
  }, [target]);

  const open = (next: Target) => {
    setTarget(next);
    setApiKey("");
    setAccountId("");
    // iPad の手元のモデルは localhost に向けない（番地を入れてもらう）
    setApiBase(templateNeedsAccountId(next.apiBaseTemplate) || (LAN_ONLY && next.keyless) ? "" : next.apiBaseTemplate);
    setLanAddress("");
    setLanTicket("");
    setDisplayName("");
    setPhase({ kind: "idle" });
  };
  const openCloud = (p: FreeProvider) =>
    open({
      provider: p.provider ?? "openai-compatible",
      name: providerName(p, locale),
      // OpenAI 互換以外（Anthropic・OpenAI）はプロバイダーの既定の URL を使う
      apiBaseTemplate: (p.provider ?? "openai-compatible") === "openai-compatible" ? p.apiBase : "",
      keyHelpUrl: p.signupUrl,
      preferredModel: p.model || undefined,
      preferPattern: p.preferModel,
    });

  // キー（とアカウント ID）がそろったら、少し待ってから自動で一覧を取る
  const effectiveKey = target?.keyless ? (LAN_ONLY ? lanTicket : KEYLESS_PLACEHOLDER) : apiKey.trim();
  const lan =
    LAN_ONLY && target?.keyless && target.localApp
      ? {
          app: target.localApp,
          address: lanAddress,
          confirmed: !!lanTicket,
          onAddressChange: (v: string) => {
            // 番地を変えたら、確かめた宛先とは別なので引換券を捨てる
            setLanAddress(v);
            setLanTicket("");
            setApiBase("");
            // 前の番地への注意（「iPad の中では動きません」など）を残さない
            setPhase({ kind: "idle" });
          },
          onConnect: async () => {
            const parsed = lanBaseFromInput(lanAddress, LOCAL_PORTS[target.localApp!]);
            if (!parsed.ok) {
              setPhase({ kind: "error", message: t(`settings.aiConnect.lan.error.${parsed.reason}`) });
              return;
            }
            try {
              const { promptForCredential } = await import("../../../in-process/key-prompt");
              const ticket = await promptForCredential({ kind: "openai-compatible", base: parsed.base, keyless: true });
              if (!ticket) return;
              setApiBase(parsed.base);
              setLanTicket(ticket);
            } catch (err) {
              setPhase({ kind: "error", message: typeof err === "string" ? err : err instanceof Error ? err.message : String(err) });
            }
          },
        }
      : undefined;
  const accountIdMissing = !!target && templateNeedsAccountId(target.apiBaseTemplate) && !apiBase;
  useEffect(() => {
    if (!target || !effectiveKey || accountIdMissing) {
      setPhase({ kind: "idle" });
      return;
    }
    const id = ++requestId.current;
    const timer = setTimeout(async () => {
      setPhase({ kind: "checking" });
      try {
        const models = await fetchModels(target.provider, effectiveKey, apiBase);
        if (id !== requestId.current) return;
        if (models.length === 0) {
          setPhase({ kind: "error", message: t("settings.aiConnect.form.noModels") });
          return;
        }
        const selected = pickConnectModel(models, { preferred: target.preferredModel, preferPattern: target.preferPattern });
        setPhase({ kind: "ready", models, selected });
        setDisplayName(selected);
      } catch (err) {
        if (id !== requestId.current) return;
        setPhase({ kind: "error", message: err instanceof Error ? err.message : String(err) });
      }
    }, CHECK_DELAY_MS);
    return () => clearTimeout(timer);
  }, [target, effectiveKey, apiBase, accountIdMissing, fetchModels, t]);

  // scroll-mt: 戻したときに上の見出し（モデルを追加）も見えるようにする
  const wrap = (body: ReactNode) => (
    <div ref={rootRef} className="scroll-mt-12">
      {body}
    </div>
  );

  // 接続ファイルの中の鍵は画面の JS に載るので、鍵を画面に渡さない端末（iPad）では読み込ませない
  const canImportFile = !!importModels && !__GRAPHIUM_IN_PROCESS_CORE__;
  if (importing && importModels && canImportFile) {
    return wrap(
      <ConnectionFileImport
        existing={existingModels}
        importModels={importModels}
        keylessPlaceholder={KEYLESS_PLACEHOLDER}
        onBack={() => setImporting(false)}
      />,
    );
  }

  if (!target && !showAll) {
    return wrap(
      <SimpleAiEntryView
        onConnectChatGpt={onConnectChatGpt}
        onConnectCopilot={onConnectCopilot}
        onPickCustom={onPickCustom}
        onImportFile={canImportFile ? () => setImporting(true) : undefined}
        onShowAll={() => setShowAll(true)}
        onOpenDesktopDownload={onOpenDesktopDownload ?? (() => {})}
        onOpenCopilotSettings={onOpenCopilotSettings}
      />,
    );
  }

  if (!target) {
    return wrap(
      <>
      {simple && (
        // 簡易表示から来たときだけ、1 問の画面へ戻れるようにする
        // 置き場所（設定の空の状態）が中央寄せなので、行ごと左に寄せる
        <div className="mb-2 text-left">
          <button
            type="button"
            onClick={() => setShowAll(false)}
            className="inline-flex items-center gap-0.5 text-xs text-muted-foreground hover:text-foreground"
          >
            ← {t("settings.simpleAiEntry.backToSimple")}
          </button>
        </div>
      )}
      <ConnectChooserView
        cloudProviders={CLOUD_PROVIDERS}
        onConnectChatGpt={onConnectChatGpt}
        onConnectCopilot={onConnectCopilot}
        onPickCloud={openCloud}
        // 手元のモデル（LM Studio・Ollama）はキーの要らない接続。iPad では同じネットワークのパソコンのものにつなぐ
        onPickLocal={(id) => open(LOCAL_TARGETS[id])}
        onPickCustom={onPickCustom}
        onImportFile={canImportFile ? () => setImporting(true) : undefined}
        existingGroups={existingGroups}
        onPickExisting={onPickExisting}
        onOpenCopilotSettings={onOpenCopilotSettings}
        onOpenSignup={openExternal}
        onOpenComparison={() => openExternal(comparisonUrl)}
      />
      </>,
    );
  }

  return wrap(
    <KeyConnectView
      providerName={target.name}
      provider={target.provider}
      keyHelpUrl={target.keyHelpUrl}
      needsAccountId={templateNeedsAccountId(target.apiBaseTemplate)}
      keyless={target.keyless}
      lan={lan}
      apiKey={apiKey}
      accountId={accountId}
      apiBase={apiBase}
      displayName={displayName}
      phase={adding ? { kind: "checking" } : phase}
      onApiKeyChange={setApiKey}
      onAccountIdChange={(v) => {
        setAccountId(v);
        setApiBase(resolveApiBase(target.apiBaseTemplate, v));
      }}
      onApiBaseChange={setApiBase}
      onModelChange={(m) => {
        if (phase.kind === "ready") setPhase({ ...phase, selected: m });
        setDisplayName(m);
      }}
      onDisplayNameChange={setDisplayName}
      onOpenKeyHelp={openExternal}
      onBack={() => setTarget(null)}
      onAdd={async () => {
        if (phase.kind !== "ready") return;
        setAdding(true);
        try {
          await addModel({
            name: displayName.trim() || phase.selected,
            provider: target.provider,
            modelId: phase.selected,
            apiKey: effectiveKey,
            apiBase,
          });
          setTarget(null);
        } catch (err) {
          setPhase({ kind: "error", message: err instanceof Error ? err.message : String(err) });
        } finally {
          setAdding(false);
        }
      }}
    />
  );
}
