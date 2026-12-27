// 土台の口: サーバーの中核が、動いている端末に頼む仕事の形。
//
// 中核（モデルの設定・AI の呼び出し・ナレッジ化など）は、ファイルや OS の鍵の置き場を
// 直接は触らず、ここで決めた形を通して頼む。実装は端末ごとに 1 つ:
//   - node.ts:   Node.js のプロセス（デスクトップ版の sidecar・セルフホスト・開発）。今の配布形は全部これ
//   - memory.ts: メモリの上だけで持つ。Node.js が無い場所で束ねるときの差し替え先と、テスト用
//
// どちらを使うかは束ねるときに決まる（index.ts を参照）。実行時に差し替える仕組みは持たない。
//
// 読みは同期にしてある。モデルの設定は 1 回の要求の中で何度も同期で読まれるため
// （listModels / getModel の呼び出しが数十か所）。非同期にしか読めない端末の実装は、
// 起動時に読んだ写しをメモリに持ち、同期の読みはそこから返すこと。

import type { MCPTransport } from "@ai-sdk/mcp";

/** 本人だけが読める、小さなファイルの置き場（models.json・profiles.json・AI の使用量の記録など） */
export type HostPrivateFiles = {
  /** 中身を返す。まだ無ければ null。あるのに読めない（権限など）ときは投げる */
  readText(name: string): string | null;
  /** 本人だけが読める形で書く（置き場が無ければ作る） */
  writeText(name: string, text: string): void;
  /** ログに出すための場所の表記（パスなど）。中身の読み書きには使わない */
  describe(name: string): string;
  /** 置き場を替える（起動時・テスト）。替えた先は別の中身になる（前の置き場の中身は見えない） */
  setRoot(root: string): void;
  /** いまの置き場 */
  getRoot(): string;
};

/** API キーなどの秘密の置き場（OS の鍵の置き場） */
export type HostSecrets = {
  /** この端末で使うか。false のとき、秘密は設定ファイルの側に書かれる */
  isEnabled(): boolean;
  /** 無ければ null */
  get(id: string): string | null;
  /** 上書きで書く。失敗したら投げる */
  set(id: string, value: string): void;
  /** 消す。無くても成功 */
  delete(id: string): void;
};

/** ハッシュ（同期）。道具の指紋や合言葉の照合に使う。入力はどれも UTF-8 の文字列として扱う */
export type HostHashes = {
  /** SHA-256 の 16 進（小文字・64 文字） */
  sha256Hex(text: string): string;
  /** HMAC-SHA256 の 16 進（小文字・64 文字） */
  hmacSha256Hex(key: string, text: string): string;
  /** 秘密の値どうしが同じか。両辺を SHA-256 してから定数時間で比べる（長さも漏らさない） */
  secretEquals(a: string, b: string): boolean;
};

/**
 * 外への通信のうち、端末の助けが要る部分（待ち時間の上限・名前を引くこと）。
 * 中核はふつうの通信には標準の fetch を使う。ここにあるのは、標準の fetch では決められないことだけ。
 */
export type HostNet = {
  /**
   * 応答を長く待てる fetch を作る。timeoutMs は「応答ヘッダーが返るまで」と「本文が途切れている間」を
   * それぞれ待つ上限。標準の fetch と同じ形で呼べて、同じ形の Response を返すこと。
   * 中断は呼び出し側の init.signal で効くこと。
   * 上限を自分で決められない端末は、標準の fetch をそのまま返してよい（上限は端末まかせになる）。
   */
  createLongWaitFetch(timeoutMs: number): typeof globalThis.fetch;
  /** 標準の fetch の代わり。外へ直接出られない場所（WebView の中）だけが持つ。無ければ標準の fetch を使う */
  fetch?: typeof globalThis.fetch;
  /**
   * 公開の Web を読むだけの fetch（鍵なし・GET だけ）。外へ直接出られない場所だけが持つ。
   * リダイレクトは init.redirect に従い、辿るときは 1 段ずつ宛先を確かめること。Response.url に応答した URL を入れること。
   * 内向きの番地を止めたときは、name が "BlockedTargetError" の Error を投げること。
   */
  fetchPublic?: typeof globalThis.fetch;
  /**
   * 確かめたアドレスにだけつなぐ fetch。addresses は呼び出し側が確かめ済みの、その名前のアドレス。
   * 接続のときに名前を引き直さず、addresses のどれかにつなぐこと。TLS の SNI・証明書の確かめ・Host ヘッダーは
   * 元の名前のまま。転送は辿らない（呼び出し側が redirect: "manual" で 1 段ずつ確かめる）。
   * 持たない端末では、中核は今までどおり fetchPublic か標準の fetch を使う。
   */
  fetchPinned?(input: string, init: RequestInit, addresses: readonly string[]): Promise<Response>;
  /**
   * ホスト名を引いて、返ってきたアドレスを全部返す。引けない・timeoutMs 待っても返らないときは投げる。
   * 名前を引く手段が無い端末は null を返す。そのとき中核（services/safe-fetch.ts）は、
   * checksTargetsOnConnect が true なら URL の字面の確認だけで通し、false ならホスト名の宛先を止める。
   */
  resolveAddresses(hostname: string, timeoutMs: number): Promise<string[] | null>;
  /**
   * この URL への要求を、環境変数で指定されたプロキシが届けるか（名前はプロキシが引く）。
   * true なら、中核は resolveAddresses で名前を引けなくても、URL の字面の確認だけで通し、fetchPinned に
   * 空の addresses を渡す。fetchPinned は、同じ判定でプロキシを通さないとき、空の addresses では投げること。
   * 持たない端末では、引けない名前の宛先は止まる。
   */
  namesResolvedByProxy?(url: string): boolean;
  /**
   * この端末が、実際につなぐ側で safe-fetch と同じ宛先の確認をしているか
   * （つなぐ直前のアドレスを見て、内向きの番地・メタデータへ行かせない）。
   * resolveAddresses が null を返す端末は、その確認を実装したうえで true にすること。
   * 実装せずに true にすると、名前の先が内向きの番地でも通る。
   */
  checksTargetsOnConnect: boolean;
};

