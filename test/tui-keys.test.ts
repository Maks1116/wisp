import { expect, test } from "bun:test";
import { chord, decode, type Input, parseChord } from "../src/tui/keys.ts";

const chords = (data: string, final = true) =>
  decode(data, final).inputs.map((i: Input) => (i.type === "key" ? chord(i.key) : i.type));

test("kitty protocol: the keys we bind decode to their chords", () => {
  expect(chords("\x1b[13;2u")).toEqual(["shift+enter"]);
  expect(chords("\x1b[13;5u")).toEqual(["ctrl+enter"]);
  expect(chords("\x1b[13;3u")).toEqual(["alt+enter"]);
  expect(chords("\x1b[27u")).toEqual(["escape"]);
  expect(chords("\x1b[99;5u")).toEqual(["ctrl+c"]);
  expect(chords("\x1b[100;5u")).toEqual(["ctrl+d"]);
  expect(chords("\x1b[127;5u")).toEqual(["ctrl+backspace"]);
  expect(chords("\x1b[127;3u")).toEqual(["alt+backspace"]);
  expect(chords("\x1b[97;6u")).toEqual(["ctrl+shift+a"]);
  expect(chords("\x1b[1;5D\x1b[1;3C")).toEqual(["ctrl+left", "alt+right"]);
  expect(chords("\x1b[1;3B\x1b[1;3A")).toEqual(["alt+down", "alt+up"]);
  expect(chords("\x1b[5~\x1b[6~\x1b[1;5H\x1b[1;5F")).toEqual(["pageup", "pagedown", "ctrl+home", "ctrl+end"]);
  expect(chords("\x1b[P")).toEqual(["f1"]);
  expect(chords("\x1b[99;69u")).toEqual(["ctrl+c"]);
});

test("kitty protocol: an unmodified printable key arriving as CSI u is text", () => {
  const [input] = decode("\x1b[97;2u").inputs;
  expect(input).toEqual({
    type: "key",
    key: { name: "A", ctrl: false, alt: false, shift: false, super: false, text: "A" },
  });
});

test("legacy sequences decode to the same chords", () => {
  expect(chords("\r")).toEqual(["enter"]);
  expect(chords("\x1b\r")).toEqual(["alt+enter"]);
  expect(chords("\n")).toEqual(["ctrl+j"]);
  expect(chords("\x03\x04\x17\x15\x0b\x01\x05")).toEqual([
    "ctrl+c",
    "ctrl+d",
    "ctrl+w",
    "ctrl+u",
    "ctrl+k",
    "ctrl+a",
    "ctrl+e",
  ]);
  expect(chords("\x7f\x08\x1b\x7f")).toEqual(["backspace", "ctrl+backspace", "alt+backspace"]);
  expect(chords("\x1b[A\x1bOB\x1b[1;5C\x1b[H\x1b[4~\x1b[3~")).toEqual([
    "up",
    "down",
    "ctrl+right",
    "home",
    "end",
    "delete",
  ]);
  expect(chords("\x1bb\x1bf")).toEqual(["alt+b", "alt+f"]);
  expect(chords("\x1bOP\x1b[11~")).toEqual(["f1", "f1"]);
  expect(chords("\x1b[Z")).toEqual(["shift+tab"]);
});

test("a lone escape waits for more input unless the input is final", () => {
  expect(decode("\x1b", false)).toEqual({ inputs: [], rest: "\x1b" });
  expect(chords("\x1b", true)).toEqual(["escape"]);
  expect(decode("\x1b[1;", false).rest).toBe("\x1b[1;");
});

test("typed text is one key per grapheme", () => {
  const keys = decode("a中👍🏽 ").inputs.map((i) => (i.type === "key" ? i.key.text : ""));
  expect(keys).toEqual(["a", "中", "👍🏽", " "]);
});

test("bracketed paste is one input, verbatim, even split across reads", () => {
  const first = decode("\x1b[200~line one\r\nline\x1b[A", false);
  expect(first.inputs).toEqual([]);
  const second = decode(`${first.rest} two\x1b[201~x`);
  expect(second.inputs[0]).toEqual({ type: "paste", text: "line one\nline\x1b[A two" });
  expect(second.inputs[1]?.type).toBe("key");
});

test("SGR mouse: wheel and clicks, zero-based", () => {
  expect(decode("\x1b[<64;10;5M\x1b[<65;1;1M\x1b[<0;3;4M\x1b[<0;3;4m").inputs).toEqual([
    { type: "mouse", button: "wheelUp", release: false, x: 9, y: 4 },
    { type: "mouse", button: "wheelDown", release: false, x: 0, y: 0 },
    { type: "mouse", button: "left", release: false, x: 2, y: 3 },
    { type: "mouse", button: "left", release: true, x: 2, y: 3 },
  ]);
});

test("terminal replies are told apart from keys", () => {
  expect(decode("\x1b[?1u\x1b_Gi=32;OK\x1b\\\x1b[6;18;9t\x1b[?62;22c").inputs).toEqual([
    { type: "keyboardFlags", flags: 1 },
    { type: "graphics", reply: "i=32;OK" },
    { type: "cellSize", width: 9, height: 18 },
    { type: "deviceAttributes" },
  ]);
});

test("chords in settings are normalised", () => {
  expect(parseChord("Ctrl+C")).toBe("ctrl+c");
  expect(parseChord("shift+Return")).toBe("shift+enter");
  expect(parseChord("alt+ctrl+up")).toBe("ctrl+alt+up");
  expect(parseChord("?")).toBe("?");
  expect(parseChord("ctrl++")).toBe("ctrl++");
  expect(parseChord("hyper+x")).toBeUndefined();
  expect(parseChord("ctrl+nothing")).toBeUndefined();
});
