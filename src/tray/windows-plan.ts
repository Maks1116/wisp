// What the Windows tray hands to user32 and shell32, built without them so it is tested anywhere.
import type { Row } from "./model.ts";

export const WM_TRAY = 0x8001;
export const WM_LBUTTONUP = 0x0202;
export const WM_RBUTTONUP = 0x0205;
export const NIF_MESSAGE = 0x1;
export const NIF_ICON = 0x2;
export const NIF_TIP = 0x4;
export const MF_GRAYED = 0x1;
export const MF_CHECKED = 0x8;
export const MF_POPUP = 0x10;
export const MF_SEPARATOR = 0x800;

/** One `AppendMenuW` call: into menu `menu` (0 the top one), a command `id` or the submenu `opens`. */
export type MenuCall = { menu: number; flags: number; id: number; opens?: number; text: string };

/**
 * The rows as `AppendMenuW` calls, submenus numbered from 1 in the order they are made. Command
 * ids start at 1, since `TrackPopupMenu` returns 0 for none. `ids` maps a command back to its row.
 */
export function menuPlan(rows: Row[]): { calls: MenuCall[]; menus: number; ids: Map<number, string> } {
  const calls: MenuCall[] = [];
  const ids = new Map<number, string>();
  let menus = 0;
  const add = (list: Row[], menu: number) => {
    for (const r of list) {
      if (r.separator) {
        calls.push({ menu, flags: MF_SEPARATOR, id: 0, text: "" });
        continue;
      }
      const flags = (r.enabled === false ? MF_GRAYED : 0) | (r.toggle ? MF_CHECKED : 0);
      if (r.children) {
        const opens = ++menus;
        add(r.children, opens);
        calls.push({ menu, flags: flags | MF_POPUP, id: 0, opens, text: r.label });
        continue;
      }
      const id = ids.size + 1;
      ids.set(id, r.id);
      calls.push({ menu, flags, id, text: r.label.replace(/&/g, "&&") });
    }
  };
  add(rows, 0);
  return { calls, menus, ids };
}

/** UTF-16 with a closing zero, as the W functions take. */
export const wide = (text: string) => Buffer.from(`${text}\0`, "utf16le");

/** NOTIFYICONDATAW for 64-bit Windows: 976 bytes, the tip cut to its 127 characters. */
export function notifyData(hwnd: bigint, flags: number, icon: bigint, tip: string): Buffer {
  const b = Buffer.alloc(976);
  b.writeUInt32LE(976, 0);
  b.writeBigUInt64LE(hwnd, 8);
  b.writeUInt32LE(1, 16);
  b.writeUInt32LE(flags, 20);
  b.writeUInt32LE(WM_TRAY, 24);
  b.writeBigUInt64LE(icon, 32);
  b.write(tip.slice(0, 127), 40, "utf16le");
  return b;
}

/** WNDCLASSEXW for 64-bit Windows: 80 bytes, the window procedure, instance and class name set. */
export function windowClass(proc: bigint, instance: bigint, name: bigint): Buffer {
  const b = Buffer.alloc(80);
  b.writeUInt32LE(80, 0);
  b.writeBigUInt64LE(proc, 8);
  b.writeBigUInt64LE(instance, 24);
  b.writeBigUInt64LE(name, 64);
  return b;
}
