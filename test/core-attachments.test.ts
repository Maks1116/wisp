import { afterEach, expect, test } from "bun:test";
import { mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { readStoredImage, savePromptImages, sniff } from "../src/core/attachments.ts";
import { MAX_IMAGE_BYTES } from "../src/protocol.ts";
import { tinyPng } from "./support/fake.ts";
import { type FakeCore, isEvent, startFake, tempDir } from "./support/harness.ts";

let dir: ReturnType<typeof tempDir>;
let fake: FakeCore | undefined;

afterEach(async () => {
  await fake?.core.stop();
  fake = undefined;
  dir[Symbol.dispose]();
});

test("a prompt carries pictures as bytes: stored beside the log, named in the prompt, sent to the agent, read back", async () => {
  dir = tempDir();
  fake = await startFake(join(dir.path, "core"));
  const c = await fake.client();
  expect(c.welcome.local).toBe(true);
  const { session } = await c.request({ type: "create_session", cwd: dir.path });
  await c.request({ type: "attach", session: session.id, from: 0 });
  const png = tinyPng();
  await c.request({
    type: "prompt",
    session: session.id,
    text: "hello",
    images: [{ mime: "image/png", data: png.toString("base64") }],
  });
  const prompt = (await c.waitFor(isEvent("prompt"))) as {
    event: { images?: { path: string; mime: string; width?: number }[] };
  };
  const image = prompt.event.images![0]!;
  expect(image).toMatchObject({ mime: "image/png", width: 2, height: 2 });
  expect(image.path.startsWith(join(fake.data, "blobs", session.id))).toBe(true);
  expect(readFileSync(image.path).equals(png)).toBe(true);
  expect(fake.factory.drivers[0]!.images).toEqual([image]);
  // The client library does not type this reply. The UI side does.
  expect((await c.request({ type: "read_image", session: session.id, path: image.path })) as unknown).toEqual({
    type: "image",
    mime: "image/png",
    data: png.toString("base64"),
  });
  await expect(c.request({ type: "read_image", session: session.id, path: "/etc/passwd" })).rejects.toMatchObject({
    code: "bad_request",
  });
  await expect(
    c.request({
      type: "prompt",
      session: session.id,
      text: "x",
      images: [{ mime: "image/jpeg", data: png.toString("base64") }],
    }),
  ).rejects.toMatchObject({
    code: "bad_request",
  });
});

test("a local client may name a picture by path, a remote one may not", () => {
  dir = tempDir();
  const file = join(dir.path, "a.png");
  writeFileSync(file, tinyPng());
  const blobs = join(dir.path, "blobs");
  expect(savePromptImages([{ path: file }], blobs, true)![0]).toMatchObject({ mime: "image/png" });
  expect(() => savePromptImages([{ path: file }], blobs, false)).toThrow(
    expect.objectContaining({ code: "local_only" }),
  );
});

test("pictures over the limit, too many, or not pictures at all are refused with a reason", () => {
  dir = tempDir();
  const blobs = join(dir.path, "blobs");
  const big = Buffer.concat([tinyPng(), Buffer.alloc(MAX_IMAGE_BYTES)]);
  expect(() => savePromptImages([{ mime: "image/png", data: big.toString("base64") }], blobs, false)).toThrow(
    expect.objectContaining({ code: "too_large" }),
  );
  const one = { mime: "image/png", data: tinyPng().toString("base64") };
  expect(() => savePromptImages(Array(9).fill(one), blobs, false)).toThrow(
    expect.objectContaining({ code: "too_large" }),
  );
  expect(() => savePromptImages([{ mime: "image/png", data: "not base64!" }], blobs, false)).toThrow(
    expect.objectContaining({ code: "bad_request" }),
  );
  expect(() => savePromptImages([{ mime: "text/plain", data: "" }], blobs, false)).toThrow(
    expect.objectContaining({ code: "bad_request" }),
  );
  expect(sniff(Buffer.from("GIF89a"))).toBe("image/gif");
});

test("read_image stays inside the session's own pictures, links included", () => {
  dir = tempDir();
  const blobs = join(dir.path, "blobs", "s1");
  mkdirSync(blobs, { recursive: true });
  writeFileSync(join(dir.path, "outside.png"), tinyPng());
  symlinkSync(join(dir.path, "outside.png"), join(blobs, "link.png"));
  expect(() => readStoredImage(blobs, join(blobs, "link.png"))).toThrow(
    expect.objectContaining({ code: "bad_request" }),
  );
  expect(() => readStoredImage(blobs, join(blobs, "..", "..", "outside.png"))).toThrow(
    expect.objectContaining({ code: "bad_request" }),
  );
});
