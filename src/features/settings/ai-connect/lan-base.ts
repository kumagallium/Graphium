// iPad で「同じネットワークのパソコン」の AI につなぐときの、入力した番地から接続先の URL を作る。
// 番地だけ（192.168.1.10・mac.local）でも、ポートや http:// 付きでも受ける。
// iPad の中では AI は動かないので、この端末を指す番地は断る。公開のホストへの平文も Rust が断る。

export type LanBase = { ok: true; base: string } | { ok: false; reason: "empty" | "thisDevice" | "invalid" };

const THIS_DEVICE = new Set(["localhost", "127.0.0.1", "::1", "[::1]", "0.0.0.0"]);

export function lanBaseFromInput(input: string, defaultPort: number): LanBase {
  const raw = input.trim();
  if (!raw) return { ok: false, reason: "empty" };
  let url: URL;
  try {
    url = new URL(/^[a-z]+:\/\//i.test(raw) ? raw : `http://${raw}`);
  } catch {
    return { ok: false, reason: "invalid" };
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return { ok: false, reason: "invalid" };
  if (url.username || url.password || url.search || url.hash) return { ok: false, reason: "invalid" };
  const host = url.hostname.toLowerCase();
  if (!host) return { ok: false, reason: "invalid" };
  if (THIS_DEVICE.has(host) || host.startsWith("127.")) return { ok: false, reason: "thisDevice" };
  const port = url.port || String(defaultPort);
  // 道筋が無ければ OpenAI 互換の口（/v1）を足す。書いてあればそのまま使う
  const path = url.pathname === "/" ? "/v1" : url.pathname.replace(/(?<!\/)\/+$/, "");
  return { ok: true, base: `${url.protocol}//${url.hostname}:${port}${path}` };
}
