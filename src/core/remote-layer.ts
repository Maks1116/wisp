import type { CoreInfo, CoreMessage, Event, Hello, Request } from "../protocol.ts";
import type { PushSession } from "./push.ts";
import type { CoreConfig } from "./config.ts";
import type { HandlerContext } from "./handler.ts";
import type { Peer, StreamPeer } from "./peer.ts";

/** What the remote layer gets from the core: the same line handling the Unix socket uses. */
export type CoreInside = {
  data: string;
  note(line: string): void;
  user: string;
  /** Feeds one line from a peer, as the Unix socket does. */
  line(peer: StreamPeer, line: string): void;
  /** A peer went away. */
  gone(peer: StreamPeer, why?: string): void;
  /** Welcomes a greeted peer the layer held, once its device is approved. */
  welcome(peer: Peer): void;
  /** Sends a message to every local peer only. */
  local(message: CoreMessage): void;
  remote(): CoreConfig["remote"];
  /** What `info()` answers changed by itself, as the relay link coming up or going down. */
  changed(): void;
};

/** The remote side as the core sees it. */
export type RemoteLayer = {
  /** Requests about devices, answered for local peers. */
  devices(peer: Peer, r: Request): ReturnType<NonNullable<HandlerContext["devices"]>>;
  /** For `core_info`. */
  info(): NonNullable<CoreInfo["remote"]>;
  /** The `[remote]` table changed. */
  reconfigure(): void;
  /** A greeted channel peer is the layer's to welcome, hold or turn away: true when it took it. */
  holds(peer: Peer, hello: Hello): boolean;
  /** A line from a greeted peer not yet welcomed: true when the layer took it, as code pairing's reveal. */
  early(peer: Peer, message: any): boolean;
  /** Whether `peer` may manage devices: the core's machine or an approver device. */
  manages(peer: Peer): boolean;
  /** Whether `peer` is a device the core's machine let take work. */
  mayWork(peer: Peer): boolean;
  /** What `peer` may touch (reach.ts). `all` for a local peer. */
  reachOf(peer: Peer): "all" | "own";
  /** True the first time this device offers a worker since it was paired, false after. */
  firstOffer(peer: Peer): boolean;
  /** An event recorded in a session, for push notifications. */
  sessionEvent(session: PushSession, event: Event): void;
  /** An account of a session's agent reached its limit during a turn. */
  limit(session: PushSession): void;
  /** Logs the refusal of a stranger, within the per-address limit. */
  refused(peer: Peer, line: string): void;
  stop(): Promise<void>;
};
