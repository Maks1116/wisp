import { expect, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Incoming } from "../src/files/inbox.ts";
import { freeName, safeName, sizeText } from "../src/files/names.ts";
import { hashOf, listOutgoing, readPart } from "../src/files/outbox.ts";
import { tempDir } from "./support/harness.ts";

const sha = (text: string) => new Bun.CryptoHasher("sha256").update(text).digest("hex");
const ID = "0123456789abcdef";

test("a name from another computer is one safe entry on any system", () => {
  expect(safeName("build.zip")).toBe("build.zip");
  expect(safeName("../../etc/passwd")).toBe(".._.._etc_passwd");
  expect(safeName("..")).toBe("file");
  expect(safeName(".")).toBe("file");
  expect(safeName("a\\b:c*d?.txt")).toBe("a_b_c_d_.txt");
  expect(safeName("bell\x07name\n")).toBe("bell_name_");
  expect(safeName("CON")).toBe("_CON");
  expect(safeName("nul.txt")).toBe("_nul.txt");
  expect(safeName("com1.log")).toBe("_com1.log");
  expect(safeName("trailing. . ")).toBe("trailing");
  expect(safeName("")).toBe("file");
  expect(safeName(`${"x".repeat(300)}.tar.gz`).length).toBe(120);
  expect(safeName(`${"x".repeat(300)}.gz`).endsWith(".gz")).toBe(true);
  expect(sizeText(4_200_000)).toBe("4.2 MB");
  expect(sizeText(999)).toBe("999 B");
});

test("a clash gets a numbered name and nothing is overwritten", () => {
  using dir = tempDir();
  writeFileSync(join(dir.path, "a.zip"), "old");
  writeFileSync(join(dir.path, "a (2).zip"), "old");
  expect(freeName(dir.path, "a.zip")).toBe("a (3).zip");
  expect(freeName(dir.path, "b")).toBe("b");
  symlinkSync(join(dir.path, "nowhere"), join(dir.path, "dangling"));
  expect(freeName(dir.path, "dangling")).toBe("dangling (2)");
});

test("a file arrives under a temporary name, is checked, and lands beside an older one of the same name", async () => {
  using dir = tempDir();
  const inbox = join(dir.path, "inbox");
  mkdirSync(join(inbox, "lab"), { recursive: true });
  writeFileSync(join(inbox, "lab", "out.bin"), "older");
  const into = Incoming.start(inbox, {
    transfer: ID,
    from: "lab",
    name: "out.bin",
    kind: "file",
    files: [{ path: "", bytes: 6 }],
    maxBytes: 100,
  });
  into.write(0, 0, Buffer.from("hel"));
  expect(() => into.write(0, 0, Buffer.from("x"))).toThrow("out of order");
  into.write(0, 3, Buffer.from("lo!"));
  expect(() => into.write(0, 6, Buffer.from("x"))).toThrow("more bytes");
  expect(readdirSync(join(inbox, "lab")).some((n) => n.endsWith(".part"))).toBe(true);
  const path = await into.end([sha("hello!")]);
  expect(path).toBe(join(inbox, "lab", "out (2).bin"));
  expect(readFileSync(path, "utf8")).toBe("hello!");
  expect(readFileSync(join(inbox, "lab", "out.bin"), "utf8")).toBe("older");
  expect(statSync(path).mode & 0o111).toBe(0);
  expect(readdirSync(join(inbox, "lab")).sort()).toEqual(["out (2).bin", "out.bin"]);
});

