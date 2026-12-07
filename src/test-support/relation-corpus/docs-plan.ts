// 見本: 計画ノート・工程ノート・派生ノート

import {
  attribute,
  blockLink,
  docOf,
  entry,
  heading,
  material,
  mediaBlock,
  mention,
  output,
  refLink,
  para,
  rowCell,
  step,
  tableBlock,
  tool,
  txt,
  type CorpusDoc,
} from "./builders";

const PLAN_COLUMNS = { 工程: ["note-link"], 入力元: ["planned-input"] } as never;

/** 計画ノート「パンの計画」: 工程の表・行に紐づく工程ノート・予定の線・線の名前 */
function planBread(): CorpusDoc {
  const table = tableBlock("tbl-plan", [
    ["工程", "入力元", "温度"],
    [[txt("@仕込み", { textColor: "blue", tableRowIdentity: "row_knead" })], "", "25℃"],
    [rowCell("発酵", "row_proof"), "仕込み", "35℃"],
    [rowCell("焼成", "row_bake"), "発酵、仕込み", "230℃"],
    [rowCell("仕上げ", "row_finish"), "焼成", ""],
    [rowCell("試食", "row_taste"), "仕上げ", ""],
    [rowCell("廃棄", "row_trash"), "", ""],
    [rowCell("保管", "row_archive"), "", ""],
    // 同じ名前の行（2 つ目は duplicateName になる）
    [rowCell("仕込み", "row_dup"), "", ""],
  ]);
  const doc = docOf(
    "パンの計画",
    [
      heading("h-plan", 2, "工程の一覧"),
      table,
      para("p-plan-note", txt("全体の流れは "), mention("パンの計画（仕上げ）")),
    ],
    {
      kind: "plan",
      noteContexts: ["計画"],
      noteLinks: [
        { targetNoteId: "step-knead", sourceBlockId: "tbl-plan", type: "derived_from" },
        { targetNoteId: "step-proof", sourceBlockId: "tbl-plan", type: "derived_from" },
        { targetNoteId: "step-bake", sourceBlockId: "tbl-plan", type: "derived_from" },
        { targetNoteId: "plan-finish", sourceBlockId: "tbl-plan", type: "derived_from" },
        { targetNoteId: "trashed-note", sourceBlockId: "tbl-plan", type: "derived_from" },
        { targetNoteId: "archived-note", sourceBlockId: "tbl-plan", type: "derived_from" },
      ],
    },
    {
      tableMeta: {
        "tbl-plan": {
          caption: "工程表",
          columns: PLAN_COLUMNS,
          noteLinks: {
            "@仕込み": "step-knead",
            発酵: "step-proof",
            焼成: "step-bake",
            仕上げ: "plan-finish",
            廃棄: "trashed-note",
            保管: "archived-note",
          },
          edgeLabels: {
            発酵: { 仕込み: "生地" },
            焼成: { 発酵: "発酵済みの生地", 仕込み: "追加の粉" },
          },
        },
      },
    },
  );
  return entry("plan-bread", doc);
}

/** 入れ子の計画ノート（計画の行から計画ノートを指す） */
function planFinish(): CorpusDoc {
  const doc = docOf(
    "仕上げの計画",
    [
      tableBlock("tbl-finish", [
        ["工程", "入力元"],
        [rowCell("つや出し", "row_glaze"), ""],
        [rowCell("盛り付け", "row_serve"), "つや出し"],
      ]),
    ],
    {
      kind: "plan",
      partOfPlanNoteId: "plan-bread",
      noteLinks: [{ targetNoteId: "step-glaze", sourceBlockId: "tbl-finish", type: "derived_from" }],
    },
    {
      tableMeta: {
        "tbl-finish": {
          columns: PLAN_COLUMNS,
          noteLinks: { つや出し: "step-glaze" },
        },
      },
    },
  );
  return entry("plan-finish", doc);
}

/** 工程ノート 1: こねる。物の印・画像の印・同じノート内の used / generated */
function stepKnead(): CorpusDoc {
  const doc = docOf(
    "仕込み",
    [
      step("s-knead", "こねる", [
        para(
          "p-knead-1",
          material("強力粉", "ent_flour"),
          txt(" 300g と "),
          material("水", "ent_water"),
          txt(" を "),
          tool("ボウル", "ent_bowl"),
          txt(" で混ぜ、"),
          attribute("10分", "ent_time"),
          txt(" こねて "),
          output("生地", "ent_dough"),
          txt(" にする"),
        ),
        mediaBlock("img-dough", "image", { url: "media-server://file-img-1", name: "生地.png" }),
        para("p-knead-2", txt("仕込みの終わりに生地の様子を撮る")),
      ]),
    ],
    { kind: "note", partOfPlanNoteId: "plan-bread" },
    {
      provLinks: [
        blockLink("pl-used", "used", "s-knead", "p-knead-1"),
        blockLink("pl-gen", "generated", "s-knead", "img-dough"),
      ],
      mediaInlineLabels: { "img-dough": { label: "output", entityId: "ent_dough_photo" } },
    },
  );
  return entry("step-knead", doc);
}

