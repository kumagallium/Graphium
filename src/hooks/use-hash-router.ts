// URL ハッシュベースのルーティング
// ブラウザの戻る/進むボタンに対応し、画面状態を URL に反映する

import { useCallback, useEffect, useRef, useState } from "react";
import type { WikiKind } from "../lib/document-types";
import type { MediaType } from "../features/asset-browser";
import { encodeUriPart } from "../lib/encode-uri";

// ─── ルート定義 ───

/** ビュー本体（サイドピークを含まない画面の状態） */
export type ViewRoute =
  | { view: "editor"; fileId: string }
  | { view: "notes" }
  | { view: "wiki-list"; kind: WikiKind }
  | { view: "wiki-editor"; kind: WikiKind; wikiId: string }
  | { view: "wiki-log" }
  | { view: "wiki-lint" }
  // fileId 付きは素材 1 件の全画面（素材の「リンクをコピー」の行き先）
  | { view: "assets"; mediaType: MediaType; fileId?: string }
  | { view: "labels"; label: string }
  | { view: "memos" }
  // 記録の画面（ノート・素材・メモ・AI のページを残した順に並べる）
  | { view: "records" }
  // 選んだノートを並べて比べる画面（ids はノートの id）
  | { view: "compare"; ids: string[] }
  | { view: "mobile" }
  | { view: "shared-library" }
  // 共有エントリの全画面表示。引用カードの `#shared/<id>`（router に登録しない
  // 別の口）と混ざらないよう、専用のパスを持つ
  | { view: "shared-entry"; id: string }
  // ノートに紐づかないチャットの一覧。個別の会話はピーク（?peek=）か、下の "chat" で全画面
  | { view: "chats" }
  | { view: "chat"; chatId: string }
  | { view: "home" }; // デフォルト（何も開いていない状態）

/** ビュー + サイドピーク。ピークはどのビューの上にも開くので、view とは直交させる。
 *  URL 上は `#note/<id>?peek=<peekId>` のようにクエリで表す（パスに混ぜると
 *  fileId 自身が `/` を含めなくなる制約が増えるため）。 */
export type AppRoute = ViewRoute & { peek?: string };

// ─── ハッシュ ↔ ルート変換 ───

function viewToHash(route: ViewRoute): string {
  switch (route.view) {
    case "editor": return `#note/${route.fileId}`;
    case "notes": return "#notes";
    case "wiki-list": return `#knowledge/${route.kind}`;
    case "wiki-editor": return `#knowledge/${route.kind}/${route.wikiId}`;
    case "wiki-log": return "#knowledge-log";
    case "wiki-lint": return "#knowledge-lint";
    case "assets":
      return route.fileId
        ? `#assets/${route.mediaType}/${encodeUriPart(route.fileId)}`
        : `#assets/${route.mediaType}`;
    case "labels": return `#labels/${encodeUriPart(route.label)}`;
    case "memos": return "#memos";
    case "records": return "#records";
    case "compare": return `#compare/${route.ids.map(encodeUriPart).join("/")}`;
    case "mobile": return "#mobile";
    case "shared-library": return "#shared-library";
    case "shared-entry": return `#shared-entry/${route.id}`;
    case "chats": return "#chats";
    case "chat": return `#chats/${encodeUriPart(route.chatId)}`;
    case "home": return "";
  }
}

function routeToHash(route: AppRoute): string {
  const base = viewToHash(route);
  if (!route.peek) return base;
  const query = `peek=${encodeUriPart(route.peek)}`;
  // home（base 空）にピークだけ乗る形も表現できるようにしておく
  return base ? `${base}?${query}` : `#?${query}`;
}

/**
 * # の中の 1 区切りを復号する。% の並びが壊れた URL（手で書いたリンク・他人のノートの中のリンク）でも
 * 投げない — 投げると、その URL で開いたときに起動の途中で落ちる。復号できなければそのまま返す
 * （その id のノートは無いので、何も開かないだけになる）
 */
function decodePart(part: string): string {
  try {
    return decodeURIComponent(part);
  } catch {
    return part;
  }
}

