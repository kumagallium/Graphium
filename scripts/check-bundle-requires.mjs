// 同梱する bundle に、Node 組み込み以外の実行時の読み込みが残っていないかを調べる。
// 残っていると Node が親フォルダへ探しに行くので、ビルドを失敗させる。
//
// 出力を構文解析して判定する（minify 後の `ee("canvas")` のような別名や、依存が自分で
// createRequire した関数は、文字列検索や esbuild の metafile では取りこぼすため）。
// 対象: import / export from / import() / require 相当の呼び出し / require.resolve / import.meta.resolve。
// 指定が文字列で決まらないもの（変数）は判定できないので対象外（探索範囲の守りで受ける）。

import { readFileSync } from "node:fs";
import { builtinModules } from "node:module";
import { parseAst } from "vite";

const builtins = new Set(builtinModules);

const isBuiltin = (spec) => spec.startsWith("node:") || builtins.has(spec);

function isNode(value) {
  return value !== null && typeof value === "object" && typeof value.type === "string";
}

function children(node) {
  const out = [];
  for (const key in node) {
    const value = node[key];
    if (Array.isArray(value)) {
      for (const item of value) if (isNode(item)) out.push(item);
    } else if (isNode(value)) out.push(value);
  }
  return out;
}

/** 分割代入などのパターンに現れる識別子名 */
function patternNames(pattern, out = []) {
  if (!pattern) return out;
  if (pattern.type === "Identifier") out.push(pattern.name);
  else if (pattern.type === "ObjectPattern") {
    for (const p of pattern.properties) patternNames(p.type === "RestElement" ? p.argument : p.value, out);
  } else if (pattern.type === "ArrayPattern") for (const e of pattern.elements) patternNames(e, out);
  else if (pattern.type === "RestElement") patternNames(pattern.argument, out);
  else if (pattern.type === "AssignmentPattern") patternNames(pattern.left, out);
  return out;
}

const propertyName = (member) =>
  member.computed ? (member.property.type === "Literal" ? member.property.value : null) : member.property.name;

function literalSpec(node) {
  if (node?.type === "Literal" && typeof node.value === "string") return node.value;
  if (node?.type === "TemplateLiteral" && node.expressions.length === 0) return node.quasis[0].value.cooked;
  return null;
}

/**
 * ESM のコードから、実行時に読み込む指定（文字列で決まるもの）を列挙する。
 * @returns {{ spec: string, kind: string }[]}
 */
