// チャートの参照先（表・計算ブロックの blockId）を、ブロック id の振り直しに追従させる
//
// 規則と経路は計算ブロックの書き戻し先（calc/remap-targets.ts）と同じ: 一緒に運ばれた参照先だけを
// 新しい id に貼り替え、チャートだけを運んだときは元の参照先を指したままにする。
// 設定は JSON のまま書き換える（知らない項目を落とさない）

const isRec = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

const parseConfig = (raw: unknown): Record<string, unknown> | null => {
  if (typeof raw !== "string" || raw === "") return null;
  try {
    const config: unknown = JSON.parse(raw);
    return isRec(config) ? config : null;
  } catch {
    return null;
  }
};

const seriesOf = (config: Record<string, unknown> | null): unknown[] => (Array.isArray(config?.series) ? config.series : []);

/** チャートが指している参照先の id（旧形式は props.sourceBlockId） */
export function chartSourceIds(props: any): string[] {
  return [props?.sourceBlockId, ...seriesOf(parseConfig(props?.config)).map((s) => (isRec(s) ? s.sourceBlockId : undefined))].filter(
    (id): id is string => typeof id === "string" && id !== "",
  );
}

/** 貼り替える props だけを返す。変化が無ければ null */
export function remapChartSources(props: any, idMap: ReadonlyMap<string, string>): { config?: string; sourceBlockId?: string } | null {
  if (!chartSourceIds(props).some((id) => idMap.has(id))) return null;
  const out: { config?: string; sourceBlockId?: string } = {};
  const legacy = idMap.get(props.sourceBlockId);
  if (legacy) out.sourceBlockId = legacy;
  const config = parseConfig(props.config);
  if (seriesOf(config).some((s) => isRec(s) && idMap.has(s.sourceBlockId as string))) {
    const series = seriesOf(config).map((s) => {
      const next = isRec(s) ? idMap.get(s.sourceBlockId as string) : undefined;
      return next ? { ...(s as object), sourceBlockId: next } : s;
    });
    out.config = JSON.stringify({ ...config, series });
  }
  return out;
}
