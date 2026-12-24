// チャット入力欄の @ メンション（ノート・ナレッジ・素材の候補メニュー）。
//
// ノートのチャット（panel.tsx）とノートなしのチャット（standalone-chat/StandaloneChatComposer.tsx）で
// 同じ動き・見た目にするため、候補の計算（純関数）・@query の切り出しと除去（純関数）・
// 選択の移動（フック）・メニューの見た目を 1 か所に置く。
// 何を添付に足すか（AttachedNote か、会話の attachedNoteIds / attachedAssetIds か）は呼び出し側が決める。

import { useCallback, useRef, useState, type KeyboardEvent, type RefObject } from "react";
import { AtSign, Bot, FileText, Link as LinkIcon } from "lucide-react";
import type { WikiKind } from "../../lib/document-types";
import type { MediaIndex, MediaIndexEntry } from "../asset-browser/media-index";
import type { GraphiumIndex } from "../navigation/index-file";
import { isMediaExcludedFromAi, isNoteExcludedFromAi } from "../source-trust/ai-gate";

/** メニューに並べる件数（ノート・ナレッジ・素材の合計） */
export const MENTION_MAX = 8;
/** ノート・素材それぞれに保証する最低件数 */
export const MENTION_MIN_EACH = 4;

/** 本文を AI に渡せる素材の種類（assembleCitedAssetContext が読める）。画像・音声・動画は出さない */
export const MENTION_ASSET_TYPES: readonly string[] = ["pdf", "document", "data", "url"];

export type MentionSuggestion = {
  /** ノートなら noteId、素材なら fileId */
  id: string;
  title: string;
  source: "note" | "asset";
  /** ノート側: AI が作ったページか */
  isWiki?: boolean;
  /** ノート側: ナレッジの種別（メニューの接頭辞に使う） */
  kind?: WikiKind;
  /** 素材側: MediaType */
  assetType?: string;
};

/** 素材を候補にしてよいか（本文を渡せる種類で、アーカイブされていない） */
export function isMentionableAsset(entry: MediaIndexEntry): boolean {
  return MENTION_ASSET_TYPES.includes(entry.type) && !entry.archivedAt;
}

/**
 * @ の候補を作る。ノート・ナレッジ（hiddenKinds の種別は除く）と素材を、題の部分一致で絞り、
 * 新しい順に MENTION_MAX 件まで（ノートと素材に最低 4 件ずつの枠。並びはノートが先）。既に添付済みのものは出さない。
 */
export function buildMentionSuggestions(opts: {
  query: string;
  noteIndex: GraphiumIndex | null | undefined;
  mediaIndex?: MediaIndex | null;
  /** 添付済みの id（ノート・素材の両方） */
  attachedIds: ReadonlySet<string>;
  hiddenKinds: ReadonlySet<WikiKind>;
}): MentionSuggestion[] {
  const { noteIndex, mediaIndex, attachedIds, hiddenKinds } = opts;
  if (!noteIndex) return [];
  const q = opts.query.toLowerCase();
  const matches = (title: string) => !q || title.toLowerCase().includes(q);
  const stamp = (iso: string) => new Date(iso).getTime() || 0;

  const notes: { at: number; item: MentionSuggestion }[] = [];
  for (const n of noteIndex.notes) {
    if (attachedIds.has(n.noteId)) continue;
    // 「参照しない」の資料は AI に渡らないので、@ の候補にも出さない
    if (isNoteExcludedFromAi(n.noteId)) continue;
    if (n.wikiKind && hiddenKinds.has(n.wikiKind)) continue;
    if (!matches(n.title)) continue;
    notes.push({
      at: stamp(n.modifiedAt),
      item: { id: n.noteId, title: n.title, source: "note", isWiki: n.source === "ai", kind: n.wikiKind },
    });
  }
  const assets: { at: number; item: MentionSuggestion }[] = [];
  for (const m of mediaIndex?.media ?? []) {
    if (!isMentionableAsset(m)) continue;
    if (isMediaExcludedFromAi(m.fileId)) continue;
    if (attachedIds.has(m.fileId)) continue;
    if (!matches(m.name)) continue;
    assets.push({ at: stamp(m.uploadedAt), item: { id: m.fileId, title: m.name, source: "asset", assetType: m.type } });
  }
  const newestFirst = (a: { at: number }, b: { at: number }) => b.at - a.at;
  notes.sort(newestFirst);
  assets.sort(newestFirst);
  // 枠の取り合いを避ける: ノートと素材にそれぞれ最低 MENTION_MIN_EACH 件を保証し、片方が満たなければ余りをもう片方へ回す
  const takeNotes = Math.min(notes.length, MENTION_MAX - Math.min(assets.length, MENTION_MIN_EACH));
  const takeAssets = Math.min(assets.length, MENTION_MAX - takeNotes);
  // 並びはノートが先・素材が後（それぞれの中は新しい順）
  return [...notes.slice(0, takeNotes), ...assets.slice(0, takeAssets)].map((r) => r.item);
}

