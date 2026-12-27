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
