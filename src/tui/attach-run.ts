import { stat } from "node:fs/promises";
import { homedir } from "node:os";
import { byteSize, LONG_EDGE, limitProblem, pictureSize, sniffMime, toBase64 } from "../client/picture.ts";
import { type ImageInput, MAX_IMAGE_BYTES } from "../protocol.ts";
import { type Attachment, attach, attachedOf } from "./attach.ts";
import { clipboardPicture, missingTool, run, tool } from "./clipboard.ts";
import * as ed from "./editor.ts";
import { type Effect, notice, type State } from "./state.ts";

/**
 * A picture over the limit, shrunk by ImageMagick to a long edge of 1568: PNG stays PNG, the rest
 * becomes JPEG. A GIF is never re-encoded. Undefined without `magick`, or when it still does not fit.
 */
export async function shrink(bytes: Uint8Array, mime: string, env = process.env): Promise<Uint8Array | undefined> {
  const magick = tool("magick", env);
  if (mime === "image/gif" || !magick) return undefined;
  const to = mime === "image/png" ? "png:-" : "jpg:-";
  const out = await run(
    [magick, "-", "-auto-orient", "-resize", `${LONG_EDGE}x${LONG_EDGE}>`, "-quality", "85", to],
    bytes,
    15_000,
  );
  return out && out.length <= MAX_IMAGE_BYTES ? out : undefined;
}

async function fromBytes(state: State, bytes: Uint8Array, path?: string): Promise<Attachment | undefined> {
  const mime = sniffMime(bytes);
  if (!mime) {
    notice(state, "that is not a PNG, JPEG, GIF or WebP picture", "warn");
    return undefined;
  }
  if (bytes.length <= MAX_IMAGE_BYTES) {
    return { mime, size: bytes.length, ...pictureSize(bytes), ...(path ? { path } : { bytes }) };
  }
  const small = await shrink(bytes, mime);
  if (!small) {
    let why = "install ImageMagick to shrink it";
    if (mime === "image/gif") why = "a GIF is not shrunk";
    else if (tool("magick", process.env)) why = "it does not shrink enough";
    const size = `the picture is ${byteSize(bytes.length)}, over the ${byteSize(MAX_IMAGE_BYTES)} limit`;
    notice(state, size, "warn", 8000, why);
    return undefined;
  }
  const shrunk = sniffMime(small) ?? mime;
  return { mime: shrunk, size: small.length, ...pictureSize(small), bytes: small };
}

/** The runtime side of attaching. The picture lands on the session it was asked for. */
export async function runAttach(
  state: State,
  effect: Extract<Effect, { kind: "attachPath" | "pasteImage" }>,
  changed: () => void,
) {
  const session = state.open ?? "";
  if (effect.kind === "attachPath") {
    const path = effect.path.replace(/^~(?=[\\/])/, homedir());
    const file = Bun.file(path);
    const bytes = (await file.exists()) ? new Uint8Array(await file.arrayBuffer()) : undefined;
    if (!bytes || !sniffMime(bytes)) {
      state.editor = ed.insert(state.editor, effect.text);
    } else {
      const a = await fromBytes(state, bytes, path);
      if (a) attach(state, a, session);
    }
    return changed();
  }
  const got = await clipboardPicture();
  if (got === "missing") {
    notice(state, missingTool(), "warn", 8000);
  } else if (got === "none") {
    notice(state, "the clipboard holds no picture");
  } else {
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
      const bytes =
        a.bytes ??
        new Uint8Array(
          await Bun.file(a.path!)
            .arrayBuffer()
            .catch(() => new ArrayBuffer(0)),
        );
      if (!bytes.length) throw new Error(`${name} is no longer at ${a.path}`);
      return { input: { mime: a.mime, data: toBase64(bytes) }, bytes: bytes.length, name };
    }),
  );
  const problem = limitProblem(text, sent);
  if (problem) throw new Error(problem);
  return sent.map((s) => s.input);
}

export { attachedOf, clipboardPicture };
