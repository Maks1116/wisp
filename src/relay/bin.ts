import { relayMain } from "./main.ts";

// The entry for a compiled relay, built by `bun run relay:build`.
await relayMain(process.argv.slice(2));