/**
 * カーソル前の @query を探す。@ の直前が空白・行頭でなければ（単語途中の @）メンションではない。
 * query に改行があるか、空白が 2 つ以上あれば終了とみなす。メンションでなければ null
 */
export function detectMentionQuery(value: string, cursorPos: number): string | null {
  const textBefore = value.slice(0, cursorPos);
  const atIdx = textBefore.lastIndexOf("@");
  if (atIdx < 0) return null;
  const charBefore = atIdx > 0 ? textBefore[atIdx - 1] : " ";
  if (!(/\s/.test(charBefore) || atIdx === 0)) return null;
  const query = textBefore.slice(atIdx + 1);
  if (/\n/.test(query) || (query.match(/ /g) || []).length > 1) return null;
  return query;
}

/** 入力から @query を取り除く。cursorPos は @ 検出時のカーソル、selectionStart は今のカーソル */
export function removeMentionQuery(
  input: string,
  cursorPos: number,
  selectionStart: number,
): { text: string; caret: number } {
  const before = input.slice(0, cursorPos);
  const atIdx = before.lastIndexOf("@");
  if (atIdx < 0) return { text: input, caret: selectionStart };
  const after = input.slice(selectionStart);
  return { text: before.slice(0, atIdx) + after, caret: atIdx };
}

/** 素材の行・チップ共通のアイコン（URL はリンク、それ以外は文書） */
export function MentionAssetIcon({ assetType, size, className }: { assetType?: string; size: number; className?: string }) {
  const Icon = assetType === "url" ? LinkIcon : FileText;
  return <Icon size={size} className={className} />;
}

/** メニューの 1 行の題（ナレッジは種別の接頭辞を付ける） */
function suggestionLabel(s: MentionSuggestion): string {
  if (!s.isWiki) return s.title;
  const prefix = s.kind === "summary" ? "Summary" : s.kind === "topic" ? "Topic" : "Concept";
  return `${prefix}: ${s.title}`;
}

/** @ の候補メニュー（入力欄の直上に置く） */
export function ChatMentionMenu({
  suggestions,
  selectedIdx,
  onPick,
}: {
  suggestions: readonly MentionSuggestion[];
  selectedIdx: number;
  onPick: (s: MentionSuggestion) => void;
}) {
  if (suggestions.length === 0) return null;
  return (
    <div
      role="listbox"
      data-testid="chat-mention-menu"
      className="mb-2 border border-border rounded-lg bg-popover shadow-md overflow-hidden max-h-48 overflow-y-auto"
    >
      {suggestions.map((s, i) => (
        <button
          key={`${s.source}:${s.id}`}
          type="button"
          role="option"
          aria-selected={i === selectedIdx}
          // クリックで入力欄のフォーカスが外れて @ の状態が消えないよう、押下の既定動作を止める
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => onPick(s)}
          className={`w-full text-left px-3 py-1.5 text-xs flex items-center gap-2 transition-colors ${
            i === selectedIdx ? "bg-accent text-accent-foreground" : "hover:bg-muted"
          }`}
        >
          {s.source === "asset" ? (
            <MentionAssetIcon assetType={s.assetType} size={11} className="shrink-0 text-sky-500" />
          ) : s.isWiki ? (
            <Bot size={11} className="shrink-0 text-violet-500" />
          ) : (
            <AtSign size={11} className="shrink-0 text-muted-foreground" />
          )}
          <span className="truncate">{suggestionLabel(s)}</span>
        </button>
      ))}
    </div>
  );
}

