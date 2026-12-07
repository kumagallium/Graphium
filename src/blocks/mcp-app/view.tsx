// mcpApp ブロック: チャットに描いた MCP Apps のパネルを、ノートに残したもの
//
// 描き方はチャットと同じ（McpAppPanel: 隔離した枠・同じ守り）。違いは 2 つ:
//   - ノートの中にはチャットの入力欄が無いので onComposeMessage は渡さない（message の capability は宣言されない）
//   - 出せないとき（canShowAppPanels が false・サーバー未登録・結果を残していない等）は、
//     静止画があればそれを、無ければ説明 1 行を出す
// 共有フォルダの他人のノートにも入りうるので、props は信頼せず blockPropsToPanel で形を検査する。
//
// server が空のブロックは「設定の状態」（スラッシュメニューの「MCP アプリ」で置いた直後）。
// サーバーと道具を選び、入力を決めて「描く」を押すと props が埋まり、パネルの表示に移る。
// パネルの見出しの「入力を変える」で設定の状態へ戻れる（描き直すと props を上書き）。
// 「表をノートに取り出す」などで、結果をブロックの下に普通の表・画像・段落として置ける（result-parts.ts）。
// 設定の状態と「入力を変える」は自分のノートだけ（McpAppAutoLoadContext が false の他人のノートは読むだけ）。

import { createReactBlockSpec } from "@blocknote/react";
import { useContext, useEffect, useMemo, useState } from "react";
import { getActiveProvider } from "../../lib/storage/registry";
import { getLatestMediaIndex } from "../../features/asset-browser/media-index";
import { McpAppPanel, McpAppPanelNotice, type PanelUnavailable } from "../../features/mcp-apps/McpAppPanel";
// BlockNote のブロック render は React ツリー外でも呼ばれ得るため、Context 不要の t を使う
import { t, useLocaleSubscription } from "../../i18n";
import { callMcpAppTool, fetchMcpAppTools, fillMcpAppArgs } from "../../features/ai-assistant/api";
import { getDefaultLLMModel, getEnabledMcpServers, getSelectedModel, isAgentConfigured } from "../../features/settings/store";
import { isTauri } from "../../lib/platform";
import { parseAiFill, stringifyAiFill, type McpAppAiFill } from "../../lib/mcp-app-fill";
import { blockPropsToPanel, buildMcpAppBlockProps, summarizeInput } from "./panel-props";
import { getMcpAppTableCaptionCallback, getMcpAppUploadCallback } from "./callbacks";
import { extractBlocksFor, extractKindOf, extractTruncation, resultPartsFromProps, type ExtractImage } from "./result-parts";
import { McpAppSetup, type McpAppSetupDeps } from "./setup";
import { collectNoteTables } from "./table-columns";
import { setMcpAppSnapshotUrlResolver } from "./to-markdown";
import { McpAppAutoLoadContext } from "./auto-load";

// Markdown 書き出しが静止画の URL を引けるよう、素材の索引から解決する
// （静止画は画像の素材だけ。索引に無い・画像でない素材は出さない）
function snapshotEntry(fileId: string) {
  const entry = getLatestMediaIndex()?.media.find((m) => m.fileId === fileId);
  return entry && entry.type === "image" ? entry : null;
}
setMcpAppSnapshotUrlResolver((fileId) => snapshotEntry(fileId)?.url);

/** 静止画（画像の素材）。素材が読めない・画像でないときは何も描かない */
export function McpAppSnapshot({ fileId, alt, urlOverride }: { fileId: string; alt: string; urlOverride?: string }) {
  const [url, setUrl] = useState<string | null>(urlOverride ?? null);
  useEffect(() => {
    if (urlOverride) {
      setUrl(urlOverride);
      return;
    }
    if (!snapshotEntry(fileId)) {
      setUrl(null);
      return;
    }
    let cancelled = false;
    getActiveProvider()
      .getMediaBlobUrl(fileId)
      .then(
        (u) => {
          if (!cancelled) setUrl(u || null);
        },
        () => {
          if (!cancelled) setUrl(null);
        },
      );
    return () => {
      cancelled = true;
    };
  }, [fileId, urlOverride]);
  if (!url) return null;
  return <img src={url} alt={alt} className="block max-w-full max-h-[480px] rounded-md border border-border object-contain" />;
}

