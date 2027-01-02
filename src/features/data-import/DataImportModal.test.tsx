// @vitest-environment jsdom
// データ取り込みダイアログのテスト。
//
// 対象の不変条件:
// - 文書の表の行数上限（DOC_TABLE_HARD_MAX_ROWS）は、挿入形式を選べる画面で「文書の表」を
//   選んだときだけ掛ける。チャートが素材から直接読む経路（showTargetChoice={false}）は
//   内部の target が "table" になるが、表を作らないので上限は無関係
// - 行数が SYNC_PARSE_MAX_ROWS を超えるファイルは標本だけ変換し、行数は全体を数える

import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import { render, screen, fireEvent, cleanup, waitFor } from "@testing-library/react";
import { syncLocale } from "../../i18n";
import { DataImportModal, type DataImportResult } from "./DataImportModal";
import { DOC_TABLE_HARD_MAX_ROWS } from "./target";
import { PREVIEW_SAMPLE_ROWS, SYNC_PARSE_MAX_ROWS } from "./large-file";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

afterEach(() => cleanup());

function csv(rows: number): string {
  return ["time,value", ...Array.from({ length: rows }, (_, i) => `${i},${i % 97}`)].join("\n");
}

describe("DataImportModal / 行数の上限", () => {
  it("showTargetChoice={false} なら 1,000 行を超えても確定できる", () => {
    const onConfirm = vi.fn();
    render(
      <DataImportModal
        fileName="spectrum.csv"
        text={csv(DOC_TABLE_HARD_MAX_ROWS + 500)}
        rowLimit={null}
        showTargetChoice={false}
        confirmLabel="確定する"
        onCancel={() => {}}
        onConfirm={onConfirm}
      />
    );
    const button = screen.getByRole("button", { name: "確定する" }) as HTMLButtonElement;
    expect(button.disabled).toBe(false);
    fireEvent.click(button);
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it("挿入形式を選べる画面で「文書の表」を選ぶと 1,000 行超は確定できない", () => {
    render(
      <DataImportModal
        fileName="log.csv"
        text={csv(DOC_TABLE_HARD_MAX_ROWS + 500)}
        initialTarget="table"
        rowLimit={null}
        confirmLabel="確定する"
        onCancel={() => {}}
        onConfirm={() => {}}
      />
    );
    const button = screen.getByRole("button", { name: "確定する" }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
  });
});

describe("DataImportModal / 大きなファイル", () => {
  it("SYNC_PARSE_MAX_ROWS を超えると標本だけ変換し、行数は全体で返す", () => {
    let result: DataImportResult | null = null;
    const total = SYNC_PARSE_MAX_ROWS + 1_000;
    render(
      <DataImportModal
        fileName="big.csv"
        text={csv(total)}
        initialTarget="dataTable"
        rowLimit={null}
        confirmLabel="確定する"
        onCancel={() => {}}
        onConfirm={(r) => {
          result = r;
        }}
      />
    );
    fireEvent.click(screen.getByRole("button", { name: "確定する" }));
    expect(result).not.toBeNull();
    const r = result as unknown as DataImportResult;
    expect(r.rowCount).toBe(total);
    expect(r.rowsComplete).toBe(false);
    expect(r.parsed.rows).toHaveLength(PREVIEW_SAMPLE_ROWS);
  });

  it("上限以下なら全行を変換し rowsComplete は true", () => {
    let result: DataImportResult | null = null;
    render(
      <DataImportModal
        fileName="small.csv"
        text={csv(300)}
        initialTarget="dataTable"
        rowLimit={null}
        confirmLabel="確定する"
        onCancel={() => {}}
        onConfirm={(r) => {
          result = r;
        }}
      />
    );
    fireEvent.click(screen.getByRole("button", { name: "確定する" }));
    const r = result as unknown as DataImportResult;
    expect(r.rowCount).toBe(300);
    expect(r.rowsComplete).toBe(true);
    expect(r.parsed.rows).toHaveLength(300);
  });
});

describe("DataImportModal / 絞り込む", () => {
  beforeEach(() => syncLocale("ja"));

  /** value 列は i % 97。1,500 行のうち value ≥ 50 の行は 1,000 行に届かない */
  const bigCsv = csv(1500);

  function renderModal(
    props: Partial<React.ComponentProps<typeof DataImportModal>> = {},
    text = csv(120)
  ) {
    const onConfirm = vi.fn();
    render(
      <DataImportModal
        fileName="oven-curves.csv"
        text={text}
        initialTarget="dataTable"
        rowLimit={null}
        confirmLabel="確定する"
        onCancel={() => {}}
        onConfirm={onConfirm}
        {...props}
      />
    );
    const confirm = () => screen.getByRole("button", { name: "確定する" }) as HTMLButtonElement;
    return { onConfirm, confirm };
  }

  it("段は畳んだ状態が既定で、絞らずに確定すると結果に extract が無い", () => {
    const { onConfirm, confirm } = renderModal();
    const toggle = screen.getByRole("button", { name: /絞り込み/ });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(confirm());
    const r = onConfirm.mock.calls[0][0] as DataImportResult;
    expect("extract" in r).toBe(false);
    expect(r.rowCount).toBe(120);
  });

  it("段を開いただけ（条件なし・全列）でも、結果に extract が無い", () => {
    const { onConfirm, confirm } = renderModal();
    fireEvent.click(screen.getByRole("button", { name: /絞り込み/ }));
    fireEvent.click(confirm());
    const r = onConfirm.mock.calls[0][0] as DataImportResult;
    expect("extract" in r).toBe(false);
  });

  it("条件を足すと extract が入り、行数が絞った後の数になる", () => {
    const { onConfirm, confirm } = renderModal();
    fireEvent.click(screen.getByRole("button", { name: /絞り込み/ }));
    fireEvent.click(screen.getByRole("button", { name: "条件を追加" }));
    fireEvent.change(screen.getByLabelText("条件"), { target: { value: "ge" } });
    fireEvent.change(screen.getByLabelText("値"), { target: { value: "90" } });
    fireEvent.click(confirm());
    const r = onConfirm.mock.calls[0][0] as DataImportResult;
    // 足した条件の列は先頭の time（0〜119）。90 以上は 30 行
    const expected = 30;
    expect(r.extract).toBeDefined();
    expect(r.extract!.result.rows).toHaveLength(expected);
    expect(r.extract!.sourceRows).toBe(120);
    expect(r.extract!.spec.columns).toEqual([]);
    expect(r.extract!.spec.conditions).toEqual([{ column: "time", op: "ge", value: "90" }]);
    // 絞り込む前の値はそのまま
    expect(r.rowCount).toBe(120);
  });

  it("「なし」で 0 列になり、確定できず理由が出る（全列扱いにしない）", () => {
    const { onConfirm, confirm } = renderModal();
    fireEvent.click(screen.getByRole("button", { name: /絞り込み/ }));
    fireEvent.click(screen.getByRole("button", { name: "なし" }));
    expect(confirm().disabled).toBe(true);
    expect(screen.getByText("列を 1 つ以上選んでください")).toBeTruthy();
    fireEvent.click(confirm());
    expect(onConfirm).not.toHaveBeenCalled();
    // 「すべて」で戻る
    fireEvent.click(screen.getByRole("button", { name: "すべて" }));
    expect(confirm().disabled).toBe(false);
  });

  it("結果が 0 行のときは確定できず理由が出る", () => {
    const { confirm } = renderModal({
      initialExtract: { columns: [], conditions: [{ column: "value", op: "ge", value: "1000" }] },
    });
    expect(confirm().disabled).toBe(true);
    expect(screen.getByText("条件に合う行がありません")).toBeTruthy();
  });

  it("1,000 行の上限は絞った後の行数で判定する", () => {
    // 絞る前は 1,500 行で文書の表にできない
    const before = renderModal({ initialTarget: "table" }, bigCsv);
    expect(before.confirm().disabled).toBe(true);
    cleanup();
    // value ≥ 50 に絞ると 1,000 行以下になり、確定できる
    const after = renderModal(
      {
        initialTarget: "table",
        initialExtract: { columns: [], conditions: [{ column: "value", op: "ge", value: "50" }] },
      },
      bigCsv
    );
    expect(after.confirm().disabled).toBe(false);
    fireEvent.click(after.confirm());
    const r = after.onConfirm.mock.calls[0][0] as DataImportResult;
    expect(r.extract!.result.rows.length).toBeLessThanOrEqual(DOC_TABLE_HARD_MAX_ROWS);
    expect(r.extract!.sourceRows).toBe(1500);
  });

  it("initialExtract で段が開き、条件と列が復元される", () => {
    const { onConfirm, confirm } = renderModal({
      initialExtract: {
        columns: ["time"],
        conditions: [{ column: "value", op: "lt", value: "10" }],
      },
    });
    expect(screen.getByRole("button", { name: /絞り込み/ }).getAttribute("aria-expanded")).toBe(
      "true"
    );
    expect((screen.getByLabelText("値") as HTMLInputElement).value).toBe("10");
    const checks = screen.getAllByRole("checkbox") as HTMLInputElement[];
    const time = checks.find((c) => c.parentElement?.textContent?.startsWith("time"))!;
    const value = checks.find((c) => c.parentElement?.textContent?.startsWith("value"))!;
    expect(time.checked).toBe(true);
    expect(value.checked).toBe(false);
    fireEvent.click(confirm());
    const r = onConfirm.mock.calls[0][0] as DataImportResult;
    expect(r.extract!.result.headers).toEqual(["time"]);
    expect(r.extract!.spec.columns).toEqual(["time"]);
  });

  it("畳んでも条件が残っていれば、条件の文と行数が出て絞り込みは効いたまま", () => {
    const { onConfirm, confirm } = renderModal({
      initialExtract: { columns: [], conditions: [{ column: "value", op: "lt", value: "10" }] },
    });
    fireEvent.click(screen.getByRole("button", { name: /絞り込み/ }));
    expect(screen.getByText(/120 行のうち \d+ 行: value < 10/)).toBeTruthy();
    fireEvent.click(confirm());
    expect((onConfirm.mock.calls[0][0] as DataImportResult).extract).toBeDefined();
  });

  it("大きなファイルは、段を開くまで全行を読まない。開いただけなら読み終わるまでも確定できる", async () => {
    const total = SYNC_PARSE_MAX_ROWS + 1_000;
    const { onConfirm, confirm } = renderModal({}, csv(total));
    // 閉じたままなら今までどおり標本だけ・確定できる
    expect(confirm().disabled).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: /絞り込み/ }));
    expect(screen.getByText("全体を読んでいます…")).toBeTruthy();
    // 列・条件が未指定なら、読んでいる間も確定を止めない（全体をそのまま取り込む形のまま）
    expect(confirm().disabled).toBe(false);
    await waitFor(() => expect(screen.queryByText("全体を読んでいます…")).toBeNull(), {
      timeout: 15_000,
    });
    expect(confirm().disabled).toBe(false);
    // 全行から絞る: value = i % 97 が 96 の行
    fireEvent.click(screen.getByRole("button", { name: "条件を追加" }));
    fireEvent.change(screen.getByLabelText("値"), { target: { value: "96" } });
    fireEvent.change(screen.getByLabelText("列"), { target: { value: "value" } });
    fireEvent.click(confirm());
    const r = onConfirm.mock.calls[0][0] as DataImportResult;
    const expected = Array.from({ length: total }, (_, i) => i % 97).filter((v) => v === 96).length;
    expect(r.extract!.result.rows).toHaveLength(expected);
    expect(r.extract!.sourceRows).toBe(total);
  }, 30_000);
});

