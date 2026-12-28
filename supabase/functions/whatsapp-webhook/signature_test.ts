import { verifyWhatsAppSignature } from "./signature.ts";

async function makeSignature(secret: string, payload: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payload));
  return `sha256=${Array.from(new Uint8Array(signature), byte => byte.toString(16).padStart(2, "0")).join("")}`;
}

Deno.test("accepts only a valid Meta webhook signature", async () => {
  const payload = '{"entry":[]}';
  const signature = await makeSignature("synthetic-secret", payload);
  if (!(await verifyWhatsAppSignature("synthetic-secret", payload, signature))) {
    throw new Error("Expected a valid signature to pass");
  }
  if (await verifyWhatsAppSignature("synthetic-secret", payload, "sha256=invalid")) {
    throw new Error("Expected an invalid signature to fail");
  }
  if (await verifyWhatsAppSignature("", payload, signature)) {
    throw new Error("Expected a missing secret to fail closed");
  }
});