/** 出せないとき: 静止画があればそれと理由 1 行、無ければ理由 1 行（ストーリーからも使う） */
export function McpAppBlockFallback({
  server,
  tool,
  reason,
  input,
  snapshotFileId,
  snapshotUrlOverride,
}: {
  server: string;
  tool: string;
  reason: PanelUnavailable;
  /** 道具に渡した入力。サーバーが無くても、何を描いたブロックかが読めるように添える */
  input?: Record<string, unknown>;
  snapshotFileId?: string;
  snapshotUrlOverride?: string;
}) {
  const rows = summarizeInput(input);
  return (
    <>
      {snapshotFileId && (
        <McpAppSnapshot fileId={snapshotFileId} alt={t("mcpApp.snapshotAlt", { tool })} urlOverride={snapshotUrlOverride} />
      )}
      {rows.length > 0 && (
        <dl className="mt-1 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-xs">
          {rows.map(([k, v]) => (
            <div key={k} className="contents">
              <dt className="text-muted-foreground font-mono">{k}</dt>
              <dd className="text-foreground break-all">{v}</dd>
            </div>
          ))}
        </dl>
      )}
      <McpAppPanelNotice reason={reason} server={server} />
    </>
  );
}

/** 押す前の状態（共有フォルダの他人のノート）: 何のパネルかと入力だけ見せ、「画面を開く」を押したときだけ読み込む */
export function McpAppBlockGate({
  server,
  tool,
  input,
  onOpen,
}: {
  server: string;
  tool: string;
  input?: Record<string, unknown>;
  onOpen: () => void;
}) {
  useLocaleSubscription();
  const rows = summarizeInput(input);
  return (
    <div className="w-full rounded-md border border-border p-2" contentEditable={false}>
      <div className="mb-1 text-xs text-muted-foreground">
        {server} · {tool}
      </div>
      {rows.length > 0 && (
        <dl className="mb-1 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-xs">
          {rows.map(([k, v]) => (
            <div key={k} className="contents">
              <dt className="text-muted-foreground font-mono">{k}</dt>
              <dd className="text-foreground break-all">{v}</dd>
            </div>
          ))}
        </dl>
      )}
      <div className="text-xs text-muted-foreground">{t("mcpApp.gateNote")}</div>
      <button
        type="button"
        onClick={onOpen}
        className="mt-1.5 rounded border border-border px-2 py-0.5 text-xs text-foreground hover:bg-muted"
      >
        {t("mcpApp.gateOpen")}
      </button>
    </div>
  );
}

/**
 * 設定の状態が使う、実アプリの一覧・呼び出し・表の取り出し（有効なサーバーだけ選べる）。
 * 「AI に頼む」は AI のモデルが登録されているときだけ（無ければ欄を出さず、今までどおり画面で入れる）。
 * 送り先は軽い処理の段（設定 → AI のデフォルトモデル）
 */
function liveSetupDeps(editor: any): McpAppSetupDeps {
  return {
    servers: getEnabledMcpServers().map((s) => s.name),
    loadTools: fetchMcpAppTools,
    callTool: callMcpAppTool,
    getTables: () => collectNoteTables(editor?.document),
    ...(isAgentConfigured()
      ? { fillArgs: fillMcpAppArgs, askModel: getSelectedModel() || (isTauri() ? "" : (getDefaultLLMModel()?.name ?? "")) }
      : {}),
  };
}

/** 「AI に頼んで埋めた」記録の 1 行（他人のノートから来うるので文字として出すだけ。長い一言は切る） */
export function McpAppAiFillNote({ fill }: { fill: McpAppAiFill }) {
  const request = fill.request.length > 80 ? `${fill.request.slice(0, 80)}…` : fill.request;
  // 埋めた引数は見出しの上に重ねる説明（title）に短く出すだけ。直列化に失敗しても行は出す
  const title = useMemo(() => {
    try {
      const args = JSON.stringify(fill.args) ?? "";
      return args.length > 500 ? `${args.slice(0, 500)}…` : args;
    } catch {
      return "";
    }
  }, [fill.args]);
  return (
    <div className="mb-1 text-xs text-muted-foreground" data-test="mcpAppAiFillNote" title={title || undefined}>
      {t("mcpApp.aiFillNote", { request, model: fill.model || "AI" })}
    </div>
  );
}