describe("DataImportModal / 大きなファイルで条件が入っているとき", () => {
  beforeEach(() => syncLocale("ja"));

  it("条件つきで開くと、全体を読み終わるまで確定できない", async () => {
    const total = SYNC_PARSE_MAX_ROWS + 1_000;
    const onConfirm = vi.fn();
    render(
      <DataImportModal
        fileName="big.csv"
        text={csv(total)}
        initialTarget="dataTable"
        rowLimit={null}
        initialExtract={{ columns: [], conditions: [{ column: "value", op: "eq", value: "96" }] }}
        confirmLabel="確定する"
        onCancel={() => {}}
        onConfirm={onConfirm}
      />
    );
    const confirm = () => screen.getByRole("button", { name: "確定する" }) as HTMLButtonElement;
    expect(confirm().disabled).toBe(true);
    await waitFor(() => expect(confirm().disabled).toBe(false), { timeout: 15_000 });
  }, 30_000);
});

describe("DataImportModal / 見出しに無い列・空や重複の見出し", () => {
  beforeEach(() => syncLocale("ja"));

  function open(initialExtract: React.ComponentProps<typeof DataImportModal>["initialExtract"], text = csv(120)) {
    const onConfirm = vi.fn();
    render(
      <DataImportModal
        fileName="oven-curves.csv"
        text={text}
        initialTarget="dataTable"
        rowLimit={null}
        initialExtract={initialExtract}
        confirmLabel="確定する"
        onCancel={() => {}}
        onConfirm={onConfirm}
      />
    );
    return onConfirm;
  }
  const confirm = () => screen.getByRole("button", { name: "確定する" });

  it("見出しに無い列を指す条件は spec に入らず、注記が出る", () => {
    const onConfirm = open({
      columns: [],
      conditions: [
        { column: "value", op: "ge", value: "50" },
        { column: "ghost", op: "eq", value: "x" },
      ],
    });
    expect(screen.getByText("この列は今の読み方では見つかりません")).toBeTruthy();
    fireEvent.click(confirm());
    const r = onConfirm.mock.calls[0][0] as DataImportResult;
    expect(r.extract!.spec.conditions).toEqual([{ column: "value", op: "ge", value: "50" }]);
  });

  it("見出しに無い列だけを指す条件なら、絞り込みなしと同じ（extract が付かない）", () => {
    const onConfirm = open({ columns: [], conditions: [{ column: "ghost", op: "eq", value: "x" }] });
    fireEvent.click(confirm());
    expect("extract" in (onConfirm.mock.calls[0][0] as DataImportResult)).toBe(false);
  });

  it("見出しに無い列だけを選んでいたら、全列として扱う", () => {
    const onConfirm = open({ columns: ["ghost"], conditions: [] });
    fireEvent.click(confirm());
    expect("extract" in (onConfirm.mock.calls[0][0] as DataImportResult)).toBe(false);
  });

  it("空の見出し・重複した見出しがあっても、名前のある見出し全部を選んでいれば全列", () => {
    const text = ["time,value,,time", "1,2,3,4", "5,6,7,8"].join("\n");
    const onConfirm = open({ columns: ["time", "value"], conditions: [] }, text);
    fireEvent.click(confirm());
    expect("extract" in (onConfirm.mock.calls[0][0] as DataImportResult)).toBe(false);
  });

  it("一部の列だけを選んでいれば extract が付き、columns はその列", () => {
    const onConfirm = open({ columns: ["time"], conditions: [] });
    fireEvent.click(confirm());
    const r = onConfirm.mock.calls[0][0] as DataImportResult;
    expect(r.extract!.spec.columns).toEqual(["time"]);
    expect(r.extract!.sourceColumns).toBe(2);
  });
});

