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
import { useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { SlidersHorizontal } from "lucide-react";
import { getActiveProvider } from "../../lib/storage/registry";
import { getSharedBlobUrl, sharedBlobHashOf } from "../../lib/storage/shared/blob-view-registry";
import { getLatestMediaIndex } from "../../features/asset-browser/media-index";
import { parsePanelHeight } from "../../features/mcp-apps/sandbox";
import { savedResultText } from "../../features/mcp-apps/frame-decline";
import { McpAppPanel, McpAppPanelNotice, type PanelUnavailable } from "../../features/mcp-apps/McpAppPanel";
// BlockNote のブロック render は React ツリー外でも呼ばれ得るため、Context 不要の t を使う
import { t, useLocaleSubscription } from "../../i18n";
import { callMcpAppTool, callMcpAppToolWithServer, fetchMcpAppTools, fillMcpAppArgs } from "../../features/ai-assistant/api";
import { getDefaultLLMModel, getEnabledMcpServers, getMcpServers, getSelectedModel, isAgentConfigured } from "../../features/settings/store";
import { serverHintOf } from "../../features/mcp-apps/server-identity";
import { isTauri } from "../../lib/platform";
import { parseAiFill, stringifyAiFill, type McpAppAiFill } from "../../lib/mcp-app-fill";
import { blockPropsToPanel, buildMcpAppBlockProps, MCP_APP_OPEN_GATE_AI, savePanelHeight, summarizeInput } from "./panel-props";
import { getMcpAppTableCaptionCallback, getMcpAppUploadCallback } from "./callbacks";
import { extractBlocksFor, extractKindOf, extractTruncation, resultPartsFromProps, type ExtractImage } from "./result-parts";
import { McpAppSetup, type McpAppSetupDeps } from "./setup";
import { collectNoteTables } from "./table-columns";
import { parseInputSources, stringifyInputSources } from "./input-sources";
import { useInputSourceStatus } from "./use-input-sources";
import { McpAppSourceNote } from "./source-note";
import { parseServerReport, stringifyServerReport } from "../../lib/mcp-server-report";
import { setMcpAppSnapshotUrlResolver } from "./to-markdown";
import { McpAppAutoLoadContext } from "./auto-load";
import { useOptionalAiAvailable } from "../../features/ai-assistant/store";
import { HtmlBlockView } from "./html-source";
import { parseHtmlBlockInput, safeBlockName } from "../../features/custom-blocks/html-block";
import { CAPTION_ICON_BUTTON, CUSTOM_BLOCK_FRAME, CustomBlockCaption, McpAppBlockGate, McpAppExtractButton, snapshotEntry } from "./block-parts";
import { CustomBlockSetupTiles } from "./setup-tiles";
import { useMcpAppDraft } from "./draft";
import { CustomBlockDraftView } from "./draft-view";
import { McpAppServerChooser, McpAppServerOpenedAs, usePanelServer } from "./server-choice";
import { ownSet } from "../../lib/own-table";

// ストーリー・既存の呼び出し元向けに、分けた部品もここから出す
export { McpAppBlockGate, McpAppExtractButton };

// Markdown 書き出しが静止画の URL を引けるよう、素材の索引から解決する
// （静止画は画像の素材だけ。索引に無い・画像でない素材は出さない）
setMcpAppSnapshotUrlResolver((fileId) => snapshotEntry(fileId)?.url);

/** 静止画（画像の素材）。素材が読めない・画像でないときは何も描かない */
export function McpAppSnapshot({ fileId, alt, urlOverride }: { fileId: string; alt: string; urlOverride?: string }) {
  const [url, setUrl] = useState<string | null>(urlOverride ?? null);
  useEffect(() => {
    if (urlOverride) {
      setUrl(urlOverride);
      return;
    }
    // 共有ノートの静止画は、共有の置き場から読んだ blob の見る用 URL（共有ノートを見る画面が登録する）
    const sharedHash = sharedBlobHashOf(fileId);
    if (sharedHash) {
      setUrl(getSharedBlobUrl(sharedHash));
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
  notice,
}: {
  server: string;
  tool: string;
  reason: PanelUnavailable;
  /** 道具に渡した入力。サーバーが無くても、何を描いたブロックかが読めるように添える */
  input?: Record<string, unknown>;
  snapshotFileId?: string;
  snapshotUrlOverride?: string;
  /** 理由 1 行の代わりに出すもの（接続が見つからないときの選び欄など） */
  notice?: ReactNode;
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
      {notice ?? <McpAppPanelNotice reason={reason} server={server} />}
    </>
  );
}

/**
 * 開いただけで、画面からの呼び出しを利用者が断ったとき（見るだけ）: 枠の代わりに、静止画・入力・保存した結果の文を出し、
 * 実行しなかったことを一言で伝える。「確かめて表示する」で枠を開き直す（呼び出しはまた確かめる）。
 * 結果は他人のノートから来うるので、文字として出すだけ（ストーリーからも使う）
 */
export function McpAppDeclinedView({
  tool,
  input,
  result,
  snapshotFileId,
  snapshotUrlOverride,
  onRetry,
}: {
  /** 断った道具の名前（見せる名前） */
  tool: string;
  input?: Record<string, unknown>;
  result?: unknown;
  snapshotFileId?: string;
  snapshotUrlOverride?: string;
  onRetry: () => void;
}) {
  const rows = summarizeInput(input);
  const text = savedResultText(result);
  return (
    <div className="w-full rounded-md border border-border p-2 text-xs" data-test="mcpAppDeclinedView">
      {snapshotFileId && (
        <McpAppSnapshot fileId={snapshotFileId} alt={t("mcpApp.snapshotAlt", { tool })} urlOverride={snapshotUrlOverride} />
      )}
      {rows.length > 0 && (
        <dl className="mt-1 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5">
          {rows.map(([k, v]) => (
            <div key={k} className="contents">
              <dt className="text-muted-foreground font-mono">{k}</dt>
              <dd className="text-foreground break-all">{v}</dd>
            </div>
          ))}
        </dl>
      )}
      {text && (
        <div className="mt-1.5">
          <div className="text-muted-foreground">{t("mcpApp.savedResult")}</div>
          <div className="mt-0.5 max-h-40 overflow-y-auto whitespace-pre-wrap break-words rounded bg-muted p-1.5 text-foreground">{text}</div>
        </div>
      )}
      <div className="mt-2 flex items-center gap-2 text-muted-foreground" role="status">
        <span className="min-w-0 break-words">{t("mcpApp.declinedSaved", { tool })}</span>
        <button
          type="button"
          className="shrink-0 rounded border border-border px-2 py-0.5 text-foreground hover:bg-muted"
          onClick={onRetry}
          data-test="mcpAppDeclinedShow"
        >
          {t("mcpApp.declinedShow")}
        </button>
      </div>
    </div>
  );
}

/**
 * 設定の状態が使う、実アプリの一覧・呼び出し・表の取り出し（有効なサーバーだけ選べる）。
 * 「AI に頼む」は AI のモデルが登録されているときだけ（無ければ欄を出さず、今までどおり画面で入れる）。
 * 送り先は基本のモデル（設定 → AI）
 */
function liveSetupDeps(editor: any, aiAvailable: boolean): McpAppSetupDeps {
  return {
    servers: getEnabledMcpServers().map((s) => s.name),
    loadTools: fetchMcpAppTools,
    callTool: callMcpAppTool,
    callToolWithServer: callMcpAppToolWithServer,
    getTables: () => collectNoteTables(editor?.document),
    ...(aiAvailable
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
  // 「AI に頼む」欄の出し分け（AI の入口のゲート。「モデル無し」と分かったら描き直して消す）
  const aiAvailable = useOptionalAiAvailable(isAgentConfigured);
  const [opened, setOpened] = useState(false);
  const [editing, setEditing] = useState(false);
  // 「表の今の値で描き直す」で開いたとき、欄に入れる表の今の値（項目名 → 欄の文字列）
  const [redrawText, setRedrawText] = useState<Record<string, string> | null>(null);
  const panel = useMemo(
    () => blockPropsToPanel(props),
    // props の値が同じなら作り直さない（パネルの枠が開き直るのを防ぐ）
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [props.server, props.tool, props.resourceUri, props.input, props.result, props.resultOmitted],
  );
  const snapshotFileId = typeof props.snapshotFileId === "string" ? props.snapshotFileId : "";
  const aiFill = useMemo(() => parseAiFill(props.aiFill), [props.aiFill]);
  const inputSources = useMemo(() => parseInputSources(props.inputSources), [props.inputSources]);
  const serverReport = useMemo(() => parseServerReport(props.serverReport), [props.serverReport]);
  const serverEmpty = typeof props.server !== "string" || props.server === "";
  // 読み取り専用のエディタ（アーカイブ・ゴミ箱・修復して開いたノートなど）では出さない
  const canSetup = autoLoad && !!editor && !!blockId && editor.isEditable !== false;
  // 表から描いた欄を、ノートの今の表と照らす（他人のノートでは照らさない）
  const sourceStatuses = useInputSourceStatus(inputSources, editor, autoLoad && !!editor && !serverEmpty && !editing, panel?.input ?? null);
  // 入力の値と記録が合う出どころだけを、表とつながった欄として扱う（合わない記録は出さず、描き直しにも渡さない）
  const trustedSources = useMemo(
    () => inputSources.filter((s) => sourceStatuses?.find((st) => st.field === s.field)?.state !== "inputMismatch"),
    [inputSources, sourceStatuses],
  );
  // AI の下書き（保存しない。ある間は今の中身の代わりに下書きを出す。編集できないときは出さない）
  const draft = useMcpAppDraft(editor, blockId);
  const isHtml = props.source === "html" && typeof props.htmlFileId === "string" && props.htmlFileId !== "";
  // どの接続で描くか（名前が一致 → 手掛かりが一意に一致 → 利用者が選ぶ）。選んだ接続はこの表示の間だけ覚え、
  // 自分のノートではブロックにも書き戻す。
  // 自動で決まらないときも、まず保存した名前のまま試す（サーバー側だけが知る接続 = レジストリ由来などがありうる）。
  // それで画面を読めなかったときに、選び欄を出す
  // 他人のノート（autoLoad が false）では、手掛かりが一意に一致しても自動では選ばない（選び欄で印を付けるだけ）
  const { state: serverState, servers } = usePanelServer(
    panel?.server ?? "",
    props.serverHint,
    !!panel && !isHtml && !serverEmpty,
    autoLoad,
  );
  // 利用者が選んだ接続（この表示の間だけ）。どのブロックの、どの保存名について選んだかと組で持ち、
  // 保存名が変わったら（書き戻し・入力を変える・取り込み・元に戻す）使わない。名前が一致する間も使わない
  const [chosenFor, setChosenFor] = useState<{ saved: string; name: string } | null>(null);
  const chosen =
    chosenFor && panel && chosenFor.saved === panel.server && serverState.kind === "choose" ? chosenFor.name : null;
  const chosenOk = chosen !== null && servers.some((s) => s.name === chosen);
  const setChosen = (name: string | null) => setChosenFor(name && panel ? { saved: panel.server, name } : null);
  const drawName: string | null = chosenOk
    ? chosen
    : serverState.kind === "name" || serverState.kind === "hint"
      ? serverState.name
      : serverState.kind === "pending"
        ? null
        : (panel?.server ?? null);
  // 描く接続に差し替えたパネル（承認・道具の呼び出し・画面の取得はすべてこの名前の接続を通る）
  const drawPanel = useMemo(
    () => (panel && drawName ? (drawName === panel.server ? panel : { ...panel, server: drawName }) : null),
    [panel, drawName],
  );
  if (draft && canSetup) {
    return <CustomBlockDraftView editor={editor} blockId={blockId!} props={props} draft={draft} />;
  }
  // 自作の HTML（カスタムブロック）。素材の HTML を MCP アプリと同じ枠で描く（html-source.tsx）
  // 外の AI が置いた・他人から写した画面（openGate が "ai"）は、自作の HTML も道具の画面も、
  // 自分のノートでも押すまで読み込まない（開いただけで実行・接続させないため）。
  // 押したら、編集できるノートでは印を消す（以後はふつうのパネルとして開く）
  const aiPlaced = props.openGate === MCP_APP_OPEN_GATE_AI;
  const openGated = () => {
    setOpened(true);
    if (aiPlaced && canSetup) {
      try {
        editor.updateBlock(blockId, { type: "mcpApp", props: { openGate: "" } });
      } catch (err) {
        console.warn("パネルの印を消せませんでした:", err);
      }
    }
  };
  if (aiPlaced && autoLoad && !opened && (isHtml || (!serverEmpty && !editing && panel))) {
    return isHtml ? (
      <McpAppBlockGate
        server={t("customBlock.html.label")}
        tool={safeBlockName(props.tool) || t("customBlock.html.label")}
        input={parseHtmlBlockInput(props.input) ?? undefined}
        kind="html"
        note={t("mcpApp.gateNoteAiHtml")}
        onOpen={openGated}
      />
    ) : (
      <McpAppBlockGate server={panel!.server} tool={panel!.tool} input={panel!.input} note={t("mcpApp.gateNoteAi")} onOpen={openGated} />
    );
  }
  if (isHtml) {
    return <HtmlBlockView props={props} editor={editor} blockId={blockId} canEdit={canSetup} openedByParent={opened} />;
  }

  // 設定の状態（server が空、または「入力を変える」を押したとき）。他人のノートでは出さない
  if (serverEmpty || (editing && canSetup)) {
    if (!canSetup) {
      return (
        <div className="w-full rounded-md border border-border p-2 text-xs text-muted-foreground" contentEditable={false}>
          {t("mcpApp.setup.emptyShared")}
        </div>
      );
    }
    const setup = (
      <McpAppSetup
        deps={setupDeps ?? liveSetupDeps(editor, aiAvailable)}
        initial={
          panel
            ? {
                server: drawName ?? panel.server,
                tool: panel.tool,
                input: panel.input,
                sources: trustedSources,
                ...(redrawText ? { overrideText: redrawText } : {}),
              }
            : undefined
        }
        onDone={async (next, extra) => {
          // 静止画は素材に保存して id を持つ（保存先を持たないエディタでは静止画なしで残す）。相手の手掛かりも残す
          const blockProps = await buildMcpAppBlockProps(next, getMcpAppUploadCallback(editor), getMcpServers());
          if (!editor || !blockId) throw new Error("editor is not ready");
          // AI に埋めてもらわずに描き直したときは、前の記録を消す（記録は今の入力についてだけ）
          const aiFill = extra?.aiFill ? stringifyAiFill(extra.aiFill) : "";
          // サーバーか道具が変わったら、前の高さは持ち越さない（入力だけ変えたときは残す）
          const target = panel && (panel.server !== next.server || panel.tool !== next.tool) ? { panelHeight: "" } : {};
          // 自分で描き直したものは、外の AI が置いた印を外す
          // 表から入れた欄の出どころと、相手の名乗り（名前と版）。無ければ前の記録を消す（記録は今の入力についてだけ）
          const inputSources = stringifyInputSources(extra?.sources ?? []);
          const serverReport = stringifyServerReport(extra?.serverReport);
          editor.updateBlock(blockId, {
            type: "mcpApp",
            props: { ...blockProps, aiFill, inputSources, serverReport, openGate: "", ...target },
          });
          setEditing(false);
          setRedrawText(null);
        }}
        onCancel={
          panel && editing
            ? () => {
                setEditing(false);
                setRedrawText(null);
              }
            : undefined
        }
      />
    );
    // 置いた直後（まだ何も選んでいない）は、作り方を選ぶタイル（AI に作ってもらう・自作の HTML・つないだツール）
    if (serverEmpty) {
      return <CustomBlockSetupTiles editor={editor} blockId={blockId!} toolSetup={setup} />;
    }
    // 入力を変えるとき（サーバーが入っている）は、タイルを出さず設定の欄を直接出す
    return (
      <div className="w-full" contentEditable={false}>
        {panel && <CustomBlockCaption kind="tool" name={panel.tool} label={panel.server} />}
        <div className={CUSTOM_BLOCK_FRAME}>{setup}</div>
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
  // 共有フォルダの他人のノートでは、押すまでパネルを読み込まない（サーバーへの接続も起きない）。
  if (!autoLoad && !opened) {
    return (
      <McpAppBlockGate
        server={panel.server}
        tool={panel.tool}
        input={panel.input}
        onOpen={openGated}
      />
    );
  }
  // 手掛かりで探している間（名前が設定に無いときだけ。すぐ終わる）
  if (!drawPanel) {
    return (
      <div className="w-full" contentEditable={false}>
        <CustomBlockCaption kind="tool" name={panel.tool} label={panel.server} />
        <div className={`${CUSTOM_BLOCK_FRAME} text-xs text-muted-foreground`}>{t("mcpApp.server.resolving")}</div>
      </div>
    );
  }
  // 保存した名前で読めなかったとき、理由の 1 行の代わりに「どの接続で開くか」を出す
  const chooser =
    serverState.kind === "choose" && !chosenOk ? (
      <McpAppServerChooser
        saved={panel.server}
        candidates={serverState.candidates}
        matched={serverState.matched}
        persist={canSetup}
        onChoose={(name) => {
          setChosen(name);
          if (!canSetup) return;
          // 自分のノート: 選んだ接続の名前と手掛かりをブロックに残す（次からは名前で一致する）。
          // 手掛かりはサーバー側と同じく、その名前の先頭の有効な接続から作る
          void serverHintOf(getEnabledMcpServers().find((s) => s.name === name)).then((serverHint) => {
            // 待つ間に読み取り専用になった・ブロックが消えた・別の接続になったときは書かない
            if (editor.isEditable === false || !editor.getBlock?.(blockId!)) return;
            const current = editor.getBlock(blockId!)?.props?.server;
            if (current !== panel.server) return;
            try {
              editor.updateBlock(blockId!, { type: "mcpApp", props: { server: name, serverHint } });
            } catch (err) {
              console.warn("選んだ接続をブロックに残せませんでした:", err);
            }
          });
        }}
      />
    ) : null;
  const openedAs = drawPanel.server === panel.server ? null : chosenOk ? "chosen" : "hint";
  const changeLabel = t("mcpApp.changeInput");
  return (
    <div className="w-full" contentEditable={false}>
      <CustomBlockCaption kind="tool" name={panel.tool} label={drawPanel.server}>
        {canSetup && <McpAppExtractButton props={props} tool={panel.tool} editor={editor} blockId={blockId!} />}
        {canSetup && (
          <button
            type="button"
            onClick={() => setEditing(true)}
            aria-label={changeLabel}
            data-tooltip={changeLabel}
            className={CAPTION_ICON_BUTTON}
            data-test="mcpAppChangeInput"
          >
            <SlidersHorizontal size={11} strokeWidth={2} />
          </button>
        )}
      </CustomBlockCaption>
      <div className={CUSTOM_BLOCK_FRAME}>
        {openedAs && (
          <McpAppServerOpenedAs
            saved={panel.server}
            current={drawPanel.server}
            how={openedAs}
            onRechoose={openedAs === "chosen" ? () => setChosen(null) : undefined}
          />
        )}
        {aiFill && <McpAppAiFillNote fill={aiFill} />}
        <McpAppSourceNote
          // 照らす前・照らさない他人のノートでは、記録を確かめられないので出どころは出さない
          sources={sourceStatuses ? trustedSources : []}
          statuses={sourceStatuses}
          serverReport={serverReport}
          onRedraw={
            canSetup
              ? () => {
                  const text: Record<string, string> = {};
                  for (const s of sourceStatuses ?? []) if (s.state === "changed") ownSet(text, s.field, s.text);
                  setRedrawText(text);
                  setEditing(true);
                }
              : undefined
          }
        />
        <McpAppPanel
          fill
          savedHeight={parsePanelHeight(props.panelHeight)}
          onHeightChange={savePanelHeight(editor, blockId)}
          panel={drawPanel}
          renderUnavailable={(reason) => (
            // 静止画が無くても入力は添える（サーバーが無くても、何を描いたブロックかが読める）
            <McpAppBlockFallback
              server={drawPanel.server}
              tool={panel.tool}
              reason={reason}
              input={panel.input}
              snapshotFileId={snapshotFileId || undefined}
              notice={reason === "resource-failed" ? chooser : null}
            />
          )}
          renderDeclined={({ tool, retry }) => (
            // 開いただけで断ったときは、保存した入力と結果で見せる（赤いエラーの画面にしない）
            <McpAppDeclinedView
              tool={tool}
              input={panel.input}
              result={panel.result}
              snapshotFileId={snapshotFileId || undefined}
              onRetry={retry}
            />
          )}
        />
      </div>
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
      /** 画面の出どころ（"" か "server" は MCP サーバーの道具、"html" は素材として保存した自作の HTML） */
      source: { default: "" },
      /** 自作の HTML の素材の id（source が "html" のとき） */
      htmlFileId: { default: "" },
      /** 結果を残したときの HTML の中身の SHA-256（素材があとで書き換わったら分かるように） */
      htmlSha256: { default: "" },
      /** 自作の HTML に渡す、同じノートの表の選び（JSON 文字列: {"v":1,"noteId","sha","ids"}、ids は 3 つまで。このノート × この HTML のときだけ有効。無ければ ""。表の中身は保存しない） */
      htmlTables: { default: "" },
      /** 利用者が取っ手で決めたパネルの高さ（px の文字列。"" は画面に任せる） */
      panelHeight: { default: "" },
      /** "ai" = 外の AI が MCP（create_note / propose_note_revision）で置いた。利用者が「画面を開く」を押すまで読み込まない */
      openGate: { default: "" },
      /** 相手のサーバーを見分ける手掛かり（"h1:" + SHA-256 の先頭 32 桁。URL・パッケージ名から作る。無ければ ""） */
      serverHint: { default: "" },
      /** 「表の列から」で埋めた欄の出どころ（JSON 文字列: {"v":1,"sources":[{field,block,column,col,numeric,sha}]}。表の中身は持たない。無ければ ""） */
      inputSources: { default: "" },
      /** 描いたときに相手のサーバーが名乗った名前と版（JSON 文字列: {"name","version"}。名乗らなければ ""） */
      serverReport: { default: "" },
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
        <strong>{String(props.block.props.tool)}</strong>
        {props.block.props.server ? `（${String(props.block.props.server)}）` : ""}
      </p>
    ),
  },
);
