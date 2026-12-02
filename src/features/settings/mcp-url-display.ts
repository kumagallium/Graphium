// 一覧に出す URL の見せ方。クエリの値や user:pass@ には API キーが載ることがある
// （?tavilyApiKey=…）ので、画面では伏せる。保存している値は変えない（表示だけの関数）。
//
// 文字列の置き換えではなく new URL で解析して組み立て直す。`https://a:b@c@host` や
// `https://evil.com\@trusted.com/mcp` のように、見た目と実際の接続先がずれる形でも、
// 表示の host は実際に接続する host と同じになる。

/** URL を「プロトコル + (…@) + host + パス + 値を伏せたクエリ + 伏せたハッシュ」にする。解析できなければ … だけ */
export function maskUrlQuery(input: string): string {
  let u: URL;
  try {
    u = new URL(input);
  } catch {
    return "…";
  }
  const userinfo = u.username || u.password ? "…@" : "";
  const query = u.search.length > 1
    ? `?${u.search
        .slice(1)
        .split("&")
        .map((pair) => {
          if (!pair) return pair;
          const eq = pair.indexOf("=");
          // 値の無い「?abc123」のような形は、それ自体が秘密かもしれないので丸ごと伏せる
          return eq < 0 ? "…" : `${pair.slice(0, eq)}=…`;
        })
        .join("&")}`
    : "";
  const hash = u.hash.length > 1 ? "#…" : "";
  return `${u.protocol}//${userinfo}${u.host}${u.pathname}${query}${hash}`;
}
