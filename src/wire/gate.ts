/** The network an address counts under for limits: an IPv6 address by its /64. A `relay:` prefix is kept. */
export function addressKey(address: string): string {
  const prefix = address.startsWith("relay:") ? "relay:" : "";
  const ip = address
    .slice(prefix.length)
    .replace(/^\[|\]$/g, "")
    .replace(/%.*$/, "");
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip);
  if (mapped) return prefix + mapped[1];
  if (!ip.includes(":") || !/^[0-9a-f:.]+$/i.test(ip)) return address;
  const [head = "", tail = ""] = ip.split("::");
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  const groups = ip.includes("::")
    ? [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill("0"), ...right]
    : left;
  return `${prefix}${groups
    .slice(0, 4)
    .map((g) => (parseInt(g, 16) || 0).toString(16))
    .join(":")}::/64`;
}

export type GateLimits = {
  /** New connections a minute from one network. */
  perAddressPerMinute: number;
  /** New connections a minute in all. */
  perMinute: number;
  /** Connections open at once from one network. Unlimited when left out. */
  perAddress?: number;
};

export class Gate {
  private readonly recent: { key: string; at: number }[] = [];
  private readonly byKey = new Map<string, number>();
  private readonly open = new Map<string, number>();
  private head = 0;

  constructor(private readonly limits: GateLimits) {}

  /** Whether a new connection from `address` is let in. When it is, it counts as one this minute. */
  admit(address: string): boolean {
    const now = Date.now();
    while (this.head < this.recent.length && this.recent[this.head]!.at <= now - 60_000) {
      const { key } = this.recent[this.head++]!;
      const n = this.byKey.get(key)! - 1;
      if (n) {
        this.byKey.set(key, n);
      } else {
        this.byKey.delete(key);
      }
    }
    if (this.head > 1024 && this.head * 2 > this.recent.length) {
      this.recent.splice(0, this.head);
      this.head = 0;
    }
    const key = addressKey(address);
    if (this.recent.length - this.head >= this.limits.perMinute) return false;
    if ((this.byKey.get(key) ?? 0) >= this.limits.perAddressPerMinute) return false;
    if (this.limits.perAddress !== undefined && (this.open.get(key) ?? 0) >= this.limits.perAddress) return false;
    this.recent.push({ key, at: now });
    this.byKey.set(key, (this.byKey.get(key) ?? 0) + 1);
    return true;
  }

  /** A connection from `address` is open now, until `closed`. */
  opened(address: string) {
    const key = addressKey(address);
    this.open.set(key, (this.open.get(key) ?? 0) + 1);
  }

  closed(address: string) {
    const key = addressKey(address);
    const n = (this.open.get(key) ?? 1) - 1;
    if (n > 0) {
      this.open.set(key, n);
    } else {
      this.open.delete(key);
    }
  }
}
