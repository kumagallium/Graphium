// 見本（Storybook）とテストで使う、分かれた道と合わさる道のあるノート

const text = (value: string) => ({ type: "text", text: value, styles: {} });

export function sampleStep(id: string, title: string, conditions: Record<string, string> = {}, imageUrl?: string): any {
  const names = Object.keys(conditions);
  return {
    id,
    type: "step",
    props: {},
    content: [text(title)],
    children: [
      ...(names.length
        ? [{
            id: `${id}-cond`,
            type: "table",
            props: {},
            content: { type: "tableContent", rows: [names, Object.values(conditions)].map((cells) => ({ cells: cells.map((c) => [text(c)]) })) },
            children: [],
          }]
        : []),
      ...(imageUrl ? [{ id: `${id}-img`, type: "image", props: { url: imageUrl, name: "image" }, children: [] }] : []),
    ],
  };
}

/** links は [ステップ, その前のステップ] */
export function samplePage(steps: any[], links: [string, string][]): any {
  return {
    id: "main",
    title: "",
    blocks: steps,
    labels: Object.fromEntries(steps.map((s) => [`${s.id}-cond`, "attribute"])),
    provLinks: links.map(([source, target]) => ({
      id: `${source}-${target}`,
      sourceBlockId: source,
      targetBlockId: target,
      type: "informed_by",
      layer: "prov",
      createdBy: "human",
    })),
    knowledgeLinks: [],
  };
}

/** 生地（混ぜる → 発酵させる）とバター（溶かす）が「塗って焼く」で合わさり、断面を撮った */
export const mergedPage = (imageUrl: string) =>
  samplePage(
    [
      sampleStep("mix", "Mix", { Time: "10 min" }),
      sampleStep("ferment", "Ferment", { Temperature: "27 ℃", Time: "90 min" }),
      sampleStep("melt", "Melt butter", { Temperature: "60 ℃" }),
      sampleStep("bake", "Brush and bake", { Temperature: "230 ℃", Time: "40 min" }),
      sampleStep("weigh", "Weigh", { Scale: "0.1 g" }),
      sampleStep("cut", "Cut and photograph", { Rest: "60 min" }, imageUrl),
    ],
    [["ferment", "mix"], ["bake", "ferment"], ["bake", "melt"], ["weigh", "bake"], ["cut", "bake"]],
  );
