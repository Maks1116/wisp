export type Child = Node | string | false | undefined | null | Child[];
type Props = { class?: string; text?: string; on?: Record<string, (e: Event) => void>; [attr: string]: unknown };

/** An element with its attributes, listeners and children. Text is always text, never HTML. */
export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Props = {},
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === false) continue;
    if (key === "class") el.className = value as string;
    else if (key === "text") el.textContent = value as string;
    else if (key === "on")
      for (const [type, fn] of Object.entries(value as Record<string, (e: Event) => void>))
        el.addEventListener(type, fn);
    else if (key === "value") (el as HTMLInputElement).value = value as string;
    else el.setAttribute(key, value === true ? "" : String(value));
  }
  append(el, children);
  return el;
}

function append(el: Element, children: Child[]) {
  for (const c of children) {
    if (c === false || c === undefined || c === null) continue;
    if (Array.isArray(c)) append(el, c);
    else el.append(c);
  }
}

/** Replaces a region's content only when what it shows changed, so inputs keep focus and scroll stays. */
export function region(el: Element, key: string, build: () => Child[]) {
  if ((el as Element & { __key?: string }).__key === key) return false;
  (el as Element & { __key?: string }).__key = key;
  el.replaceChildren();
  append(el, build());
  return true;
}
