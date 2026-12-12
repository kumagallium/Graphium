// 実行前の確認ダイアログ（MCP の道具）。
//
// AI が書き換えるかもしれない道具（Slack への投稿など）を呼ぶ前に、何をどこへ
// 送るのかを見せて、実行するかを利用者に決めてもらう。
// - 見せるのは、どのサーバーの、どの道具に、どんな値を渡すか（値は 1 行ずつ「名前: 値」）
// - なぜ聞くのか（書き換える・URL へ送る・前回から中身が変わった）を理由ごとに 1 文で出す
// - URL へ送るかもしれないときは、送る先の URL を値より上に目立たせて並べる
// - 画面（MCP Apps）からの呼び出しで、画面専用の道具（AI からは呼べない）への書き換えの確認だけのときは、覚える範囲を 1 つ選ぶ（既定は今回だけ）:
//   「この画面を開いている間は聞かない」（この道具だけ・保存しない）か「今後確認しない」（サーバー単位）
// - 「このサーバーは今後確認しない」で、以後そのサーバーの書き換える道具は聞かずに実行する（設定から戻せる）。
//   URL・中身の変化の確認は覚えないので、そのときはチェックを出さない
// - Esc・外側のクリック・×は「実行しない」

import { useEffect, useState } from "react";
import { Modal, ModalBody, ModalFooter, ModalHeader } from "@ui/modal";
import { Button } from "@ui/button";
import { useT } from "../../i18n";
import { canRememberApproval } from "./approval-remember";
import { hasNonAscii, visibleUri } from "../../lib/mcp-app-resource-read";
import { canApproveWhileOpen } from "../mcp-apps/call-approval";
import {
  answerToolApproval,
  registerToolApprovalHost,
  usePendingToolApproval,
  type ToolApprovalAnswer,
  type ToolApprovalRequest,
} from "./tool-approval";

/** 最初に見せる長さの上限。超える値は「すべて表示」で全文を確かめられる */
const MAX_VALUE_CHARS = 600;

export type ApprovalInputRow = {
  key: string;
  /** 最初に見せる文字列（長ければ先頭だけ＋「…」） */
  value: string;
  /** 全文 */
  full: string;
  /** value が full を切り詰めたものか */
  truncated: boolean;
};

function formatValue(key: string, value: unknown): ApprovalInputRow {
  const full = typeof value === "string" ? value : JSON.stringify(value, null, 2) ?? String(value);
  const truncated = full.length > MAX_VALUE_CHARS;
  return { key, value: truncated ? `${full.slice(0, MAX_VALUE_CHARS)}…` : full, full, truncated };
}

/** 渡す値を「名前: 値」の並びにする。オブジェクトでなければ 1 行で */
export function approvalInputRows(input: unknown): ApprovalInputRow[] {
  if (input && typeof input === "object" && !Array.isArray(input)) {
    return Object.entries(input as Record<string, unknown>).map(([key, value]) => formatValue(key, value));
  }
  if (input === undefined || input === null) return [];
  return [formatValue("", input)];
}

export type ToolApprovalDialogViewProps = {
  request: ToolApprovalRequest;
  onAnswer: (answer: ToolApprovalAnswer) => void;
};

