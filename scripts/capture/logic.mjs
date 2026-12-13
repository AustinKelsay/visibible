// Compare the same application roots independent of formatting, types and comments.
// Count tokens in the emitted JS, without bundling, minifying or eliminating dead code.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";

const root = process.argv[2] ?? ".";
const width = 60;
const seen = new Map();
const symbols = new Map();
const pairs = new Map();
let tokens = 0, repeated = 0, files = 0;
for (const dir of ["convex", "src"]) {
  for (const name of readdirSync(join(root, dir), { recursive: true }).sort()) {
    const path = dir + "/" + name;
    if (!/\.[cm]?[tj]sx?$/.test(name) || /convex\/_generated|__tests__|\.(test|spec)\./.test(path)) continue;
    const source = readFileSync(join(root, path), "utf8");
    const { outputText } = ts.transpileModule(source, {
      fileName: path,
      compilerOptions: {
        target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext,
        jsx: ts.JsxEmit.ReactJSX, removeComments: true,
      },
    });
    const tree = ts.createSourceFile("app.js", outputText, ts.ScriptTarget.Latest);
    const ids = [];
    function walk(node) {
      if (node.kind <= ts.SyntaxKind.LastToken) {
        if (node.kind === ts.SyntaxKind.EndOfFileToken) return;
        const text = node.getText(tree);
        if (!symbols.has(text)) symbols.set(text, String.fromCodePoint(symbols.size + 1));
        ids.push(symbols.get(text));
      } else {
        for (const child of node.getChildren(tree)) walk(child);
      }
    }
    walk(tree);
    files++;
    tokens += ids.length;
    // Count the union of repeated windows in subsequent occurrences only.
    let end = 0;
    for (let i = 0; i + width <= ids.length; i++) {
      const key = ids.slice(i, i + width).join("");
      const previous = seen.get(key);
      if (!previous) {
        seen.set(key, { path, i });
        continue;
      }
      if (previous.path === path && i - previous.i < width) continue;
      const count = i + width - Math.max(i, end);
      end = i + width;
      repeated += count;
      const pair = previous.path + " → " + path;
      pairs.set(pair, (pairs.get(pair) ?? 0) + count);
    }
  }
}
console.log(JSON.stringify({ files, tokens, repeated, window: width, largest: [...pairs].sort((a,b) => b[1] - a[1]).slice(0, 25) }, null, 2));
