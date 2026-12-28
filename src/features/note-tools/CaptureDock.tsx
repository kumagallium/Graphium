// どの画面からでも、メモ・素材に入れる入口（右下の丸）
//
// ノートを開いていない画面（ホーム・素材・ナレッジ・グラフ）では、右下の丸から
// メモ・写真・録音・URL を入れられる。行き先はメモ（メモ）と素材（ほか）。
// 役割は「いま目の前のものをすぐ残す」。手元のファイルを持ち込む操作（取り込み）は左ナビに置き、
// ここには並べない（探す・作る・持ち込むは左上、いま残すは右下）
// - ノートを開いている間は（PC でも触る端末でも）、ノートの書く道具（NoteToolsDock の "note"）が同じ場所に出るので、
//   こちらは出さない。メモだけは、書く道具の左に並ぶ（note-app が足す）
// - 実際の保存・窓（メモの窓・録音・URL）は呼び出し側が持つ。ここは並びと絵だけ

import { useMemo } from "react";
import { Camera, Link as LinkIcon, Mic, StickyNote } from "lucide-react";
import { useT } from "../../i18n";
import { NoteToolsDock, NoteToolsDockView, useNoteDockShown, type NoteTool } from "./NoteToolsDock";

export type CaptureActions = {
  /** メモを書く（付け先は「いま見ているもの」。呼び出し側が決める） */
  onMemo?: () => void;
  /** 写真・動画を選んで（触る端末では撮って）素材に入れる */
  onPhoto?: () => void;
  /** 録音して素材に入れる（録音できない環境では渡さない） */
  onRecord?: () => void;
  /** URL を素材に足す */
  onUrl?: () => void;
};

/** メモを書く合図。ノートの書く道具（エディタの中）から、アプリ側のメモの窓を開くために使う */
const NEW_MEMO_EVENT = "graphium:capture-new-memo";
export function requestNewMemo(): void {
  window.dispatchEvent(new Event(NEW_MEMO_EVENT));
}
export function onNewMemoRequest(handler: () => void): () => void {
  window.addEventListener(NEW_MEMO_EVENT, handler);
  return () => window.removeEventListener(NEW_MEMO_EVENT, handler);
}

/** 入口の並び（渡された口だけ。順は メモ → 写真 → 録音 → URL → ファイル） */
export function buildCaptureTools(actions: CaptureActions, t: (key: string) => string): NoteTool[] {
  const tools: NoteTool[] = [];
  if (actions.onMemo) tools.push({ id: "memo", icon: <StickyNote size={20} />, label: t("captureDock.memo"), shortLabel: t("mobile.send.kindMemo"), onClick: actions.onMemo });
  if (actions.onPhoto) tools.push({ id: "capturePhoto", icon: <Camera size={20} />, label: t("captureDock.photo"), shortLabel: t("mobile.send.addPhoto"), onClick: actions.onPhoto });
  if (actions.onRecord) tools.push({ id: "record", icon: <Mic size={20} />, label: t("captureDock.record"), shortLabel: t("voiceRouting.recording"), onClick: actions.onRecord });
  if (actions.onUrl) tools.push({ id: "url", icon: <LinkIcon size={20} />, label: t("captureDock.url"), shortLabel: t("mobile.send.addUrl"), onClick: actions.onUrl });
  return tools;
}

/** ノートの書く道具の左に足すメモ（区切りつき） */
export function memoNoteTool(t: (key: string) => string): NoteTool {
  return { id: "memo", icon: <StickyNote size={20} />, label: t("captureDock.memo"), shortLabel: t("mobile.send.kindMemo"), onClick: requestNewMemo, dividerAfter: true };
}

type Props = CaptureActions & {
  /** 出さない画面（スマホの取り込み画面など、同じ入口が別にある場所） */
  hidden?: boolean;
};

export function CaptureDock({ hidden = false, onMemo, onPhoto, onRecord, onUrl }: Props) {
  const t = useT();
  const noteDockShown = useNoteDockShown();
  const tools = useMemo(
    () => buildCaptureTools({ onMemo, onPhoto, onRecord, onUrl }, t),
    [onMemo, onPhoto, onRecord, onUrl, t],
  );
  if (hidden || noteDockShown) return null;
  return (
    <NoteToolsDock
      tools={tools}
      force
      scope="app"
      openLabel={t("captureDock.open")}
      closeLabel={t("captureDock.close")}
    />
  );
}

/** 見た目だけ（Storybook 用） */
export function CaptureDockView({ open, actions }: { open: boolean; actions: CaptureActions }) {
  const t = useT();
  return (
    <NoteToolsDockView
      tools={buildCaptureTools(actions, t)}
      open={open}
      keyboardUp={false}
      onToggle={() => {}}
      onPick={(tool) => tool.onClick()}
      openLabel={t("captureDock.open")}
      closeLabel={t("captureDock.close")}
    />
  );
}