/** 見た目だけの部品（Storybook でも使う） */
export function ToolApprovalDialogView({ request, onAnswer }: ToolApprovalDialogViewProps) {
  const t = useT();
  const [remember, setRemember] = useState(false);
  // 画面からの呼び出し用: 覚える範囲（once = 今回だけ）
  const [scope, setScope] = useState<"once" | "open" | "always">("once");
  // 「すべて表示」で全文を開いた行（行の番号）
  const [expanded, setExpanded] = useState<Set<number>>(new Set());
  const toggleExpanded = (i: number) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      if (!next.delete(i)) next.add(i);
      return next;
    });
  const rows = approvalInputRows(request.input);
  const toolLabel = request.title || request.name;
  const reasons = request.reasons && request.reasons.length > 0 ? request.reasons : ["writes" as const];
  const urls = request.urls ?? [];
  const rememberable = canRememberApproval(request);
  const isList = request.resourceList === true;
  const isRead = request.resourceUri !== undefined || isList;
  const readFull = request.resourceUri !== undefined ? visibleUri(request.resourceUri) : "";
  // ツール名も同じ escape を通し、80 字で切って、文に埋めず別の行に出す
  const panelToolName = visibleUri(toolLabel).slice(0, 80);
  const offerWhileOpen = request.caller === "panel" && canApproveWhileOpen(request.reasons, request.panelOnly === true);
  const decline = () => onAnswer({ approved: false, remember: false });

  return (
    <Modal open onClose={decline} className="w-[min(32rem,calc(100vw-2rem))]">
      <ModalHeader onClose={decline}>{t(isList ? "toolApproval.titleList" : isRead ? "toolApproval.titleRead" : "toolApproval.title")}</ModalHeader>
      <ModalBody className="space-y-3">
        <p className="text-sm text-foreground">
          {isRead
            ? t(isList ? "toolApproval.leadList" : "toolApproval.leadRead", { server: request.server || "MCP" })
            : t(request.caller === "panel" ? "toolApproval.leadPanel" : "toolApproval.lead", {
                server: request.server || "MCP",
                tool: toolLabel,
              })}
        </p>
        <ul className="space-y-1 text-xs text-muted-foreground" data-testid="tool-approval-reasons">
          {isRead && <li>{t(isList ? "toolApproval.whyList" : "toolApproval.whyRead")}</li>}
          {reasons.includes("url") && <li className="text-amber-700 dark:text-amber-400">{t("toolApproval.whyUrl")}</li>}
          {reasons.includes("changed") && <li className="text-amber-700 dark:text-amber-400">{t("toolApproval.whyChanged")}</li>}
          {!isRead && reasons.includes("writes") && <li>{t("toolApproval.why")}</li>}
        </ul>
        {isRead && (
          <div data-testid="tool-approval-read-panel">
            <p className="mb-1 text-xs font-medium text-foreground">{t("toolApproval.panelTool")}</p>
            <p className="break-all font-mono text-xs text-foreground">{panelToolName}</p>
          </div>
        )}
        {request.resourceUri !== undefined && (
          <div data-testid="tool-approval-read-uri">
            <p className="mb-1 text-xs font-medium text-foreground">{t("toolApproval.readSource")}</p>
            {hasNonAscii(request.resourceUri) && (
              <p className="mb-1 text-xs text-amber-700 dark:text-amber-400">{t("toolApproval.readNonAscii")}</p>
            )}
            {/* 全文を折り返して出す。長いときは枠の中でスクロール（8 行ほど） */}
            <p className="max-h-[11rem] overflow-y-auto whitespace-pre-wrap break-all rounded-md border border-border bg-muted/40 p-2 font-mono text-xs text-foreground">
              {readFull}
            </p>
          </div>
        )}
        {reasons.includes("url") &&
          (urls.length > 0 ? (
            <div data-testid="tool-approval-urls">
              <p className="mb-1 text-xs font-medium text-foreground">{t("toolApproval.urls")}</p>
              <ul className="max-h-32 space-y-1 overflow-y-auto rounded-md border border-amber-500/60 bg-amber-50 p-2 dark:bg-amber-950/30">
                {urls.map((u) => (
                  <li key={u} className="break-all font-mono text-xs text-foreground">
                    {u}
                  </li>
                ))}
              </ul>
            </div>
          ) : (
            <p className="text-xs text-foreground">{t("toolApproval.urlsInInputs")}</p>
          ))}
        {rows.some((r) => r.truncated) && (
          <p className="text-xs text-amber-700 dark:text-amber-400">{t("toolApproval.shortened")}</p>
        )}
        {rows.length > 0 && (
          <div>
            <p className="mb-1 text-xs font-medium text-foreground">{t("toolApproval.inputs")}</p>
            <dl className="max-h-60 space-y-1.5 overflow-y-auto rounded-md border border-border bg-muted/40 p-2">
              {rows.map((r, i) => (
                <div key={`${r.key}-${i}`} className="text-xs">
                  {r.key && <dt className="font-medium text-muted-foreground">{r.key}</dt>}
                  <dd className="whitespace-pre-wrap break-words font-mono text-foreground">
                    {expanded.has(i) ? r.full : r.value}
                  </dd>
                  {r.truncated && (
                    <button
                      type="button"
                      className="mt-0.5 text-xs text-primary underline"
                      aria-expanded={expanded.has(i)}
                      onClick={() => toggleExpanded(i)}
                    >
                      {expanded.has(i) ? t("toolApproval.collapse") : t("toolApproval.showAll", { count: String(r.full.length) })}
                    </button>
                  )}
                </div>
              ))}
            </dl>
          </div>
        )}
        {offerWhileOpen && (
          <fieldset className="space-y-1 text-xs text-muted-foreground" data-testid="tool-approval-scope">
            <legend className="sr-only">{t("toolApproval.scopeLabel")}</legend>
            {(
              [
                ["once", t("toolApproval.scopeOnce")],
                ["open", t("toolApproval.scopeOpen", { tool: toolLabel })],
                ["always", t("toolApproval.remember", { server: request.server || "MCP" })],
              ] as const
            ).map(([value, label]) => (
              <label key={value} className="flex items-start gap-2">
                <input
                  type="radio"
                  name="tool-approval-scope"
                  className="mt-0.5"
                  checked={scope === value}
                  onChange={() => setScope(value)}
                />
                <span>
                  {label}
                  {value === "open" && <span className="mt-0.5 block text-[11px]">{t("toolApproval.scopeOpenHint")}</span>}
                </span>
              </label>
            ))}
          </fieldset>
        )}
        {rememberable && !offerWhileOpen && (
          <label className="flex items-start gap-2 text-xs text-muted-foreground">
            <input
              type="checkbox"
              className="mt-0.5"
              checked={remember}
              onChange={(e) => setRemember(e.target.checked)}
            />
            <span>{t("toolApproval.remember", { server: request.server || "MCP" })}</span>
          </label>
        )}
      </ModalBody>
      <ModalFooter>
        <Button variant="ghost" size="sm" onClick={decline}>
          {t(isRead ? "toolApproval.declineRead" : "toolApproval.decline")}
        </Button>
        <Button size="sm" onClick={() =>
            onAnswer(
              offerWhileOpen
                ? { approved: true, remember: scope === "always", whileOpen: scope === "open" }
                : { approved: true, remember: rememberable && remember },
            )
          }
        >
          {t(isRead ? "toolApproval.approveRead" : "toolApproval.approve")}
        </Button>
      </ModalFooter>
    </Modal>
  );
}

/** アプリに 1 つ置く。確認の頼みが来たら先頭の 1 件を出す */
export function ToolApprovalHost() {
  const pending = usePendingToolApproval();
  useEffect(() => registerToolApprovalHost(), []);
  if (!pending) return null;
  // key で頼みごとに作り直し、チェックの状態を持ち越さない
  return <ToolApprovalDialogView key={pending.id} request={pending.request} onAnswer={(a) => answerToolApproval(pending.id, a)} />;
}
