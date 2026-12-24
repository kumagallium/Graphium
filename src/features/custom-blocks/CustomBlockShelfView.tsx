// カスタムブロックの「棚」（HTML の素材を名前ごとに見る画面。メイン領域に開く）
//
// 設計判断:
// - 保存形式は足さない。素材の索引にある HTML の素材（どれもブロックにできる）を、名前でまとめて見せるだけ（shelf.ts）。
//   同じ名前の素材は「版」。ノートのブロックは素材の fileId を覚えているので、棚で版が増えても
//   ノートの中身は勝手には変わらない（ブロックの「新しい版があります」で、利用者が選んで切り替える）。
// - 行を押すと右に詳細。選んだ版を動くプレビューで見られる（入力しても何も保存しない）。
//   プレビューは押さずに動く: 手元の素材だけを、ノートのブロックと同じ隔離枠（外へ通信しない）で動かし、結果は捨てるため。
// - 説明は、見えている行の分だけ・同時に 4 件まで HTML の書き置きから読む（description-loader.ts）。
// - 状態の持ち主（素材の保存・アーカイブ・新しいノートの作成）は呼び出し側（note-app）。ここは表示と確認まで。
//   書き込みの口（onUploadHtml / onArchive / onCreateNote）が無いときは、その操作のボタンを出さない。
// - 「AI に直してもらう」は作らない: ノートなしチャットは素材（HTML）を添付できず、HTML を渡せないまま頼むと
//   AI が作り直してしまうため（docs/ARCHITECTURE.md の mcpApp の節）。

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AppWindow, ArrowDown, ArrowUp, ChevronLeft, FileText, MoreHorizontal, Search, Upload, X } from "lucide-react";
import { Dropdown, type DropdownPosition } from "@ui/dropdown";
import { IconButton } from "@ui/icon-button";
import { MenuItem } from "@ui/menu-item";
import { useT } from "../../i18n";
import type { GraphiumDocument } from "../../lib/document-types";
import { downloadBlob } from "../../lib/download-file";
import { confirmAction } from "../../ui/confirm-dialog";
import { McpAppPanel } from "../mcp-apps/McpAppPanel";
import type { MediaIndexEntry } from "../asset-browser/media-index";
import { loadHtmlMaterial } from "../../blocks/mcp-app/html-source";
import {
  buildHtmlCustomBlockNoteDocument,
  fileNameFor,
  htmlCustomBlockPropsForMaterial,
} from "../../blocks/mcp-app/html-keep";
import { HTML_BLOCK_MAX_BYTES, htmlBlockName } from "./html-block";
import { createDescriptionLoader, type DescriptionLoader } from "./description-loader";
import { formatShelfDate, groupShelf, shelfNameForBlock, shelfNameOf, type ShelfEntry } from "./shelf";

/** 棚が使うノートの情報（生きているノートだけ。ゴミ箱・アーカイブは渡さない） */
export type ShelfNote = { noteId: string; title: string };

export type CustomBlockShelfViewProps = {
  /** ホームへ戻る */
  onBack: () => void;
  /** 素材の索引のエントリ（HTML でないものが混ざってよい） */
  media: readonly MediaIndexEntry[];
  /** 生きているノート（使っているノートの数と題の判定に使う） */
  notes: ShelfNote[];
  /** ノートを開く */
  onOpenNote: (noteId: string) => void;
  /** HTML を素材として保存する（無ければ「HTML を取り込む」を出さない） */
  onUploadHtml?: (file: File) => Promise<{ fileId: string; /** 同じ中身の素材がもうあった（新しい版は作られていない） */ duplicate?: boolean }>;
  /** 素材をアーカイブする（無ければ「しまう」を出さない。確認はこの画面で済ませてある） */
  onArchive?: (entries: MediaIndexEntry[]) => void | Promise<void>;
  /** 新しいノートを作って開く（無ければ「新しいノートに置く」を出さない） */
  onCreateNote?: (doc: GraphiumDocument) => Promise<void>;
  /** ストーリー・テスト用の差し替え */
  loadHtml?: (fileId: string) => Promise<string>;
  /** 最初から開いておく名前（ストーリー・テスト用） */
  initialSelectedName?: string;
  /** プレビューの差し替え（隔離枠が動かない Storybook 用。無ければ McpAppPanel で動かす） */
  renderPreview?: (html: string, name: string) => ReactNode;
};

