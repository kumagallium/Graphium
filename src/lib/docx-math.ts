// Word の数式（OMML）を、読める 1 行の文字にして本文の位置に残す
//
// mammoth は数式の要素を読み飛ばすので、渡す前の XML で普通の文字の run に置き換える。
// ブラウザでも Node（MCP）でも動くよう、XML の読み取りは数式の部分だけを自前で行う。

import { strFromU8, strToU8 } from "fflate";

const MATH_NAMESPACES = [
  "http://schemas.openxmlformats.org/officeDocument/2006/math",
  "http://purl.oclc.org/ooxml/officeDocument/math",
];
const WORD_NAMESPACES = [
  "http://schemas.openxmlformats.org/wordprocessingml/2006/main",
  "http://purl.oclc.org/ooxml/wordprocessingml/main",
];
/** これより深い入れ子は形を作らず、文字だけを並べる（再帰の打ち切り） */
const MAX_DEPTH = 40;

type Node = { name: string; attrs: string; children: (Node | string)[] };

function prefixOf(xml: string, namespaces: string[]): string | null {
  for (const ns of namespaces) {
    const found = new RegExp(`xmlns:([\\w.-]+)=["']${ns.replace(/[.]/g, "\\.")}["']`).exec(xml);
    if (found) return found[1];
  }
  return null;
}

/** zip の 1 項目。数式の無い項目は同じバイト列を返す */
export function inlineOmmlInPart(name: string, data: Uint8Array): Uint8Array {
  if (!name.startsWith("word/") || !name.endsWith(".xml")) return data;
  const xml = strFromU8(data);
  const m = prefixOf(xml, MATH_NAMESPACES);
  if (!m || !xml.includes(`<${m}:oMath`)) return data;
  return strToU8(inlineOmml(xml, m, prefixOf(xml, WORD_NAMESPACES) ?? "w"));
}

function inlineOmml(xml: string, m: string, w: string): string {
  const open = new RegExp(`<${m}:(oMathPara|oMath)(?=[\\s/>])[^<>]*>`, "g");
  let out = "";
  let done = 0;
  for (let hit = open.exec(xml); hit; hit = open.exec(xml)) {
    let end = open.lastIndex;
    if (!hit[0].endsWith("/>")) {
      const close = `</${m}:${hit[1]}>`;
      const at = xml.indexOf(close, end);
      if (at === -1) break;
      end = at + close.length;
    }
    const tree = parse(xml.slice(hit.index, end), m);
    // 文字は XML のまま（実体参照）持ち回るので、そのまま書き戻せる
    const text = render(tree, 0);
    out += xml.slice(done, hit.index);
    if (text) out += `<${w}:r><${w}:t xml:space="preserve">${text}</${w}:t></${w}:r>`;
    done = end;
    open.lastIndex = end;
  }
  return out + xml.slice(done);
}

