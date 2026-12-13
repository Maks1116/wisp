import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { drawFormat, ecFor, encode, MAX_VERSION, template } from "../src/tui/qr.ts";
import { linesMatrix, QR_DARK, QR_LIGHT, QUIET, qrLines } from "../src/tui/views/qr.ts";
import { encodeTicket } from "../src/wire/pairing.ts";
import { decode } from "./support/qr-decode.ts";

/** A made-up ticket: the bytes count up, the address is a private one. */
const TICKET = encodeTicket({
  id: Uint8Array.from({ length: 8 }, (_, i) => i + 1),
  secret: Uint8Array.from({ length: 16 }, (_, i) => 0xa0 + i),
  coreKey: Uint8Array.from({ length: 32 }, (_, i) => (i * 7) & 255),
  addresses: ["ws://192.168.1.20:7420/"],
});

const rows = (m: boolean[][]) => m.map((r) => r.map((d) => (d ? "#" : ".")).join(""));

test("error correction and format bits match the standard's worked examples", () => {
  // HELLO WORLD at 1-M, as in the well known tutorial: its data codewords and their 10 EC codewords.
  expect(ecFor([32, 91, 11, 120, 209, 114, 220, 77, 67, 64, 236, 17, 236, 17, 236, 17], 10)).toEqual([
    196, 35, 39, 119, 235, 215, 231, 226, 93, 23,
  ]);
  const m = template(1).modules;
  drawFormat(m, "M", 0);
  const bits = [0, 1, 2, 3, 4, 5]
    .map((y) => m[y]![8])
    .concat(
      [m[7]![8]!, m[8]![8]!, m[8]![7]!],
      [5, 4, 3, 2, 1, 0].map((x) => m[8]![x]!),
    );
  expect(bits.map((b) => (b ? 1 : 0)).join("")).toBe("010010000010101");
  expect(rows(template(7).modules)[0]!.slice(-11, -8)).toBe("..#");
});

test("the ticket's code is the same module for module as qrencode's, at qrencode's mask", () => {
  const known = readFileSync(join(import.meta.dir, "fixtures/qr-ticket.txt"), "utf8")
    .trimEnd()
    .split("\n")
    .slice(1);
  const mask = decode(known.map((r) => [...r].map((c) => c === "#"))).mask;
  expect(rows(encode(TICKET, "L", mask))).toEqual(known);
  expect(known.length).toBe(41);
});

test("what the devices screen draws decodes back to the ticket, black on white with a quiet zone", () => {
  const lines = qrLines(TICKET);
  expect(lines[0]!.length).toBe(41 + 2 * QUIET);
  expect(lines.length).toBe(Math.ceil((41 + 2 * QUIET) / 2));
  expect(
    lines
      .flat()
      .every(
        (s) =>
          s.text === "▀" && [QR_DARK, QR_LIGHT].includes(s.style!.fg!) && [QR_DARK, QR_LIGHT].includes(s.style!.bg!),
      ),
  ).toBe(true);
  expect(
    lines
      .slice(0, 2)
      .flat()
      .every((s) => s.style!.fg === QR_LIGHT && s.style!.bg === QR_LIGHT),
  ).toBe(true);
  expect(decode(linesMatrix(lines))).toMatchObject({ text: TICKET, level: "L" });
});

test("every length up to version 20 round-trips, and longer is refused", () => {
  for (const n of [1, 17, 60, 120, 200, 300, 450, 600, 858]) {
    const text = "wisp1:".concat("x".repeat(n)).slice(0, n);
    expect(decode(encode(text, "L")).text).toBe(text);
    if (n <= 666) expect(decode(encode(text, "M"))).toMatchObject({ text, level: "M" });
  }
  expect(encode("x".repeat(858), "L").length).toBe(97);
  expect(() => encode("x".repeat(859), "L")).toThrow(`do not fit a QR code of version ${MAX_VERSION}`);
});
