// 見本（Storybook）とテストで使う、パンを焼いた記録のノート

const text = (value: string) => ({ type: "text", text: value, styles: {} });
const table = (id: string, rows: string[][]) => ({
  id,
  type: "table",
  props: {},
  content: { type: "tableContent", rows: rows.map((cells) => ({ cells: cells.map((c) => [text(c)]) })) },
  children: [],
});

export function sampleDoc(id: string, temperature: string, height: string | null): any {
  return {
    version: 6,
    title: id,
    pages: [
      {
        id: "main",
        title: id,
        blocks: [
          {
            id: `${id}-bake`,
            type: "step",
            props: {},
            content: [text("Bake")],
            children: [
              table(`${id}-used`, [["Material", "Amount"], ["Dough", "900 g"]]),
              table(`${id}-cond`, [["Temperature", "Time"], [temperature, "40 min"]]),
              table(`${id}-made`, [["Output", "Height"], ["Loaf", height ?? ""]]),
            ],
          },
        ],
        labels: { [`${id}-used`]: "material", [`${id}-cond`]: "attribute", [`${id}-made`]: "output" },
        provLinks: [],
        knowledgeLinks: [],
      },
    ],
  };
}

/** 架空の焼結の記録。温度の欄は空にでき、remark は印の無い段落になる */
export function sinterDoc(id: string, temperature: string, remark?: string): any {
  return {
    version: 6,
    title: id,
    pages: [
      {
        id: "main",
        title: id,
        blocks: [
          {
            id: `${id}-sinter`,
            type: "step",
            props: {},
            content: [text("焼結")],
            children: [
              table(`${id}-cond`, [["焼結温度", "保持時間"], [temperature, "5 min"]]),
              ...(remark ? [{ id: `${id}-remark`, type: "paragraph", props: {}, content: [text(remark)], children: [] }] : []),
            ],
          },
        ],
        labels: { [`${id}-cond`]: "attribute" },
        provLinks: [],
        knowledgeLinks: [],
      },
    ],
  };
}

/** ステップも値も無い、文章だけの架空のパンの試作 */
export function plainDoc(id: string, ...paragraphs: string[]): any {
  return {
    version: 6,
    title: id,
    pages: [
      {
        id: "main",
        title: id,
        blocks: paragraphs.map((p, i) => ({ id: `${id}-p${i}`, type: "paragraph", props: {}, content: [text(p)], children: [] })),
        labels: {},
        provLinks: [],
        knowledgeLinks: [],
      },
    ],
  };
}
