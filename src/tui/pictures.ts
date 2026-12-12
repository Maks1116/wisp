import type { Connection, Update } from "../client/connection.ts";
import type { Image, SessionId } from "../protocol.ts";
import { imageBytes, imageFile, type ImageFile } from "./kitty.ts";
import type { State } from "./state.ts";

/** The pictures an update brings: a tool's, or those sent with a prompt. */
export function picturesOf(update: Update): Image[] {
  if (update.type !== "event") return [];
  const e = update.event;
  if (e.type === "tool_result" || e.type === "prompt" || e.type === "prompt_queued") return e.images ?? [];
  return [];
}

/**
 * Learns each PNG's size and version so the transcript can place it. On the core's machine that is
 * its file. Elsewhere its bytes are asked for with `read_image`, once per path, and kept.
 */
export function pictureFetcher(state: State, changed: () => void) {
  const known = new Map<string, Promise<ImageFile | undefined>>();
  return {
    learn(c: Connection, session: SessionId, images: Image[]) {
      for (const image of images) {
        if (image.mime !== "image/png") continue;
        if (c.welcome.local !== false) {
          const file = imageFile(image.path);
          if (file) state.graphics.files.set(image, file);
          continue;
        }
        let asked = known.get(image.path);
        if (!asked) {
          asked = c.request({ type: "read_image", session, path: image.path }).then(
            (r) => imageBytes(r.data),
            () => undefined,
          );
          known.set(image.path, asked);
          void asked.then((file) => file && (state.graphics.fetched ??= new Map()).set(image.path, file));
        }
        void asked.then((file) => {
          if (!file) return;
          state.graphics.files.set(image, file);
          changed();
        });
      }
    },
    /** A new connection may be to another core: what the old one gave is not reused. */
    forget: () => known.clear(),
  };
}
