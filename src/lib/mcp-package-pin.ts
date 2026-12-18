// 版を固定して起動する MCP サーバー（uvx <名前>==<版> / npx -y <名前>@<版>）の、版の読み取りと差し替え。
//
// 公式 MCP Registry から足したサーバーは、版を必ず固定して起動する（乗っ取られた新しい版が勝手に動かないように）。
// その代わり、新しい版が出ても気づけない。ここでは、登録済みのコマンドから「どの配布元のどのパッケージの何版か」を読み、
// 配布元の最新の版と比べ、利用者が「更新」を押したときに版だけを差し替える。
// 名前と版の文字の決まりは mcp-connect/registry.ts（登録の入口）と同じ。画面と sidecar の両方で使う。

/** パッケージの名前（npm は @scope/ 付きも）。起動の引数にそのまま入るので、先頭が - のものは通さない */
export const NPM_PACKAGE_NAME = /^(@[a-z0-9][a-z0-9._~-]*\/)?[a-z0-9][a-z0-9._~-]*$/i;
export const PYPI_PACKAGE_NAME = /^[a-z0-9][a-z0-9._-]*$/i;
/** 版は数字で始まる版の文字だけ（範囲・タグ・URL は通さない） */
const VERSION_CHARS = /^[0-9][0-9a-z.+_-]*$/i;
const MAX_NAME = 214;
const MAX_VERSION = 64;

export type PackageRegistry = "pypi" | "npm";

export type PinnedPackage = {
  registry: PackageRegistry;
  name: string;
  version: string;
  /** args の何番目に「名前と版」があるか */
  argIndex: number;
};

/** コマンドのファイル名（パス・.exe / .cmd を外し、小文字） */
function commandBase(command: string): string {
  const base = command.trim().split(/[\\/]/).pop() ?? "";
  return base.replace(/\.(exe|cmd|bat)$/i, "").toLowerCase();
}

export function isValidPackageName(registry: PackageRegistry, name: string): boolean {
  if (name.length === 0 || name.length > MAX_NAME) return false;
  return (registry === "npm" ? NPM_PACKAGE_NAME : PYPI_PACKAGE_NAME).test(name);
}

export function isValidPackageVersion(version: string): boolean {
  return version.length > 0 && version.length <= MAX_VERSION && VERSION_CHARS.test(version);
}

/**
 * 起動のコマンドから、固定した版を読む。読めるのは次の形だけ（ほかは null。手で書いた複雑なコマンドには触らない）:
 * - uvx <名前>==<版> …（先頭の引数）
 * - npx [-y|--yes] <名前>@<版> …
 */
export function parsePinnedPackage(command: string, args: readonly string[]): PinnedPackage | null {
  const base = commandBase(command);
  if (base === "uvx") {
    const spec = args[0];
    if (typeof spec !== "string") return null;
    const m = /^([^=<>!~\s]+)==([^=\s]+)$/.exec(spec);
    if (!m || !isValidPackageName("pypi", m[1]) || !isValidPackageVersion(m[2])) return null;
    return { registry: "pypi", name: m[1], version: m[2], argIndex: 0 };
  }
  if (base === "npx") {
    const i = args[0] === "-y" || args[0] === "--yes" ? 1 : 0;
    const spec = args[i];
    if (typeof spec !== "string") return null;
    // 版の区切りの @ は、先頭（@scope の @）より後ろの最後のもの
    const at = spec.lastIndexOf("@");
    if (at <= 0) return null;
    const name = spec.slice(0, at);
    const version = spec.slice(at + 1);
    if (!isValidPackageName("npm", name) || !isValidPackageVersion(version)) return null;
    return { registry: "npm", name, version, argIndex: i };
  }
  return null;
}

/** 数字と . だけの版を数の並びにする（それ以外 = 試験版・ローカル版などは null） */
function releaseParts(version: string): number[] | null {
  if (!/^\d+(\.\d+){0,5}$/.test(version)) return null;
  return version.split(".").map((x) => Number(x));
}

/**
 * latest が current より新しい正式版か。どちらかが数字と . だけの版でなければ false
 * （試験版を勧めない・比べ方の分からない版は黙る）
 */
export function isNewerRelease(current: string, latest: string): boolean {
  const a = releaseParts(current);
  const b = releaseParts(latest);
  if (!a || !b) return false;
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const x = a[i] ?? 0;
    const y = b[i] ?? 0;
    if (y !== x) return y > x;
  }
  return false;
}

/** 版だけを差し替えた引数（ほかの引数はそのまま）。版が使えない文字なら null */
export function argsWithVersion(args: readonly string[], pin: PinnedPackage, version: string): string[] | null {
  if (!isValidPackageVersion(version)) return null;
  const next = [...args];
  next[pin.argIndex] = pin.registry === "pypi" ? `${pin.name}==${version}` : `${pin.name}@${version}`;
  return next;
}