/** 数式の断片を木にする。数式の名前空間の要素は接頭辞を外した名前にする */
function parse(fragment: string, m: string): Node {
  const root: Node = { name: "", attrs: "", children: [] };
  const stack = [root];
  // 閉じないタグが並んでも遅くならないよう、次の < で打ち切る（属性の値に < は書けない）
  const token = /<(?:[^<>"']|"[^<"]*"|'[^<']*')*>|[^<]+/g;
  for (const [part] of fragment.matchAll(token)) {
    const top = stack[stack.length - 1];
    if (part[0] !== "<") {
      top.children.push(part);
    } else if (part.startsWith("</")) {
      if (stack.length > 1) stack.pop();
    } else if (part[1] !== "!" && part[1] !== "?") {
      const tag = /^<([^\s/>]+)([\s\S]*?)\/?>$/.exec(part);
      if (!tag) continue;
      const name = tag[1].startsWith(`${m}:`) ? tag[1].slice(m.length + 1) : tag[1];
      const node: Node = { name, attrs: tag[2], children: [] };
      top.children.push(node);
      if (!part.endsWith("/>")) stack.push(node);
    }
  }
  return root;
}

const elements = (node: Node) => node.children.filter((c): c is Node => typeof c !== "string");
const child = (node: Node | undefined, name: string) => (node ? elements(node).find((c) => c.name === name) : undefined);

/** 書式の要素（xxxPr）の中の値。指定が無ければ undefined */
function property(node: Node, pr: string, name: string): string | undefined {
  const found = child(child(node, pr), name);
  if (!found) return undefined;
  const value = /(?:^|\s)(?:[\w.-]+:)?val=(?:"([^"]*)"|'([^']*)')/.exec(found.attrs);
  return value ? (value[1] ?? value[2]) : "";
}

/** 文字だけを順に拾う（消した文字 w:del は除く）。深さに関係なく動く */
function plainText(node: Node): string {
  let out = "";
  const queue: Node[] = [node];
  while (queue.length > 0) {
    const current = queue.pop()!;
    if (current.name.endsWith(":del") || current.name.endsWith(":moveFrom")) continue;
    if (current.name === "t" || current.name.endsWith(":t")) {
      out += current.children.filter((c) => typeof c === "string").join("");
      continue;
    }
    const inner = elements(current);
    for (let i = inner.length - 1; i >= 0; i--) queue.push(inner[i]);
  }
  return out;
}

/** 添え字が 1 語でなければ括弧で囲む */
const group = (s: string) => (/^(?:[\p{L}\p{N}.]+|&\w+;)$/u.test(s) || [...s].length <= 1 ? s : `(${s})`);
/** 土台に演算子があり、括弧が無ければ囲む */
const base = (s: string) => (/[-+−=\/ ]/.test(s) && !/^[([{].*[)\]}]$/.test(s) ? `(${s})` : s);
const sub = (s: string) => (s ? `_${group(s)}` : "");
const sup = (s: string) => (s ? `^${group(s)}` : "");

function render(node: Node, depth: number): string {
  if (depth > MAX_DEPTH) return plainText(node);
  const part = (name: string) => {
    const found = child(node, name);
    return found ? render(found, depth + 1) : "";
  };
  const all = () => elements(node).map((c) => render(c, depth + 1)).join("");

  if (node.name.endsWith("Pr")) return "";
  if (node.name === "t" || node.name.endsWith(":t") || node.name.endsWith(":del") || node.name.endsWith(":moveFrom")) {
    return plainText(node);
  }
  switch (node.name) {
    case "sSup":
      return base(part("e")) + sup(part("sup"));
    case "sSub":
      return base(part("e")) + sub(part("sub"));
    case "sSubSup":
      return base(part("e")) + sub(part("sub")) + sup(part("sup"));
    case "sPre":
      return sub(part("sub")) + sup(part("sup")) + base(part("e"));
    case "f":
      return `(${part("num")})/(${part("den")})`;
    case "rad": {
      const degree = part("deg");
      return `√${degree ? `[${degree}]` : ""}(${part("e")})`;
    }
    case "nary":
      return (property(node, "naryPr", "chr") ?? "∫") + sub(part("sub")) + sup(part("sup")) + ` ${part("e")}`;
    case "d": {
      const inner = elements(node).filter((c) => c.name === "e").map((c) => render(c, depth + 1));
      const separator = property(node, "dPr", "sepChr") ?? "|";
      return (property(node, "dPr", "begChr") ?? "(") + inner.join(separator) + (property(node, "dPr", "endChr") ?? ")");
    }
    case "func": {
      const argument = part("e");
      return part("fName") + (/^[([{]/.test(argument) ? "" : " ") + argument;
    }
    case "limLow":
      return part("e") + sub(part("lim"));
    case "limUpp":
      return part("e") + sup(part("lim"));
    case "acc":
      return part("e") + (property(node, "accPr", "chr") ?? "\u0302");
    case "m":
    case "eqArr": {
      const rows = elements(node).filter((c) => c.name === (node.name === "m" ? "mr" : "e"));
      return rows
        .map((row) =>
          node.name === "m"
            ? elements(row).filter((c) => c.name === "e").map((c) => render(c, depth + 1)).join(", ")
            : render(row, depth + 1),
        )
        .join("; ");
    }
    case "oMathPara":
      return elements(node).filter((c) => c.name === "oMath").map((c) => render(c, depth + 1)).join(" ");
    default:
      return all();
  }
}
