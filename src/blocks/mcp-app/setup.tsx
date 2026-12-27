// mcpApp ブロックの「設定の状態」: サーバーと道具を選び、入力を決めて「描く」を押す
//
// AI を使わずに、利用者が値を見て押す操作なので、呼ぶ前の確認ダイアログは重ねない。
// 代わりに「この値を {server} に渡します」と、外へ出る値を欄の下に見せる。
// 呼び出し・一覧・表の取り出しは deps で受ける（ストーリーとテストで差し替えられるように）。

import { useImeEnterGuard } from "../../hooks/use-ime-enter-guard";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { isMacLike } from "../../lib/shortcut-label";
import type { ChatAppPanel } from "../../lib/document-types";
import type { McpAppFillResult, McpAppToolDef } from "../../features/ai-assistant/api";

/**
 * 道具の一覧の失敗の理由が stdio の作業フォルダ（cwd）なら、その文を返す（それ以外は null）。
 * 「ツールを読み込めませんでした」だけでは、README の見本のパスのまま貼ったことに気づけないため。
 * 理由は API の誤り（McpAppApiError）の detail に入っている
 */
export function mcpAppCwdProblem(err: unknown): string | null {
  const detail = (err as { detail?: unknown } | null)?.detail;
  if (typeof detail !== "string" || !detail) return null;
  return /working folder \(cwd\)/.test(detail) ? detail : null;
}

/**
 * 道具の一覧の失敗の理由（サーバーの言葉。API の誤りの detail）。無ければ null。
 * 起動の失敗（`No module named …` など）は、サーバーが最後に出した言葉が入っている
 */
export function mcpAppLoadDetail(err: unknown): string | null {
  const detail = (err as { detail?: unknown } | null)?.detail;
  return typeof detail === "string" && detail.trim() ? detail.trim() : null;
}
import { t, useLocaleSubscription } from "../../i18n";
import { localizeAiError } from "../../lib/ai-error";
import { FILL_REQUEST_MAX_CHARS, checkFilledArgs, type McpAppAiFill } from "../../lib/mcp-app-fill";
import { argsTooLarge, buildArguments, getValue, initialValues, schemaToFields, type FieldError, type FormField, type FormValues } from "./input-form";
import { panelFromRun } from "./panel-props";
import { columnToLines, type NoteTable } from "./table-columns";
import { linesToText, makeInputSource, type InputSource } from "./input-sources";
import type { McpServerReport } from "../../lib/mcp-server-report";
import { ownGet, ownSet } from "../../lib/own-table";

export type McpAppSetupDeps = {
  /** 選べるサーバー名（登録済みで有効なもの） */
  servers: string[];
  loadTools: (server: string) => Promise<McpAppToolDef[]>;
  callTool: (server: string, name: string, args: Record<string, unknown>) => Promise<Record<string, unknown>>;
  /**
   * 道具を呼び、相手が接続のときに名乗った名前と版も受け取る（あれば callTool の代わりに使う）。
   * 版はブロックに残し、あとでどの版で描いたかを読めるようにする
   */
  callToolWithServer?: (
    server: string,
    name: string,
    args: Record<string, unknown>,
  ) => Promise<{ result: Record<string, unknown>; serverReport: McpServerReport | null }>;
  /** 同じノートの表（押された時点のもの） */
  getTables: () => NoteTable[];
  /**
   * 一言から引数を埋める（AI のモデルがあるときだけ渡す。無ければ「AI に頼む」の欄を出さない）。
   * 送るのは一言とその道具の説明・inputSchema だけ。道具は呼ばない
   */
  fillArgs?: (server: string, tool: string, request: string) => Promise<McpAppFillResult>;
  /** 一言の送り先のモデルの名前（案内に出す。分からなければ ""） */
  askModel?: string;
};