/** stdio の MCP サーバーを起動するときに渡すもの（登録内容のまま。PATH の補いや作業フォルダの確認は端末の側でする） */
export type HostMcpStdioSpec = {
  command: string;
  args: string[];
  env?: Record<string, string>;
  cwd?: string;
};

/** 起動の用意ができた stdio の MCP サーバー 1 つ */
export type HostMcpStdioChild = {
  /** MCP クライアントに渡す transport。子プロセスは、これの start() で起動する */
  transport: MCPTransport;
  /** 子が stderr に出した文字を受け取る（起動に失敗した理由を添えるため） */
  onStderr(listener: (text: string) => void): void;
  /** stderr が閉じるまで（長くても ms）待つ */
  waitForStderrEnd(ms: number): Promise<void>;
  /** 握手が済んだあとの止め方（書きかけの仕事を待つ） */
  close(): Promise<void>;
  /** 握手が済んでいない子を、待たずに止める */
  closeWithoutGrace(): Promise<void>;
};

/**
 * stdio の MCP サーバー（この端末で子プロセスとして動かす道具）。
 * 子プロセスを起こせない端末は、open で「この端末では使えない」と分かる言葉で投げること。
 * 中核はそれを、そのサーバーへの接続の失敗として扱う（ほかのサーバーは使える）。
 */
export type HostMcpStdio = {
  /**
   * 起動の用意をする。用意の時点で分かる誤り（作業フォルダが使えないなど）は、理由の分かる言葉で投げる。
   * コマンドが見つからない・すぐ落ちるといった起動後の失敗は、transport の接続の失敗として出る
   */
  open(spec: HostMcpStdioSpec): HostMcpStdioChild;
};

/** GitHub Copilot（CLI を子プロセスで動かす）の部品。形は services/copilot-subscription.ts の関数のまま */
export type HostCopilotParts = {
  /** CLI の実行ファイルの場所（設定の値があればそれ、無ければ探す）。見つからなければ undefined */
  resolveBinaryPath(configured?: string | null): string | undefined;
  createModel: typeof import("../services/copilot-subscription.js").createCopilotModel;
  listModels: typeof import("../services/copilot-subscription.js").listCopilotModels;
  runWithTools: typeof import("../services/copilot-subscription.js").runCopilotWithTools;
};

/**
 * サブスク型の接続先（API キーではなく、この端末のログインで使うもの）。
 * どちらも端末の助けが要る: Copilot は CLI を子プロセスで動かし、ChatGPT はサインインの受け口と
 * トークンの置き場を端末に持つ。扱えない端末は「この端末では使えない」と分かる言葉で投げること。
 */
export type HostSubscriptions = {
  /** Copilot の CLI のパスとして受けられない理由（受けられるなら null）。扱えない端末は、どのパスにも理由を返す */
  copilotCliPathProblem(path: string): string | null;
  /** Copilot の部品を読み込む（重いので、使うときに初めて読み込む） */
  loadCopilot(): Promise<HostCopilotParts>;
  /**
   * Sign in with ChatGPT の、いま使えるアクセストークン（期限が近ければ取り直したもの）。
   * サインインしていない・取り直せないときは投げる（Node.js の実装は、中核の services/chatgpt-plan/model.ts が
   * 案内に直せる形で投げる。扱えない端末は「この端末では使えない」と分かる言葉で投げればよい）
   */
  chatGptPlanAccessToken(): Promise<string>;
};

/**
 * 動いているプロセスの環境（運用者が起動時に渡す設定）。
 * 環境変数の無い端末は、get は常に undefined、processId は 0 を返す。
 */
export type HostEnv = {
  /** 環境変数の値。無ければ undefined（空文字はそのまま返す。Node.js の process.env と同じ） */
  get(name: string): string | undefined;
  /** 環境変数を消す（起動時に受け取った合言葉を、あとで起こす子プロセスへ渡さないため） */
  delete(name: string): void;
  /** このプロセスの番号。プロセスという単位が無い端末は 0 */
  processId(): number;
};

export type HostCompute = {
  /**
   * 同期の処理を、時間の上限つきで動かす。上限を超えたら打ち切って DeadlineExceededError を投げる。
   * 打ち切られた側では finally も catch も動かない。後片付けが要る状態は、呼ぶ側が外で戻す。
   */
  runWithDeadline<T>(fn: () => T, ms: number): T;
};

export type Host = {
  /** 無い土台（画面の中など）では、時間の上限なしで動かす */
  compute?: HostCompute;
  privateFiles: HostPrivateFiles;
  secrets: HostSecrets;
  hashes: HostHashes;
  net: HostNet;
  mcpStdio: HostMcpStdio;
  subscriptions: HostSubscriptions;
  env: HostEnv;
};