/** 工程ノート 2: 発酵。同じノート内の informed_by と、別ノートを指す informed_by（targetEntityId あり） */
function stepProof(): CorpusDoc {
  const doc = docOf(
    "発酵",
    [
      step("s-proof", "一次発酵", [
        para("p-proof-1", material("生地", "ent_dough_in"), txt(" を "), tool("発酵器", "ent_proofer"), txt(" で 60 分寝かせる")),
      ]),
      step("s-proof2", "ガス抜き", [para("p-proof-2", txt("軽く押してガスを抜き、"), output("丸めた生地", "ent_round"))]),
    ],
    { kind: "note", partOfPlanNoteId: "plan-bread" },
    {
      provLinks: [
        blockLink("pl-inner", "informed_by", "s-proof2", "s-proof"),
        blockLink("pl-cross", "informed_by", "s-proof", "p-knead-1", {
          targetNoteId: "step-knead",
          targetEntityId: "ent_dough",
          targetEntityIndex: 0,
          targetEntityCount: 1,
          targetEntityStable: true,
          targetEntityLabel: "生地",
          targetNoteTitle: "仕込み",
          targetStepTitle: "こねる",
        }),
      ],
    },
  );
  return entry("step-proof", doc);
}

/** 工程ノート 3: 焼成。別ノートを指す informed_by（targetEntityId なし）・derived_from・reproduction_of */
function stepBake(): CorpusDoc {
  const doc = docOf(
    "焼成",
    [
      step("s-bake", "焼く", [
        para("p-bake-1", material("丸めた生地", "ent_round_in"), txt(" を "), tool("オーブン", "ent_oven"), txt(" で焼く")),
        para("p-bake-result", output("焼き上がり", "ent_loaf"), txt(" を取り出す")),
      ]),
    ],
    {
      kind: "note",
      partOfPlanNoteId: "plan-bread",
      // 派生ノートへの線（相手の derivedFromNoteId がこのノート）
      noteLinks: [{ targetNoteId: "derived-roll", sourceBlockId: "p-bake-result", type: "derived_from" }],
    },
    {
      provLinks: [
        blockLink("pl-cross-noent", "informed_by", "s-bake", "s-proof2", { targetNoteId: "step-proof" }),
        blockLink("pl-derived", "derived_from", "p-bake-result", "p-bake-1"),
        blockLink("pl-repro", "reproduction_of", "s-bake", "s-bake", { targetNoteId: "step-knead", targetEntityId: "ent_dough" }),
      ],
    },
  );
  return entry("step-bake", doc);
}

/** 入れ子の計画の工程ノート */
function stepGlaze(): CorpusDoc {
  const doc = docOf(
    "つや出し",
    [step("s-glaze", "塗る", [para("p-glaze-1", material("溶き卵", "ent_egg"), txt(" を表面に塗る"))])],
    { kind: "note", partOfPlanNoteId: "plan-finish" },
    { provLinks: [blockLink("pl-glaze", "informed_by", "s-glaze", "s-bake", { targetNoteId: "step-bake", targetEntityId: "ent_loaf" })] },
  );
  return entry("step-glaze", doc);
}

/** 派生で作ったノート（derivedFromNoteId・derivedFromBlockId。親の側に noteLinks） */
function derivedRoll(): CorpusDoc {
  const doc = docOf(
    "ロールパンの作り方",
    [para("p-roll-1", txt("焼き上がりを小さく丸めて、ロールパンにする"))],
    {
      kind: "note",
      derivedFromNoteId: "step-bake",
      derivedFromBlockId: "p-bake-result",
      // 派生元（親）でもある相手が noteLinks の先にもある
      noteLinks: [{ targetNoteId: "step-bake", sourceBlockId: "p-roll-1", type: "derived_from" }],
    },
    { derivedFromPageId: "page-1", derivedFromBlockId: "p-bake-result" },
  );
  return entry("derived-roll", doc);
}

/** ゴミ箱のノート・アーカイブのノート（線の行き先） */
function plainNote(id: string, title: string, over: Partial<CorpusDoc> = {}, links: { to: string }[] = []): CorpusDoc {
  const doc = docOf(
    title,
    [para(`p-${id}`, txt(`${title}のメモ`))],
    {
      kind: "note",
      noteLinks: links.map((l) => ({ targetNoteId: l.to, sourceBlockId: `p-${id}`, type: "derived_from" as const })),
    },
    { knowledgeLinks: links.map((l, i) => refLink(`${id}-kl-${i}`, `p-${id}`, l.to)) },
  );
  return entry(id, doc, over);
}

/** ゴミ箱・アーカイブの計画ノート（工程ノートを指す行を持つ。計画の逆引きから外れる） */
function flaggedPlan(id: string, title: string, over: Partial<CorpusDoc>): CorpusDoc {
  const doc = docOf(
    title,
    [tableBlock(`tbl-${id}`, [["工程", "入力元"], [rowCell("仕込みだけ", `row_${id}`), ""]])],
    { kind: "plan", noteLinks: [{ targetNoteId: "step-knead", sourceBlockId: `tbl-${id}`, type: "derived_from" }] },
    { tableMeta: { [`tbl-${id}`]: { columns: PLAN_COLUMNS, noteLinks: { 仕込みだけ: "step-knead" } } } },
  );
  return entry(id, doc, over);
}

export function planDocs(): CorpusDoc[] {
  return [
    planBread(),
    planFinish(),
    stepKnead(),
    stepProof(),
    stepBake(),
    stepGlaze(),
    derivedRoll(),
    // ゴミ箱・アーカイブのノートも、ふつうのノートへ線を持つ
    plainNote("trashed-note", "捨てたメモ", { trashed: true }, [{ to: "note-a" }]),
    plainNote("archived-note", "しまったメモ", { archived: true }, [{ to: "note-b" }]),
    flaggedPlan("plan-trashed", "捨てた計画", { trashed: true }),
    flaggedPlan("plan-archived", "しまった計画", { archived: true }),
  ];
}