export function parseHash(hash: string): AppRoute {
  // "#" を除去
  const withQuery = hash.startsWith("#") ? hash.slice(1) : hash;
  const queryAt = withQuery.indexOf("?");
  const raw = queryAt >= 0 ? withQuery.slice(0, queryAt) : withQuery;
  const peek =
    queryAt >= 0
      ? new URLSearchParams(withQuery.slice(queryAt + 1)).get("peek") ?? undefined
      : undefined;
  const withPeek = (view: ViewRoute): AppRoute => (peek ? { ...view, peek } : view);
  if (!raw) return withPeek({ view: "home" });

  const parts = raw.split("/");

  switch (parts[0]) {
    case "note":
      if (parts[1]) return withPeek({ view: "editor", fileId: decodePart(parts.slice(1).join("/")) });
      break;
    case "notes":
      return withPeek({ view: "notes" });
    // 新ルート (#knowledge/...) と旧ルート (#wiki/...) を同じ意味として解決。
    // 旧ブックマーク互換のため "wiki" もここで受ける（writes は常に #knowledge/...）。
    case "knowledge":
    case "wiki":
      if (parts.length >= 3) {
        const kind = parts[1] as WikiKind;
        const wikiId = decodePart(parts.slice(2).join("/"));
        return withPeek({ view: "wiki-editor", kind, wikiId });
      }
      if (parts[1]) {
        return withPeek({ view: "wiki-list", kind: parts[1] as WikiKind });
      }
      break;
    case "knowledge-log":
    case "wiki-log":
      return withPeek({ view: "wiki-log" });
    case "knowledge-lint":
    case "wiki-lint":
      return withPeek({ view: "wiki-lint" });
    case "assets":
      if (parts[2]) {
        return withPeek({
          view: "assets",
          mediaType: parts[1] as MediaType,
          fileId: decodePart(parts.slice(2).join("/")),
        });
      }
      if (parts[1]) return withPeek({ view: "assets", mediaType: parts[1] as MediaType });
      break;
    case "labels":
      if (parts[1]) return withPeek({ view: "labels", label: decodePart(parts[1]) });
      break;
    case "memos":
      return withPeek({ view: "memos" });
    case "records":
      return withPeek({ view: "records" });
    case "compare": {
      const ids = parts.slice(1).map(decodePart).filter(Boolean);
      if (ids.length > 0) return withPeek({ view: "compare", ids });
      break;
    }
    case "mobile":
      return withPeek({ view: "mobile" });
    case "shared-library":
      return withPeek({ view: "shared-library" });
    case "shared-entry":
      // id は uuid だが、将来 `/` を含む値が来ても落とさないよう残りを全部使う
      if (parts[1]) {
        return withPeek({
          view: "shared-entry",
          id: decodePart(parts.slice(1).join("/")),
        });
      }
      break;
    case "chats":
      // #chats/<id> は個別の会話を全画面で。#chats（+?peek=<id>）は一覧（+ピーク）
      if (parts[1]) {
        return withPeek({ view: "chat", chatId: decodePart(parts.slice(1).join("/")) });
      }
      return withPeek({ view: "chats" });
  }
  return withPeek({ view: "home" });
}

/** history.state に載せた連番（履歴の深さ）を読む。数値でなければ 0。
 *  popstate で着地したエントリの読み取りと、マウント時（読み直し後）の復元で共有する */
export function readHistorySeq(state: unknown): number {
  const seq = state && typeof state === "object" ? (state as { __seq?: unknown }).__seq : undefined;
  return typeof seq === "number" && Number.isFinite(seq) && seq > 0 ? seq : 0;
}

/** 現在の URL が指しているサイドピーク。エディタが再マウント時の初期値に使う。
 *  命令口（ref）だけだと、ref 登録より前に届いた popstate のピーク指定を取りこぼす。 */
export function readPeekFromHash(): string | null {
  return parseHash(window.location.hash).peek ?? null;
}

// ─── ルートディスパッチ（アプリ状態への反映） ───

