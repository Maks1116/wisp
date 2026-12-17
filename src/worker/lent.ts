import { statSync } from "node:fs";
import { homedir } from "node:os";
import { resolve } from "node:path";
import { FOLDERS_MAX } from "../protocol.ts";
import { inside, lendProblem, realRoot } from "./paths.ts";

/**
 * The folders one computer lends: the one it was started in first, then those the person there
 * added with /add-dir or --add-dir (kb/add-dir.md). Nothing from another device changes it.
 */
export class Lent {
  private extra: string[] = [];
  private readonly listeners = new Set<(folders: string[]) => void>();

  /** `root` is real already. */
  constructor(readonly root: string) {}

  /** The session's folder first, then each added one. */
  get all(): readonly string[] {
    return [this.root, ...this.extra];
  }

  get added(): string[] {
    return [...this.extra];
  }

  /** Lends `path` too, from `cwd` when relative. Its real path, or throws with why not. */
  add(path: string, cwd = this.root, home = homedir()): string {
    const wanted = resolve(cwd, path.replace(/^~(?=$|[\\/])/, home));
    let real: string;
    try {
      real = realRoot(wanted);
    } catch {
      throw new Error(`no folder ${wanted}`);
    }
    if (!statSync(real).isDirectory()) throw new Error(`${real} is a file, not a folder`);
    const broad = lendProblem(real, home);
    if (broad) throw new Error(`${real} is not lent: ${broad}`);
    if (this.all.some((f) => inside(f, real))) throw new Error(`${real} is lent already`);
    if (this.extra.length >= FOLDERS_MAX) throw new Error(`at most ${FOLDERS_MAX} folders beside this one`);
    // A folder that holds one added before takes its place.
    this.extra = [...this.extra.filter((f) => !inside(real, f)), real];
    this.changed();
    return real;
  }

  /** Takes back an added folder, named as added or by its real path. False when it was not lent. */
  remove(path: string, cwd = this.root, home = homedir()): boolean {
    const wanted = resolve(cwd, path.replace(/^~(?=$|[\\/])/, home));
    let real = wanted;
    try {
      real = realRoot(wanted);
    } catch {}
    const kept = this.extra.filter((f) => f !== real && f !== wanted);
    if (kept.length === this.extra.length) return false;
    this.extra = kept;
    this.changed();
    return true;
  }

  onChange(listener: (folders: string[]) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private changed() {
    for (const listener of this.listeners) listener(this.added);
  }
}
