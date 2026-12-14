// mcpApp ブロックが「どの接続で描くか」を決める部分（名前 → 手掛かり → 利用者が選ぶ）
//
// 決まりは server-identity.ts の resolvePanelServer。ここはその材料（今の有効な接続と手掛かり）を集める hook と、
// 自動で決まらないときに出す「どの接続で開くか」の選び欄。
// 選び欄が出るのは、保存した名前のまま試して画面を読めなかったあと。選ぶまで、ほかの接続へは向かない。
// 名前は他人のノート・設定から来る文字なので、見えない文字・向きを変える文字を除き、短く切ってから出す。

import { useEffect, useMemo, useState } from "react";
import { t, useLocaleSubscription } from "../../i18n";
import { sanitizeText } from "../../features/mcp-apps/panel-message";
import { getEnabledMcpServers, SETTINGS_SAVED_EVENT, type McpServerEntry } from "../../features/settings/store";
import {
  resolvePanelServer,
  serverHintOf,
  skipsApproval,
  type PanelServerResolution,
  type ServerCandidate,
} from "../../features/mcp-apps/server-identity";

export type PanelServerState = PanelServerResolution | { kind: "pending" };

/** 画面に出す接続の名前（見えない文字を除き 80 文字まで） */
export function displayServerName(name: string): string {
  return sanitizeText(name, 80) || "?";
}

/** 設定の保存を拾って、今の有効な接続を読み直す */
function useEnabledServers(): McpServerEntry[] {
  const [version, setVersion] = useState(0);
  useEffect(() => {
    if (typeof window === "undefined") return;
    const onSaved = () => setVersion((v) => v + 1);
    window.addEventListener(SETTINGS_SAVED_EVENT, onSaved);
    return () => window.removeEventListener(SETTINGS_SAVED_EVENT, onSaved);
  }, []);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => getEnabledMcpServers(), [version]);
}

/**
 * 保存した接続の名前と手掛かりから、描く接続を決める。
 * 名前が一致すれば手掛かりの計算はしない（今までと同じ速さ）。active が false のときは何もしない
 */
export function usePanelServer(
  savedName: string,
  savedHint: unknown,
  active: boolean,
  /** 手掛かりの一意な一致で自動に選んでよいか（他人のノートでは false にして、利用者に選ばせる） */
  allowHint: boolean,
): { state: PanelServerState; servers: McpServerEntry[] } {
  const servers = useEnabledServers();
  const nameHit = servers.some((s) => s.name === savedName);
  // 計算した手掛かりは、計算元の接続の一覧と組で持つ（設定が変わった直後に古い候補を使わない）
  const [computed, setComputed] = useState<{ from: McpServerEntry[]; candidates: ServerCandidate[] } | null>(null);
  const needHints = active && !nameHit;
  useEffect(() => {
    if (!needHints) return;
    let cancelled = false;
    void Promise.all(servers.map(async (s) => ({ name: s.name, hint: await serverHintOf(s), noAuto: skipsApproval(s) }))).then((candidates) => {
      if (!cancelled) setComputed({ from: servers, candidates });
    });
    return () => {
      cancelled = true;
    };
  }, [needHints, servers]);
  if (nameHit) return { state: { kind: "name", name: savedName }, servers };
  if (servers.length === 0) return { state: { kind: "none" }, servers };
  if (!computed || computed.from !== servers) return { state: { kind: "pending" }, servers };
  return { state: resolvePanelServer({ name: savedName, hint: savedHint }, computed.candidates, allowHint), servers };
}

/**
 * 保存したときの接続が見つからないときの選び欄。
 * 名前・候補は他人のノートや設定から来る文字なので、文字として描くだけ
 */
export function McpAppServerChooser({
  saved,
  candidates,
  matched,
  persist,
  onChoose,
}: {
  /** ブロックに残っている接続の名前 */
  saved: string;
  candidates: string[];
  /** 手掛かりが一致した候補（2 つ以上のとき。0 なら手掛かりでは見分けられなかった） */
  matched: string[];
  /** 選んだ接続をブロックに書き戻す（自分のノート）。false はこの表示の間だけ */
  persist: boolean;
  onChoose: (name: string) => void;
}) {
  useLocaleSubscription();
  const [picked, setPicked] = useState<string>(matched[0] ?? "");
  const shownSaved = displayServerName(saved);
  const lead =
    matched.length > 0 ? t("mcpApp.server.chooseSeveral", { server: shownSaved }) : t("mcpApp.server.chooseMissing", { server: shownSaved });
  return (
    <div className="mt-1 text-xs" role="group" aria-label={t("mcpApp.server.chooseLabel")} data-test="mcpAppServerChooser">
      <div className="text-muted-foreground">{lead}</div>
      <div className="mt-1 flex flex-col gap-0.5">
        {candidates.map((name) => (
          <label key={name} className="flex cursor-pointer items-center gap-1.5 text-foreground">
            <input
              type="radio"
              name={`mcp-app-server-${saved}`}
              value={name}
              aria-label={name}
              checked={picked === name}
              onChange={() => setPicked(name)}
            />
            <span className="truncate">{displayServerName(name)}</span>
            {matched.includes(name) && (
              <span className="shrink-0 rounded-full border border-border px-1.5 text-[11px] leading-[18px] text-muted-foreground">
                {t("mcpApp.server.sameTarget")}
              </span>
            )}
          </label>
        ))}
      </div>
      <div className="mt-1.5 flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={!picked}
          onClick={() => picked && onChoose(picked)}
          className="rounded border border-border px-2 py-0.5 text-xs text-foreground hover:bg-muted disabled:opacity-60"
          data-test="mcpAppServerChoose"
        >
          {t("mcpApp.server.open")}
        </button>
        <span className="text-muted-foreground">{persist ? t("mcpApp.server.persistNote") : t("mcpApp.server.sessionNote")}</span>
      </div>
    </div>
  );
}

/** 保存したときと違う接続で描いているときの 1 行（自動で手掛かりから決めた・この表示の間だけ選んだ） */
export function McpAppServerOpenedAs({
  saved,
  current,
  how,
  onRechoose,
}: {
  saved: string;
  current: string;
  how: "hint" | "chosen";
  onRechoose?: () => void;
}) {
  useLocaleSubscription();
  return (
    <div className="mb-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground" data-test="mcpAppServerOpenedAs">
      <span>
        {t(how === "hint" ? "mcpApp.server.openedByHint" : "mcpApp.server.openedByChoice", {
          saved: displayServerName(saved),
          current: displayServerName(current),
        })}
      </span>
      {onRechoose && (
        <button type="button" onClick={onRechoose} className="underline hover:text-foreground">
          {t("mcpApp.server.rechoose")}
        </button>
      )}
    </div>
  );
}
