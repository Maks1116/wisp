import { parseSync } from "oxc-parser";

export type Symbol = { name: string; start: number; end: number };

// biome-ignore lint/suspicious/noExplicitAny: oxc's AST is walked without its types
type Node = { type: string; start: number; end: number; [key: string]: any };

export function isSourceFile(path: string): boolean {
  return /\.(ts|tsx|mts|cts)$/.test(path);
}

export async function symbolsOf(path: string): Promise<Symbol[]> {
  if (!isSourceFile(path)) return [];
  return symbolsInSource(path, await Bun.file(path).text());
}

export function symbolsInSource(path: string, source: string): Symbol[] {
  const lineOf = lineFinder(source);
  const out: Symbol[] = [];
  const add = (name: string, node: Node) => out.push({ name, start: lineOf(node.start), end: lineOf(node.end - 1) });

  for (const statement of parseSync(path, source).program.body as Node[]) {
    const node = statement.declaration ?? statement;
    for (const [name, members] of declared(node)) {
      add(name, statement);
      for (const member of members) {
        const key = memberName(member);
        if (key) add(`${name}.${key}`, member);
      }
    }
    if (node.type === "VariableDeclaration" && node.declarations.length > 1) {
      for (const d of node.declarations) {
        if (d.id.type === "Identifier") add(d.id.name, d);
      }
    }
  }
  return out;
}

function declared(node: Node): [string, Node[]][] {
  switch (node.type) {
    case "FunctionDeclaration":
      return node.id ? [[node.id.name, []]] : [];
    case "ClassDeclaration":
      return node.id ? [[node.id.name, node.body.body]] : [];
    case "TSInterfaceDeclaration":
      return [[node.id.name, node.body.body]];
    case "TSEnumDeclaration":
      return [[node.id.name, node.body.members]];
    case "TSTypeAliasDeclaration": {
      const literal = node.typeAnnotation.type === "TSTypeLiteral";
      return [[node.id.name, literal ? node.typeAnnotation.members : []]];
    }
    case "VariableDeclaration": {
      if (node.declarations.length !== 1) return [];
      const [d] = node.declarations;
      return d.id.type === "Identifier" ? [[d.id.name, objectMembers(d.init)]] : [];
    }
    default:
      return [];
  }
}

function objectMembers(init: Node | null): Node[] {
  let node = init;
  while (node && (node.type === "TSAsExpression" || node.type === "TSSatisfiesExpression")) {
    node = node.expression;
  }
  return node?.type === "ObjectExpression" ? node.properties : [];
}

function memberName(member: Node): string | undefined {
  if (member.computed) return undefined;
  const key = member.key ?? member.id;
  if (!key) return undefined;
  if (key.type === "PrivateIdentifier") return `#${key.name}`;
  if (key.type === "Identifier") return key.name;
  return typeof key.value === "string" ? key.value : undefined;
}

function lineFinder(source: string): (offset: number) => number {
  const starts = [0];
  for (let i = 0; i < source.length; i++) {
    if (source[i] === "\n") starts.push(i + 1);
  }
  return (offset) => {
    let lo = 0;
    let hi = starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (starts[mid]! <= offset) {
        lo = mid;
      } else {
        hi = mid - 1;
      }
    }
    return lo + 1;
  };
}