/** 「描く」で書き込むときに添えるもの */
export type McpAppSetupExtra = {
  /** AI に埋めてもらったときの記録（どの一言から・どのモデルが・どの引数を埋めたか） */
  aiFill?: McpAppAiFill;
  /** 「表の列から」で埋め、そのまま描いた欄の出どころ（手で直した欄は入れない） */
  sources?: InputSource[];
  /** 相手が接続のときに名乗った名前と版（分からなければ入れない） */
  serverReport?: McpServerReport;
};

export type McpAppSetupInitial = {
  server: string;
  tool: string;
  input: Record<string, unknown>;
  /** 今の入力の出どころ（描き直しても、表とのつながりを保つ） */
  sources?: InputSource[];
  /** 欄の初めの値を、この文字列で置き換える（「描き直す」で、表の今の値を入れる） */
  overrideText?: Record<string, string>;
};

/** 「表の列から」で欄に入れたときの、表のどこから来たか（ハッシュは描くときに付ける） */
export type TableFillOrigin = Omit<InputSource, "field" | "sha">;

const INPUT_CLASS = "w-full rounded-md border border-input bg-background px-2 py-1 text-sm text-foreground";
const BUTTON_CLASS = "rounded border border-border px-2 py-0.5 text-xs text-foreground hover:bg-muted disabled:opacity-50";

/** 結果が isError のときの、読める 1 文（content の最初の text。長すぎれば切る） */
export function errorTextOf(result: Record<string, unknown>): string {
  const content = Array.isArray(result.content) ? result.content : [];
  for (const c of content) {
    if (c && typeof c === "object" && (c as { type?: unknown }).type === "text") {
      const text = (c as { text?: unknown }).text;
      if (typeof text === "string" && text.trim()) return text.trim().slice(0, 300);
    }
  }
  return "";
}

function errorLabel(e: FieldError): string {
  switch (e) {
    case "number":
      return t("mcpApp.setup.err.number");
    case "integer":
      return t("mcpApp.setup.err.integer");
    case "json":
      return t("mcpApp.setup.err.json");
    default:
      return t("mcpApp.setup.required");
  }
}

function tableLabel(table: NoteTable): string {
  return table.kind === "table" ? t("mcpApp.setup.tableN", { n: String(table.ordinal) }) : table.label;
}

/** 配列の欄に、同じノートの表の列を入れる小さな選び */
function TableColumnPicker({
  field,
  getTables,
  onFill,
  onClose,
}: {
  field: Extract<FormField, { kind: "list" }>;
  getTables: () => NoteTable[];
  onFill: (lines: string[], origin: TableFillOrigin) => void;
  onClose: () => void;
}) {
  // 開いた時点の表を使う（開いている間に書き換わっても、選びが動かないように）
  const [tables] = useState(() => getTables());
  const [tableIdx, setTableIdx] = useState(0);
  const [colIdx, setColIdx] = useState(0);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const table = tables[tableIdx];
  const headers = table?.data?.headers ?? [];

  const [loaded, setLoaded] = useState<Record<string, NoteTable["data"]>>({});
  const data = table ? (table.data ?? ownGet(loaded, table.id) ?? null) : null;

  // 素材の本文がまだ読めていないデータ表は、選ばれたときに読む
  useEffect(() => {
    if (!table || table.data || ownGet(loaded, table.id) || !table.load) return;
    let cancelled = false;
    setBusy(true);
    setFailed(false);
    table
      .load()
      .then((d) => {
        if (!cancelled) setLoaded((prev) => ({ ...prev, [table.id]: d }));
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      })
      .finally(() => {
        if (!cancelled) setBusy(false);
      });
    return () => {
      cancelled = true;
    };
  }, [table, loaded]);

  if (tables.length === 0) {
    return (
      <div className="mt-1 text-xs text-muted-foreground">
        {t("mcpApp.setup.noTables")}{" "}
        <button type="button" className="underline" onClick={onClose}>
          {t("mcpApp.setup.pickClose")}
        </button>
      </div>
    );
  }
  const columns = data?.headers ?? headers;
  return (
    <div className="mt-1 flex flex-wrap items-center gap-2 rounded-md bg-muted/60 p-1.5 text-xs">
      <label className="flex items-center gap-1">
        <span className="text-muted-foreground">{t("mcpApp.setup.pickTable")}</span>
        <select
          className={`${INPUT_CLASS} !w-auto !py-0.5 !text-xs`}
          value={tableIdx}
          onChange={(e) => {
            setTableIdx(Number(e.target.value));
            setColIdx(0);
          }}
        >
          {tables.map((tb, i) => (
            <option key={tb.id || i} value={i}>
              {tableLabel(tb)}
            </option>
          ))}
        </select>
      </label>
      <label className="flex items-center gap-1">
        <span className="text-muted-foreground">{t("mcpApp.setup.pickColumn")}</span>
        <select
          className={`${INPUT_CLASS} !w-auto !py-0.5 !text-xs`}
          value={colIdx}
          disabled={columns.length === 0}
          onChange={(e) => setColIdx(Number(e.target.value))}
        >
          {columns.map((h, i) => (
            <option key={i} value={i}>
              {h || `#${i + 1}`}
            </option>
          ))}
        </select>
      </label>
      <button
        type="button"
        className={BUTTON_CLASS}
        disabled={!data || busy}
        onClick={() => {
          if (!data || !table) return;
          const numeric = field.item !== "string";
          onFill(columnToLines(data, colIdx, numeric), { block: table.id, column: data.headers[colIdx] ?? "", col: colIdx, numeric });
        }}
      >
        {t("mcpApp.setup.pickApply")}
      </button>
      <button type="button" className={BUTTON_CLASS} onClick={onClose}>
        {t("mcpApp.setup.pickClose")}
      </button>
      {failed && <span className="text-destructive">{t("mcpApp.setup.tableLoadFailed")}</span>}
    </div>
  );
}