/**
 * 「表をノートに取り出す」など: 道具の結果を、ブロックの下に普通の表・画像・段落として置く。
 * 取り出せるものが無い結果（エラー・音声だけ・結果を残していない等）ではボタンを出さない
 */
export function McpAppExtractButton({
  props,
  tool,
  editor,
  blockId,
  imageOverride,
}: {
  props: Record<string, unknown>;
  tool: string;
  editor: any;
  blockId: string;
  /** ストーリー・テスト用（素材の索引を引かずに静止画を渡す） */
  imageOverride?: ExtractImage | null;
}) {
  const [state, setState] = useState<"idle" | "done" | "failed">("idle");
  const parts = useMemo(
    () => resultPartsFromProps(props, { keyValueHeaders: [t("mcpApp.result.key"), t("mcpApp.result.value")] }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [props.result, props.resultOmitted],
  );
  const snapshotFileId = typeof props.snapshotFileId === "string" ? props.snapshotFileId : "";
  // 素材の索引は後から届くことがあるので、控えずに描くたびに引く（1 件の検索で軽い）
  let image: ExtractImage | null = null;
  if (imageOverride !== undefined) image = imageOverride;
  else {
    const entry = snapshotFileId ? snapshotEntry(snapshotFileId) : null;
    if (entry?.url) image = { url: entry.url, name: entry.name ?? "" };
  }
  const kind = extractKindOf(parts, image);
  if (!kind) return null;
  const cut = extractTruncation(parts);

  const onClick = () => {
    try {
      const blocks = extractBlocksFor(parts, image);
      const inserted = editor.insertBlocks(blocks, blockId, "after");
      // 表には道具の名前を付ける（チャートや計算から名前で指せるように）
      const first = Array.isArray(inserted) ? inserted[0] : undefined;
      if (parts.table && first?.type === "table" && first.id) {
        getMcpAppTableCaptionCallback(editor)?.(first.id, tool);
      }
      setState("done");
    } catch (err) {
      console.warn("MCP アプリの結果をノートに取り出せませんでした:", err);
      setState("failed");
    }
  };

  return (
    <>
      {/* 置いたあとは押せなくする（続けて押して同じ表を二重に入れない）。入力を変えて描き直すと戻る */}
      <button
        type="button"
        onClick={onClick}
        disabled={state === "done"}
        title={t("mcpApp.extract.hint")}
        className="underline hover:text-foreground disabled:no-underline disabled:opacity-60 disabled:hover:text-muted-foreground"
        data-test="mcpAppExtract"
      >
        {t(`mcpApp.extract.${kind}`)}
      </button>
      {state === "done" && (
        <span role="status">
          {cut
            ? t("mcpApp.extract.doneTruncated", { rows: String(cut.rows), columns: String(cut.columns) })
            : t("mcpApp.extract.done")}
        </span>
      )}
      {state === "failed" && <span role="alert">{t("mcpApp.extract.failed")}</span>}
    </>
  );
}

/** ブロック本体（見出し + パネル）。ストーリーとテストから直接描けるよう spec と分ける */
export function McpAppBlockView({
  props,
  editor,
  blockId,
  setupDeps,
}: {
  props: Record<string, unknown>;
  /** 設定の状態でブロックへ書き込むためのエディタ（無ければ設定の状態を出さない） */
  editor?: any;
  blockId?: string;
  /** 設定の状態の差し替え（ストーリー・テスト用。無ければ実アプリの設定・API を使う） */
  setupDeps?: McpAppSetupDeps;
}) {
  useLocaleSubscription();
  const autoLoad = useContext(McpAppAutoLoadContext);
  const [opened, setOpened] = useState(false);
  const [editing, setEditing] = useState(false);
  const panel = useMemo(
    () => blockPropsToPanel(props),
    // props の値が同じなら作り直さない（パネルの枠が開き直るのを防ぐ）
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [props.server, props.tool, props.resourceUri, props.input, props.result, props.resultOmitted],
  );
  const snapshotFileId = typeof props.snapshotFileId === "string" ? props.snapshotFileId : "";
  const aiFill = useMemo(() => parseAiFill(props.aiFill), [props.aiFill]);
  const serverEmpty = typeof props.server !== "string" || props.server === "";
  // 読み取り専用のエディタ（アーカイブ・ゴミ箱・修復して開いたノートなど）では出さない
  const canSetup = autoLoad && !!editor && !!blockId && editor.isEditable !== false;

  // 設定の状態（server が空、または「入力を変える」を押したとき）。他人のノートでは出さない
  if (serverEmpty || (editing && canSetup)) {
    if (!canSetup) {
      return (
        <div className="w-full rounded-md border border-border p-2 text-xs text-muted-foreground" contentEditable={false}>
          {t("mcpApp.setup.emptyShared")}
        </div>
      );
    }
    return (
      <div className="w-full rounded-md border border-border p-2" contentEditable={false}>
        <div className="mb-1 text-xs text-muted-foreground">{t("mcpApp.setup.title")}</div>
        <McpAppSetup
          deps={setupDeps ?? liveSetupDeps(editor)}
          initial={panel ? { server: panel.server, tool: panel.tool, input: panel.input } : undefined}
          onDone={async (next, extra) => {
            // 静止画は素材に保存して id を持つ（保存先を持たないエディタでは静止画なしで残す）
            const blockProps = await buildMcpAppBlockProps(next, getMcpAppUploadCallback(editor));
            if (!editor || !blockId) throw new Error("editor is not ready");
            // AI に埋めてもらわずに描き直したときは、前の記録を消す（記録は今の入力についてだけ）
            const aiFill = extra?.aiFill ? stringifyAiFill(extra.aiFill) : "";
            editor.updateBlock(blockId, { type: "mcpApp", props: { ...blockProps, aiFill } });
            setEditing(false);
          }}
          onCancel={panel && editing ? () => setEditing(false) : undefined}
        />
      </div>
    );
  }

  if (!panel) {
    return (
      <div className="w-full rounded-md border border-border p-2 text-xs text-muted-foreground" contentEditable={false}>
        {t("mcpApp.blockInvalid")}
      </div>
    );
  }
  // 共有フォルダの他人のノートでは、押すまでパネルを読み込まない（サーバーへの接続も起きない）
  if (!autoLoad && !opened) {
    return <McpAppBlockGate server={panel.server} tool={panel.tool} input={panel.input} onOpen={() => setOpened(true)} />;
  }
  return (
    <div className="w-full rounded-md border border-border p-2" contentEditable={false}>
      <div className="mb-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
        <span>
          {panel.server} · {panel.tool}
        </span>
        {canSetup && (
          <button type="button" onClick={() => setEditing(true)} className="underline hover:text-foreground">
            {t("mcpApp.changeInput")}
          </button>
        )}
        {canSetup && <McpAppExtractButton props={props} tool={panel.tool} editor={editor} blockId={blockId!} />}
      </div>
      {aiFill && <McpAppAiFillNote fill={aiFill} />}
      <McpAppPanel
        panel={panel}
        renderUnavailable={(reason) => (
          // 静止画が無くても入力は添える（サーバーが無くても、何を描いたブロックかが読める）
          <McpAppBlockFallback
            server={panel.server}
            tool={panel.tool}
            reason={reason}
            input={panel.input}
            snapshotFileId={snapshotFileId || undefined}
          />
        )}
      />
    </div>
  );
}

export const McpAppBlock = createReactBlockSpec(
  {
    type: "mcpApp" as const,
    propSchema: {
      server: { default: "" },
      tool: { default: "" },
      resourceUri: { default: "" },
      /** 道具の入力（JSON 文字列） */
      input: { default: "{}" },
      /** 道具の結果 CallToolResult（JSON 文字列。無ければ ""） */
      result: { default: "" },
      resultOmitted: { default: false },
      /** 静止画の素材の id（無ければ ""） */
      snapshotFileId: { default: "" },
      /** 「AI に頼む」で入力を埋めたときの記録（JSON 文字列: 一言・モデル・埋めた引数・時刻。無ければ ""） */
      aiFill: { default: "" },
    },
    content: "none" as const,
  },
  {
    render: (props) => (
      <McpAppBlockView props={props.block.props as Record<string, unknown>} editor={props.editor} blockId={props.block.id} />
    ),
    // 書き出し（HTML・クリップボード）には枠を持ち込まない。見出しと静止画の説明だけ
    toExternalHTML: (props) => (
      <p>
        <strong>{String(props.block.props.tool)}</strong>（{String(props.block.props.server)}）
      </p>
    ),
  },
);
