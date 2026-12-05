/** A configuration wraps a policy of up to 256 KiB in a small envelope. */
const maxResponseBytes = (256 + 16) * 1024;

/** Public consent endpoints never send ambient cookies or follow redirects. */
export function sameOriginURL(source: string, origin = location.origin): URL {
  const url = new URL(source, origin);
  if (
    url.origin !== origin ||
    url.username ||
    url.password ||
    url.hash ||
    !["https:", "http:"].includes(url.protocol)
  ) {
    throw new Error("Consent endpoint must be same-origin");
  }
  return url;
}
export async function fetchJSON(
  url: URL,
  init: RequestInit = {},
  fetcher: typeof fetch = fetch,
): Promise<unknown> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 4000);
  try {
    const response = await fetcher(url.href, {
      ...init,
      credentials: "omit",
      cache: "no-store",
      redirect: "error",
      signal: controller.signal,
      headers: { Accept: "application/json", ...init.headers },
    });
    if (
      !response.ok ||
      response.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !==
        "application/json" ||
      !response.body
    ) {
      throw new Error("Consent endpoint unavailable");
    }
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let length = 0;
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      length += chunk.value.length;
      if (length > maxResponseBytes) {
        await reader.cancel();
        throw new Error("Consent response too large");
      }
      chunks.push(chunk.value);
    }
    const bytes = new Uint8Array(length);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.length;
    }
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)) as unknown;
  } finally {
    clearTimeout(timeout);
  }
}
