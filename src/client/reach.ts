// Browser-safe: what a device of `own` reach is told, the same in both clients.

/** A `forbidden` reply to a device that lends a folder, in words. */
export const OWN_FORBIDDEN = "this device lends a folder, so it may only use the sessions that work in that folder";

/** Why a device of `own` reach can do nothing yet, on a page that cannot lend a folder itself. */
export const LEND_ELSEWHERE = "This device may use only the sessions that work in a folder it lends. A folder is lent by running wisp join in it, on that computer.";

/** The reply's message as a person reads it: for an `own` device, a refusal is one plain sentence. */
export const replyText = (own: boolean, error: unknown): string => (own && (error as { code?: string }).code === "forbidden" ? OWN_FORBIDDEN : (error as Error).message);
