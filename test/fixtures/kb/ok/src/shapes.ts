export function plain(a: number): number {
  return a + 1;
}

function tricky(): string {
  const s = "} } {";
  const t = `}${s}{`;
  // } stray brace in a comment
  return s + t;
}

export default function named() {
  return 1;
}

export class Box {
  size = 1;
  #secret = 2;
  open(): number {
    return this.size;
  }
  get half() {
    return this.size / 2;
  }
}

export const arrow = (n: number) => {
  return n * 2;
};

let counter = 0;

const table = {
  alpha: 1,
  beta() {
    return 2;
  },
} as const;

export type Point = {
  x: number;
  y(): number;
};

interface Shape {
  area: number;
  scale(by: number): void;
}

enum Color {
  Red,
  Green,
}

const a = 1, b = 2;

const wide = "é😀";
function afterWide() {}
