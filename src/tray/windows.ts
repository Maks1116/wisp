// The tray on Windows: the thin layer over user32 and shell32 through bun:ffi. Everything it shows
// comes from model.ts and windows-plan.ts, which are tested on any platform. Only Windows runs this.
import { dlopen, FFIType, JSCallback, ptr, type Pointer } from "bun:ffi";
import { iconPngBytes } from "./icon.ts";
import { menu, needsYou, tooltip, type TrayState } from "./model.ts";
import type { TrayView } from "./link.ts";
import { menuPlan, NIF_ICON, NIF_MESSAGE, NIF_TIP, notifyData, wide, windowClass, WM_LBUTTONUP, WM_RBUTTONUP, WM_TRAY } from "./windows-plan.ts";

const { ptr: P, u32, i32, u64, i64, bool } = FFIType;

function libraries() {
  const user = dlopen("user32.dll", {
    RegisterClassExW: { args: [P], returns: u32 },
    CreateWindowExW: { args: [u32, P, P, u32, i32, i32, i32, i32, i64, P, P, P], returns: P },
    DestroyWindow: { args: [P], returns: bool },
    DefWindowProcW: { args: [P, u32, u64, i64], returns: i64 },
    PeekMessageW: { args: [P, P, u32, u32, u32], returns: bool },
    TranslateMessage: { args: [P], returns: bool },
    DispatchMessageW: { args: [P], returns: i64 },
    CreatePopupMenu: { args: [], returns: P },
    AppendMenuW: { args: [P, u32, u64, P], returns: bool },
    DestroyMenu: { args: [P], returns: bool },
    TrackPopupMenu: { args: [P, u32, i32, i32, i32, P, P], returns: i32 },
    SetForegroundWindow: { args: [P], returns: bool },
    GetCursorPos: { args: [P], returns: bool },
    CreateIconFromResourceEx: { args: [P, u32, bool, u32, i32, i32, u32], returns: P },
    DestroyIcon: { args: [P], returns: bool },
  });
  const shell = dlopen("shell32.dll", { Shell_NotifyIconW: { args: [u32, P], returns: bool } });
  const kernel = dlopen("kernel32.dll", { GetModuleHandleW: { args: [P], returns: P } });
  return { user: user.symbols, shell: shell.symbols, kernel: kernel.symbols, close: () => [user, shell, kernel].forEach((l) => l.close()) };
}

const TPM_RETURNCMD = 0x100;
const TPM_NONOTIFY = 0x80;
const HWND_MESSAGE = -3n;
const PM_REMOVE = 1;
const big = (p: Pointer | null) => BigInt(p ?? 0);

/**
 * A notification area icon on a message-only window. Its messages are pumped with PeekMessageW on
 * a 50 ms timer, so the event loop never waits on them. A left click opens wisp, a right click shows
 * the menu, which TrackPopupMenu runs until a row is picked or it is dismissed.
 */
export function windowsTray(clicked: (id: string) => void): TrayView {
  const { user, shell, kernel, close } = libraries();
  let rows: TrayState | undefined;
  const proc = new JSCallback(
    (hwnd: Pointer, msg: number, wParam: bigint, lParam: bigint) => {
      if (msg === WM_TRAY && Number(lParam & 0xffffn) === WM_LBUTTONUP) clicked("open");
      else if (msg === WM_TRAY && Number(lParam & 0xffffn) === WM_RBUTTONUP && rows) popup(hwnd, rows);
      return user.DefWindowProcW(hwnd, msg, wParam, lParam);
    },
    { args: [P, u32, u64, i64], returns: i64 },
  );
  const instance = kernel.GetModuleHandleW(null) as Pointer;
  const className = wide("wisp-tray");
  if (!user.RegisterClassExW(ptr(windowClass(big(proc.ptr), big(instance), big(ptr(className)))))) throw new Error("RegisterClassExW failed");
  const hwnd = user.CreateWindowExW(0, ptr(className), ptr(wide("wisp")), 0, 0, 0, 0, 0, HWND_MESSAGE, null, instance, null) as Pointer;
  if (!hwnd) throw new Error("CreateWindowExW failed");
  const icons = new Map<boolean, Pointer>();
  const iconFor = (waiting: boolean) => {
    if (!icons.has(waiting)) {
      const png = iconPngBytes(32, waiting);
      const h = user.CreateIconFromResourceEx(ptr(png), png.length, true, 0x30000, 32, 32, 0) as Pointer;
      if (h) icons.set(waiting, h);
    }
    return big(icons.get(waiting) ?? null);
  };
  const notify = (op: number, state?: TrayState) => shell.Shell_NotifyIconW(op, ptr(notifyData(big(hwnd), NIF_MESSAGE | NIF_ICON | NIF_TIP, iconFor(!!state && needsYou(state)), state ? tooltip(state) : "wisp")));
  notify(0);

  function popup(window: Pointer, state: TrayState) {
    const plan = menuPlan(menu(state));
    const handles = [user.CreatePopupMenu() as Pointer];
    for (let i = 0; i < plan.menus; i++) handles.push(user.CreatePopupMenu() as Pointer);
    for (const c of plan.calls) user.AppendMenuW(handles[c.menu]!, c.flags, c.opens ? big(handles[c.opens]!) : BigInt(c.id), c.text ? ptr(wide(c.text)) : null);
    const at = new Int32Array(2);
    user.GetCursorPos(ptr(at));
    user.SetForegroundWindow(window);
    const picked = user.TrackPopupMenu(handles[0]!, TPM_RETURNCMD | TPM_NONOTIFY, at[0]!, at[1]!, 0, window, null);
    user.DestroyMenu(handles[0]!);
    const id = plan.ids.get(picked);
    if (id) clicked(id);
  }

  const msg = new Uint8Array(48);
  const pump = setInterval(() => {
    while (user.PeekMessageW(ptr(msg), null, 0, 0, PM_REMOVE)) {
      user.TranslateMessage(ptr(msg));
      user.DispatchMessageW(ptr(msg));
    }
  }, 50);

  return {
    update(state) {
      rows = state;
      notify(1, state);
    },
    stop() {
      clearInterval(pump);
      notify(2);
      for (const h of icons.values()) user.DestroyIcon(h);
      user.DestroyWindow(hwnd);
      proc.close();
      close();
    },
  };
}