/**
 * 自動で伸びる複数行の欄（楽譜・コード・長い文章用）。1 行の欄と同じ見た目から始まり、改行や長い値に合わせて伸び、
 * 高さ 16rem で止めてスクロール。長い値を入れても欄が画面を押し出さず、短い値の欄が大きな空箱にならない
 */
function AutoGrowTextarea({ value, onChange, ariaLabel }: { value: string; onChange: (v: string) => void; ariaLabel: string }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    // 枠線ぶん（offsetHeight - clientHeight）を足す。足さないと 1 行ぶん常にスクロールが出る
    el.style.height = `${el.scrollHeight + (el.offsetHeight - el.clientHeight)}px`;
  }, [value]);
  return (
    <textarea
      ref={ref}
      rows={1}
      aria-label={ariaLabel}
      data-test="mcpAppMultilineField"
      className={`${INPUT_CLASS} max-h-64 resize-none overflow-y-auto`}
      value={value}
      onChange={(e) => onChange(e.target.value)}
    />
  );
}

function FieldInput({
  field,
  value,
  onChange,
  getTables,
  onFillFromTable,
}: {
  field: FormField;
  value: string;
  onChange: (v: string) => void;
  getTables: () => NoteTable[];
  /** 「表の列から」で入れたとき（欄の値と、表のどこから来たか） */
  onFillFromTable?: (text: string, origin: TableFillOrigin) => void;
}) {
  const [picking, setPicking] = useState(false);
  switch (field.kind) {
    case "enum":
      return (
        <select className={INPUT_CLASS} value={value} onChange={(e) => onChange(e.target.value)}>
          {!field.required || value === "" ? <option value="">{field.required ? t("mcpApp.setup.choose") : t("mcpApp.setup.unset")}</option> : null}
          {field.options.map((o) => (
            <option key={o} value={o}>
              {o}
            </option>
          ))}
        </select>
      );
    case "boolean":
      return (
        <input type="checkbox" className="h-4 w-4" checked={value === "true"} onChange={(e) => onChange(e.target.checked ? "true" : "false")} />
      );
    case "number":
      return <input type="text" inputMode="decimal" className={INPUT_CLASS} value={value} onChange={(e) => onChange(e.target.value)} />;
    case "list":
      return (
        <div>
          <textarea className={`${INPUT_CLASS} font-mono`} rows={4} value={value} onChange={(e) => onChange(e.target.value)} />
          <div className="mt-0.5 flex items-center gap-2 text-xs text-muted-foreground">
            <span>{t("mcpApp.setup.listHint")}</span>
            {!picking && (
              <button type="button" className="underline hover:text-foreground" onClick={() => setPicking(true)}>
                {t("mcpApp.setup.fromTable")}
              </button>
            )}
          </div>
          {picking && (
            <TableColumnPicker
              field={field}
              getTables={getTables}
              onFill={(lines, origin) => {
                const text = linesToText(lines);
                if (onFillFromTable) onFillFromTable(text, origin);
                else onChange(text);
                setPicking(false);
              }}
              onClose={() => setPicking(false)}
            />
          )}
        </div>
      );
    case "json":
      return (
        <div>
          <textarea className={`${INPUT_CLASS} font-mono`} rows={3} value={value} onChange={(e) => onChange(e.target.value)} />
          <div className="mt-0.5 text-xs text-muted-foreground">{t("mcpApp.setup.jsonHint")}</div>
        </div>
      );
    default:
      if (field.kind === "string" && field.multiline) {
        return <AutoGrowTextarea value={value} onChange={onChange} ariaLabel={field.title || field.name} />;
      }
      return <input type="text" className={INPUT_CLASS} value={value} onChange={(e) => onChange(e.target.value)} />;
  }
}

