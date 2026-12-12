// Attaching pictures on the page: the file picker (camera and gallery on a phone), paste and drop.
import { byteSize, limitProblem, pictureSize, sniffMime, toBase64 } from "../client/picture.ts";
import type { ImageInput } from "../protocol.ts";
import { MAX_IMAGE_BYTES } from "../protocol.ts";
import { h } from "./dom.ts";
import { SECOND_QUALITY, shrinkPlan } from "./shrink.ts";
import { notice, type WebPicture, type WebState } from "./state.ts";

/** Draws a picture at `width`×`height` as JPEG, the camera's orientation applied. */
async function redraw(file: Blob, width: number, height: number, quality: number): Promise<Uint8Array> {
  const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  const canvas = document.createElement("canvas");
  [canvas.width, canvas.height] = bitmap.width < bitmap.height === width < height ? [width, height] : [height, width];
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/jpeg", quality));
  return new Uint8Array(await blob!.arrayBuffer());
}

/** A file as a picture to send, shrunk when it needs to be, or a notice saying why not. */
async function picture(state: WebState, file: File): Promise<WebPicture | undefined> {
  let bytes: Uint8Array = new Uint8Array(await file.arrayBuffer());
  let mime = sniffMime(bytes) ?? file.type;
  let size = pictureSize(bytes);
  if (!size) {
    const bitmap = await createImageBitmap(file).catch(() => undefined);
    if (!bitmap) return void notice(state, `${file.name || "that file"} is not a picture this browser can read`, "warn");
    size = { width: bitmap.width, height: bitmap.height };
    bitmap.close();
  }
  const plan = shrinkPlan(mime, bytes.length, size.width, size.height);
  if ("refuse" in plan) return void notice(state, plan.refuse, "warn");
  if (!plan.keep) {
    try {
      bytes = await redraw(file, plan.width, plan.height, plan.quality);
      if (bytes.length > MAX_IMAGE_BYTES) bytes = await redraw(file, plan.width, plan.height, SECOND_QUALITY);
    } catch {
      return void notice(state, `${file.name || "that picture"} could not be shrunk in this browser`, "warn");
    }
    if (bytes.length > MAX_IMAGE_BYTES) return void notice(state, `${file.name || "that picture"} is still ${byteSize(bytes.length)} once shrunk, over the limit`, "warn");
    mime = "image/jpeg";
    size = pictureSize(bytes) ?? { width: plan.width, height: plan.height };
  }
  return { mime, data: toBase64(bytes), bytes: bytes.length, ...size, url: URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: mime })) };
}

/** Listens for pictures from the picker, a paste into the prompt and a drop on the page. */
export function startAttach(state: WebState, changed: () => void) {
  const input = h("input", { type: "file", accept: "image/*", multiple: true, hidden: true });
  document.body.append(input);
  let order = Promise.resolve();
  /** Pictures are taken one at a time, so they stay in the order they came. */
  const add = (files: File[]) =>
    (order = order.then(async () => {
      for (const file of files.filter((f) => f.type.startsWith("image/") || !f.type)) {
        const p = await picture(state, file);
        if (p) state.attached.push(p);
        changed();
      }
    }));
  input.addEventListener("change", () => void add([...(input.files ?? [])]).then(() => (input.value = "")));
  document.addEventListener("click", (e) => {
    const el = (e.target as HTMLElement).closest<HTMLElement>("[data-picture-add],[data-unattach]");
    if (el?.dataset.pictureAdd !== undefined) input.click();
    else if (el?.dataset.unattach !== undefined) drop(Number(el.dataset.unattach));
  });
  document.getElementById("prompt")?.addEventListener("paste", (e) => {
    const files = [...(e.clipboardData?.files ?? [])].filter((f) => f.type.startsWith("image/"));
    if (!files.length) return;
    e.preventDefault();
    void add(files);
  });
  document.addEventListener("dragover", (e) => e.preventDefault());
  document.addEventListener("drop", (e) => {
    const files = [...(e.dataTransfer?.files ?? [])];
    if (!files.length) return;
    e.preventDefault();
    void add(files);
  });
  function drop(i: number) {
    const [gone] = state.attached.splice(i, 1);
    if (gone) URL.revokeObjectURL(gone.url);
    changed();
  }
  return {
    /** The pictures as the prompt sends them, or undefined after saying which to drop. */
    ready(text: string): ImageInput[] | undefined {
      const problem = limitProblem(text, state.attached.map((p, i) => ({ name: `picture ${i + 1}`, bytes: p.bytes })));
      if (problem) return void (notice(state, problem, "warn"), changed());
      return state.attached.map((p) => ({ mime: p.mime, data: p.data }));
    },
    clear() {
      for (const p of state.attached.splice(0)) URL.revokeObjectURL(p.url);
      changed();
    },
  };
}

/** The thumbnails waiting above the composer, each with a button that takes it off. */
export const attachedEls = (state: WebState) =>
  state.attached.map((p, i) =>
    h(
      "div",
      { class: "attached" },
      h("img", { src: p.url, alt: `picture ${i + 1}` }),
      h("span", { class: "attached-size", text: `${p.width && p.height ? `${p.width}x${p.height}  ` : ""}${byteSize(p.bytes)}` }),
      h("button", { class: "quiet", "data-unattach": String(i), "aria-label": `remove picture ${i + 1}`, text: "remove" }),
    ),
  );
