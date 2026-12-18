// 隔離した枠に読み込む URL を決める共通の入口（カスタムブロック・MCP アプリ・HTML のプレビュー・Python）。
//
// ふつうは決まった URL（sandboxSrc）がすぐ返る。切符で受け取る端末（lib/isolated-frame-tickets.ts）では、
// 枠を作るたびに新しい URL と証明をもらう。URL は 1 回限りなので、枠を作り直すときは frameKey を変えること。

import { useEffect, useState } from "react";
import { getFrameTicketIssuer, type FrameTicket, type FrameTicketIssuer } from "../../lib/isolated-frame-tickets";
import { sandboxSrc } from "./sandbox";

export type FrameCsp = { connectDomains?: string[]; resourceDomains?: string[] };

export type IsolatedFrameSrc =
  | { status: "pending" }
  | { status: "ready"; src: string }
  /** lost: 口の番号を別のアプリに取られた。アプリを開き直すまで使えない */
  | { status: "failed"; lost: boolean };

/** URL → 証明。必ず組で持ち替えるよう、枠の src から引く */
const proofs = new Map<string, string>();
const MAX_PROOFS = 200;

function rememberProof(url: string, proof: string): void {
  proofs.set(url, proof);
  // 古いものから捨てる。捨てた枠の ready は信用しない側に倒れる
  for (const key of proofs.keys()) {
    if (proofs.size <= MAX_PROOFS) break;
    proofs.delete(key);
  }
}

/** 切符で出した枠か。この枠には、証明が合うまで何も渡さず、橋もつながない */
export function needsFrameProof(): boolean {
  return getFrameTicketIssuer() !== null;
}

/** ready が、頼んだ隔離ページから来たものか。切符を使わない端末では常に true */
export function frameReadyIsTrusted(iframe: HTMLIFrameElement, data: unknown): boolean {
  if (!needsFrameProof()) return true;
  const expected = proofs.get(iframe.getAttribute("src") ?? "");
  return expected !== undefined && (data as { proof?: unknown } | null)?.proof === expected;
}

export function useIsolatedFrameSrc(csp: FrameCsp | undefined, frameKey: number, enabled = true): IsolatedFrameSrc {
  const connect = csp?.connectDomains ?? [];
  const resource = csp?.resourceDomains ?? [];
  return useFrameSrc(
    JSON.stringify([frameKey, connect, resource]),
    enabled,
    (issuer) => issuer.issue({ connect, resource }),
    () => sandboxSrc(csp),
  );
}

/** id が変わるたびに issue で切符を取り直す。切符を使わない端末では fixedSrc */
export function useFrameSrc(
  id: string,
  enabled: boolean,
  issue: (issuer: FrameTicketIssuer) => Promise<FrameTicket>,
  fixedSrc: () => string,
): IsolatedFrameSrc {
  const issuer = getFrameTicketIssuer();
  const [got, setGot] = useState<{ id: string; src: IsolatedFrameSrc } | null>(null);

  useEffect(() => {
    if (!issuer || !enabled) return;
    let cancelled = false;
    issue(issuer).then(
      ({ url, proof }) => {
        if (cancelled) return;
        rememberProof(url, proof);
        setGot({ id, src: { status: "ready", src: url } });
      },
      (e: unknown) => {
        console.warn("[isolated-frame] 隔離ページの切符を取れませんでした", e);
        if (!cancelled) setGot({ id, src: { status: "failed", lost: String(e) === "port-lost" } });
      },
    );
    return () => {
      cancelled = true;
      // 切符は 1 回限り。枠を外してまた出すときに、使い終わった URL を出さない
      setGot(null);
    };
    // issue に渡す中身は id に入っている
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [issuer, enabled, id]);

  if (!issuer) return { status: "ready", src: fixedSrc() };
  return enabled && got?.id === id ? got.src : { status: "pending" };
}
