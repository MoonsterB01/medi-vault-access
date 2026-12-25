import { parseWhatsAppLinkCode } from "./link-code.ts";

Deno.test("accepts a 10-digit WhatsApp link code", () => {
  if (parseWhatsAppLinkCode("link 1234567890") !== "1234567890") {
    throw new Error("Expected a valid link code to be extracted");
  }
});

Deno.test("rejects short and malformed WhatsApp link codes", () => {
  if (parseWhatsAppLinkCode("link 123456") !== null || parseWhatsAppLinkCode("link 123456789x") !== null) {
    throw new Error("Expected short and malformed link codes to be rejected");
  }
});