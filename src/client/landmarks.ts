import type { Event } from "../protocol.ts";
import type { Transcript } from "./transcript.ts";

/** `turn`: the seq of the turn it happened in. `at`: how many of that turn's items came before it. */
export type Landmark = { turn: number; at: number } & (
  | { kind: "compacted"; auto: boolean; tokensBefore: number; tokensAfter?: number }
  | { kind: "profile"; profile: string; reason: string }
  | { kind: "fresh"; reason: string }
);

/**
 * The rule an event puts in the transcript, once the transcript has applied it: a compaction, a
 * profile the core moved to and why, or context not carried over. `profile` is the profile's id.
 */
export function landmarkOf(transcript: Transcript, e: Event): Landmark | undefined {
  if (e.type !== "compacted" && e.type !== "agent_fresh" && !(e.type === "agent_profile" && e.reason)) return undefined;
  const turn = transcript.turns.findLast((t) => t.agent === e.agent);
  const at = { turn: turn?.seq ?? -1, at: turn?.items.length ?? 0 };
  if (e.type === "compacted") return { ...at, kind: "compacted", auto: e.auto, tokensBefore: e.tokensBefore, ...(e.tokensAfter ? { tokensAfter: e.tokensAfter } : {}) };
  if (e.type === "agent_fresh") return { ...at, kind: "fresh", reason: e.reason };
  return { ...at, kind: "profile", profile: e.profile, reason: e.reason ?? "" };
}
