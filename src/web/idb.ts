import type { Store } from "./store.ts";

const ask = <T>(request: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

/** One object store in the origin's IndexedDB. Clearing the site's data clears it. */
export async function indexedStore(name = "wisp"): Promise<Store> {
  const open = indexedDB.open(name, 1);
  open.onupgradeneeded = () => open.result.createObjectStore("kv");
  const db = await ask(open);
  const kv = (mode: IDBTransactionMode) => db.transaction("kv", mode).objectStore("kv");
  return {
    get: <T>(key: string) => ask(kv("readonly").get(key)) as Promise<T | undefined>,
    set: async (key, value) => void (await ask(kv("readwrite").put(value, key))),
    delete: async (key) => void (await ask(kv("readwrite").delete(key))),
  };
}
