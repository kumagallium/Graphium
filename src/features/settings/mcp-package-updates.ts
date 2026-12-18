// 設定の MCP サーバーの一覧で、版を固定して起動するもの（uvx 名前==版 / npx -y 名前@版）に新しい版があるかを確かめる。
//
// 聞くのは設定を開いたときだけ。配布元（pypi.org / registry.npmjs.org）への問い合わせは sidecar が中継する
// （GET /api/mcp/package-latest）。同じパッケージは 1 時間覚えて聞き直さない。結果は知らせるだけで、
// 設定は書き換えない（更新は利用者が押す）。

import { useEffect, useState } from "react";
import { apiBase } from "../../lib/platform";
import { isNewerRelease, isValidPackageVersion, parsePinnedPackage, type PinnedPackage } from "../../lib/mcp-package-pin";
import type { McpServerEntry } from "./store";

export type McpPackageUpdate = { pin: PinnedPackage; latest: string };

// パッケージの取り先を変える環境変数（社内の index・別の registry）。これがあると、公開の配布元の版と
// 実際に取ってくるものが別物になりうる（同じ名前の公開パッケージを勧めてしまう）ので、聞かない
const INDEX_ENV = /^(uv_(default_)?index(_url)?|uv_extra_index_url|uv_index_.+|pip_(extra_)?index_url|npm_config_registry|npm_config_.+:registry)$/i;

function usesOtherIndex(env: Record<string, string> | undefined): boolean {
  return Object.keys(env ?? {}).some((k) => INDEX_ENV.test(k));
}

const CACHE_MS = 60 * 60 * 1000;
const cache = new Map<string, { version: string | null; at: number }>();

/** テスト用: 覚えた版を忘れる */
export function clearPackageVersionCache(): void {
  cache.clear();
}

async function latestVersion(pin: PinnedPackage, fetchImpl: typeof fetch): Promise<string | null> {
  const key = `${pin.registry}:${pin.name.toLowerCase()}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.version;
  const q = new URLSearchParams({ registry: pin.registry, name: pin.name });
  const res = await fetchImpl(`${apiBase()}/mcp/package-latest?${q.toString()}`);
  if (!res.ok) return null; // 失敗は覚えない（次に開いたときにまた聞く）
  const data = (await res.json()) as { version?: unknown } | null;
  const version = typeof data?.version === "string" && isValidPackageVersion(data.version) ? data.version : null;
  cache.set(key, { version, at: Date.now() });
  return version;
}

/** 一覧のうち、版を固定した stdio のサーバーに新しい版があれば、id ごとに返す */
export function useMcpPackageUpdates(
  servers: readonly McpServerEntry[],
  enabled: boolean,
  fetchImpl: typeof fetch = (...a) => fetch(...a),
): Record<string, McpPackageUpdate> {
  const [updates, setUpdates] = useState<Record<string, McpPackageUpdate>>({});
  // 何を聞くかは、版を固定したサーバーの id と名前と版で決まる（トグルなどほかの変更では聞き直さない）
  const pins = servers.flatMap((s) => {
    if (s.type !== "stdio" || usesOtherIndex(s.env)) return [];
    const pin = parsePinnedPackage(s.command, s.args);
    return pin ? [{ id: s.id, pin }] : [];
  });
  const key = JSON.stringify(pins);

  useEffect(() => {
    if (!enabled || pins.length === 0) {
      setUpdates({});
      return;
    }
    let cancelled = false;
    void Promise.all(
      pins.map(async ({ id, pin }) => {
        try {
          const latest = await latestVersion(pin, fetchImpl);
          return latest && isNewerRelease(pin.version, latest) ? ([id, { pin, latest }] as const) : null;
        } catch {
          return null;
        }
      }),
    ).then((found) => {
      if (cancelled) return;
      setUpdates(Object.fromEntries(found.filter((x): x is NonNullable<typeof x> => x !== null)));
    });
    return () => {
      cancelled = true;
    };
    // pins は key で見分ける
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, key]);

  return updates;
}
