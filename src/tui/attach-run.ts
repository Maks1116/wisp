import { stat } from "node:fs/promises";
import { homedir } from "node:os";
import { LONG_EDGE, byteSize, limitProblem, pictureSize, sniffMime, toBase64 } from "../client/picture.ts";
import { MAX_IMAGE_BYTES, type ImageInput } from "../protocol.ts";
import * as ed from "./editor.ts";
import { attach, attachedOf, type Attachment } from "./attach.ts";
import { notice, type Effect, type State } from "./state.ts";

const TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif"];

/** Runs a program and gives its output, or undefined when it fails or takes over `ms`. Never blocks. */
async function run(cmd: string[], input?: Uint8Array, ms = 4000): Promise<Uint8Array | undefined> {
  try {
    const p = Bun.spawn(cmd, { stdin: input ? new Blob([input]) : "ignore", stdout: "pipe", stderr: "ignore" });
    const timer = setTimeout(() => p.kill(), ms);
    const out = new Uint8Array(await new Response(p.stdout).arrayBuffer());
    clearTimeout(timer);
    return (await p.exited) === 0 ? out : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The clipboard's picture: Wayland's `wl-paste`, else X11's `xclip`, the first type the core takes.
 * `missing` when neither tool is there, `none` when the clipboard holds no picture.
 */
export async function clipboardPicture(env = process.env): Promise<Uint8Array | "missing" | "none"> {
  const find = (tool: string) => Bun.which(tool, { PATH: env.PATH ?? "" }) ?? undefined;
  const wl = find("wl-paste");
  const x = find("xclip");
  const tool = env.WAYLAND_DISPLAY && wl ? "wl" : env.DISPLAY && x ? "x" : wl ? "wl" : x ? "x" : undefined;
  if (!tool) return "missing";
  const ask = (args: string[]) => run(tool === "wl" ? [wl!, ...args] : [x!, "-selection", "clipboard", ...args, "-o"]);
  const listed = new TextDecoder().decode((await ask(tool === "wl" ? ["--list-types"] : ["-t", "TARGETS"])) ?? new Uint8Array()).split(/\s+/);
  const type = TYPES.find((t) => listed.includes(t));
  if (!type) return "none";
  const bytes = await ask(["-t", type]);
  return bytes?.length ? bytes : "none";
}

/**
 * A picture over the limit, shrunk by ImageMagick to a long edge of 1568: PNG stays PNG, the rest
 * becomes JPEG. A GIF is never re-encoded. Undefined without `magick`, or when it still does not fit.
 */
export async function shrink(bytes: Uint8Array, mime: string): Promise<Uint8Array | undefined> {
  if (mime === "image/gif" || !Bun.which("magick")) return undefined;
  const to = mime === "image/png" ? "png:-" : "jpg:-";
  const out = await run(["magick", "-", "-auto-orient", "-resize", `${LONG_EDGE}x${LONG_EDGE}>`, "-quality", "85", to], bytes, 15_000);
  return out && out.length <= MAX_IMAGE_BYTES ? out : undefined;
}

/** Bytes as an attachment, shrunk when over the limit, or a notice saying why it is refused. */
async function fromBytes(state: State, bytes: Uint8Array, path?: string): Promise<Attachment | undefined> {
  const mime = sniffMime(bytes);
  if (!mime) return void notice(state, "that is not a PNG, JPEG, GIF or WebP picture", "warn");
  if (bytes.length <= MAX_IMAGE_BYTES) return { mime, size: bytes.length, ...pictureSize(bytes), ...(path ? { path } : { bytes }) };
  const small = await shrink(bytes, mime);
  if (!small) {
    const why = mime === "image/gif" ? "a GIF is not shrunk" : Bun.which("magick") ? "it does not shrink enough" : "install ImageMagick to shrink it";
    return void notice(state, `the picture is ${byteSize(bytes.length)}, over the ${byteSize(MAX_IMAGE_BYTES)} limit`, "warn", 8000, why);
  }
  const shrunk = sniffMime(small) ?? mime;
  return { mime: shrunk, size: small.length, ...pictureSize(small), bytes: small };
}

/** The runtime side of attaching: a path read, or the clipboard asked. The picture lands on the session it was asked for. */
export async function runAttach(state: State, effect: Extract<Effect, { kind: "attachPath" | "pasteImage" }>, changed: () => void) {
  const session = state.open ?? "";
  if (effect.kind === "attachPath") {
    const path = effect.path.replace(/^~\//, `${homedir()}/`);
    const file = Bun.file(path);
    const bytes = (await file.exists()) ? new Uint8Array(await file.arrayBuffer()) : undefined;
    if (!bytes || !sniffMime(bytes)) state.editor = ed.insert(state.editor, effect.text);
    else {
      const a = await fromBytes(state, bytes, path);
      if (a) attach(state, a, session);
    }
    return changed();
  }
  const got = await clipboardPicture();
  if (got === "missing") notice(state, "pasting a picture needs wl-paste (wl-clipboard) on Wayland or xclip on X11", "warn", 8000);
  else if (got === "none") notice(state, "the clipboard holds no picture");
  else {
    const a = await fromBytes(state, got);
    if (a) attach(state, a, session);
  }
  changed();
}

/** Whether a path may go as a path: on the core's machine, still there, and this user's own. */
async function ownFile(path: string): Promise<boolean> {
  const s = await stat(path).catch(() => undefined);
  return !!s?.isFile() && s.uid === process.getuid?.();
}

/**
 * The pictures as the prompt sends them: by path to the local core when the file is the user's
 * own and still there, else as bytes. Throws, before anything is sent, when they pass a limit.
 */
export async function imageInputs(text: string, all: Attachment[], local: boolean): Promise<ImageInput[]> {
  const sent = await Promise.all(
    all.map(async (a, i): Promise<{ input: ImageInput; bytes?: number; name: string }> => {
      const name = `image ${i + 1}`;
      if (a.path && !a.bytes && local && (await ownFile(a.path))) return { input: { path: a.path }, name };
      const bytes = a.bytes ?? new Uint8Array(await Bun.file(a.path!).arrayBuffer().catch(() => new ArrayBuffer(0)));
      if (!bytes.length) throw new Error(`${name} is no longer at ${a.path}`);
      return { input: { mime: a.mime, data: toBase64(bytes) }, bytes: bytes.length, name };
    }),
  );
  const problem = limitProblem(text, sent);
  if (problem) throw new Error(problem);
  return sent.map((s) => s.input);
}

export { attachedOf };
