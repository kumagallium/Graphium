// サイドバーの「フォルダ」ツリー。実体は noteContexts（文脈ラベル）で、
// エクスプローラーのフォルダのように見せる（design.md 決定事項 2026-08-31）。
//
// - 行クリック = フォルダを開く（ノート一覧をその文脈で絞り込む）。子があれば同時に展開
// - シェブロン = 開閉のみ（選択しない）
// - 「＋ 新しいフォルダ」= インライン入力。"親/子" 記法で 2 階層まで（validateFolderPath）
// - 親フォルダのホバー時の「＋」= そのフォルダの中に子を作る（スラッシュを手で打たせない）。
//   2 階層制約により子フォルダには出さない
// - その場での名前変更（鉛筆アイコン / 名前のダブルクリック / 選択中に Enter）。
//   確定規則は右クリックメニュー（FolderMenu）の名前変更と同じ — 階層は動かさず葉だけ差し替える
// - 右クリック = 名前の変更・削除（メニュー本体は FolderMenu、ここは入口だけ）
// - ノートのドロップを受け付ける（一覧のタイトルからドラッグ）。Ctrl / Cmd で「出ずに入る」
//   このコンポーネントはツリーの見た目とナビゲーションだけを担い、
//   フォルダ削除＝タグ剥がし等のデータ操作は呼び出し側の責務にする

import { cleanFolderPath } from "../../lib/folder-path";
import { ChevronDown, ChevronRight, FileText, Folder, FolderOpen, Pencil, Plus, Share2 } from "lucide-react";
import { useEffect, useMemo, useState, useRef } from "react";
import { useT } from "../../i18n";
import { useImeEnterGuard } from "@/hooks/use-ime-enter-guard";
import { buildFolderTree, sharedCountsByFolder, splitFolderPath, validateFolderPath, UNFILED_PATH, type FolderNode } from "./folder-tree-model";
import { FOLDER_DRAG_MIME, readDraggedNoteIds } from "./folder-drop";
import {
  FOLDER_MORE_ATTR,
  FOLDER_PATH_ATTR,
  FOLDER_TREE_ATTR,
  TOUCH_FOLDER_DRAG_EVENT,
  type TouchFolderDragDetail,
} from "./touch-folder-drag";
import { TrustMark } from "../source-trust/TrustMark";
import { resolveFolderTrust, type TrustMarks } from "../source-trust/trust";

export { UNFILED_PATH };

/** 「残りを表示」の開閉を覚える localStorage キー（"1" = 全部出す） */
const SHOW_ALL_STORAGE_KEY = "graphium-sidebar-folders-show-all";