type SortKey = "name" | "versions" | "used" | "updated";
type Notice = "duplicate" | "tooLarge" | "importFailed" | "newNoteFailed" | "exportFailed" | null;

const NOTICE_KEY: Record<Exclude<Notice, null>, string> = {
  duplicate: "customBlockShelf.importDuplicate",
  tooLarge: "customBlockShelf.importTooLarge",
  importFailed: "customBlockShelf.importFailed",
  newNoteFailed: "customBlockShelf.newNoteFailed",
  exportFailed: "customBlockShelf.exportFailed",
};

/** 行の下の説明（行が見えたときだけ読む） */
function ShelfDescription({ fileId, loader }: { fileId: string; loader: DescriptionLoader }) {
  const ref = useRef<HTMLDivElement>(null);
  const [text, setText] = useState<string | null | undefined>(() => loader.peek(fileId));
  useEffect(() => {
    const known = loader.peek(fileId);
    if (known !== undefined) {
      setText(known);
      return;
    }
    setText(undefined);
    let cancelled = false;
    const start = () => {
      void loader.request(fileId).then((d) => {
        if (!cancelled) setText(d);
      });
    };
    const el = ref.current;
    // 見えているかを測れない環境では、すぐ読む
    if (typeof IntersectionObserver === "undefined" || !el) {
      start();
      return () => {
        cancelled = true;
      };
    }
    const io = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) {
        io.disconnect();
        start();
      }
    });
    io.observe(el);
    return () => {
      cancelled = true;
      io.disconnect();
    };
  }, [fileId, loader]);
  return (
    <div ref={ref} className="mt-0.5 min-h-[14px] truncate text-[11px] text-muted-foreground" title={text ?? undefined} data-testid="shelf-description">
      {text ?? ""}
    </div>
  );
}

