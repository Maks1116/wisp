import type { Span } from "./grid.ts";

/** Lines past this many are left plain, so a huge block costs no more than this. */
export const HIGHLIGHT_MAX_LINES = 2000;

type Kind = "codeKeyword" | "codeString" | "codeNumber" | "codeComment" | "codeType";

type Spec = {
  keywords: string;
  constants: string;
  line: string[];
  block?: [string, string];
  /** Quotes whose strings may run over line ends. */
  multiline: string[];
  quotes: string[];
  /** A capitalised name is a type. */
  types: boolean;
  /** `$name` and `${...}` are names, as in shell. */
  dollar?: boolean;
};

const C_LIKE = {
  line: ["//"],
  block: ["/*", "*/"] as [string, string],
  quotes: ['"', "'"],
  multiline: [],
  types: true,
};

const SPECS: Record<string, Spec> = {
  js: {
    ...C_LIKE,
    keywords:
      "as async await break case catch class const continue debugger declare default delete do else enum export " +
      "extends finally for from function get if implements import in instanceof interface keyof let new of private " +
      "protected public readonly return satisfies set static super switch this throw try type typeof var void " +
      "while with yield",
    constants: "true false null undefined NaN Infinity",
    multiline: ["`"],
  },
  py: {
    keywords:
      "and as assert async await break class continue def del elif else except finally for from global if import " +
      "in is lambda match case nonlocal not or pass raise return try while with yield self",
    constants: "True False None",
    line: ["#"],
    quotes: ['"', "'"],
    multiline: ['"""', "'''"],
    types: true,
  },
  rs: {
    ...C_LIKE,
    keywords:
      "as async await break const continue crate dyn else enum extern fn for if impl in let loop match mod move " +
      "mut pub ref return self Self static struct super trait type unsafe use where while",
    constants: "true false None Some Ok Err",
  },
  go: {
    ...C_LIKE,
    keywords:
      "break case chan const continue default defer else fallthrough for func go goto if import interface map " +
      "package range return select struct switch type var",
    constants: "true false nil iota",
    multiline: ["`"],
  },
  c: {
    ...C_LIKE,
    keywords:
      "abstract auto break case catch char class const continue default delete do double else enum extern final " +
      "float for fun func goto if import int let long namespace new override package private protected public " +
      "return short signed sizeof static struct switch template this throw try typedef union unsigned using val " +
      "var virtual void volatile while",
    constants: "true false null nullptr NULL nil",
  },
  sh: {
    keywords:
      "if then else elif fi for while until do done case esac in function return export local readonly unset set " +
      "shift exit source alias",
    constants: "true false",
    line: ["#"],
    quotes: ['"', "'"],
    multiline: [],
    types: false,
    dollar: true,
  },
  json: { keywords: "", constants: "true false null", line: [], quotes: ['"'], multiline: [], types: false },
  toml: {
    keywords: "",
    constants: "true false null yes no",
    line: ["#"],
    quotes: ['"', "'"],
    multiline: [],
    types: false,
  },
};

const ALIASES: Record<string, string> = {
  javascript: "js",
  jsx: "js",
  mjs: "js",
  cjs: "js",
  ts: "js",
  tsx: "js",
  mts: "js",
  cts: "js",
  typescript: "js",
  python: "py",
  rust: "rs",
  golang: "go",
  h: "c",
  cpp: "c",
  cc: "c",
  cxx: "c",
  hpp: "c",
  java: "c",
  kt: "c",
  kotlin: "c",
  swift: "c",
  cs: "c",
  csharp: "c",
  zig: "c",
  bash: "sh",
  zsh: "sh",
  shell: "sh",
  console: "sh",
  jsonc: "json",
  json5: "json",
  yaml: "toml",
  yml: "toml",
  ini: "toml",
};

const words = new Map<string, { keywords: Set<string>; constants: Set<string> }>();

