import { expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { workerTools } from "../src/core/claude-worker.ts";
import { workImage } from "../src/core/workers.ts";
import { MAX_IMAGE_BYTES } from "../src/protocol.ts";
import { fromHex } from "../src/wire/bytes.ts";
import { realRoot } from "../src/worker/paths.ts";
import { runTool } from "../src/worker/tools.ts";
import { ask, Rig, until } from "./support/computers.ts";
import { tempDir } from "./support/harness.ts";
import { device } from "./support/remote.ts";

/** A 1x1 PNG. */
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

test("read on a worker gives a picture as a picture, and refuses one too large, a PDF and other binary files", async () => {
  using dir = tempDir();
  const root = realRoot(dir.path);
  writeFileSync(join(root, "dot.png"), PNG);
  const shot = await runTool(root, root, "read", { file_path: "dot.png" });
  expect(shot).toEqual({
    ok: true,
    text: "dot.png: a PNG picture, 1x1, 1 KB",
    image: { mime: "image/png", data: PNG.toString("base64") },
  });
  // The type is the file's own, whatever its name says.
  writeFileSync(join(root, "named.txt"), PNG);
  expect((await runTool(root, root, "read", { file_path: "named.txt" })).image?.mime).toBe("image/png");

  const big = Buffer.alloc(MAX_IMAGE_BYTES + 1);
  PNG.copy(big);
  writeFileSync(join(root, "big.png"), big);
  expect(await runTool(root, root, "read", { file_path: "big.png" })).toEqual({
    ok: false,
    text: "big.png is a PNG picture of 2.5 MB, over the 2.5 MB a picture may be. Make a smaller copy with run (for example magick big.png -resize 1568x1568 small.png) and read that.",
  });
  writeFileSync(join(root, "paper.pdf"), "%PDF-1.7\n%\xe2\xe3\n1 0 obj\n");
  expect((await runTool(root, root, "read", { file_path: "paper.pdf" })).text).toBe(
    "paper.pdf is a PDF: read gives text and pictures only. Get its text with run, for example pdftotext paper.pdf -",
  );
  writeFileSync(join(root, "blob.bin"), Buffer.from([1, 2, 0, 3]));
  expect((await runTool(root, root, "read", { file_path: "blob.bin" })).text).toBe(
    "blob.bin is a binary file: read gives text and pictures only",
  );
  // A notebook is JSON text: read gives its lines as for any text file.
  writeFileSync(join(root, "n.ipynb"), '{"cells": []}\n');
  expect((await runTool(root, root, "read", { file_path: "n.ipynb" })).text).toBe('     1\t{"cells": []}');
});

test("the core passes on only a picture of a known type and size, and the read tool hands the model an image block", async () => {
  const data = PNG.toString("base64");
  expect(workImage({ mime: "image/png", data })).toEqual({ mime: "image/png", data });
  expect(workImage({ mime: "image/svg+xml", data })).toBeUndefined();
  expect(workImage({ mime: "image/png", data: "not base64!" })).toBeUndefined();
  expect(workImage({ mime: "image/png", data: "A".repeat(Math.ceil(MAX_IMAGE_BYTES / 3) * 4 + 4) })).toBeUndefined();

  const tools = workerTools({
    name: "box",
    os: "linux",
    scratch: "/tmp/none",
    reach: "own",
    call: async () => ({ ok: true, text: "dot.png: a PNG picture, 1x1, 1 KB", image: { mime: "image/png", data } }),
  });
  const read = tools.find((t) => t.name === "read")!;
  expect(await read.handler({ file_path: "dot.png" }, {})).toEqual({
    content: [
      { type: "image", data, mimeType: "image/png" },
      { type: "text", text: "dot.png: a PNG picture, 1x1, 1 KB" },
    ],
  });
});

test("a picture sent with a prompt reaches the agent of a session on a guest's computer whole, from the guest or the owner", async () => {
  const rig = new Rig();
  try {
    const owner = await rig.start();
    const nook = await rig.computer(owner, "nook", "own");
    const coreKey = fromHex((await ask(owner, { type: "core_info" })).remote.key)!;
    const guest = await device({ url: nook.url, coreKey }, nook.keys);
    rig.ends.push(() => guest.close());
    // A picture near the limit, as a guest's client sends one: bytes, never a path.
    const big = Buffer.alloc(MAX_IMAGE_BYTES - 100);
    PNG.copy(big);
    for (const [who, data] of [
      [guest, big],
      [owner, PNG],
    ] as const) {
      const { session } = await ask(who, { type: "create_session", cwd: nook.root, worker: "nook" });
      await ask(who, {
        type: "prompt",
        session: session.id,
        text: "what is this?",
        images: [{ mime: "image/png", data: data.toString("base64") }],
      });
      const driver = rig.fake.factory.drivers.find((d) => d.ctx.session === session.id)!;
      await until(() => driver.images.length === 1);
      expect(readFileSync(driver.images[0]!.path)).toEqual(data);
      const back = await ask(guest, { type: "read_image", session: session.id, path: driver.images[0]!.path });
      expect(back.data).toBe(data.toString("base64"));
    }
  } finally {
    await rig.stop();
  }
});