/** 「AI に頼む」の失敗を 1 文にする（埋めた値が形に合わない・読めないは、この機能の文言で） */
function askErrorText(err: unknown): string {
  const code = (err as { code?: unknown } | null)?.code;
  if (code === "FILL_MISMATCH") return t("mcpApp.ask.mismatch");
  if (code === "FILL_UNREADABLE") return t("mcpApp.ask.unreadable");
  return t("mcpApp.ask.failed", { message: localizeAiError(err) });
}

export type McpAppAskStatus =
  | { kind: "idle" }
  | { kind: "busy" }
  | { kind: "filled"; model: string; missing: string[]; empty: boolean }
  | { kind: "error"; message: string };

/**
 * 「AI に頼む」の欄（一言 + 「入力を埋める」）。埋めた値は下の欄に入るだけで、呼ぶのは「描く」を押したとき。
 * ストーリーから状態ごとに描けるよう、状態は外から受ける
 */
export function McpAppAskRow({
  modelLabel,
  status,
  disabled,
  onAsk,
}: {
  modelLabel: string;
  status: McpAppAskStatus;
  disabled?: boolean;
  onAsk: (request: string) => void;
}) {
  const ime = useImeEnterGuard();
  const [text, setText] = useState("");
  const busy = status.kind === "busy";
  const canAsk = !busy && !disabled && text.trim() !== "";
  const submit = () => {
    if (canAsk) onAsk(text.trim());
  };
  return (
    <div className="space-y-1 rounded-md bg-muted/50 p-1.5" data-test="mcpAppAsk">
      <div className="flex items-center gap-2">
        <span className="shrink-0 text-xs text-muted-foreground">{t("mcpApp.ask.label")}</span>
        <input
          type="text"
          className={`${INPUT_CLASS} min-w-0 flex-1`}
          value={text}
          maxLength={FILL_REQUEST_MAX_CHARS}
          placeholder={t("mcpApp.ask.placeholder")}
          aria-label={t("mcpApp.ask.label")}
          disabled={busy || disabled}
          onChange={(e) => setText(e.target.value)}
          {...ime.compositionHandlers}
          onKeyDown={(e) => {
            // 変換の確定の Enter では送らない
            if (e.key === "Enter" && !ime.isImeKey(e)) {
              e.preventDefault();
              submit();
            }
          }}
        />
        <button type="button" className={`${BUTTON_CLASS} shrink-0`} disabled={!canAsk} onClick={submit}>
          {busy ? t("mcpApp.ask.filling") : t("mcpApp.ask.fill")}
        </button>
      </div>
      <div className="text-xs text-muted-foreground">{t("mcpApp.ask.note", { model: modelLabel })}</div>
      {status.kind === "filled" && (
        <div className="text-xs text-foreground" role="status">
          {status.empty ? t("mcpApp.ask.empty") : t("mcpApp.ask.filled", { model: status.model || modelLabel })}
          {!status.empty && status.missing.length > 0 && (
            <span className="ml-1 text-muted-foreground">{t("mcpApp.ask.missing", { names: status.missing.join(", ") })}</span>
          )}
        </div>
      )}
      {status.kind === "error" && (
        <div className="text-xs text-destructive" role="alert">
          {status.message}
        </div>
      )}
    </div>
  );
}