export type RouteActions = {
  openFile: (fileId: string) => void;
  openWikiFile: (wikiId: string) => void;
  setShowNoteList: (show: boolean) => void;
  setActiveWikiKind: (kind: WikiKind | null) => void;
  setActiveWikiView: (view: "log" | "lint" | null) => void;
  setActiveAssetType: (type: MediaType | null) => void;
  /** URL（#assets/<種類>/<fileId>）からの復元用。素材ギャラリーの上でその素材を全画面で開く */
  openMaterialFull?: (fileId: string) => void;
  setActiveLabel: (label: string | null) => void;
  setShowMemos: (show: boolean) => void;
  /** 記録の画面を開閉する（未指定なら #records は何も開かない） */
  setShowRecords?: (show: boolean) => void;
  /** ノートを並べて比べる画面を開く（未指定なら何も開かない） */
  openCompare?: (ids: string[]) => void;
  setShowMobile: (show: boolean) => void;
  setShowSharedLibrary?: (show: boolean) => void;
  /** 共有エントリの全画面表示を開く（未指定なら Library にフォールバックする） */
  openSharedEntryView?: (id: string) => void;
  /** ノートに紐づかないチャットの一覧を開閉する */
  setShowChatList: (show: boolean) => void;
  /** URL（#chats/<id>）からの復元用。個別の会話を全画面で開く。
   *  一覧上のピーク（?peek=<id>）は setPeek 側（view: "chats"）で扱う */
  openChatFull: (chatId: string) => void;
  clearViews: () => void;
  /** サイドピークの適用（null で閉じる）。ビューを立て終えたあとに呼ばれる。
   *  ビュー切り替え側がピークを畳む実装なので、順序が逆だと開いた直後に消える。
   *  ピークの器はビューごとに別（本文・一覧・素材ギャラリー）なので view も渡す。 */
  setPeek: (noteId: string | null, view: ViewRoute["view"]) => void;
};

// ─── Hook ───

