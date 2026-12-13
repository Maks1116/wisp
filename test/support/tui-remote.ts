import type { Dial } from "../../src/client/connection.ts";
import type { ConfigEdit, CoreMessage, Event, RequestBody, SessionInfo } from "../../src/protocol.ts";
import { tinyPng } from "./fake.ts";
import { INFO } from "./tui-settings.ts";

export const PHONE = { id: "d1", name: "phone" };
export const SESSION: SessionInfo = {
  id: "s1",
  cwd: "/srv/core-home/started",
  title: "far",
  createdAt: 1,
  updatedAt: 2,
  agents: [],
};

const by = { kind: "user" as const, name: "ada", device: PHONE };
/** A session where a prompt came from the phone and a tool returned a picture. */
export const EVENTS: Event[] = [
  { seq: 1, at: 1, by: { kind: "core" }, type: "agent_added", agent: "a1", backend: "claude" },
  { seq: 2, at: 2, by, type: "prompt", agent: "a1", text: "draw a dot" },
  {
    seq: 3,
    at: 3,
    by: { kind: "agent", agent: "a1" },
    type: "tool_call",
    agent: "a1",
    call: "c1",
    name: "Read",
    title: "Read dot.png",
    input: {},
  },
  {
    seq: 4,
    at: 4,
    by: { kind: "agent", agent: "a1" },
    type: "tool_result",
    agent: "a1",
    call: "c1",
    ok: true,
    text: "",
    images: [{ path: "/srv/core-home/.local/share/wisp/blobs/s1/c1-0.png", mime: "image/png", width: 2, height: 2 }],
  },
] as Event[];

/** A core elsewhere, as a transport, that welcomes the client as the phone. */
export function remoteCore(opts: { local?: boolean } = {}) {
  const requests: RequestBody[] = [];
  let out: (m: CoreMessage) => void = () => {};
  const dial: Dial = async (on) => {
    out = (m) => queueMicrotask(() => on.line(JSON.stringify(m)));
    return {
      send(line) {
        const parsed = JSON.parse(line) as { type: string };
        const r = parsed as RequestBody & { id?: number };
        if (parsed.type === "hello")
          return out({
            type: "welcome",
            protocol: 1,
            core: "x",
            user: "ada",
            modes: {},
            profiles: INFO.profiles,
            home: "/srv/core-home",
            cwd: "/srv/core-home/started",
            local: opts.local ?? false,
            ...(opts.local ? {} : { device: PHONE }),
          });
        requests.push(r);
        const reply = (result: object) => out({ type: "reply", id: r.id!, result } as CoreMessage);
        const refuse = (code: string, message: string) =>
          out({ type: "error", id: r.id, code, message } as CoreMessage);
        switch (r.type) {
          case "list_sessions":
            return reply({ type: "sessions", sessions: [SESSION] });
          case "attach":
            reply({ type: "done" });
            for (const event of EVENTS) out({ type: "event", session: "s1", event });
            return;
          case "read_image":
            return reply({ type: "image", mime: "image/png", data: tinyPng().toString("base64") });
          case "core_info":
            return reply({
              type: "core_info",
              ...INFO,
              remote: { listen: "0.0.0.0:7420", listening: true, key: "k3y", showEmail: false },
            });
          case "set_config":
            if (
              (r as { edits: ConfigEdit[] }).edits.some(
                (e) => "drop" in e || e.table === "remote" || ("key" in e && e.key === "dir"),
              )
            )
              return refuse("local_only", "only a client on the core's machine may do that");
            return reply({ type: "done" });
          default:
            return reply({ type: "done" });
        }
      },
      close() {},
    };
  };
  return { dial, requests, push: (m: CoreMessage) => out(m) };
}