export function McpAppSetup({
  deps,
  initial,
  onDone,
  onCancel,
}: {
  deps: McpAppSetupDeps;
  /** 「入力を変える」から来たときの今の値 */
  initial?: McpAppSetupInitial;
  /** 呼び出しに成功したパネル（ブロックへの書き込みは呼び出し側） */
  onDone: (panel: ChatAppPanel, extra?: McpAppSetupExtra) => Promise<void>;
  onCancel?: () => void;
}) {
  useLocaleSubscription();
  const [server, setServer] = useState(initial && deps.servers.includes(initial.server) ? initial.server : "");
  const [tools, setTools] = useState<McpAppToolDef[] | null>(null);
  const [toolsFailed, setToolsFailed] = useState(false);
  // 失敗の理由が作業フォルダ（cwd）のとき、その文（サーバーの言葉。テキストとしてだけ出す）
  const [cwdProblem, setCwdProblem] = useState<string | null>(null);
  // それ以外の失敗の理由（サーバーの言葉。テキストとしてだけ出す）
  const [loadDetail, setLoadDetail] = useState<string | null>(null);
  // 「もう一度読み込む」で増やす。設定を直したあと、サーバーを選び直さずに読み直せるように
  const [reloadSeq, setReloadSeq] = useState(0);
  const [toolName, setToolName] = useState(initial && initial.server === server ? initial.tool : "");
  const [values, setValues] = useState<FormValues>({});
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  // 道具は実行できたが、ノートへの書き込みに失敗したときの結果（道具は呼び直さずに書き込みだけやり直す）
  const [pending, setPending] = useState<ChatAppPanel | null>(null);
  // 「AI に頼む」の状態と、埋めてもらったときの記録（道具・サーバーを変えたら捨てる）
  const [askStatus, setAskStatus] = useState<McpAppAskStatus>({ kind: "idle" });
  const [aiFill, setAiFill] = useState<McpAppAiFill | null>(null);
  // 「表の列から」で埋めた欄（項目名 → 入れた値と出どころ）。欄を手で直したら、描くときに外す
  const [tableFills, setTableFills] = useState<Record<string, { text: string; origin: TableFillOrigin }>>({});

  // サーバーが決まったら、そのサーバーの道具を読む
  useEffect(() => {
    if (!server) return;
    let cancelled = false;
    setTools(null);
    setToolsFailed(false);
    setCwdProblem(null);
    setLoadDetail(null);
    deps
      .loadTools(server)
      .then((list) => {
        if (!cancelled) setTools(list);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setToolsFailed(true);
        setCwdProblem(mcpAppCwdProblem(err));
        setLoadDetail(mcpAppLoadDetail(err));
      });
    return () => {
      cancelled = true;
    };
    // deps は呼び出し側で作り直されうるので、サーバーの変更と「もう一度読み込む」だけで読み直す
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [server, reloadSeq]);

  const tool = tools?.find((x) => x.name === toolName) ?? null;
  const fields = useMemo(() => (tool ? schemaToFields(tool.inputSchema) : []), [tool]);

  // 道具が決まったら欄の初期値を入れる（「入力を変える」なら今の入力、無ければ default）
  useEffect(() => {
    const same = !!initial && initial.server === server && initial.tool === toolName;
    const next = initialValues(fields, same ? initial!.input : null);
    // 前の出どころを引き継ぐ（その欄の値は今の入力か、「描き直す」で入れた表の今の値）
    const fills: Record<string, { text: string; origin: TableFillOrigin }> = {};
    if (same) {
      const names = new Set(fields.map((f) => f.name));
      for (const [name, text] of Object.entries(initial!.overrideText ?? {})) {
        if (names.has(name)) ownSet(next, name, text);
      }
      for (const s of initial!.sources ?? []) {
        if (!names.has(s.field)) continue;
        ownSet(fills, s.field, { text: getValue(next, s.field), origin: { block: s.block, column: s.column, col: s.col, numeric: s.numeric } });
      }
    }
    setValues(next);
    setTableFills(fills);
    setMessage("");
    setAskStatus({ kind: "idle" });
    setAiFill(null);
    // initial は開いた時点の値だけ見る
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fields]);

  const built = useMemo(() => buildArguments(fields, values), [fields, values]);
  const tooLarge = built.ok && argsTooLarge(built.args);
  const canDraw = !!tool && built.ok && !tooLarge && !busy && !pending;

  // 入力・道具・サーバーを変えたら、覚えていた結果は捨てる
  useEffect(() => {
    setPending(null);
  }, [server, toolName, values]);

  // 一言を送っている間に道具を変えたら、戻ってきた値は捨てる（別の道具の欄に入れない）
  const askSeq = useRef(0);
  useEffect(() => {
    askSeq.current += 1;
  }, [server, toolName]);

  const ask = async (request: string) => {
    if (!tool || !deps.fillArgs) return;
    const seq = ++askSeq.current;
    setAskStatus({ kind: "busy" });
    let res: McpAppFillResult;
    try {
      res = await deps.fillArgs(server, tool.name, request);
    } catch (err) {
      if (seq === askSeq.current) setAskStatus({ kind: "error", message: askErrorText(err) });
      return;
    }
    if (seq !== askSeq.current) return;
    // サーバーでも確かめているが、欄に入れる前にこちらでも同じ schema で確かめる
    const checked = checkFilledArgs(res.args, tool.inputSchema);
    if (!checked.ok) {
      setAskStatus({ kind: "error", message: t("mcpApp.ask.mismatch") });
      return;
    }
    const empty = Object.keys(checked.args).length === 0;
    setValues(initialValues(fields, checked.args));
    // AI が埋め直した欄は、表から来た値ではなくなる
    setTableFills({});
    setAskStatus({ kind: "filled", model: res.model, missing: checked.missing, empty });
    setAiFill(empty ? null : { request, model: res.model, args: checked.args, at: new Date().toISOString() });
  };

  // 描いた時点の出どころ（表から入れたまま手で直していない欄だけ）と、相手の名乗り
  const [pendingExtra, setPendingExtra] = useState<McpAppSetupExtra>({});
  const write = async (panel: ChatAppPanel, extraRun: McpAppSetupExtra = pendingExtra) => {
    setBusy(true);
    setMessage("");
    try {
      const extra: McpAppSetupExtra = { ...extraRun, ...(aiFill ? { aiFill } : {}) };
      await onDone(panel, Object.keys(extra).length > 0 ? extra : undefined);
    } catch {
      setPending(panel);
      setMessage(t("mcpApp.setup.applyFailed"));
      setBusy(false);
    }
  };

  const draw = async () => {
    if (!tool || !built.ok) return;
    setBusy(true);
    setMessage("");
    let result: Record<string, unknown>;
    let serverReport: McpServerReport | null = null;
    try {
      if (deps.callToolWithServer) {
        const res = await deps.callToolWithServer(server, tool.name, built.args);
        result = res.result;
        serverReport = res.serverReport;
      } else {
        result = await deps.callTool(server, tool.name, built.args);
      }
    } catch {
      setMessage(t("mcpApp.setup.callFailed"));
      setBusy(false);
      return;
    }
    if (result.isError === true) {
      const text = errorTextOf(result);
      setMessage(text ? t("mcpApp.setup.toolError", { message: text }) : t("mcpApp.setup.toolErrorEmpty"));
      setBusy(false);
      return;
    }
    const names = new Set(fields.map((f) => f.name));
    const sources = await Promise.all(
      Object.entries(tableFills)
        .filter(([name, fill]) => names.has(name) && getValue(values, name) === fill.text)
        .map(([name, fill]) => makeInputSource({ field: name, ...fill.origin, text: fill.text })),
    );
    const extraRun: McpAppSetupExtra = { ...(sources.length > 0 ? { sources } : {}), ...(serverReport ? { serverReport } : {}) };
    setPendingExtra(extraRun);
    await write(panelFromRun({ server, tool: tool.name, resourceUri: tool.resourceUri, input: built.args, result }), extraRun);
  };

  if (deps.servers.length === 0) {
    return <div className="text-xs text-muted-foreground">{t("mcpApp.setup.noServers")}</div>;
  }

  // 見せた値 = 送る値。実際に送る arguments を整形して全文見せる
  const sendText = built.ok ? JSON.stringify(built.args, null, 2) : "";
  return (
    // ブロックのキー操作（削除・改行など）と競合しないよう、欄の中のキーはエディタへ渡さない
    <div
      className="space-y-2 text-sm"
      onKeyDown={(e) => {
        e.stopPropagation();
        // ⌘Enter（Windows は Ctrl+Enter）でどの欄からでも描く。複数行の欄の Enter は改行のまま。
        // 一言の欄の Enter（preventDefault 済み）は「AI に頼む」なので、ここでは描かない
        if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && !e.nativeEvent.isComposing && !e.defaultPrevented) {
          e.preventDefault();
          if (canDraw) void draw();
        }
      }}
    >
      <div className="flex flex-wrap gap-3">
        <label className="flex min-w-[10rem] flex-1 flex-col gap-0.5">
          <span className="text-xs text-muted-foreground">{t("mcpApp.setup.server")}</span>
          <select
            className={INPUT_CLASS}
            value={server}
            onChange={(e) => {
              setServer(e.target.value);
              setToolName("");
            }}
          >
            {server === "" && <option value="">{t("mcpApp.setup.choose")}</option>}
            {deps.servers.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </label>
        <label className="flex min-w-[10rem] flex-1 flex-col gap-0.5">
          <span className="text-xs text-muted-foreground">{t("mcpApp.setup.tool")}</span>
          <select className={INPUT_CLASS} value={toolName} disabled={!tools || tools.length === 0} onChange={(e) => setToolName(e.target.value)}>
            <option value="">{t("mcpApp.setup.choose")}</option>
            {(tools ?? []).map((x) => (
              <option key={x.name} value={x.name}>
                {x.title || x.name}
              </option>
            ))}
          </select>
        </label>
      </div>
      {server && tools === null && !toolsFailed && <div className="text-xs text-muted-foreground">{t("mcpApp.setup.toolsLoading")}</div>}
      {toolsFailed && (
        <div className="text-xs text-destructive" data-test={cwdProblem ? "mcpAppCwdProblem" : "mcpAppToolsFailed"}>
          <div>
            {cwdProblem
              ? t("mcpApp.setup.toolsFailedCwd", { server })
              : loadDetail
                ? t("mcpApp.setup.toolsFailedReason", { server })
                : t("mcpApp.setup.toolsFailed", { server })}
          </div>
          {loadDetail && <div className="mt-0.5 break-all font-mono opacity-80">{loadDetail}</div>}
          {/* 設定を直したら、ここから読み直す（失敗は覚えたままなので、押さないと前の結果が残る） */}
          <button type="button" className={`${BUTTON_CLASS} mt-1`} onClick={() => setReloadSeq((n) => n + 1)}>
            {t("mcpApp.setup.reloadTools")}
          </button>
        </div>
      )}
      {tools && tools.length === 0 && <div className="text-xs text-muted-foreground">{t("mcpApp.setup.noTools")}</div>}
      {tool?.description && <div className="line-clamp-3 text-xs text-muted-foreground">{tool.description}</div>}

      {tool && fields.length === 0 && <div className="text-xs text-muted-foreground">{t("mcpApp.setup.noInput")}</div>}
      {tool && fields.length > 0 && deps.fillArgs && (
        <McpAppAskRow
          // 道具を変えたら一言の欄も空に戻す
          key={`${server}\u0000${tool.name}`}
          modelLabel={deps.askModel || t("mcpApp.ask.defaultModel")}
          status={askStatus}
          disabled={busy}
          onAsk={ask}
        />
      )}
      {tool &&
        fields.map((f) => {
          const err = !built.ok ? ownGet(built.errors, f.name)! : undefined;
          const value = getValue(values, f.name);
          const showErr = err !== undefined && err !== "required";
          return (
            <div key={f.name} className="flex flex-col gap-0.5">
              <span className="text-xs text-foreground">
                <span className="font-mono">{f.title || f.name}</span>
                {f.required && <span className="ml-1 text-muted-foreground">（{t("mcpApp.setup.required")}）</span>}
                {aiFill && Object.prototype.hasOwnProperty.call(aiFill.args, f.name) && (
                  <span className="ml-1 rounded bg-primary/10 px-1 text-[10px] text-primary">{t("mcpApp.ask.aiTag")}</span>
                )}
              </span>
              {f.description && <span className="line-clamp-2 text-xs text-muted-foreground">{f.description}</span>}
              <FieldInput
                field={f}
                value={value}
                onChange={(v) => setValues((prev) => ({ ...prev, [f.name]: v }))}
                getTables={deps.getTables}
                onFillFromTable={(text, origin) => {
                  setValues((prev) => ({ ...prev, [f.name]: text }));
                  setTableFills((prev) => ({ ...prev, [f.name]: { text, origin } }));
                }}
              />
              {showErr && <span className="text-xs text-destructive">{errorLabel(err)}</span>}
            </div>
          );
        })}

      {tool && (
        <div className="text-xs text-muted-foreground">
          <div>{t("mcpApp.setup.willSend", { server })}</div>
          {sendText && (
            <pre className="mt-0.5 max-h-40 overflow-auto whitespace-pre-wrap break-all rounded bg-muted/60 p-1.5 font-mono text-foreground">{sendText}</pre>
          )}
          {tooLarge && <div className="mt-0.5 text-destructive">{t("mcpApp.setup.tooLarge")}</div>}
          {!tool.readOnly && <div className="mt-0.5">{t("mcpApp.setup.mayWrite")}</div>}
        </div>
      )}
      {message && (
        <div className="text-xs text-destructive" role="alert">
          {message}
        </div>
      )}
      <div className="flex items-center gap-2">
        <button type="button" className={BUTTON_CLASS} disabled={!canDraw} onClick={draw}>
          {busy ? t("mcpApp.setup.drawing") : t("mcpApp.setup.draw")}
        </button>
        {fields.some((f) => f.kind === "string" && f.multiline) && (
          <span className="text-xs text-muted-foreground">
            {t("mcpApp.setup.multilineHint", { key: isMacLike() ? "⌘" : "Ctrl" })}
          </span>
        )}
        {pending && (
          <button type="button" className={BUTTON_CLASS} disabled={busy} onClick={() => write(pending)}>
            {t("mcpApp.setup.retryWrite")}
          </button>
        )}
        {onCancel && (
          <button type="button" className={BUTTON_CLASS} disabled={busy} onClick={onCancel}>
            {t("mcpApp.setup.cancel")}
          </button>
        )}
      </div>
    </div>
  );
}