/**
 * @ メンションの状態（開いているか・候補・選択位置）と、入力・キー操作の処理。
 * 入力欄の文字列は呼び出し側が持つ（input / setInput を渡す）。
 * onKeyDown は IME 中のキーを判定しない — 呼び出し側が isImeKey で先に弾いてから呼ぶこと。
 */
export function useChatMention(opts: {
  /** 無ければメニューを出さない（ノートの索引が無い画面） */
  noteIndex: GraphiumIndex | null | undefined;
  mediaIndex?: MediaIndex | null;
  attachedIds: ReadonlySet<string>;
  hiddenKinds: ReadonlySet<WikiKind>;
  input: string;
  setInput: (text: string) => void;
  textareaRef: RefObject<HTMLTextAreaElement | null>;
  /** 候補を選んだとき。@query は消したあとに呼ぶ */
  onPick: (s: MentionSuggestion) => void;
}) {
  const { noteIndex, mediaIndex, attachedIds, hiddenKinds, input, setInput, textareaRef, onPick } = opts;
  const [query, setQuery] = useState<string | null>(null);
  const [cursorPos, setCursorPos] = useState(0);
  const [selectedIdx, setSelectedIdx] = useState(0);
  // 最新の noteIndex の有無を handleChange の依存に入れず参照する
  const enabledRef = useRef(false);
  enabledRef.current = !!noteIndex;

  const suggestions = query === null ? [] : buildMentionSuggestions({ query, noteIndex, mediaIndex, attachedIds, hiddenKinds });
  const open = query !== null && suggestions.length > 0;

  const close = useCallback(() => {
    setQuery(null);
    setSelectedIdx(0);
  }, []);

  /** 入力が変わったとき（値とカーソル位置）。@ のあとなら候補を開く */
  const onTextChange = useCallback((value: string, cursor: number) => {
    if (!enabledRef.current) {
      setQuery(null);
      return;
    }
    const next = detectMentionQuery(value, cursor);
    setQuery(next);
    if (next !== null) {
      setCursorPos(cursor);
      setSelectedIdx(0);
    }
  }, []);

  const pick = useCallback(
    (s: MentionSuggestion) => {
      const textarea = textareaRef.current;
      if (textarea) {
        const { text, caret } = removeMentionQuery(input, cursorPos, textarea.selectionStart);
        setInput(text);
        setTimeout(() => {
          textarea.selectionStart = textarea.selectionEnd = caret;
          textarea.focus();
        }, 0);
      }
      onPick(s);
      close();
    },
    [input, cursorPos, setInput, textareaRef, onPick, close],
  );

  /** メニューが開いているときのキー操作（↑↓・Enter / Tab・Esc）。扱ったら true */
  const onKeyDown = useCallback(
    (e: KeyboardEvent): boolean => {
      if (!open) return false;
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setSelectedIdx((i) => (i + 1) % suggestions.length);
        return true;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        setSelectedIdx((i) => (i - 1 + suggestions.length) % suggestions.length);
        return true;
      }
      if (e.key === "Enter" || e.key === "Tab") {
        e.preventDefault();
        pick(suggestions[Math.min(selectedIdx, suggestions.length - 1)]);
        return true;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        close();
        return true;
      }
      return false;
    },
    [open, suggestions, selectedIdx, pick, close],
  );

  return { open, suggestions, selectedIdx, onTextChange, onKeyDown, pick, close };
}
