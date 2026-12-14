// Builds dist/wisp.exe. Bun sets the exe's icon only when it compiles on Windows.
import { mkdirSync, writeFileSync } from "node:fs";
import { buildIdOf } from "../src/build.ts";
import { icoOf } from "../src/tray/ico.ts";

mkdirSync("dist", { recursive: true });
writeFileSync("dist/wisp.ico", icoOf());
const icon = process.platform === "win32" ? ["--windows-icon=dist/wisp.ico", "--windows-title=wisp"] : [];
// `linux` builds dist/wisp instead. dbus-next asks for an optional X11 module that is not installed.
if (process.argv[2] === "linux") {
  const linux = Bun.spawnSync(
    [
      "bun",
      "build",
      "--compile",
      "--target=bun-linux-x64-baseline",
      "--external",
      "x11",
      "--define",
      `WISP_BUILD_ID=${JSON.stringify(buildIdOf("."))}`,
      "src/main.ts",
      "--outfile",
      "dist/wisp",
    ],
    { stdio: ["ignore", "inherit", "inherit"] },
  );
  process.exit(linux.exitCode ?? 1);
}
const built = Bun.spawnSync(
  [
    "bun",
    "build",
    "--compile",
    "--target=bun-windows-x64",
    "--define",
    `WISP_BUILD_ID=${JSON.stringify(buildIdOf("."))}`,
    ...icon,
    "src/main.ts",
    "--outfile",
    "dist/wisp.exe",
  ],
  { stdio: ["ignore", "inherit", "inherit"] },
);
if (process.platform !== "win32") {
  console.log("dist/wisp.exe has no icon of its own: --windows-icon needs a build on Windows");
}
process.exit(built.exitCode ?? 1);
