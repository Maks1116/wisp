import type { Platform, Registration } from "./push.ts";

/** Resolves once the registration's worker is active: a subscription needs one. */
function activated(reg: ServiceWorkerRegistration): Promise<ServiceWorkerRegistration> {
  if (reg.active) return Promise.resolve(reg);
  const worker = reg.installing ?? reg.waiting;
  return new Promise((resolve, reject) => {
    worker?.addEventListener("statechange", () => {
      if (worker.state === "activated") resolve(reg);
      else if (worker.state === "redundant") reject(new Error("the notification worker did not start"));
    });
  });
}

/** Push as this browser offers it. */
export function browserPlatform(): Platform {
  const sw = "serviceWorker" in navigator ? navigator.serviceWorker : undefined;
  const ios = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const as = (r: ServiceWorkerRegistration) => r as unknown as Registration;
  return {
    secure: isSecureContext,
    worker: !!sw,
    push: "PushManager" in window,
    notification: "Notification" in window,
    ios,
    standalone: (navigator as { standalone?: boolean }).standalone === true || matchMedia("(display-mode: standalone)").matches,
    permission: () => Notification.permission,
    requestPermission: () => Notification.requestPermission(),
    registration: async (scope) => {
      const r = await sw!.getRegistration(scope);
      return r && r.scope === scope ? as(await activated(r)) : undefined;
    },
    register: async (scope) => as(await activated(await sw!.register(new URL("sw.js", document.baseURI), { scope, updateViaCache: "none" }))),
    registrations: async () => (await sw!.getRegistrations()).map(as),
  };
}