function readShowAll(): boolean {
  try {
    return localStorage.getItem(SHOW_ALL_STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

function writeShowAll(value: boolean): void {
  try {
    localStorage.setItem(SHOW_ALL_STORAGE_KEY, value ? "1" : "0");
  } catch {
    /* ignore */
  }
}

export type FolderTreeProps = {
  /** 使用中フォルダと件数（aggregateNoteContexts の出力をそのまま渡す） */
  folders: readonly { value: string; count: number }[];
  /**
   * 共有フォルダに共有しているノートだけの集計（collectFolderSource の sharedFolders）。
   * 渡すと、共有しているノートがあるフォルダの件数の左に「共有 n」を出す
   */
  sharedFolders?: readonly { value: string; count: number }[];
  /** ノート 0 件の空フォルダ（appdata 由来の定義） */
  emptyFolders?: readonly string[];
  /** 未分類（文脈なし）ノートの件数。undefined なら未分類行を出さない */
  unfiledCount?: number;
  /** 選択中のフォルダ path（未分類は UNFILED_PATH、非選択は null） */
  selected?: string | null;
  onSelectFolder?: (path: string) => void;
  onSelectUnfiled?: () => void;
  /** 指定すると「＋ 新しいフォルダ」行を出す（作成の永続化は呼び出し側） */
  onCreateFolder?: (path: string) => void;
  /**
   * その場での名前変更を確定したとき。渡されたときだけ編集 UI（鉛筆・ダブルクリック・
   * 選択中の Enter）を出す。right-click メニュー（FolderMenu）の名前変更とは別経路。
   */
  onRenameFolder?: (from: string, to: string) => void;
  /**
   * ストーリー用: 初期状態から指定パスを編集中にする。実運用では渡さない
   * （note-app 側の配線では使わない想定）。
   */
  defaultEditingPath?: string;
  /**
   * ストーリー用: 編集中の初期入力値を上書きする（無効な値を見せるデモ用）。
   * defaultEditingPath とあわせてのみ意味を持つ。実運用では渡さない。
   */
  defaultEditingDraft?: string;
  /**
   * フォルダを右クリックしたとき（名前の変更・削除メニュー用）。
   * メニュー自体は呼び出し側が出す — ツリーは入口だけを持つ。
   */
  onFolderContextMenu?: (
    folder: { path: string; name: string; noteCount: number },
    position: { top: number; left: number },
  ) => void;
  /**
   * ノートがフォルダに落とされたとき。渡されたときだけドロップを受け付ける。
   * copy=true は Ctrl / Cmd を押しながら（今の場所から出ずに入る）。
   */
  onDropNotes?: (folderPath: string, noteIds: string[], copy: boolean) => void;
  /**
   * 最上位フォルダの表示上限。渡されて最上位の数がこれを超えるとき、先頭の maxTopLevel 件
   * （子は親と一緒）だけ描き、残りは「残り N 件を表示」で開く。未指定なら全部出す（従来どおり）。
   * 未分類と「＋ 新しいフォルダ」は上限に数えず常に出す。
   */
  maxTopLevel?: number;
  /**
   * フォルダに付けた「AI の扱い」の印（信頼できる・参照しない）。渡すと名前の右に印を出す。
   * 親の印は子にも効くので、子には薄い印を出す。
   */
  trustMarks?: TrustMarks;
};

// 行の外殻。シェブロン（開閉）と本体（選択）は別ボタンにするため
// interactive 要素を入れ子にせず、div がホバー/選択の見た目を持つ
const rowShellClass = (active: boolean) =>
  `relative flex items-center rounded transition-colors ${
    active
      ? "bg-primary/10 text-primary"
      : "text-sidebar-foreground/70 hover:bg-sidebar-accent hover:text-sidebar-foreground"
  }`;

export function FolderTree({
  folders,
  sharedFolders,
  emptyFolders,
  unfiledCount,
  selected,
  onSelectFolder,
  onSelectUnfiled,
  onCreateFolder,
  onRenameFolder,
  defaultEditingPath,
  defaultEditingDraft,
  onFolderContextMenu,
  onDropNotes,
  maxTopLevel,
  trustMarks,
}: FolderTreeProps) {
  const t = useT();
  const { compositionHandlers, isImeKey } = useImeEnterGuard();
  // サイドバーは中身の多い順（上位 8 件で畳むので、よく使うフォルダを上に出す）
  const tree = useMemo(() => buildFolderTree(folders, emptyFolders ?? [], "count"), [folders, emptyFolders]);
  const sharedCounts = useMemo(() => sharedCountsByFolder(sharedFolders ?? []), [sharedFolders]);

  // ドラッグ中に枠を出しているフォルダ（小文字 path キー）
  const [dropTarget, setDropTarget] = useState<string | null>(null);

  // 「残りを表示」の開閉（利用者の選択。localStorage に保存）
  const [showAll, setShowAll] = useState<boolean>(() => readShowAll());
  const changeShowAll = (value: boolean) => {
    setShowAll(value);
    writeShowAll(value);
  };

  // 上限を超えているとき（最上位が maxTopLevel 以上）だけ全部表示にする。
  // maxTopLevel 無しの呼び出しでは localStorage に一切書かない
  const revealAllIfLimited = () => {
    if (typeof maxTopLevel === "number" && tree.length >= maxTopLevel) changeShowAll(true);
  };

  // 展開状態（小文字 path キー）。既定は畳み、選択中フォルダの親だけ自動で開く
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  useEffect(() => {
    if (!selected || selected === UNFILED_PATH) return;
    const { parent } = splitFolderPath(selected);
    if (!parent) return;
    const key = parent.toLowerCase();
    setExpanded((prev) => {
      if (prev.has(key)) return prev;
      const next = new Set(prev);
      next.add(key);
      return next;
    });
  }, [selected]);

  const toggleExpand = (key: string) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  // インライン新規作成。creating = null なら閉、"" ならルート、"親名" ならその子を作る
  const [creating, setCreating] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [draftError, setDraftError] = useState<"invalid" | "tooDeep" | null>(null);
  const closeDraft = () => {
    setCreating(null);
    setDraft("");
    setDraftError(null);
  };
  const openDraftUnder = (parent: string) => {
    setDraft("");
    setDraftError(null);
    setCreating(parent);
    // 子を作るときは親を開いておく（作った直後に見えないと迷子になる）
    if (parent) {
      setExpanded((prev) => {
        const next = new Set(prev);
        next.add(parent.toLowerCase());
        return next;
      });
    }
  };
  /** 入力値を確定する。親配下なら "親/入力" に組み立ててから検証する */
  const commitDraft = () => {
    if (creating === null) return;
    const raw = draft.trim();
    if (!raw) {
      closeDraft();
      return;
    }
    const path = creating ? `${creating}/${raw}` : raw;
    const verdict = validateFolderPath(path);
    if (verdict !== "ok") {
      // raw は空でないので "empty" は返らないが、型を絞るためにフォールバックを置く
      setDraftError(verdict === "empty" ? "invalid" : verdict);
      return;
    }
    // 最上位に作ったフォルダが上限の外に落ちて「消えた」ように見えないよう、全部出す状態にする
    // （上限を超えるときだけ。足りているなら隠れないので何も書かない）
    revealAllIfLimited();
    onCreateFolder?.(cleanFolderPath(path));
    closeDraft();
  };

  const draftInput = (indent: boolean) => (
    <div className={`py-1 pr-2 ${indent ? "pl-9" : "px-2"}`}>
      <input
        autoFocus
        value={draft}
        placeholder={creating ? t("nav.folderNameChildPlaceholder") : t("nav.folderNamePlaceholder")}
        className="w-full text-sm px-1.5 py-0.5 rounded border border-sidebar-border bg-background outline-none focus:border-primary/50"
        onChange={(e) => {
          setDraft(e.target.value);
          setDraftError(null);
        }}
        onKeyDown={(e) => {
          // IME 変換確定の Enter では作成しない（WKWebView の確定順対策も含む）
          if (isImeKey(e)) return;
          if (e.key === "Enter") commitDraft();
          else if (e.key === "Escape") closeDraft();
        }}
        onBlur={closeDraft}
        {...compositionHandlers}
      />
      {draftError && (
        <p className="text-[11px] text-destructive mt-0.5">
          {t(draftError === "tooDeep" ? "nav.folderDepthLimit" : "nav.folderNameInvalid")}
        </p>
      )}
    </div>
  );

  // 触る端末の長押しドラッグ（touch-folder-drag）。見た目と落とす処理は PC のドラッグと同じ
  const rootRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const root = rootRef.current;
    if (!root || !onDropNotes) return;
    const handle = (e: Event) => {
      const detail = (e as CustomEvent<TouchFolderDragDetail>).detail;
      if (detail.type === "over") {
        setDropTarget(detail.path.toLowerCase());
      } else if (detail.type === "leave") {
        setDropTarget(null);
      } else if (detail.type === "expand") {
        if (detail.path === null) {
          setShowAll(true);
        } else {
          const key = detail.path.toLowerCase();
          setExpanded((prev) => (prev.has(key) ? prev : new Set(prev).add(key)));
        }
      } else {
        setDropTarget(null);
        onDropNotes(detail.path, detail.ids, false);
      }
    };
    root.addEventListener(TOUCH_FOLDER_DRAG_EVENT, handle);
    return () => root.removeEventListener(TOUCH_FOLDER_DRAG_EVENT, handle);
  }, [onDropNotes]);

  const selectedKey = selected && selected !== UNFILED_PATH ? selected.toLowerCase() : null;

  // その場での名前変更。editingPath = null なら編集していない。
  // defaultEditingPath/defaultEditingDraft はストーリー用の初期状態フックで、
  // 実運用（note-app 配線）では渡さない前提
  // 直前にクリックした行と時刻（ダブルクリックの 2 回目の click を見分ける）
  const lastClickRef = useRef<{ key: string; at: number } | null>(null);
  const [editingPath, setEditingPath] = useState<string | null>(defaultEditingPath ?? null);
  const [editDraft, setEditDraft] = useState<string>(() => {
    if (!defaultEditingPath) return "";
    if (defaultEditingDraft !== undefined) return defaultEditingDraft;
    return splitFolderPath(defaultEditingPath).leaf;
  });
  // defaultEditingDraft が最初から無効な値なら、ストーリーで「不正な名前を入れた直後」を
  // 再現するためエラー表示も初期状態に含める（実運用では defaultEditingDraft 自体を渡さない）
  const [editError, setEditError] = useState<boolean>(() => {
    if (!defaultEditingPath || defaultEditingDraft === undefined) return false;
    return defaultEditingDraft.includes("/") || validateFolderPath(defaultEditingDraft) !== "ok";
  });
  const editingKey = editingPath ? editingPath.toLowerCase() : null;

  const findNode = (path: string): FolderNode | null => {
    const key = path.toLowerCase();
    for (const n of tree) {
      if (n.path.toLowerCase() === key) return n;
      for (const c of n.children) {
        if (c.path.toLowerCase() === key) return c;
      }
    }
    return null;
  };

  const startEditing = (node: FolderNode) => {
    setEditingPath(node.path);
    setEditDraft(node.name);
    setEditError(false);
  };
  const closeEditing = () => {
    setEditingPath(null);
    setEditDraft("");
    setEditError(false);
  };
  /**
   * 編集を確定する。FolderMenu の commitRename と同じ規則 — 親はそのまま、葉だけ差し替える。
   * silent=true（blur 由来）のときは、無効な値でもエラーを出さず黙って取り消す。
   */
  const commitEditing = (opts?: { silent?: boolean }) => {
    if (editingPath === null) return;
    const node = findNode(editingPath);
    const next = editDraft.trim();
    if (!node || !next || next === node.name) {
      closeEditing();
      return;
    }
    // 末尾セグメントに "/" を書かれると階層が動いてしまうので弾く
    if (next.includes("/") || validateFolderPath(next) !== "ok") {
      if (opts?.silent) {
        closeEditing();
      } else {
        setEditError(true);
      }
      return;
    }
    const slash = editingPath.lastIndexOf("/");
    const nextPath = slash < 0 ? next : `${editingPath.slice(0, slash)}/${next}`;
    // 改名で並び順が変わり、隠れる側へ移って消えたように見えるのを防ぐ
    revealAllIfLimited();
    onRenameFolder?.(editingPath, nextPath);
    closeEditing();
  };

  const renderFolderRow = (node: FolderNode, isChild: boolean) => {
    const key = node.path.toLowerCase();
    const hasChildren = node.children.length > 0;
    const isOpen = expanded.has(key);
    const isActive = selectedKey === key;
    // 子フォルダを作れるのは root だけ（2 階層制約）
    const canAddChild = !isChild && !!onCreateFolder;
    const canRename = !!onRenameFolder;
    const isEditing = editingKey === key;
    const isDropTarget = dropTarget === key;
    // 行右端の絶対配置アクション数（＋ と 鉛筆）。件数を左へ逃がす幅の計算に使う
    const actionCount = (canAddChild ? 1 : 0) + (canRename ? 1 : 0);
    const folderTrust = resolveFolderTrust(node.path, trustMarks);
    return (
      <div
        key={node.path}
        className={`group ${rowShellClass(isActive)}${
          isDropTarget ? " ring-2 ring-primary/60 bg-primary/10" : ""
        }`}
        {...(onDropNotes ? { [FOLDER_PATH_ATTR]: node.path } : {})}
        onContextMenu={
          onFolderContextMenu
            ? (e) => {
                e.preventDefault();
                onFolderContextMenu(
                  { path: node.path, name: node.name, noteCount: node.totalCount },
                  { top: e.clientY, left: e.clientX },
                );
              }
            : undefined
        }
        {...(onDropNotes
          ? {
              onDragOver: (e: React.DragEvent) => {
                if (!e.dataTransfer.types.includes(FOLDER_DRAG_MIME)) return;
                // preventDefault しないとブラウザがドロップを拒否する
                e.preventDefault();
                e.dataTransfer.dropEffect = e.metaKey || e.ctrlKey ? "copy" : "move";
                setDropTarget(key);
              },
              onDragLeave: (e: React.DragEvent) => {
                // 子要素間の移動でも leave が飛ぶので、行の外に出たときだけ解除する
                if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
                setDropTarget((prev) => (prev === key ? null : prev));
              },
              onDrop: (e: React.DragEvent) => {
                const ids = readDraggedNoteIds(e.dataTransfer.getData(FOLDER_DRAG_MIME));
                setDropTarget(null);
                if (ids.length === 0) return;
                e.preventDefault();
                onDropNotes(node.path, ids, e.metaKey || e.ctrlKey);
              },
            }
          : {})}
      >
        {/* シェブロン列: root で子ありのときだけ開閉ボタン。それ以外は幅合わせ */}
        {!isChild && hasChildren ? (
          <button
            type="button"
            tabIndex={-1}
            aria-label={t("nav.toggleFolder", { value: node.name })}
            data-tooltip={t("nav.toggleFolder", { value: node.name })}
            aria-expanded={isOpen}
            onClick={() => toggleExpand(key)}
            className="gph-touch-toggle w-4 h-4 ml-2 shrink-0 inline-flex items-center justify-center rounded hover:bg-sidebar-accent"
          >
            {isOpen ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
          </button>
        ) : (
          <span className={`w-4 shrink-0 ${isChild ? "ml-7" : "ml-2"}`} aria-hidden />
        )}
        {isEditing ? (
          // 編集中は名前欄をその場で入力欄に差し替える。＋・鉛筆・件数は隠して幅を確保する
          <div className="flex-1 min-w-0 flex items-center gap-1.5 py-1 pr-2 pl-1.5 text-sm text-left">
            <span className="text-muted-foreground shrink-0" aria-hidden>
              {!isChild && hasChildren && isOpen ? <FolderOpen size={14} /> : <Folder size={14} />}
            </span>
            <div className="flex-1 min-w-0">
              <input
                autoFocus
                value={editDraft}
                onFocus={(e) => e.currentTarget.select()}
                onChange={(e) => {
                  setEditDraft(e.target.value);
                  setEditError(false);
                }}
                onKeyDown={(e) => {
                  // IME 変換確定の Enter では確定しない（WKWebView の確定順対策も含む）
                  if (isImeKey(e)) return;
                  if (e.key === "Enter") commitEditing();
                  else if (e.key === "Escape") closeEditing();
                }}
                // blur は「変わっていて有効なら確定、そうでなければ黙って取り消す」
                onBlur={() => commitEditing({ silent: true })}
                className="w-full text-sm px-1.5 py-0.5 rounded border border-sidebar-border bg-background outline-none focus:border-primary/50"
                {...compositionHandlers}
              />
              {editError && (
                <p className="text-xs text-destructive mt-0.5">{t("nav.folderNameInvalid")}</p>
              )}
            </div>
          </div>
        ) : (
          <button
            type="button"
            data-tooltip={node.path}
            onClick={() => {
              // ダブルクリック（編集の入口）は click が 2 回先に発火する。2 回目は
              // 同じ行への連打なので、遷移（一覧の切替・モバイルのサイドバー閉じ）を
              // 繰り返さない。1 回目の遷移は従来どおり
              const now = performance.now();
              const last = lastClickRef.current;
              lastClickRef.current = { key, at: now };
              if (last && last.key === key && now - last.at < 400) return;
              onSelectFolder?.(node.path);
              // 開く操作と選択を一体にする（エクスプローラーの「フォルダを開く」感覚）
              if (hasChildren && !isOpen) toggleExpand(key);
            }}
            onDoubleClick={() => {
              if (canRename) startEditing(node);
            }}
            onKeyDown={(e) => {
              // 選択中の行にフォーカスがあるときの Enter は編集に割り当てる
              // （ボタンの既定動作＝クリック発火を止めないと、開く/選択と競合する）
              if (e.key === "Enter" && isActive && canRename) {
                e.preventDefault();
                startEditing(node);
              }
            }}
            className={`flex-1 min-w-0 flex items-center gap-1.5 py-1 pr-2 pl-1.5 text-sm text-left ${
              isActive ? "font-semibold" : ""
            }`}
          >
            <span className="text-muted-foreground shrink-0" aria-hidden>
              {!isChild && hasChildren && isOpen ? <FolderOpen size={14} /> : <Folder size={14} />}
            </span>
            <span className="flex-1 truncate">{node.name}</span>
            {(node.totalCount > 0 || folderTrust) && (
              // ＋・鉛筆が出ている間は件数をその左に逃がす（重ねて隠さない）。
              // 位置が動くのはアクションが出ている行だけなので、他セクションとの縦揃えは保たれる。
              <span
                className={`inline-flex items-center gap-1.5 text-xs text-muted-foreground tabular-nums transition-[margin] ${
                  actionCount === 0
                    ? ""
                    : actionCount === 1
                      ? isActive
                        ? "gph-touch-room-1 mr-6"
                        : "group-hover:mr-6"
                      : isActive
                        ? "gph-touch-room-2 mr-12"
                        : "group-hover:mr-12"
                }`}
              >
                {(sharedCounts.get(node.path.toLowerCase()) ?? 0) > 0 && (
                  // このフォルダ（子フォルダを含む）で共有しているノートの数。0 件なら出さない
                  <span
                    className="inline-flex items-center gap-0.5 text-primary"
                    data-tooltip={t("nav.folderSharedCount", {
                      shared: String(sharedCounts.get(node.path.toLowerCase())),
                      total: String(node.totalCount),
                    })}
                    data-testid="folder-shared-count"
                  >
                    <Share2 size={10} aria-hidden />
                    {sharedCounts.get(node.path.toLowerCase())}
                  </span>
                )}
                {/* 「AI の扱い」の印。件数のすぐ左に置く（件数の右端の縦揃えを崩さない）。
                    ＋・鉛筆が出るときは件数と一緒に左へ逃げる */}
                {folderTrust && <TrustMark trust={folderTrust.trust} inherited={folderTrust.inherited} />}
                {node.totalCount > 0 && node.totalCount}
              </span>
            )}
          </button>
        )}
        {/* 触る端末では、行を選ぶと下の 2 つが出る。全部の行に並べず、透明なあいだは押せなくする。 */}
        {/* このフォルダの中に子を作る。スラッシュを手で打たせないための入口。
            件数の「右」に絶対配置で重ねる — 行の流れに置くと件数が押し出されて、
            他セクション（素材・ラベル）の件数の右端と縦に揃わなくなる。
            hover に加えて選択中も出す（選択したフォルダで次にやることが「中に作る」なので、
            マウスを載せ直さずに続けられる）。 */}
        {!isEditing && canAddChild && (
          <button
            type="button"
            data-tooltip={t("nav.newSubfolderIn", { value: node.name })}
            aria-label={t("nav.newSubfolderIn", { value: node.name })}
            onClick={() => openDraftUnder(node.path)}
            // right-1.5 = 6px: アイコンの右端が他セクションの件数の右端（同じ pr-2 の内側）に揃う
            className={`gph-touch-action absolute right-1.5 w-5 h-5 inline-flex items-center justify-center rounded text-muted-foreground hover:bg-sidebar-accent hover:text-sidebar-foreground transition-opacity ${
              isActive
                ? "opacity-100"
                : "gph-touch-inert opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
            }`}
          >
            <Plus size={12} />
          </button>
        )}
        {/* その場での名前変更。＋ と同じ絶対配置の列に並べる（＋ がある行は＋の左）。
            hover に加えて選択中も出す（＋ と同じ理由） */}
        {!isEditing && canRename && (
          <button
            type="button"
            data-tooltip={t("nav.renameFolder")}
            aria-label={t("nav.renameFolder")}
            onClick={() => startEditing(node)}
            className={`gph-touch-action absolute ${
              canAddChild ? "gph-touch-action-2nd right-7" : "right-1.5"
            } w-5 h-5 inline-flex items-center justify-center rounded text-muted-foreground hover:bg-sidebar-accent hover:text-sidebar-foreground transition-opacity ${
              isActive
                ? "opacity-100"
                : "gph-touch-inert opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
            }`}
          >
            <Pencil size={12} />
          </button>
        )}
      </div>
    );
  };

  // 上限による絞り込み。選択中フォルダ（子なら親）が隠れる側にあるときは、保存値に関わらず全部出す
  // （選んだ行が見えないと現在地が分からない）。名前変更中のフォルダも隠さない
  const limited = typeof maxTopLevel === "number" && tree.length > maxTopLevel;
  const selectedHidden =
    limited &&
    selectedKey !== null &&
    tree.findIndex((n) => {
      const k = n.path.toLowerCase();
      return k === selectedKey || selectedKey.startsWith(`${k}/`);
    }) >= maxTopLevel;
  const showEverything = !limited || showAll || selectedHidden;
  const visibleTree = showEverything
    ? tree
    : tree.filter((n, i) => i < maxTopLevel! || n.path.toLowerCase() === editingKey);
  const revealOnDrag = (e: React.DragEvent) => {
    if (!e.dataTransfer.types.includes(FOLDER_DRAG_MIME)) return;
    e.preventDefault();
    setShowAll(true);
  };
  const hiddenCount = tree.length - visibleTree.length;

  return (
    <div ref={rootRef} className="space-y-0.5" {...(onDropNotes ? { [FOLDER_TREE_ATTR]: "" } : {})}>
      {visibleTree.map((node) => (
        <div key={node.path}>
          {renderFolderRow(node, false)}
          {expanded.has(node.path.toLowerCase()) &&
            node.children.map((child) => renderFolderRow(child, true))}
          {/* このフォルダ配下の新規入力（＋ボタン由来）は子の末尾に出す。
              子がまだ無い（＝シェブロンが無く展開の概念がない）フォルダでも出す */}
          {creating === node.path && draftInput(true)}
        </div>
      ))}

      {/* 上限の開閉ボタン。フォルダの並びの直後（未分類・新規作成の手前）に置く。
          選択中のフォルダが隠れていて強制的に全部出しているときは、畳んでも戻されるので出さない */}
      {limited && !showEverything && hiddenCount > 0 && (
        <button
          type="button"
          onClick={() => changeShowAll(true)}
          // 隠れた側のフォルダへノートをドロップできるよう、ドラッグが載ったら全部出す
          onDragEnter={revealOnDrag}
          onDragOver={revealOnDrag}
          {...(onDropNotes ? { [FOLDER_MORE_ATTR]: "" } : {})}
          className="block text-left text-xs text-muted-foreground hover:text-sidebar-foreground px-2 py-1"
        >
          {t("nav.foldersShowMore", { count: String(hiddenCount) })}
        </button>
      )}
      {limited && showAll && !selectedHidden && (
        <button
          type="button"
          onClick={() => changeShowAll(false)}
          className="block text-left text-xs text-muted-foreground hover:text-sidebar-foreground px-2 py-1"
        >
          {t("nav.foldersShowLess")}
        </button>
      )}

      {typeof unfiledCount === "number" && (
        <>
          {/* 区切り線は引かない — サイドバーは divider が既に多く、増やすと混乱する（2026-08-31 レビュー） */}
          <div className={rowShellClass(selected === UNFILED_PATH)}>
            <span className="w-4 ml-2 shrink-0" aria-hidden />
            <button
              type="button"
              onClick={() => onSelectUnfiled?.()}
              className={`flex-1 min-w-0 flex items-center gap-1.5 py-1 pr-2 pl-1.5 text-sm text-left ${
                selected === UNFILED_PATH ? "font-semibold" : ""
              }`}
            >
              <span className="text-muted-foreground shrink-0" aria-hidden>
                <FileText size={14} />
              </span>
              <span className="flex-1 truncate">{t("nav.unfiled")}</span>
              {unfiledCount > 0 && (
                <span className="text-xs text-muted-foreground tabular-nums">{unfiledCount}</span>
              )}
            </button>
          </div>
        </>
      )}

      {onCreateFolder && creating === null && (
        <button
          type="button"
          onClick={() => openDraftUnder("")}
          className="w-full flex items-center gap-1.5 py-1 pr-2 rounded text-xs text-muted-foreground hover:bg-sidebar-accent/50 hover:text-sidebar-foreground transition-colors"
        >
          <span className="w-4 ml-2 shrink-0" aria-hidden />
          <Plus size={13} className="shrink-0" />
          <span className="flex-1 text-left">{t("nav.newFolder")}</span>
        </button>
      )}
      {onCreateFolder && creating === "" && draftInput(false)}
    </div>
  );
}
