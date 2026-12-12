import { relayMain } from "./main.ts";

// The entry for a compiled relay: one file with Bun inside, built by `bun run relay:build`.
await relayMain(process.argv.slice(2));