export function useHashRouter(actions: RouteActions, ready: boolean = true) {
  // 内部フラグ: プログラムからの遷移中は popstate を無視する
  const suppressRef = useRef(false);
  // 初回マウント時の URL 反映を一度だけ行うためのフラグ
  const initialAppliedRef = useRef(false);
  // ─── アプリ内「戻る」用のシーケンス追跡 ───
  // ブラウザ履歴は「今スタックに何段あるか」を問い合わせられないため、
  // navigate のたびに単調増加する連番を history.state に載せて現在深度を持つ。
  // popstate 時に landing entry の連番を読めば、戻る余地があるか（seq > 0）が分かる。
  // これで（可視のブラウザ戻るボタンが無い）デスクトップアプリでも、ネイティブの
  // history.back() を叩くヘッダーの戻るボタンを正しく出し分けできる。
  // 初期値は現在のエントリの連番から復元する。ページの読み直し（設定変更後の reload・
  // アプリの再起動・HMR の full reload）をまたいでも history.state は残るので、0 で始めると
  // 履歴に戻り先があるのに戻るボタンだけが押せなくなる（ブラウザの戻るは効く）。
  const seqRef = useRef(readHistorySeq(window.history.state));
  const [canGoBack, setCanGoBack] = useState(() => seqRef.current > 0);

  // ルートをアプリ状態に反映
  const applyRoute = useCallback((route: AppRoute) => {
    switch (route.view) {
      case "editor":
        // 本文へ戻るときは上位のオーバーレイ／リストビューを畳んでから開く。
        // これを忘れると、スキル一覧などを開いた状態で戻ると本文でなくその一覧が
        // 残り続ける（note-app 側の巨大な ternary で本文より優先表示されるため）。
        actions.clearViews();
        if (route.fileId.startsWith("wiki:")) {
          actions.openWikiFile(route.fileId.replace(/^wiki:/, ""));
        } else {
          actions.openFile(route.fileId);
        }
        break;
      case "notes":
        actions.clearViews();
        actions.setShowNoteList(true);
        break;
      case "wiki-list":
        actions.clearViews();
        actions.setActiveWikiKind(route.kind);
        break;
      case "wiki-editor":
        actions.clearViews();
        actions.openWikiFile(route.wikiId);
        break;
      case "wiki-log":
        actions.clearViews();
        actions.setActiveWikiView("log");
        break;
      case "wiki-lint":
        actions.clearViews();
        actions.setActiveWikiView("lint");
        break;
      case "assets":
        actions.clearViews();
        actions.setActiveAssetType(route.mediaType);
        if (route.fileId) actions.openMaterialFull?.(route.fileId);
        break;
      case "labels":
        actions.clearViews();
        actions.setActiveLabel(route.label);
        break;
      case "memos":
        actions.clearViews();
        actions.setShowMemos(true);
        break;
      case "records":
        actions.clearViews();
        actions.setShowRecords?.(true);
        break;
      case "compare":
        actions.clearViews();
        actions.openCompare?.(route.ids);
        break;
      case "mobile":
        actions.clearViews();
        actions.setShowMobile(true);
        break;
      case "shared-library":
        actions.clearViews();
        actions.setShowSharedLibrary?.(true);
        break;
      case "shared-entry":
        actions.clearViews();
        // 全画面を開けない環境（ハンドラ未接続）では Library に落とす。
        // 何も起きずに空画面になるより、共有の入口に着地させる
        if (actions.openSharedEntryView) actions.openSharedEntryView(route.id);
        else actions.setShowSharedLibrary?.(true);
        break;
      case "chats":
        actions.clearViews();
        actions.setShowChatList(true);
        break;
      case "chat":
        actions.clearViews();
        actions.setShowChatList(true);
        actions.openChatFull(route.chatId);
        break;
      case "home":
        actions.clearViews();
        break;
    }
    // ピークはビューの上に重なるので、ビューを立て終えてから適用する。
    actions.setPeek(route.peek ?? null, route.view);
  }, [actions]);

  // URL をプッシュ（ブラウザ履歴に追加）
  const navigate = useCallback((route: AppRoute) => {
    const hash = routeToHash(route);
    const url = hash || window.location.pathname + window.location.search;
    suppressRef.current = true;
    // 同じ URL への再遷移は履歴を積まない（replaceState）。同一ノートを開き直したときに
    // 「戻る」で自分自身へ戻る無限ループのような無駄な履歴段を作らないため。
    // home（hash 空）も同一判定に含める。ここを除外すると、一覧を閉じるたびに
    // 同じ home が積み重なり、「戻るを押しても画面が変わらない」空振り段ができる。
    if (hash === window.location.hash) {
      window.history.replaceState({ __seq: seqRef.current }, "", url);
    } else {
      seqRef.current += 1;
      window.history.pushState({ __seq: seqRef.current }, "", url);
      setCanGoBack(seqRef.current > 0);
    }
    // pushState 後すぐに suppress を解除
    requestAnimationFrame(() => { suppressRef.current = false; });
  }, []);

  // 履歴を積まずに現在のエントリの URL だけ差し替える。
  // ユーザーの移動ではない URL 更新（新規ノートが保存されて ID が確定した等）に使う。
  // ここで navigate を使うと空振りの履歴段ができ、「戻る」が 1 回無反応になる。
  const replace = useCallback((route: AppRoute) => {
    const hash = routeToHash(route);
    const url = hash || window.location.pathname + window.location.search;
    suppressRef.current = true;
    window.history.replaceState({ __seq: seqRef.current }, "", url);
    requestAnimationFrame(() => { suppressRef.current = false; });
  }, []);

  // アプリ内ヘッダーの「戻る」ボタン用。ネイティブの履歴を 1 段戻す。
  // 実際の画面復元は下の popstate ハンドラ（applyRoute）が担う。
  const back = useCallback(() => {
    if (seqRef.current <= 0) return;
    window.history.back();
  }, []);

  // 現在の履歴の深さ（連番）。「この画面に入った時点の深さ」を覚えておき、
  // あとから backBy で入る前まで一度に戻るために使う。
  const getSeq = useCallback(() => seqRef.current, []);

  // 履歴を steps 段まとめて戻す。画面の上にピークなどの履歴段が積まれていても
  // 「入る前」へ戻れる。深さを超えては戻らない（履歴の外へ出ない）。
  // 実際の画面復元は back と同じく popstate ハンドラ（applyRoute）が担う。
  const backBy = useCallback((steps: number) => {
    const n = Math.min(Math.floor(steps), seqRef.current);
    if (!(n > 0)) return;
    window.history.go(-n);
  }, []);

  // 戻る/進むボタン対応
  useEffect(() => {
    const handler = (e: PopStateEvent) => {
      // 着地したエントリの連番で現在深度を更新（戻る余地の有無を出し分けるため）。
      const landedSeq = readHistorySeq(e.state);
      seqRef.current = landedSeq;
      setCanGoBack(landedSeq > 0);
      if (suppressRef.current) return;
      const route = parseHash(window.location.hash);
      applyRoute(route);
    };
    window.addEventListener("popstate", handler);
    return () => window.removeEventListener("popstate", handler);
  }, [applyRoute]);

  // 初回マウント時に URL ハッシュからルートを復元する
  // ファイル一覧の読み込み完了（ready=true）を待ってから適用しないと、
  // openFile が「ファイル不在」と判定して何も起きないため。
  useEffect(() => {
    if (!ready || initialAppliedRef.current) return;
    initialAppliedRef.current = true;
    const route = parseHash(window.location.hash);
    if (route.view !== "home") {
      applyRoute(route);
    }
  }, [ready, applyRoute]);

  return { navigate, replace, back, backBy, getSeq, canGoBack, parseHash: () => parseHash(window.location.hash) };
}
