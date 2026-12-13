import { expect, test } from "bun:test";
import { mkdtempSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { decryptPush, encryptPush, vapidAuthorization, vapidKey } from "../src/core/webpush.ts";
import { fromBase64Url, toBase64Url } from "../src/wire/bytes.ts";

const b = (s: string) => new Uint8Array(fromBase64Url(s.replace(/\s+/g, ""))!);

// RFC 8291, section 5 and appendix A.
const RFC = {
  plaintext: "When I grow up, I want to be a watermelon",
  senderPublic: b("BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8"),
  senderPrivate: b("yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw"),
  browserPublic: b("BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4"),
  browserPrivate: b("q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94"),
  auth: b("BTBZMqHH6r4Tts7J_aSIgg"),
  salt: b("DGv6ra1nlYgDCS1FRnbzlw"),
  body: `DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27ml
         mlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPT
         pK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN`.replace(/\s+/g, ""),
};

test("encryption gives the RFC 8291 example byte for byte, and the browser's side reads it back", async () => {
  const to = { p256dh: RFC.browserPublic, auth: RFC.auth };
  const body = await encryptPush(new TextEncoder().encode(RFC.plaintext), to, {
    fixed: { salt: RFC.salt, senderPrivate: RFC.senderPrivate, senderPublic: RFC.senderPublic },
  });
  expect(toBase64Url(body)).toBe(RFC.body);
  expect(new TextDecoder().decode(await decryptPush(body, RFC.browserPrivate, to))).toBe(RFC.plaintext);
  // A fresh sender key and salt each time: two pushes of the same text differ, and both read back.
  const again = await encryptPush(new TextEncoder().encode(RFC.plaintext), to);
  expect(toBase64Url(again)).not.toBe(RFC.body);
  expect(new TextDecoder().decode(await decryptPush(again, RFC.browserPrivate, to))).toBe(RFC.plaintext);
});

test("the VAPID key is made once with mode 0600, and its token verifies with the public key", async () => {
  const dir = mkdtempSync(join(tmpdir(), "wisp-vapid-"));
  const key = await vapidKey(dir);
  expect(key.publicKey.length).toBe(65);
  expect(statSync(join(dir, "push-key.json")).mode & 0o777).toBe(0o600);
  expect((await vapidKey(dir)).publicKey).toEqual(key.publicKey);
  const now = Date.UTC(2026, 11, 12, 12);
  const header = await vapidAuthorization(
    "https://fcm.googleapis.com/fcm/send/secret-path",
    "https://relay.example.org",
    key,
    now,
  );
  const [, token, k] = /^vapid t=([^,]+), k=(.+)$/.exec(header)!;
  expect(k).toBe(toBase64Url(key.publicKey));
  const [h, c, s] = token!.split(".");
  expect(JSON.parse(new TextDecoder().decode(b(h!)))).toEqual({ typ: "JWT", alg: "ES256" });
  const claims = JSON.parse(new TextDecoder().decode(b(c!)));
  expect(claims).toEqual({
    aud: "https://fcm.googleapis.com",
    exp: now / 1000 + 12 * 3600,
    sub: "https://relay.example.org",
  });
  const verifier = await crypto.subtle.importKey("raw", b(k!), { name: "ECDSA", namedCurve: "P-256" }, false, [
    "verify",
  ]);
  expect(
    await crypto.subtle.verify(
      { name: "ECDSA", hash: "SHA-256" },
      verifier,
      b(s!),
      new TextEncoder().encode(`${h}.${c}`),
    ),
  ).toBe(true);
  expect(
    await crypto.subtle.verify(
      { name: "ECDSA", hash: "SHA-256" },
      verifier,
      b(s!),
      new TextEncoder().encode(`${h}.${c}x`),
    ),
  ).toBe(false);
});
