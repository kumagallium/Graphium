// メインのノートのエディタに、用語の印（term-mention-plugin）をつなぐ。
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { EditorView } from "prosemirror-view";
import type { GraphiumDocument } from "../../lib/document-types";
import type { GraphiumIndex } from "../navigation/index-file";
import { loadSettings, muteTermMention, SETTINGS_SAVED_EVENT, type MutedTerm } from "../settings/store";
import { excerptFromTopicMarkdown } from "./excerpt";
import type { Term } from "./find-term-ranges";
import { setTermMentionTerms } from "./term-mention-plugin";

/** 索引から、印を付ける語（保管・ゴミ箱でないトピック）を集める */
export function topicTermsFromIndex(index: GraphiumIndex | null | undefined): Term[] {
  return (index?.notes ?? [])
    .filter((n) => n.source === "ai" && n.wikiKind === "topic" && !n.deletedAt && !n.archivedAt)
    .map((n) => ({ id: n.noteId, title: n.title }));
}

const readEnabled = () => loadSettings().features?.termMentions === true;
// 配列は読むたびに作り直されるので、文字列にして持つ（中身が同じなら描き直さない）
const readMutedKey = () => JSON.stringify(loadSettings().termMentionsMuted ?? []);

/** 設定の値。保存されたらすぐ追従する */
function useSavedSetting<T>(read: () => T): T {
  const [value, setValue] = useState(read);
  useEffect(() => {
    const sync = () => setValue(read());
    window.addEventListener(SETTINGS_SAVED_EVENT, sync);
    return () => window.removeEventListener(SETTINGS_SAVED_EVENT, sync);
  }, [read]);
  return value;
}

/** エディタの view。まだ画面に付いていなければ null（付く前の tiptap の view は触れない） */
function viewOf(editor: any): EditorView | null {
  const tiptap = editor?._tiptapEditor;
  if (!tiptap || tiptap.isDestroyed || !tiptap.isInitialized) return null;
  return tiptap.view ?? null;
}

/** エディタが画面に付くのを待つ回数（描画の回数） */
const MAX_WAIT_FRAMES = 120;

export function useTermMentions({
  editor,
  noteIndex,
  active,
  loadTopic,
}: {
  /** 今のエディタ（作り直されたら新しいものを渡す） */
  editor: any;
  noteIndex: GraphiumIndex | null | undefined;
  /** このページに印を出してよいか（ナレッジのページでは false） */
  active: boolean;
  /** トピックのページを読む */
  loadTopic: (termId: string) => Promise<GraphiumDocument | null>;
}) {
  const enabled = useSavedSetting(readEnabled);
  const mutedKey = useSavedSetting(readMutedKey);
  // 索引は保存のたびに新しくなる。語の中身が同じなら同じ配列を使い続ける（印と小窓を作り直さない）
  const prevRef = useRef<{ key: string; terms: Term[] }>({ key: "[]", terms: [] });
  const terms = useMemo(() => {
    if (!enabled || !active) return [];
    const muted = new Set((JSON.parse(mutedKey) as MutedTerm[]).map((m) => m.id));
    const next = topicTermsFromIndex(noteIndex).filter((term) => !muted.has(term.id));
    const key = JSON.stringify(next);
    if (key !== prevRef.current.key) prevRef.current = { key, terms: next };
    return prevRef.current.terms;
  }, [enabled, active, noteIndex, mutedKey]);

  useEffect(() => {
    if (!editor) return;
    let frame = 0;
    let tries = 0;
    const apply = () => {
      const view = viewOf(editor);
      if (view) return setTermMentionTerms(view, terms.length > 0 ? terms : null);
      if (++tries < MAX_WAIT_FRAMES) frame = requestAnimationFrame(apply);
    };
    apply();
    return () => cancelAnimationFrame(frame);
  }, [editor, terms]);

  const loadTopicRef = useRef(loadTopic);
  loadTopicRef.current = loadTopic;
  const loadExcerpt = useCallback(async (termId: string) => {
    try {
      const md = (await loadTopicRef.current(termId))?.wikiMeta?.topicMarkdown;
      return md ? excerptFromTopicMarkdown(md) || null : null;
    } catch {
      return null;
    }
  }, []);

  // 設定画面で戻せるように、外すときの題も一緒に保存する
  const termsRef = useRef(terms);
  termsRef.current = terms;
  const muteTerm = useCallback((termId: string) => {
    const term = termsRef.current.find((t) => t.id === termId);
    if (term) muteTermMention(term.id, term.title);
  }, []);

  return { terms, loadExcerpt, muteTerm };
}
