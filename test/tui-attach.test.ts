import { afterEach, expect, test } from "bun:test";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { EventBody } from "../src/protocol.ts";
import { attach, attachedOf, chipRow } from "../src/tui/attach.ts";
import { clipboardPicture, imageInputs, runAttach } from "../src/tui/attach-run.ts";
import { handle } from "../src/tui/input.ts";
import { key } from "../src/tui/keys.ts";
import type { State } from "../src/tui/state.ts";
import { tinyPng } from "./support/fake.ts";
import { feed, NOW, opened, session, shot, testState } from "./support/tui.ts";

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});
const temp = () => {
  const d = mkdtempSync(join(tmpdir(), "wisp-attach-"));
  dirs.push(d);
  return d;
};
const k = (state: State, name: string, mods: Record<string, boolean> = {}) =>
  handle(state, { type: "key", key: key(name, mods) });
const paste = (state: State, text: string) => handle(state, { type: "paste", text });

function withSession(): State {
  const state = testState(90, 20);
  opened(state, session("s1", "/home/ada/Projects/wisp", "Pictures", NOW));
  feed(state, "s1", [{ type: "agent_added", agent: "a1", backend: "claude" } as EventBody]);
  return state;
}

test("a pasted picture path becomes an attachment, a path that is not a picture stays text, and an empty paste asks the clipboard", async () => {
  const state = withSession();
  const dir = temp();
  writeFileSync(join(dir, "shot one.png"), tinyPng());
  writeFileSync(join(dir, "notes.png"), "not a picture");
  const effects = paste(state, `'${join(dir, "shot one.png")}'`);
  expect(effects).toEqual([
    { kind: "attachPath", path: join(dir, "shot one.png"), text: `'${join(dir, "shot one.png")}'` },
  ]);
  await runAttach(state, effects[0] as never, () => {});
  expect(attachedOf(state)).toMatchObject([
    { mime: "image/png", width: 2, height: 2, path: join(dir, "shot one.png") },
  ]);
  await runAttach(state, paste(state, join(dir, "notes.png"))[0] as never, () => {});
  expect(state.editor.text).toBe(join(dir, "notes.png"));
  state.editor = { text: "", cursor: 0 };
  expect(paste(state, "")).toEqual([{ kind: "pasteImage" }]);
  expect(k(state, "v", { ctrl: true })).toEqual([{ kind: "pasteImage" }]);
});

test("attachments are chips above the prompt, taken off by backspace in an empty box or a click, and sent with the prompt, which may be pictures only", () => {
  const state = withSession();
  attach(state, { mime: "image/png", size: 421_888, width: 1920, height: 1080, path: "/tmp/a.png" });
  attach(state, { mime: "image/jpeg", size: 2_400_000, bytes: new Uint8Array(1) });
  expect(
    chipRow(state, 80)!
      .line.map((s) => s.text)
      .join(""),
  ).toBe("[image 1  1920×1080  412 KB]  [image 2  2.3 MB]  backspace - remove");
  expect(shot(state).text).toMatchSnapshot();
  k(state, "backspace");
  expect(attachedOf(state)).toHaveLength(1);
  const g = shot(state)
    .text.split("\n")
    .findIndex((l) => l.includes("[image 1"));
  handle(state, { type: "mouse", button: "left", x: 30, y: g, release: false } as never);
  expect(attachedOf(state)).toEqual([]);
  attach(state, { mime: "image/png", size: 10, path: "/tmp/b.png" });
  const sent = k(state, "enter");
  expect(sent).toEqual([
    {
      kind: "prompt",
      session: "s1",
      cwd: state.newCwd,
      text: "",
      images: [{ mime: "image/png", size: 10, path: "/tmp/b.png" }],
    },
  ]);
  expect(attachedOf(state)).toEqual([]);
});

test("a prompt's pictures show under it as a line each without graphics, and a queued prompt says how many it holds", () => {
  const state = withSession();
  const image = { path: "/data/blobs/s1/a.png", mime: "image/png", width: 1920, height: 1080 };
  feed(state, "s1", [
    { type: "prompt", agent: "a1", text: "what is this", images: [image] } as EventBody,
    { type: "prompt_queued", agent: "a1", queued: "q1", text: "and this", images: [image, image] } as EventBody,
  ]);
  const text = shot(state).text;
  expect(text).toContain("image  1920×1080");
  expect(text).toContain("[2 pictures] and this");
});

test("pictures go by path to the local core when the file is the user's own, as bytes otherwise, and over a limit nothing is sent", async () => {
  const dir = temp();
  const file = join(dir, "a.png");
  writeFileSync(file, tinyPng());
  const a = { mime: "image/png", size: tinyPng().length, path: file };
  expect(await imageInputs("hi", [a], true)).toEqual([{ path: file }]);
  expect(await imageInputs("hi", [a], false)).toEqual([{ mime: "image/png", data: tinyPng().toString("base64") }]);
  const big = { mime: "image/jpeg", size: 2_000_000, bytes: new Uint8Array(2_000_000) };
  await expect(imageInputs("hi", [big, big], false)).rejects.toThrow(
    "over the 4.0 MB one message may be: drop image 1",
  );
  rmSync(file);
  await expect(imageInputs("hi", [a], true)).rejects.toThrow(`image 1 is no longer at ${file}`);
});

test("the clipboard is read with wl-paste or xclip, the first picture type it offers, and without either tool says what to install", async () => {
  const bin = temp();
  const png = join(bin, "clip.png");
  writeFileSync(png, tinyPng());
  writeFileSync(
    join(bin, "wl-paste"),
    `#!/bin/sh\nif [ "$1" = "--list-types" ]; then printf 'text/plain\\nimage/png\\n'; else cat '${png}'; fi\n`,
  );
  chmodSync(join(bin, "wl-paste"), 0o755);
  expect(await clipboardPicture({ PATH: bin, WAYLAND_DISPLAY: "wayland-0" })).toEqual(new Uint8Array(tinyPng()));
  writeFileSync(join(bin, "wl-paste"), `#!/bin/sh\nprintf 'text/plain\\n'\n`);
  expect(await clipboardPicture({ PATH: bin, WAYLAND_DISPLAY: "wayland-0" })).toBe("none");
  rmSync(join(bin, "wl-paste"));
  writeFileSync(
    join(bin, "xclip"),
    `#!/bin/sh\ncase "$*" in *TARGETS*) printf 'TARGETS\\nimage/png\\n' ;; *) cat '${png}' ;; esac\n`,
  );
  chmodSync(join(bin, "xclip"), 0o755);
  expect(await clipboardPicture({ PATH: bin, DISPLAY: ":0" })).toEqual(new Uint8Array(tinyPng()));
  expect(await clipboardPicture({ PATH: temp() })).toBe("missing");
});

test("a path pasted after /send is the command's path, unquoted, and never an attachment", () => {
  const state = testState();
  state.editor = { text: "/send ", cursor: 6 };
  const effects = paste(state, "'/home/ada/My Pictures/shot one.png'");
  expect(effects.some((e) => e.kind === "attachPath")).toBe(false);
  expect(state.editor.text).toBe("/send /home/ada/My Pictures/shot one.png");
  expect(attachedOf(state)).toHaveLength(0);
});
