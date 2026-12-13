// Reads only what assets/wisp-icon.svg uses: rect, circle and M L Z paths in translate and scale groups.

type Point = [number, number];
type Shape = { fill: string; rings: Point[][] };
type Matrix = { s: number; tx: number; ty: number };

const num = (tag: string, name: string, or = 0) => Number(new RegExp(`\\s${name}="([-\\d.]+)"`).exec(tag)?.[1] ?? or);
const attr = (tag: string, name: string) => new RegExp(`\\s${name}="([^"]*)"`).exec(tag)?.[1];

function arc(cx: number, cy: number, r: number, from: number, to: number, steps: number): Point[] {
  return Array.from({ length: steps + 1 }, (_, i) => {
    const a = from + ((to - from) * i) / steps;
    return [cx + r * Math.cos(a), cy + r * Math.sin(a)] as Point;
  });
}

function shapeRings(tag: string): Point[][] {
  const name = /^<(\w+)/.exec(tag)![1];
  if (name === "circle") return [arc(num(tag, "cx"), num(tag, "cy"), num(tag, "r"), 0, 2 * Math.PI, 48)];
  if (name === "rect") {
    const [x, y, w, h] = [num(tag, "x"), num(tag, "y"), num(tag, "width"), num(tag, "height")];
    const r = Math.min(num(tag, "rx"), w / 2, h / 2);
    if (!r)
      return [
        [
          [x, y],
          [x + w, y],
          [x + w, y + h],
          [x, y + h],
        ],
      ];
    const q = Math.PI / 2;
    return [
      [
        ...arc(x + w - r, y + r, r, -q, 0, 8),
        ...arc(x + w - r, y + h - r, r, 0, q, 8),
        ...arc(x + r, y + h - r, r, q, 2 * q, 8),
        ...arc(x + r, y + r, r, 2 * q, 3 * q, 8),
      ],
    ];
  }
  if (name === "path") {
    const rings: Point[][] = [];
    for (const [, cmd, args] of (attr(tag, "d") ?? "").matchAll(/([MLZ])([^MLZ]*)/gi)) {
      const n = args!
        .trim()
        .split(/[\s,]+/)
        .filter(Boolean)
        .map(Number);
      if (cmd!.toUpperCase() === "M") rings.push([]);
      for (let i = 0; i + 1 < n.length; i += 2) rings.at(-1)?.push([n[i]!, n[i + 1]!]);
    }
    return rings.filter((r) => r.length > 2);
  }
  return [];
}

export function shapes(svg: string): { box: number; shapes: Shape[] } {
  const box = Number(/viewBox="[-\d.]+ [-\d.]+ ([\d.]+)/.exec(svg)?.[1] ?? 64);
  const out: Shape[] = [];
  const stack: { m: Matrix; fill: string }[] = [
    { m: { s: 1, tx: 0, ty: 0 }, fill: attr(svg.slice(0, svg.indexOf(">") + 1), "fill") ?? "#000000" },
  ];
  for (const [tag] of svg.matchAll(/<\/?\w+[^>]*>/g)) {
    const top = stack.at(-1)!;
    if (tag.startsWith("</g")) stack.pop();
    else if (tag.startsWith("<g")) {
      const t = /translate\(([-\d.]+)[ ,]+([-\d.]+)\)/.exec(tag);
      const s = Number(/scale\(([-\d.]+)\)/.exec(tag)?.[1] ?? 1);
      const [tx, ty] = t ? [Number(t[1]), Number(t[2])] : [0, 0];
      const m = { s: top.m.s * s, tx: top.m.tx + top.m.s * tx, ty: top.m.ty + top.m.s * ty };
      stack.push({ m, fill: attr(tag, "fill") ?? top.fill });
      if (tag.endsWith("/>")) stack.pop();
    } else if (/^<(rect|circle|path)/.test(tag)) {
      const rings = shapeRings(tag).map((ring) =>
        ring.map(([x, y]) => [top.m.tx + top.m.s * x, top.m.ty + top.m.s * y] as Point),
      );
      out.push({ fill: attr(tag, "fill") ?? top.fill, rings });
    }
  }
  return { box, shapes: out };
}

/** How much of each pixel the rings cover, nonzero rule: rows sampled `SAMPLES` times, spans exact across. */
function coverage(rings: Point[][], size: number, scale: number): Float32Array {
  const cover = new Float32Array(size * size);
  for (let row = 0; row < size * SAMPLES; row++) {
    const y = (row + 0.5) / SAMPLES / scale;
    const hits: [number, number][] = [];
    for (const ring of rings)
      for (let i = 0; i < ring.length; i++) {
        const [ax, ay] = ring[i]!;
        const [bx, by] = ring[(i + 1) % ring.length]!;
        if (ay <= y !== by <= y) hits.push([(ax + ((y - ay) * (bx - ax)) / (by - ay)) * scale, ay < by ? 1 : -1]);
      }
    hits.sort((a, b) => a[0] - b[0]);
    const line = Math.floor(row / SAMPLES) * size;
    let wind = 0;
    for (let i = 0; i < hits.length - 1; i++) {
      wind += hits[i]![1];
      if (!wind) continue;
      const from = Math.max(0, hits[i]![0]);
      const to = Math.min(size, hits[i + 1]![0]);
      for (let x = Math.floor(from); x < to; x++)
        cover[line + x]! += (Math.min(to, x + 1) - Math.max(from, x)) / SAMPLES;
    }
  }
  return cover;
}

const SAMPLES = 4;

/** The SVG as `size` by `size` RGBA pixels. `color` stands for currentColor. */
export function rasterize(svg: string, size: number, color = "#000000"): Uint8Array {
  const { box, shapes: all } = shapes(svg);
  const px = new Uint8Array(size * size * 4);
  const rgb = (hex: string) => {
    const h = hex === "currentColor" ? color : hex;
    return [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  };
  for (const shape of all) {
    const [r, g, b] = rgb(shape.fill);
    const cover = coverage(shape.rings, size, size / box);
    for (let p = 0; p < size * size; p++) {
      const a = Math.min(1, cover[p]!);
      if (!a) continue;
      const at = p * 4;
      const under = px[at + 3]! / 255;
      const out = a + under * (1 - a);
      for (const [i, v] of [r, g, b].entries()) px[at + i] = Math.round((v! * a + px[at + i]! * under * (1 - a)) / out);
      px[at + 3] = Math.round(out * 255);
    }
  }
  return px;
}
