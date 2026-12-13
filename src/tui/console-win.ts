// A Windows console reads and writes escape sequences only when asked to. Windows Terminal always
// does, the older console host only with these modes set. Elsewhere nothing here runs.

const STD_INPUT = -10;
const STD_OUTPUT = -11;
const VT_PROCESSING = 0x4;
const VT_INPUT = 0x200;

async function setMode(which: number, flag: number): Promise<boolean> {
  try {
    const { dlopen, FFIType, ptr } = await import("bun:ffi");
    const k = dlopen("kernel32.dll", {
      GetStdHandle: { args: [FFIType.i32], returns: FFIType.ptr },
      GetConsoleMode: { args: [FFIType.ptr, FFIType.ptr], returns: FFIType.bool },
      SetConsoleMode: { args: [FFIType.ptr, FFIType.u32], returns: FFIType.bool },
    });
    const handle = k.symbols.GetStdHandle(which);
    const mode = new Uint32Array(1);
    const ok =
      !!handle && k.symbols.GetConsoleMode(handle, ptr(mode)) && k.symbols.SetConsoleMode(handle, mode[0]! | flag);
    k.close();
    return ok;
  } catch {
    return false;
  }
}

/** Whether the console draws escape sequences, turning that on when it can. Always true off Windows. */
export const vtOutput = (platform = process.platform) =>
  platform === "win32" ? setMode(STD_OUTPUT, VT_PROCESSING) : Promise.resolve(true);

/** Keys as escape sequences, after raw mode is set. Nothing off Windows. */
export const vtInput = (platform = process.platform) =>
  platform === "win32" ? setMode(STD_INPUT, VT_INPUT) : Promise.resolve(true);