test("a damaged file is removed, as is one cut off, and a link in the inbox is not written through", async () => {
  using dir = tempDir();
  const inbox = join(dir.path, "inbox");
  const offer = {
    transfer: ID,
    from: "lab",
    name: "x",
    kind: "file" as const,
    files: [{ path: "", bytes: 3 }],
    maxBytes: 100,
  };
  const bad = Incoming.start(inbox, offer);
  bad.write(0, 0, Buffer.from("abc"));
  await expect(bad.end([sha("abd")])).rejects.toThrow("SHA-256 does not match");
  const short = Incoming.start(inbox, offer);
  short.write(0, 0, Buffer.from("ab"));
  await expect(short.end([sha("ab")])).rejects.toThrow("came short");
  expect(readdirSync(join(inbox, "lab"))).toEqual([]);
  expect(() => Incoming.start(inbox, { ...offer, maxBytes: 2 })).toThrow("larger than this computer takes");
  mkdirSync(join(dir.path, "elsewhere"));
  symlinkSync(join(dir.path, "elsewhere"), join(inbox, "evil"));
  expect(() => Incoming.start(inbox, { ...offer, from: "evil" })).toThrow("not a plain folder");
  expect(readdirSync(join(dir.path, "elsewhere"))).toEqual([]);
});

test("a folder keeps its paths inside its entry, made safe part by part, and what a dropped one left is cleared", async () => {
  using dir = tempDir();
  const inbox = join(dir.path, "inbox");
  const files = [
    { path: "bin/app", bytes: 2 },
    { path: "../../escape", bytes: 1 },
    { path: "a/../../b", bytes: 1 },
    { path: "x:y", bytes: 1 },
    { path: "x_y", bytes: 1 },
  ];
  const left = Incoming.start(inbox, {
    transfer: "dropped-00000001",
    from: "lab",
    name: "dist",
    kind: "folder",
    files,
    maxBytes: 100,
  });
  left.write(0, 0, Buffer.from("h"));
  const into = Incoming.start(inbox, { transfer: ID, from: "lab", name: "dist", kind: "folder", files, maxBytes: 100 });
  expect(readdirSync(join(inbox, "lab")).filter((n) => n.includes("dropped"))).toEqual([]);
  const bodies = ["hi", "e", "b", "1", "2"];
  for (const [i, body] of bodies.entries()) into.write(i, 0, Buffer.from(body));
  const path = await into.end(bodies.map(sha));
  expect(path).toBe(join(inbox, "lab", "dist"));
  expect(readFileSync(join(path, "bin", "app"), "utf8")).toBe("hi");
  expect(readFileSync(join(path, "folder", "folder", "escape"), "utf8")).toBe("e");
  expect(readFileSync(join(path, "a", "folder", "folder", "b"), "utf8")).toBe("b");
  expect(readFileSync(join(path, "x_y"), "utf8")).toBe("1");
  expect(readFileSync(join(path, "x_y (2)"), "utf8")).toBe("2");
  expect(existsSync(join(dir.path, "escape"))).toBe(false);
});

test("a folder is sent as its plain files: links are left out and counted, and a part read checks no link took a file's place", async () => {
  using dir = tempDir();
  const out = join(dir.path, "dist");
  mkdirSync(join(out, "sub"), { recursive: true });
  writeFileSync(join(out, "a.txt"), "aaa");
  writeFileSync(join(out, "sub", "b.txt"), "bb");
  writeFileSync(join(dir.path, "secret"), "no");
  symlinkSync(join(dir.path, "secret"), join(out, "link"));
  const listing = await listOutgoing(out);
  expect(listing).toEqual({
    name: "dist",
    kind: "folder",
    files: [
      { path: "a.txt", bytes: 3, sha256: sha("aaa") },
      { path: "sub/b.txt", bytes: 2, sha256: sha("bb") },
    ],
    bytes: 5,
    skipped: 1,
  });
  expect(Buffer.from(readPart(out, "sub/b.txt", 1, 10)).toString()).toBe("b");
  expect(() => readPart(out, "link", 0, 10)).toThrow("no longer a plain file");
  expect(() => readPart(out, "../secret", 0, 10)).toThrow("cannot go up");
  expect(await hashOf(join(out, "a.txt"))).toBe(sha("aaa"));
});
