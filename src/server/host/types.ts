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

export type Host = {
  privateFiles: HostPrivateFiles;
  secrets: HostSecrets;
  hashes: HostHashes;
};
