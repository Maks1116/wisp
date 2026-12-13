// Browser-safe: what a device of `own` reach is told, the same in both clients.

/** A `forbidden` reply to a guest, in words. */
export const OWN_FORBIDDEN = "a guest uses only its own computer's sessions";

/** What a guest's page says, since a page cannot share a folder itself. */
export const LEND_ELSEWHERE = "Open wisp in a folder on this computer to start a session.";

/** The reply's message as a person reads it: for an `own` device, a refusal is one plain sentence. */
export const replyText = (own: boolean, error: unknown): string => (own && (error as { code?: string }).code === "forbidden" ? OWN_FORBIDDEN : (error as Error).message);
