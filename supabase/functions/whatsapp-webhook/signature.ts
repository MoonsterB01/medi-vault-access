async function hmacSha256Hex(key: string, payload: string): Promise<string> {
  const enc = new TextEncoder();
  const cryptoKey = await crypto.subtle.importKey(
    "raw",
    enc.encode(key),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign("HMAC", cryptoKey, enc.encode(payload));
  return Array.from(new Uint8Array(signature), byte => byte.toString(16).padStart(2, "0")).join("");
}

function timingSafeEqualHex(left: string, right: string): boolean {
  if (!left || left.length !== right.length) return false;
  let difference = 0;
  for (let index = 0; index < left.length; index++) {
    difference |= left.charCodeAt(index) ^ right.charCodeAt(index);
  }
  return difference === 0;
}

export async function verifyWhatsAppSignature(secret: string, payload: string, header: string): Promise<boolean> {
  if (!secret) return false;
  const provided = header.startsWith("sha256=") ? header.slice(7) : "";
  if (!/^[a-f0-9]{64}$/i.test(provided)) return false;
  return timingSafeEqualHex(provided.toLowerCase(), await hmacSha256Hex(secret, payload));
}