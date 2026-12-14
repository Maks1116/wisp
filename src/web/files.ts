// Files between computers as this page sees them: an offer to accept, progress in the bar, and a
// list of what went where (kb/file-transfers.md, kb/file-consent.md).
import type { CoreMessage, FileProgress } from "../protocol.ts";
import type { FileOfferShown, WebState } from "./state.ts";

const KEPT = 30;

/** `4.2 MB`, as src/files/names.ts says it. That module reads the disk, so a page cannot load it. */
export function sizeText(bytes: number): string {
  if (bytes < 1000) return `${bytes} B`;
  const units = ["kB", "MB", "GB", "TB"];
  let value = bytes / 1000;
  let unit = 0;
  while (value >= 1000 && unit < units.length - 1) {
    value /= 1000;
    unit++;
  }
  return `${value < 10 ? value.toFixed(1) : Math.round(value)} ${units[unit]}`;
}

/** The latest word on each transfer, newest first. */
export function progressArrived(state: WebState, p: FileProgress) {
  const rest = state.transfers.filter((t) => t.transfer !== p.transfer);
  state.transfers = [{ ...p }, ...rest].slice(0, KEPT);
}

export function offerArrived(state: WebState, core: string, m: Extract<CoreMessage, { type: "file_offer" }>) {
  const { type: _, ...offer } = m;
  state.fileOffers = [...state.fileOffers.filter((o) => o.transfer !== m.transfer), { ...offer, core }];
}

export function offerGone(state: WebState, transfer: string) {
  state.fileOffers = state.fileOffers.filter((o) => o.transfer !== transfer);
}

/** Offers still in time. One past it is refused by the core on its own. */
export const openOffers = (state: WebState): FileOfferShown[] =>
  state.fileOffers.filter((o) => o.expiresAt > state.now);

export const percent = (p: FileProgress) => (p.bytes ? Math.floor((p.sent / p.bytes) * 100) : 0);

/** The transfers under way, for the bar: `build.zip 42%`. */
export function sendingNow(state: WebState): FileProgress[] {
  return state.transfers.filter((t) => t.state === "sending" || t.state === "waiting");
}

export function progressText(p: FileProgress): string {
  return p.state === "waiting" ? `${p.name} waiting` : `${p.name} ${percent(p)}%`;
}

/** What an offer says: who sends what, and how much. */
export function offerText(o: FileOfferShown): string {
  const what = o.files > 1 ? `${o.files} files, ${sizeText(o.bytes)}` : sizeText(o.bytes);
  return `${o.from} sends ${o.name}   ${what}`;
}
