import { decryptPush } from "../../src/core/webpush.ts";
import type { PushPayload } from "../../src/protocol.ts";
import { fromBase64Url, toBase64Url } from "../../src/wire/bytes.ts";

/** What a browser holds for one subscription: its keys, private half included, and what it sends the core. */
export async function browserSubscription(endpoint: string) {
  const pair = (await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, [
    "deriveBits",
  ])) as CryptoKeyPair;
  const p256dh = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey));
  const d = fromBase64Url((await crypto.subtle.exportKey("jwk", pair.privateKey)).d!)!;
  const auth = crypto.getRandomValues(new Uint8Array(16));
  return {
    json: { endpoint, keys: { p256dh: toBase64Url(p256dh), auth: toBase64Url(auth) } },
    open: async (body: Uint8Array) =>
      JSON.parse(new TextDecoder().decode(await decryptPush(body, d, { p256dh, auth }))) as PushPayload,
  };
}

export type Received = { path: string; headers: Record<string, string>; body: Uint8Array; at: number };

/** A push service on loopback: keeps every push it is sent and answers `status` (201 unless changed). */
export function fakePushService() {
  let host = "";
  const received: Received[] = [];
  const state = { status: 201 };
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(request) {
      received.push({
        path: new URL(request.url).pathname,
        headers: Object.fromEntries(request.headers),
        body: new Uint8Array(await request.arrayBuffer()),
        at: Date.now(),
      });
      // 0: never answers, for the core's deadline. 302: a redirect the core must not follow.
      if (state.status === 0) await new Promise(() => {});
      if (state.status === 302)
        return new Response(null, { status: 302, headers: { Location: `http://${host}/elsewhere` } });
      return new Response(state.status >= 400 ? '{"reason":"gone"}' : null, { status: state.status });
    },
  });
  host = `127.0.0.1:${server.port}`;
  return {
    received,
    state,
    host,
    endpoint: (secret: string) => `http://${host}/push/${secret}`,
    stop: () => server.stop(true),
  };
}

/** The claims of a VAPID `Authorization` header. */
export function vapidClaims(header: string): { aud: string; exp: number; sub: string; k: string } {
  const [, token, k] = /^vapid t=([^,]+), k=(.+)$/.exec(header)!;
  return { ...JSON.parse(new TextDecoder().decode(fromBase64Url(token!.split(".")[1]!)!)), k };
}

/** A core with a listener, a push contact and a fake push service it may post to. */
export async function pushCore(
  remote: Record<string, unknown> = {},
  extra: Record<string, unknown> = {},
  layer: Record<string, unknown> = {},
) {
  const { join } = await import("node:path");
  const { remoteLayer } = await import("../../src/core/remote.ts");
  const { startFake, tempDir } = await import("./harness.ts");
  const { device } = await import("./remote.ts");
  const dir = tempDir();
  const service = fakePushService();
  const fake = await startFake(join(dir.path, "core"), {
    remote: { listen: "127.0.0.1:0", pushContact: "https://wisp.example.org", ...remote },
    remoteLayer: remoteLayer({ pushTiming: { coalesceMs: 150 }, pushTestHosts: [service.host], ...layer }),
    ...extra,
  });
  const owner = await fake.client();
  const ask = (c: { request(body: never): Promise<unknown> }, body: unknown) =>
    c.request(body as never) as Promise<any>;
  const url = `ws://${(await ask(owner, { type: "core_info" })).remote.address}/`;
  const devices: { close(): void }[] = [];
  return {
    dir,
    fake,
    owner,
    service,
    ask,
    async phone(name = "phone") {
      const d = await device({ ticket: (await ask(owner, { type: "create_ticket" })).ticket, name, url });
      devices.push(d);
      await d.next((m) => m.type === "welcome");
      return d;
    },
    async subscribed(d: { request(body: never): Promise<unknown> }, secret: string) {
      const sub = await browserSubscription(service.endpoint(secret));
      await ask(d, { type: "push_subscribe", subscription: sub.json });
      return sub;
    },
    async stop() {
      for (const d of devices) d.close();
      await fake.core.stop();
      service.stop();
      dir[Symbol.dispose]();
    },
  };
}
