// iPad 版のアプリアイコンを、Xcode のプロジェクト（src-tauri/gen/apple）に置く。iOS のビルドの前に走る。
//
// gen/apple は `tauri ios init` が作り、そのときのアイコンは Tauri の既定のもの。ここで Graphium のものに差し替える。
// 元はデスクトップ版と同じ public/app-icon.png（scripts/generate-brand-assets.mjs が作る、角の丸い緑の四角）。
// iOS は自分で角を丸めるので、透明の余白を同じ緑で埋めて四角いっぱいにする（tauri icon の --ios-color）。
// App Store はアイコンに透明の層（アルファ）があると受け付けないので、最後に層ごと外して RGB の PNG にする。
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateSync, inflateSync } from "node:zlib";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const target = join(root, "src-tauri/gen/apple/Assets.xcassets/AppIcon.appiconset");
const GREEN = "#286149"; // generate-brand-assets.mjs の green と同じ

if (!existsSync(target)) {
  console.log("[ios-icons] src-tauri/gen/apple がまだ無いので飛ばす（先に pnpm tauri ios init）");
  process.exit(0);
}

const require = createRequire(import.meta.url);
const cliPkgPath = require.resolve("@tauri-apps/cli/package.json");
const cliPkg = JSON.parse(readFileSync(cliPkgPath, "utf8"));
const tauriCli = resolve(dirname(cliPkgPath), cliPkg.bin.tauri);

const temp = mkdtempSync(join(tmpdir(), "graphium-ios-icons-"));
try {
  execFileSync(
    process.execPath,
    [tauriCli, "icon", join(root, "public/app-icon.png"), "--ios-color", GREEN, "--output", temp],
    { cwd: root, stdio: "ignore" },
  );
  const made = readdirSync(join(temp, "ios")).filter((n) => n.endsWith(".png"));
  if (made.length === 0) throw new Error("tauri icon が iOS のアイコンを作らなかった");
  for (const name of made) {
    writeFileSync(join(target, name), dropAlpha(readFileSync(join(temp, "ios", name))));
  }
  console.log(`[ios-icons] ${made.length} 枚を置いた（透明の層なし）`);
} finally {
  rmSync(temp, { recursive: true, force: true });
}

// --- PNG の透明の層を外す（8 bit・インターレース無しの RGBA だけを扱う。tauri icon の出力はこの形） ---

function dropAlpha(png) {
  const SIG = png.subarray(0, 8);
  let pos = 8;
  let ihdr = null;
  const idat = [];
  while (pos < png.length) {
    const len = png.readUInt32BE(pos);
    const type = png.toString("latin1", pos + 4, pos + 8);
    const data = png.subarray(pos + 8, pos + 8 + len);
    if (type === "IHDR") ihdr = data;
    else if (type === "IDAT") idat.push(data);
    pos += 12 + len;
  }
  if (!ihdr) throw new Error("IHDR が無い");
  const width = ihdr.readUInt32BE(0);
  const height = ihdr.readUInt32BE(4);
  const depth = ihdr[8];
  const colorType = ihdr[9];
  const interlace = ihdr[12];
  if (colorType === 2) return png; // もともと RGB
  if (depth !== 8 || colorType !== 6 || interlace !== 0) {
    throw new Error(`扱えない PNG（depth=${depth} color=${colorType} interlace=${interlace}）`);
  }
  const raw = inflateSync(Buffer.concat(idat));
  const bpp = 4;
  const stride = width * bpp;
  const rgba = Buffer.alloc(height * stride);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    const out = rgba.subarray(y * stride, (y + 1) * stride);
    const prev = y > 0 ? rgba.subarray((y - 1) * stride, y * stride) : null;
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? out[x - bpp] : 0;
      const b = prev ? prev[x] : 0;
      const c = prev && x >= bpp ? prev[x - bpp] : 0;
      let v = line[x];
      if (filter === 1) v += a;
      else if (filter === 2) v += b;
      else if (filter === 3) v += (a + b) >> 1;
      else if (filter === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
        v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      } else if (filter !== 0) throw new Error(`知らないフィルター ${filter}`);
      out[x] = v & 0xff;
    }
  }
  // 透明の層を外す。半透明の画素が残っていたら、背景の緑に重ねてから外す
  const [gr, gg, gb] = [0x28, 0x61, 0x49];
  const rgb = Buffer.alloc(height * (width * 3 + 1));
  for (let y = 0; y < height; y++) {
    rgb[y * (width * 3 + 1)] = 0;
    for (let x = 0; x < width; x++) {
      const s = y * stride + x * 4;
      const d = y * (width * 3 + 1) + 1 + x * 3;
      const al = rgba[s + 3] / 255;
      rgb[d] = Math.round(rgba[s] * al + gr * (1 - al));
      rgb[d + 1] = Math.round(rgba[s + 1] * al + gg * (1 - al));
      rgb[d + 2] = Math.round(rgba[s + 2] * al + gb * (1 - al));
    }
  }
  const header = Buffer.from(ihdr);
  header[9] = 2;
  return Buffer.concat([SIG, chunk("IHDR", header), chunk("IDAT", deflateSync(rgb, { level: 9 })), chunk("IEND", Buffer.alloc(0))]);
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

function crc32(buf) {
  let c = 0xffffffff;
  for (const byte of buf) {
    c ^= byte;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  return (c ^ 0xffffffff) >>> 0;
}