/** 詳細の動くプレビュー（選んだ版の HTML。入力しても何も保存しない） */
function ShelfPreview({
  fileId,
  name,
  loadHtml,
  renderPreview,
}: {
  fileId: string;
  name: string;
  loadHtml: (fileId: string) => Promise<string>;
  renderPreview?: (html: string, name: string) => ReactNode;
}) {
  const t = useT();
  const [state, setState] = useState<{ status: "loading" } | { status: "failed" } | { status: "ready"; html: string }>({ status: "loading" });
  useEffect(() => {
    let cancelled = false;
    setState({ status: "loading" });
    loadHtml(fileId).then(
      (html) => {
        if (!cancelled) setState({ status: "ready", html });
      },
      () => {
        if (!cancelled) setState({ status: "failed" });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [fileId, loadHtml]);
  const panel = useMemo(() => ({ server: "", tool: name, resourceUri: "", input: {} }), [name]);
  // 画面の中の入力・結果は受けて捨てる（棚では何も保存しない）
  const htmlSource = useMemo(() => (state.status === "ready" ? { html: state.html, onOutput: () => {} } : undefined), [state]);
  return (
    <div className="rounded-lg border border-border bg-card p-2" data-testid="shelf-preview">
      {state.status === "loading" && <div className="text-xs text-muted-foreground">{t("customBlockShelf.previewLoading")}</div>}
      {state.status === "failed" && (
        <div className="text-xs text-muted-foreground" role="note">
          {t("customBlockShelf.previewFailed")}
        </div>
      )}
      {htmlSource &&
        (renderPreview && state.status === "ready" ? (
          renderPreview(state.html, name)
        ) : (
          <McpAppPanel key={fileId} panel={panel} htmlSource={htmlSource} fill />
        ))}
    </div>
  );
}

export function CustomBlockShelfView({
  onBack,
  media,
  notes,
  onOpenNote,
  onUploadHtml,
  onArchive,
  onCreateNote,
  loadHtml = loadHtmlMaterial,
  initialSelectedName,
  renderPreview,
}: CustomBlockShelfViewProps) {
  const t = useT();
  const [query, setQuery] = useState("");
  const [sortKey, setSortKey] = useState<SortKey>("updated");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc");
  const [selectedName, setSelectedName] = useState<string | null>(initialSelectedName ?? null);
  const [versionId, setVersionId] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ entry: ShelfEntry<MediaIndexEntry>; pos: DropdownPosition } | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const loader = useMemo(() => createDescriptionLoader(loadHtml), [loadHtml]);
  const groups = useMemo(() => groupShelf(media), [media]);
  const titleOf = useMemo(() => new Map(notes.map((n) => [n.noteId, n.title])), [notes]);
  const liveIds = (ids: string[]) => ids.filter((id) => titleOf.has(id));

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = q ? groups.filter((g) => g.name.toLowerCase().includes(q)) : groups;
    const dir = sortDir === "desc" ? -1 : 1;
    // groups は更新の新しい順。同じ値のときはその並びを保つ（安定ソート）
    const order = new Map(list.map((g, i) => [g.name, i]));
    return [...list].sort((a, b) => {
      let cmp = 0;
      if (sortKey === "name") cmp = a.name.localeCompare(b.name);
      else if (sortKey === "versions") cmp = a.versions.length - b.versions.length;
      else if (sortKey === "used") cmp = liveIds(a.usedNoteIds).length - liveIds(b.usedNoteIds).length;
      else cmp = (order.get(b.name) ?? 0) - (order.get(a.name) ?? 0);
      return cmp * dir || (order.get(a.name) ?? 0) - (order.get(b.name) ?? 0);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [groups, query, sortKey, sortDir, titleOf]);

  const selected = selectedName ? (groups.find((g) => g.name === selectedName) ?? null) : null;
  // 開いたまとまりが無くなった（しまった等）ら、詳細は閉じる
  useEffect(() => {
    if (selectedName && !groups.some((g) => g.name === selectedName)) setSelectedName(null);
  }, [groups, selectedName]);
  const version = selected ? (selected.versions.find((v) => v.fileId === versionId) ?? selected.latest) : null;

  const select = (name: string) => {
    setSelectedName(name);
    setVersionId(null);
  };

  const handleSort = (key: SortKey) => {
    if (key === sortKey) setSortDir((d) => (d === "desc" ? "asc" : "desc"));
    else {
      setSortKey(key);
      setSortDir(key === "name" ? "asc" : "desc");
    }
  };
  const sortMark = (key: SortKey) =>
    sortKey === key ? (sortDir === "desc" ? <ArrowDown size={11} className="ml-0.5 inline" /> : <ArrowUp size={11} className="ml-0.5 inline" />) : null;

  const handleImport = async (file: File) => {
    if (!onUploadHtml) return;
    setNotice(null);
    if (file.size > HTML_BLOCK_MAX_BYTES) {
      setNotice("tooLarge");
      return;
    }
    setBusy(true);
    try {
      const html = await file.text();
      // 名前の書き置きは要らない（どの HTML もブロックにできる）。名前は 書き置き → <title> → ファイル名
      const name = htmlBlockName(html, file.name);
      // 名前でまとまるよう、ファイル名は名前から付け直す（ブロックを置くときと同じ付け方）
      const saved = await onUploadHtml(new File([html], fileNameFor(name), { type: "text/html" }));
      if (saved.duplicate) {
        // 同じ中身の素材がもうある: 新しい版は作らず、その素材のまとまりをその版で開く
        setNotice("duplicate");
        const existing = media.find((m) => m.fileId === saved.fileId);
        if (existing && !existing.archivedAt) {
          setSelectedName(shelfNameOf(existing.name || existing.fileId) || existing.fileId);
          setVersionId(saved.fileId);
        }
        return;
      }
      select(shelfNameForBlock(name));
    } catch {
      setNotice("importFailed");
    } finally {
      setBusy(false);
    }
  };

  const handleNewNote = async (entry: MediaIndexEntry) => {
    if (!onCreateNote) return;
    setNotice(null);
    setBusy(true);
    try {
      const html = await loadHtml(entry.fileId);
      // 再アップロードしない: 既存の素材の fileId をそのまま使う
      const props = await htmlCustomBlockPropsForMaterial(html, entry.fileId, entry.name);
      await onCreateNote(buildHtmlCustomBlockNoteDocument(props));
    } catch {
      setNotice("newNoteFailed");
    } finally {
      setBusy(false);
    }
  };

  const handleExport = async (entry: MediaIndexEntry, name: string) => {
    setNotice(null);
    setBusy(true);
    try {
      const html = await loadHtml(entry.fileId);
      await downloadBlob(new Blob([html], { type: "text/html" }), fileNameFor(name));
    } catch {
      setNotice("exportFailed");
    } finally {
      setBusy(false);
    }
  };

  const handleArchive = async (group: ShelfEntry<MediaIndexEntry>) => {
    if (!onArchive) return;
    if (!(await confirmAction(t("customBlockShelf.archiveConfirm", { name: group.name }), {
      // 削除ではないので赤いボタンにしない。押すと何が起きるかをボタンの文言でも示す
      confirmLabel: t("customBlockShelf.action.archive"),
    }))) return;
    await onArchive(group.versions);
  };

  const openMenu = (entry: ShelfEntry<MediaIndexEntry>, button: HTMLElement) => {
    const rect = button.getBoundingClientRect();
    setMenu({ entry, pos: { top: rect.bottom + 4, left: rect.right - 220, anchorRect: rect } });
  };

  const usedLive = selected ? liveIds(selected.usedNoteIds) : [];

  return (
    <div className="flex h-full" data-testid="custom-block-shelf">
      <div className="flex min-w-0 flex-1 flex-col">
        {/* 見出しの行 */}
        <div className="flex items-center gap-3 border-b border-border px-4 py-3">
          <IconButton size="sm" aria-label={t("nav.back")} onClick={onBack} data-testid="shelf-back">
            <ChevronLeft />
          </IconButton>
          <AppWindow size={16} className="text-primary" />
          <span className="text-sm font-semibold text-foreground">{t("customBlockShelf.title")}</span>
          <span className="text-xs text-muted-foreground" data-testid="shelf-count">
            ({rows.length})
          </span>
          <div className="flex-1" />
          {onUploadHtml && (
            <>
              <button
                type="button"
                data-testid="shelf-import"
                disabled={busy}
                onClick={() => fileRef.current?.click()}
                className="flex items-center gap-1 rounded border border-border bg-background px-2.5 py-1 text-xs text-foreground transition-colors hover:bg-muted disabled:opacity-50"
              >
                <Upload size={12} />
                {t("customBlockShelf.import")}
              </button>
              <input
                ref={fileRef}
                type="file"
                accept=".html,.htm,text/html"
                data-testid="shelf-import-input"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  e.target.value = "";
                  if (f) void handleImport(f);
                }}
              />
            </>
          )}
        </div>

        <div className="flex items-center gap-2 px-4 py-2">
          <div className="relative w-[260px] max-w-full">
            <Search size={12} className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-muted-foreground" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t("customBlockShelf.search")}
              aria-label={t("customBlockShelf.search")}
              data-testid="shelf-search"
              className="w-full rounded-md border border-border bg-background py-1 pl-7 pr-2 text-xs text-foreground"
            />
          </div>
          {notice && (
            <span
              className={`text-xs ${notice === "duplicate" ? "text-muted-foreground" : "text-red-600"}`}
              role={notice === "duplicate" ? "status" : "alert"}
              data-testid="shelf-notice"
            >
              {t(NOTICE_KEY[notice])}
            </span>
          )}
        </div>

        <div className="flex-1 overflow-auto px-2">
          {groups.length === 0 ? (
            <div className="px-6 py-12 text-center text-sm text-muted-foreground" data-testid="shelf-empty">
              {t("customBlockShelf.empty")}
            </div>
          ) : rows.length === 0 ? (
            <div className="py-12 text-center text-sm text-muted-foreground">{t("customBlock.picker.noMatch")}</div>
          ) : (
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border bg-secondary text-left text-xs font-semibold text-secondary-foreground">
                  <th className="cursor-pointer px-3 py-2 hover:text-foreground" onClick={() => handleSort("name")}>
                    {t("customBlockShelf.col.name")}
                    {sortMark("name")}
                  </th>
                  <th className="w-[64px] cursor-pointer px-3 py-2 hover:text-foreground" onClick={() => handleSort("versions")}>
                    {t("customBlockShelf.col.versions")}
                    {sortMark("versions")}
                  </th>
                  <th className="w-[150px] cursor-pointer whitespace-nowrap px-3 py-2 hover:text-foreground" onClick={() => handleSort("used")}>
                    {t("customBlockShelf.col.used")}
                    {sortMark("used")}
                  </th>
                  <th className="w-[120px] cursor-pointer px-3 py-2 hover:text-foreground" onClick={() => handleSort("updated")}>
                    {t("customBlockShelf.col.updated")}
                    {sortMark("updated")}
                  </th>
                  <th className="w-[44px] px-3 py-2" />
                </tr>
              </thead>
              <tbody>
                {rows.map((g) => {
                  const used = liveIds(g.usedNoteIds).length;
                  const isSelected = selectedName === g.name;
                  return (
                    <tr
                      key={g.name}
                      data-testid="shelf-row"
                      data-selected={isSelected ? "" : undefined}
                      aria-selected={isSelected}
                      className={`cursor-pointer border-b border-border transition-colors ${isSelected ? "bg-primary/5" : "hover:bg-muted/50"}`}
                      onClick={(e) => {
                        if ((e.target as HTMLElement).closest("button, input, a")) return;
                        select(g.name);
                      }}
                    >
                      <td className="px-3 py-2 align-top">
                        <button
                          type="button"
                          data-testid="shelf-row-open"
                          onClick={() => select(g.name)}
                          className="block max-w-full truncate text-left font-medium text-foreground hover:underline"
                        >
                          {g.name}
                        </button>
                        <ShelfDescription fileId={g.latest.fileId} loader={loader} />
                      </td>
                      <td className="px-3 py-2 align-top text-xs tabular-nums text-muted-foreground">{g.versions.length}</td>
                      <td className="px-3 py-2 align-top text-xs">
                        {used > 0 ? (
                          <span className="text-primary">{t("customBlockShelf.usedCount", { n: String(used) })}</span>
                        ) : (
                          <span className="text-muted-foreground">—</span>
                        )}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 align-top text-xs tabular-nums text-muted-foreground">{formatShelfDate(g.updatedAt)}</td>
                      <td className="px-2 py-1.5 align-top">
                        <IconButton
                          size="sm"
                          aria-label={t("customBlockShelf.menu", { name: g.name })}
                          data-testid="shelf-row-menu"
                          onClick={(e) => openMenu(g, e.currentTarget)}
                        >
                          <MoreHorizontal />
                        </IconButton>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {/* 詳細（動くプレビュー・版・使っているノート） */}
      {selected && version && (
        <aside className="w-[400px] shrink-0 overflow-auto border-l border-border bg-card" data-testid="shelf-detail" aria-label={selected.name}>
          <div className="flex items-center gap-2 border-b border-border px-4 py-3">
            <AppWindow size={14} className="text-muted-foreground" />
            <span className="min-w-0 truncate text-sm font-medium text-foreground">{selected.name}</span>
            <IconButton size="sm" className="ml-auto" aria-label={t("customBlockShelf.close")} onClick={() => setSelectedName(null)} data-testid="shelf-detail-close">
              <X />
            </IconButton>
          </div>
          <div className="space-y-4 px-4 py-3">
            <ShelfPreview fileId={version.fileId} name={selected.name} loadHtml={loadHtml} renderPreview={renderPreview} />
            <div className="flex flex-wrap gap-1.5">
              {onCreateNote && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleNewNote(version)}
                  data-testid="shelf-new-note"
                  className="flex items-center gap-1 rounded-lg border border-primary/40 bg-primary/10 px-2 py-1 text-xs text-primary transition-colors hover:bg-primary/15 disabled:opacity-60"
                >
                  {t("customBlockShelf.action.newNote")}
                </button>
              )}
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleExport(version, selected.name)}
                data-testid="shelf-export"
                className="flex items-center gap-1 rounded-lg border border-border px-2 py-1 text-xs text-foreground transition-colors hover:bg-muted disabled:opacity-60"
              >
                {t("customBlockShelf.action.export")}
              </button>
              {onArchive && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleArchive(selected)}
                  data-testid="shelf-archive"
                  className="flex items-center gap-1 rounded-lg border border-border px-2 py-1 text-xs text-foreground transition-colors hover:bg-muted disabled:opacity-60"
                >
                  {t("customBlockShelf.action.archive")}
                </button>
              )}
            </div>
            <div>
              <div className="mb-1 text-xs font-semibold text-muted-foreground">{t("customBlockShelf.versions", { n: String(selected.versions.length) })}</div>
              {selected.versions.map((v) => {
                const n = liveIds([...new Set(v.usedIn.map((u) => u.noteId))]).length;
                return (
                  <button
                    key={v.fileId}
                    type="button"
                    data-testid="shelf-version"
                    aria-pressed={v.fileId === version.fileId}
                    onClick={() => setVersionId(v.fileId)}
                    className={`flex w-full items-center gap-2 border-b border-border px-1 py-1.5 text-left text-xs last:border-b-0 hover:bg-muted/50 ${
                      v.fileId === version.fileId ? "bg-primary/5" : ""
                    }`}
                  >
                    <span className="tabular-nums text-foreground">{formatShelfDate(v.uploadedAt)}</span>
                    {v.fileId === selected.latest.fileId && (
                      <span className="rounded-full bg-primary/10 px-1.5 text-[11px] leading-[18px] text-primary">{t("customBlockShelf.latest")}</span>
                    )}
                    <span className="ml-auto text-muted-foreground">
                      {n > 0
                        ? t(n === 1 ? "customBlockShelf.versionUsed.one" : "customBlockShelf.versionUsed", { n: String(n) })
                        : t("customBlockShelf.versionNotUsed")}
                    </span>
                  </button>
                );
              })}
            </div>
            {usedLive.length > 0 && (
              <div>
                <div className="mb-1 text-xs font-semibold text-muted-foreground">{t("customBlockShelf.usedNotes", { n: String(usedLive.length) })}</div>
                {usedLive.map((id) => (
                  <button
                    key={id}
                    type="button"
                    data-testid="shelf-used-note"
                    onClick={() => onOpenNote(id)}
                    className="flex w-full items-center gap-2 py-1 text-left text-xs text-primary hover:underline"
                  >
                    <FileText size={12} className="shrink-0" />
                    <span className="truncate">{titleOf.get(id) || id}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </aside>
      )}

      {/* 行の ⋯ メニュー */}
      {menu && (
        <Dropdown position={menu.pos} onClose={() => setMenu(null)} minWidth={220} className="py-1">
          {onCreateNote && (
            <MenuItem
              disabled={busy}
              onClick={() => {
                const g = menu.entry;
                setMenu(null);
                void handleNewNote(g.latest);
              }}
            >
              {t("customBlockShelf.action.newNote")}
            </MenuItem>
          )}
          <MenuItem
            disabled={busy}
            onClick={() => {
              const g = menu.entry;
              setMenu(null);
              void handleExport(g.latest, g.name);
            }}
          >
            {t("customBlockShelf.action.export")}
          </MenuItem>
          {onArchive && (
            <MenuItem
              className="text-red-600"
              onClick={() => {
                const g = menu.entry;
                setMenu(null);
                void handleArchive(g);
              }}
            >
              {t("customBlockShelf.action.archive")}
            </MenuItem>
          )}
        </Dropdown>
      )}
    </div>
  );
}
