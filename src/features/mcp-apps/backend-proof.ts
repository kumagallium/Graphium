// デスクトップ版の隔離枠は、sidecar（127.0.0.1:3001）が配るページに HTML・入力・表を postMessage で渡す。
// 3001 を別のプログラムが握っていると相手のページに中身が渡るので、「起動ごとの合言葉の証明が通る相手か」を
// 確かめてから枠を描く（getVerifiedTauriApiToken が値を返すこと）。通らない間は枠を出さない。
// 前提: sidecar の居ない配り方（Web・セルフホスト・iPad の同じプロセスのバックエンド）は対象外で、常に ok。

import { useEffect, useState } from "react";
import { getVerifiedTauriApiToken } from "../../lib/api-auth-fetch";
import { getInProcessBackend } from "../../lib/in-process-backend";
import { isTauri } from "../../lib/platform";

export type BackendProof = "checking" | "ok" | "failed";

/** 通らなかったときに確かめ直すまでの間（回数ぶん）。一時的な時間切れで、表示できないまま残さないため */
export const BACKEND_PROOF_RETRY_DELAYS_MS = [1000, 3000];

/**
 * 枠 1 つぶんの確認。key が変わる（枠を作り直す）たびに確かめ直す。
 * 一度 ok になった枠は、そのまま出し続ける（中身はもう渡してあり、作り直さない）。
 * 通らなければ間を空けて数回確かめ直し、使い切ってから failed にする（それまでは checking）。
 * retryOn が変わったら、失敗していた確認をもう一度する（sidecar の状態の通知など）。
 */
export function useBackendProof(key: number, enabled = true, retryOn?: unknown): BackendProof {
  const required = isTauri() && !getInProcessBackend();
  const [got, setGot] = useState<{ key: number; ok: boolean } | null>(null);
  const passed = got?.key === key && got.ok;

  useEffect(() => {
    if (!required) return;
    // 枠を使わない間は控えを捨てる（次に出すときに確かめ直す）
    if (!enabled) {
      setGot(null);
      return;
    }
    if (passed) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const check = (tried: number) => {
      const settle = (ok: boolean) => {
        if (cancelled) return;
        const delay = BACKEND_PROOF_RETRY_DELAYS_MS[tried];
        if (!ok && delay !== undefined) timer = setTimeout(() => check(tried + 1), delay);
        else setGot({ key, ok });
      };
      getVerifiedTauriApiToken().then(
        (token) => settle(token !== null),
        () => settle(false),
      );
    };
    check(0);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [required, enabled, key, passed, retryOn]);

  if (!required) return "ok";
  if (!enabled || got?.key !== key) return "checking";
  return got.ok ? "ok" : "failed";
}