export function findRuntimeLoads(code) {
  const ast = parseAst(code);
  const loads = [];
  const assignments = []; // { binding, value, scope }
  const calls = []; // { node, scope }

  const newScope = (parent, isFunction) => ({ parent, isFunction, names: new Map() });
  const declare = (scope, name) => {
    let binding = scope.names.get(name);
    if (!binding) scope.names.set(name, (binding = { requireLike: false, createRequire: false }));
    return binding;
  };
  const lookup = (scope, name) => {
    for (let s = scope; s; s = s.parent) {
      const binding = s.names.get(name);
      if (binding) return binding;
    }
    return null;
  };
  const functionScope = (scope) => {
    while (!scope.isFunction) scope = scope.parent;
    return scope;
  };

  // 宣言を集めながら 1 回歩く。参照の解決は歩き終えてから行う（巻き上げに対応するため）。
  // bundle は大きいので、再帰せずに自前のスタックで歩く
  const stack = [[ast, newScope(null, true)]];
  while (stack.length > 0) {
    const [node, outer] = stack.pop();
    let scope = outer;
    switch (node.type) {
      case "FunctionDeclaration":
      case "FunctionExpression":
      case "ArrowFunctionExpression":
        if (node.type === "FunctionDeclaration" && node.id) declare(outer, node.id.name);
        scope = newScope(outer, true);
        if (node.type === "FunctionExpression" && node.id) declare(scope, node.id.name);
        for (const param of node.params) for (const n of patternNames(param)) declare(scope, n);
        break;
      case "BlockStatement":
      case "ForStatement":
      case "ForInStatement":
      case "ForOfStatement":
      case "SwitchStatement":
      case "StaticBlock":
        scope = newScope(outer, node.type === "StaticBlock");
        break;
      case "CatchClause":
        scope = newScope(outer, false);
        for (const n of patternNames(node.param)) declare(scope, n);
        break;
      case "ClassDeclaration":
        if (node.id) declare(outer, node.id.name);
        break;
      case "VariableDeclaration": {
        const target = node.kind === "var" ? functionScope(outer) : outer;
        for (const d of node.declarations) {
          for (const n of patternNames(d.id)) declare(target, n);
          if (d.id.type === "Identifier" && d.init) {
            assignments.push({ binding: declare(target, d.id.name), value: d.init, scope: outer });
          } else if (d.id.type === "ObjectPattern") {
            for (const p of d.id.properties) {
              if (p.type === "Property" && p.key.name === "createRequire" && p.value.type === "Identifier") {
                declare(target, p.value.name).createRequire = true;
              }
            }
          }
        }
        break;
      }
      case "AssignmentExpression":
        if (node.left.type === "Identifier") assignments.push({ name: node.left.name, value: node.right, scope: outer });
        break;
      case "ImportDeclaration":
        loads.push({ spec: node.source.value, kind: "import" });
        for (const s of node.specifiers) {
          const binding = declare(outer, s.local.name);
          if (s.type === "ImportSpecifier" && s.imported.name === "createRequire") binding.createRequire = true;
        }
        break;
      case "ExportNamedDeclaration":
      case "ExportAllDeclaration":
        if (node.source) loads.push({ spec: node.source.value, kind: "export-from" });
        break;
      case "ImportExpression": {
        const spec = literalSpec(node.source);
        if (spec !== null) loads.push({ spec, kind: "import()" });
        break;
      }
      case "CallExpression":
        calls.push({ node, scope: outer });
        break;
    }
    for (const child of children(node)) stack.push([child, scope]);
  }

  const isCreateRequire = (expr, scope) => {
    if (expr.type === "MemberExpression") return propertyName(expr) === "createRequire";
    if (expr.type !== "Identifier") return false;
    const binding = lookup(scope, expr.name);
    return binding ? binding.createRequire : expr.name === "createRequire";
  };

  const isRequireLike = (expr, scope) => {
    if (!expr) return false;
    switch (expr.type) {
      case "Identifier": {
        const binding = lookup(scope, expr.name);
        return binding ? binding.requireLike : expr.name === "require";
      }
      case "CallExpression":
        if (isCreateRequire(expr.callee, scope)) return true;
        // esbuild が ESM 出力に入れる require の代わり（`typeof require` を見て返す即時関数）
        return expr.end - expr.start < 1000 && /typeof require\b/.test(code.slice(expr.start, expr.end));
      case "LogicalExpression":
        return isRequireLike(expr.left, scope) || isRequireLike(expr.right, scope);
      case "ConditionalExpression":
        return isRequireLike(expr.consequent, scope) || isRequireLike(expr.alternate, scope);
      case "SequenceExpression":
        return isRequireLike(expr.expressions.at(-1), scope);
      case "AssignmentExpression":
        return isRequireLike(expr.right, scope);
      default:
        return false;
    }
  };

  // 別名の別名もあるので、変わらなくなるまで印を広げる
  for (let changed = true; changed; ) {
    changed = false;
    for (const a of assignments) {
      const binding = a.binding ?? lookup(a.scope, a.name);
      if (!binding) continue;
      if (!binding.requireLike && isRequireLike(a.value, a.scope)) {
        binding.requireLike = true;
        changed = true;
      }
      if (!binding.createRequire && a.value.type !== "CallExpression" && isCreateRequire(a.value, a.scope)) {
        binding.createRequire = true;
        changed = true;
      }
    }
  }

  for (const { node, scope } of calls) {
    const callee = node.callee;
    let kind = null;
    if (isRequireLike(callee, scope)) kind = "require";
    else if (callee.type === "MemberExpression") {
      const name = propertyName(callee);
      if (name === "resolve" && isRequireLike(callee.object, scope)) kind = "require.resolve";
      else if (name === "resolve" && callee.object.type === "MetaProperty") kind = "import.meta.resolve";
      else if (name === "require" && callee.object.type === "Identifier" && callee.object.name === "module") {
        kind = "module.require";
      }
    }
    if (!kind) continue;
    const spec = literalSpec(node.arguments[0]);
    if (spec !== null) loads.push({ spec, kind });
  }
  return loads;
}

/** 組み込みでも許可した名前でもない読み込みを返す（allow はパッケージ名。その配下のパスも許す） */
export function findDisallowedLoads(code, allow = []) {
  return findRuntimeLoads(code).filter(
    ({ spec }) => !isBuiltin(spec) && !allow.some((name) => spec === name || spec.startsWith(name + "/")),
  );
}

/** bundle のファイルを調べ、残っていたら例外にする（ビルドを失敗させる） */
export function checkBundleRequires(file, { allow = [] } = {}) {
  const found = findDisallowedLoads(readFileSync(file, "utf8"), allow);
  if (found.length === 0) return;
  const list = [...new Set(found.map((f) => `  ${f.kind} ${JSON.stringify(f.spec)}`))].join("\n");
  throw new Error(
    `同梱する ${file} に、組み込み以外の実行時の読み込みが残っています。` +
      `bundle に取り込むか、scripts/bundle-guards.mjs のスタブに差し替えてください:\n${list}`,
  );
}
