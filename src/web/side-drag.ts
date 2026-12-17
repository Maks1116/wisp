// The sidebar's right edge drags to resize it on a desktop, as in the terminal. A phone keeps its drawer.
import { phone } from "./phone.ts";

const KEY = "wisp.sideWidth";
/** The pointer counts as on the edge this many pixels either side of it. */
const GRAB = 4;
const MIN = 160;

/** Kept in the page's own storage, so another browser keeps its own width. */
function kept(): number | undefined {
  const n = Number(localStorage.getItem(KEY));
  return n > 0 ? n : undefined;
}

function apply(px: number | undefined) {
  const root = document.documentElement.style;
  if (px === undefined) root.removeProperty("--side-width");
  else root.setProperty("--side-width", `${Math.round(px)}px`);
}

export function startSideDrag(side: HTMLElement) {
  apply(kept());
  const onEdge = (e: PointerEvent) => !phone() && Math.abs(e.clientX - side.getBoundingClientRect().right) <= GRAB;
  const widest = () => Math.max(MIN, window.innerWidth - 320);
  side.addEventListener("pointermove", (e) => {
    side.classList.toggle("edge", onEdge(e) || side.hasPointerCapture(e.pointerId));
  });
  side.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 || !onEdge(e)) return;
    e.preventDefault();
    side.setPointerCapture(e.pointerId);
    side.classList.add("dragging");
    const left = side.getBoundingClientRect().left;
    const move = (m: PointerEvent) => apply(Math.max(MIN, Math.min(widest(), m.clientX - left)));
    const up = () => {
      side.removeEventListener("pointermove", move);
      side.classList.remove("dragging");
      localStorage.setItem(KEY, String(side.getBoundingClientRect().width));
    };
    side.addEventListener("pointermove", move);
    side.addEventListener("pointerup", up, { once: true });
    side.addEventListener("pointercancel", up, { once: true });
  });
  side.addEventListener("dblclick", (e) => {
    if (!onEdge(e as PointerEvent)) return;
    localStorage.removeItem(KEY);
    apply(undefined);
  });
}