describe("DataImportModal / showExtract", () => {
  beforeEach(() => syncLocale("ja"));

  it("showExtract={false} なら「絞り込む」の段が出ず、initialExtract も効かない", () => {
    const onConfirm = vi.fn();
    render(
      <DataImportModal
        fileName="spectrum.csv"
        text={csv(120)}
        rowLimit={null}
        showExtract={false}
        initialExtract={{ columns: [], conditions: [{ column: "value", op: "lt", value: "10" }] }}
        confirmLabel="確定する"
        onCancel={() => {}}
        onConfirm={onConfirm}
      />
    );
    expect(screen.queryByRole("button", { name: /絞り込み/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "確定する" }));
    const r = onConfirm.mock.calls[0][0] as DataImportResult;
    expect("extract" in r).toBe(false);
    expect(r.rowCount).toBe(120);
  });
});

describe("DataImportModal / 全列の正規化", () => {
  beforeEach(() => syncLocale("ja"));

  function open(conditions: { column: string; op: "ge"; value: string }[]) {
    const onConfirm = vi.fn();
    render(
      <DataImportModal
        fileName="oven-curves.csv"
        text={csv(120)}
        initialTarget="dataTable"
        rowLimit={null}
        initialExtract={{ columns: ["time", "value"], conditions }}
        confirmLabel="確定する"
        onCancel={() => {}}
        onConfirm={onConfirm}
      />
    );
    return onConfirm;
  }

  it("全列の配列＋条件ありのまま確定すると extract があり、spec.columns は全列扱い（空）", () => {
    const onConfirm = open([{ column: "value", op: "ge", value: "50" }]);
    fireEvent.click(screen.getByRole("button", { name: "確定する" }));
    const r = onConfirm.mock.calls[0][0] as DataImportResult;
    expect(r.extract).toBeDefined();
    expect(r.extract!.spec.columns).toEqual([]);
  });

  it("全列の配列で開き、条件を消して確定すると extract が付かない", () => {
    const onConfirm = open([{ column: "value", op: "ge", value: "50" }]);
    fireEvent.click(screen.getByRole("button", { name: "この条件を削除" }));
    fireEvent.click(screen.getByRole("button", { name: "確定する" }));
    const r = onConfirm.mock.calls[0][0] as DataImportResult;
    expect("extract" in r).toBe(false);
  });
});

