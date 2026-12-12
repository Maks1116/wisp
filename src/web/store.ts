/** Where the page keeps what outlives it: this device's key and the cores it paired with. */
export type Store = {
  get<T>(key: string): Promise<T | undefined>;
  set(key: string, value: unknown): Promise<void>;
  delete(key: string): Promise<void>;
};

/** For tests, and for a browser that refuses IndexedDB (private windows in some): forgotten on reload. */
export function memoryStore(): Store {
  const map = new Map<string, unknown>();
  return {
    get: async <T>(key: string) => structuredClone(map.get(key)) as T | undefined,
    set: async (key, value) => void map.set(key, structuredClone(value)),
    delete: async (key) => void map.delete(key),
  };
}