/** Each line as spans coloured by code roles, or undefined when the language is not one we know. */
export function highlight(lines: string[], lang: string, fg = "text"): Span[][] | undefined {
  const id = lang.toLowerCase();
  const name = SPECS[id] ? id : ALIASES[id];
  const spec = name ? SPECS[name] : undefined;
  if (!spec || !name) return undefined;
  if (!words.has(name)) {
    words.set(name, { keywords: new Set(spec.keywords.split(" ")), constants: new Set(spec.constants.split(" ")) });
  }
  const head = lines.slice(0, HIGHLIGHT_MAX_LINES);
  const out = split(scan(head.join("\n"), spec, words.get(name)!), fg);
  return [...out, ...lines.slice(HIGHLIGHT_MAX_LINES).map((text) => [{ text, style: { fg } }])];
}

type Token = { text: string; kind?: Kind };

function scan(text: string, spec: Spec, w: { keywords: Set<string>; constants: Set<string> }): Token[] {
  const out: Token[] = [];
  let plain = "";
  const push = (t: string, kind: Kind) => {
    if (plain) {
      out.push({ text: plain });
      plain = "";
    }
    out.push({ text: t, kind });
  };
  let i = 0;
  while (i < text.length) {
    const rest = (n: number) => text.slice(i, i + n);
    const lineEnd = () => {
      const nl = text.indexOf("\n", i);
      return nl === -1 ? text.length : nl;
    };
    const c = text[i]!;
    const comment = spec.line.find((m) => text.startsWith(m, i) && (m !== "#" || i === 0 || /\s/.test(text[i - 1]!)));
    if (comment) {
      const end = lineEnd();
      push(text.slice(i, end), "codeComment");
      i = end;
      continue;
    }
    if (spec.block && text.startsWith(spec.block[0], i)) {
      const close = text.indexOf(spec.block[1], i + spec.block[0].length);
      const end = close === -1 ? text.length : close + spec.block[1].length;
      push(text.slice(i, end), "codeComment");
      i = end;
      continue;
    }
    const long = spec.multiline.find((q) => text.startsWith(q, i));
    const quote = long ?? spec.quotes.find((q) => q === c);
    if (quote) {
      let j = i + quote.length;
      while (j < text.length && !text.startsWith(quote, j) && (long || text[j] !== "\n")) {
        j += text[j] === "\\" ? 2 : 1;
      }
      const end = Math.min(text.length, text.startsWith(quote, j) ? j + quote.length : j);
      push(text.slice(i, end), "codeString");
      i = end;
      continue;
    }
    const number = /^(?:0[xob][\da-f_]+|\d[\d_]*(?:\.\d+)?(?:e[+-]?\d+)?)[a-z]*/i.exec(rest(64));
    if (number && !/[\w$]/.test(text[i - 1] ?? "")) {
      push(number[0], "codeNumber");
      i += number[0].length;
      continue;
    }
    if (spec.dollar && c === "$") {
      const v = /^\$(?:\{[^}\n]*\}?|[\w@#?*!-]+)/.exec(rest(128));
      if (v) {
        push(v[0], "codeType");
        i += v[0].length;
        continue;
      }
    }
    const word = /^[A-Za-z_$][\w$]*/.exec(rest(256));
    if (word && !/[\w$]/.test(text[i - 1] ?? "")) {
      const t = word[0];
      if (w.keywords.has(t)) push(t, "codeKeyword");
      else if (w.constants.has(t)) push(t, "codeNumber");
      else if (spec.types && /^[A-Z][a-z]/.test(t)) push(t, "codeType");
      else plain += t;
      i += t.length;
      continue;
    }
    plain += c;
    i++;
  }
  if (plain) out.push({ text: plain });
  return out;
}

function split(tokens: Token[], fg: string): Span[][] {
  const lines: Span[][] = [[]];
  for (const t of tokens) {
    t.text.split("\n").forEach((piece, n) => {
      if (n > 0) lines.push([]);
      if (piece) lines.at(-1)!.push({ text: piece, style: { fg: t.kind ?? fg } });
    });
  }
  return lines.map((l) => (l.length ? l : [{ text: "", style: { fg } }]));
}
