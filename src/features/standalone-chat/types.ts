// ノートに紐づかないチャット（standalone chat）の一覧表示に必要な型
//
// 保存形式（永続化）とは別に、一覧表示に必要な分だけを持つ表示用の型。
// 保存・AI 呼び出しの実装は別途行う。

import type { ChatMessage } from "../../lib/document-types";
import type { GroundingScope } from "../../lib/grounding-scope";

/** 一覧の 1 行に表示する分だけの要約情報 */
export type StandaloneChatSummary = {
  id: string;
  /** 短い題。最初のやり取りのあとに AI が付け、一覧から利用者が変えられる。未生成なら undefined */
  title?: string;
  /** 最初のユーザーメッセージ */
  firstQuestion: string;
  messageCount: number;
  /** ISO 文字列 */
  modifiedAt: string;
};

/** ノートに紐づかないチャットの本体（全文） */
export type StandaloneChat = {
  id: string;
  /** 短い題。最初のやり取りのあとに AI が付け、一覧から利用者が変えられる。未生成なら undefined */
  title?: string;
  messages: ChatMessage[];
  /** 開始時に引用として添えたノート/ナレッジの id（⌘K から飛んできたとき） */
  attachedNoteIds?: string[];
  /** 会話に添えた素材（PDF・Word・Excel・PowerPoint・区切りテキスト・URL）の fileId。
   *  @ で選ぶか、入力欄に落とす・ボタンで選んだファイルを素材に入れて添える。任意の欄（旧データは持たない） */
  attachedAssetIds?: string[];
  /** 直近の送信で使った「渡す範囲」（external / internal / notes / help）。次の送信の既定になり、
   *  開き直したときもチップがこの値で立つ。未保存（旧データ）は internal 扱い。
   *  notes（添えたノート・素材だけ）は添えたものがあるときだけ効く（scope.ts） */
  scope?: GroundingScope;
  /** 探すフォルダ（"親" または "親/子"）。そのフォルダのノートと、そこから派生した
   *  ナレッジだけを横断検索する。未指定はすべて（従来どおり） */
  folder?: string;
  createdAt: string;
  modifiedAt: string;
};