describe("DataImportModal / 読んだファイルの表示", () => {
  it("readFromNote があれば確定の前に見える。なければ出さない", () => {
    const { rerender } = render(
      <DataImportModal fileName="a.csv" text={csv(3)} readFromNote="File read: Lab NAS / runs/a.csv" onCancel={() => {}} onConfirm={() => {}} />
    );
    expect(screen.getByTestId("data-import-read-from").textContent).toBe("File read: Lab NAS / runs/a.csv");
    rerender(<DataImportModal fileName="a.csv" text={csv(3)} onCancel={() => {}} onConfirm={() => {}} />);
    expect(screen.queryByTestId("data-import-read-from")).toBeNull();
  });
});

describe("DataImportModal / リンクしたファイルの取り込み直し", () => {
  const base = { headerRow: 1, delimiter: "comma" as const, collapseConsecutive: false };
  const open = (props: Partial<Parameters<typeof DataImportModal>[0]>) => {
    const results: DataImportResult[] = [];
    render(
      <DataImportModal
        fileName="log.csv"
        text={csv(10)}
        showTargetChoice={false}
        createsDocTable
        sourceMayGrow
        confirmLabel="確定する"
        onCancel={() => {}}
        onConfirm={(r) => results.push(r)}
        {...props}
      />
    );
    return {
      confirm: () => fireEvent.click(screen.getByRole("button", { name: "確定する" })),
      results,
    };
  };

  it("終了行がデータの末尾なら「末尾まで」を残し、次はいまの末尾まで伸ばす", () => {
    const first = open({ text: `${csv(5)}\n\n` });
    first.confirm();
    expect(first.results[0].options).toMatchObject({ endRow: 6, toEnd: true });
    cleanup();
    const again = open({ initialOptions: first.results[0].options });
    again.confirm();
    expect(again.results[0].options).toMatchObject({ endRow: 11, toEnd: true });
    expect(again.results[0].rowCount).toBe(10);
    expect(screen.queryByTestId("data-import-rows-after")).toBeNull();
  });

  it("終了行を手前にしたものは守り、後ろの行数を知らせて 1 回で伸ばせる", () => {
    const d = open({ initialOptions: { ...base, endRow: 6 } });
    d.confirm();
    expect(d.results[0].options.endRow).toBe(6);
    expect(d.results[0].options.toEnd).toBeUndefined();
    const notice = screen.getByTestId("data-import-rows-after");
    expect(notice.textContent).toContain("5");
    fireEvent.click(notice.querySelector("button")!);
    expect(screen.queryByTestId("data-import-rows-after")).toBeNull();
    d.confirm();
    expect(d.results[1].options).toMatchObject({ endRow: 11, toEnd: true });
  });

  it("後ろが空行だけなら知らせない", () => {
    open({ text: `${csv(5)}\n\n\n`, initialOptions: { ...base, endRow: 6 } });
    expect(screen.queryByTestId("data-import-rows-after")).toBeNull();
  });

  it("素材が増えない取り込みには印を足さない", () => {
    const d = open({ sourceMayGrow: false });
    d.confirm();
    expect("toEnd" in d.results[0].options).toBe(false);
  });
});

describe("DataImportModal / 本文の表を作るなら上限を掛ける", () => {
  it.each([DOC_TABLE_HARD_MAX_ROWS + 1, SYNC_PARSE_MAX_ROWS + 1])(
    "挿入形式を選べなくても %i 行は確定できず、理由が出る",
    (rows) => {
      render(
        <DataImportModal
          fileName="log.csv"
          text={csv(rows)}
          rowLimit={null}
          showTargetChoice={false}
          createsDocTable
          confirmLabel="確定する"
          onCancel={() => {}}
          onConfirm={() => {}}
        />
      );
      expect((screen.getByRole("button", { name: "確定する" }) as HTMLButtonElement).disabled).toBe(true);
      expect(screen.getByTestId("data-import-too-large")).toBeTruthy();
    }
  );

  it("ちょうど上限なら確定できる", () => {
    render(
      <DataImportModal
        fileName="log.csv"
        text={csv(DOC_TABLE_HARD_MAX_ROWS)}
        showTargetChoice={false}
        createsDocTable
        confirmLabel="確定する"
        onCancel={() => {}}
        onConfirm={() => {}}
      />
    );
    expect((screen.getByRole("button", { name: "確定する" }) as HTMLButtonElement).disabled).toBe(false);
  });
});
