import type { KnownCore } from "../client/cores.ts";
import { indexedStore } from "./idb.ts";
import { serveWorker, type WorkerSelf } from "./worker.ts";

serveWorker(self as unknown as WorkerSelf, async (short) => {
  const cores = await (await indexedStore()).get<KnownCore[]>("cores");
  return cores?.find((c) => c.key.startsWith(short))?.name;
});
