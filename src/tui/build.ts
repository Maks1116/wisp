import { buildId } from "../build.ts";

/** This UI's build id, to compare with `welcome.core`. */
export function ownBuild(): string {
  return buildId();
}
