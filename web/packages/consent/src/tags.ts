// Shared parts of the built-in vendor adapters.
import type { ConsentController, ConsentState, Service, ServiceKind } from "./types.js";

/** Vendor tags never load inside a frame. */
export const framed = (): boolean => window.top !== window.self;

export function requireService(
  controller: ConsentController,
  serviceID: string,
  kind: ServiceKind,
): Service {
  const service = controller.state.config.policy.services.find((item) => item.id === serviceID);
  if (!service || service.kind !== kind)
    throw new Error(`This adapter requires a declared ${kind} service`);
  return service;
}

export function appendScript(source: string, referrerPolicy?: ReferrerPolicy): HTMLScriptElement {
  const script = document.createElement("script");
  script.async = true;
  if (referrerPolicy) script.referrerPolicy = referrerPolicy;
  script.src = source;
  document.head.append(script);
  return script;
}

/**
 * Sends a vendor each new value of what it derives from the state, and the same value again for
 * every new decision. The first value is sent before this returns; undefined sends nothing.
 */
export function watch<T>(
  controller: ConsentController,
  derive: (state: ConsentState) => T | undefined,
  send: (value: T) => void,
): () => void {
  let previous = "";
  return controller.subscribe((state) => {
    const value = derive(state);
    if (value === undefined) return;
    const key = JSON.stringify([state.sequence, value]);
    if (key === previous) return;
    previous = key;
    send(value);
  });
}
