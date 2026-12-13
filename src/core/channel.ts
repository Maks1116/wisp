import type { CoreMessage } from "../protocol.ts";
import { type CipherState, Handshake, type KeyPair, MAX_PAYLOAD, NoiseError } from "../wire/noise.ts";
import { hideEmails, printable } from "../wire/text.ts";
import type { ChannelPeer, Pairing } from "./pairing.ts";
import { type StreamPeer, streamPeer } from "./peer.ts";
import type { CoreInside } from "./remote-layer.ts";

/**
 * One WebSocket as the channel sees it, whoever opened it: a device dialling the listener, or the
 * core's own data connection to a relay. `send` is false when the frame was dropped.
 */
export type FrameSocket = {
  send(frame: Uint8Array): boolean;
  buffered(): number;
  close(code: number, reason: string): void;
  terminate(): void;
};

export type Channel = { frame(data: Uint8Array | string): void; closed(): void; drain(): void };

/** `silenceMs`: a channel that sent nothing for this long is cut. Clients ping every 30 s. */
export type ChannelLimits = { handshakeMs: number; handshakes: number; stallMs: number; silenceMs: number };

/** Bytes a socket may hold before the peer's own queue takes over. */
export const WINDOW = 256 * 1024;
const EMPTY = new Uint8Array(0);

/**
 * The responder side of the device channel: Noise XX, then the JSON lines of a remote peer. A
 * direct connection and a relayed one run the same code, under the same caps.
 */
export function channels(around: {
  core: CoreInside;
  key: () => KeyPair;
  pairing: () => Pairing;
  live: Set<ChannelPeer & StreamPeer>;
  refused(address: string, line: string): void;
  limits: ChannelLimits;
}) {
  let unfinished = 0;
  const { core, live, limits } = around;

  /** A channel on `sock`, or undefined when too many handshakes are under way (the socket is closed). */
  function open(sock: FrameSocket, address: string): Channel | undefined {
    if (unfinished >= limits.handshakes) {
      around.refused(address, `remote: refused ${printable(address)}: too many handshakes under way`);
      sock.close(1013, "too many handshakes under way");
      return undefined;
    }
    unfinished++;
    let hs: Handshake | undefined = new Handshake("responder", around.key());
    let shaking = true;
    let receive: CipherState | undefined;
    let peer: (ChannelPeer & StreamPeer) | undefined;
    // One deadline from open until the hello is settled: a channel that never says hello is not kept.
    const deadline = setTimeout(() => {
      around.refused(address, `remote: cut ${printable(address)}: too slow to say hello`);
      sock.terminate();
    }, limits.handshakeMs);
    const shaken = () => {
      if (shaking) unfinished--;
      shaking = false;
    };
    // A device that went away without a close, as a phone that lost its network, is noticed here.
    let heard = Date.now();
    const silence = setInterval(
      () => {
        if (Date.now() - heard <= limits.silenceMs) return;
        const seconds = Math.round((Date.now() - heard) / 1000);
        around.refused(address, `remote: cut ${printable(address)}: silent for ${seconds} s`);
        sock.terminate();
      },
      Math.max(20, limits.silenceMs / 5),
    );
    (silence as { unref?(): void }).unref?.();

    function handshake(message: Uint8Array) {
      if (hs!.read(message).length) throw new NoiseError("a handshake payload, which must be empty");
      if (hs!.writes) sock.send(hs!.write());
      if (!hs!.done) return;
      shaken();
      const split = hs!.split();
      receive = split.receive;
      const send = split.send;
      const p = streamPeer(
        {
          write(bytes) {
            // Takes nothing while the socket holds a window's worth, and `drain` resumes.
            // A lost frame would break the nonce sequence, so a dropped send ends the channel.
            if (sock.buffered() > WINDOW) return 0;
            for (let at = 0; at < bytes.length && !p.dead; at += MAX_PAYLOAD) {
              const sent = sock.send(send.encrypt(EMPTY, bytes.subarray(at, at + MAX_PAYLOAD)));
              if (!sent) p.drop("could not be sent a frame");
            }
            return bytes.length;
          },
          end: () => sock.close(1000, ""),
          terminate: () => sock.terminate(),
        },
        { local: false, by: { kind: "user", name: core.user } },
        {
          line: core.line,
          gone(gonePeer, why) {
            live.delete(p);
            around.pairing().gone(gonePeer);
            core.gone(gonePeer, why);
            if (gonePeer.device) around.pairing().push();
          },
        },
        limits.stallMs,
      ) as ChannelPeer & StreamPeer;
      Object.assign(p, { key: hs!.remoteStatic!, hash: hs!.hash, address, settle: () => clearTimeout(deadline) });
      // A backend's error can name the account: a device sees it only when the owner allowed emails.
      const queue = p.send;
      p.send = (message) => queue(core.remote().showEmail === true ? message : withoutEmails(message));
      hs = undefined;
      peer = p;
      live.add(p);
    }

    return {
      frame(data) {
        heard = Date.now();
        if (typeof data === "string") return sock.close(1003, "binary frames only");
        try {
          if (hs) return handshake(data);
          peer!.receive(receive!.decrypt(EMPTY, data));
        } catch (error) {
          const why = error instanceof NoiseError ? error.message : "a bad message";
          around.refused(address, `remote: closed ${printable(address)}: ${why}`);
          sock.terminate();
        }
      },
      closed() {
        shaken();
        clearTimeout(deadline);
        clearInterval(silence);
        if (peer && !peer.dead) peer.drop("closed the channel");
      },
      drain: () => peer?.drain(),
    };
  }

  return { open };
}

/** Hides addresses in the free text a backend or an introducer wrote. */
export function withoutEmails(message: CoreMessage): CoreMessage {
  if (message.type === "introduced") {
    return {
      ...message,
      by: hideEmails(message.by),
      cores: message.cores.map((c) => ({ ...c, name: hideEmails(c.name) })),
    };
  }
  if (message.type !== "event") return message;
  const e = message.event;
  if ((e.type === "turn_ended" || e.type === "agent_state") && e.message) {
    return { ...message, event: { ...e, message: hideEmails(e.message) } };
  }
  return message;
}
