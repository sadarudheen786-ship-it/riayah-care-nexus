/**
 * Base64 helpers. On Cloudflare Workers (nodejs_compat) and Node, `Buffer` does
 * the work natively, which keeps CPU time low for multi-megabyte reports; the
 * plain-JS fallback is only used where `Buffer` is unavailable.
 */

type BufferLike = {
  from(
    input: Uint8Array | string,
    encoding?: string,
  ): Uint8Array & {
    toString(encoding: string): string;
  };
};

function nativeBuffer(): BufferLike | null {
  const candidate = (globalThis as { Buffer?: BufferLike }).Buffer;
  return candidate && typeof candidate.from === "function" ? candidate : null;
}

export function bytesToBase64(bytes: Uint8Array): string {
  const buffer = nativeBuffer();
  if (buffer) return buffer.from(bytes).toString("base64");
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export function base64ToBytes(base64: string): Uint8Array {
  const buffer = nativeBuffer();
  if (buffer) return new Uint8Array(buffer.from(base64, "base64"));
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}
