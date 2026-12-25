export function parseWhatsAppLinkCode(text: string): string | null {
  return text.match(/^link\s+(\d{10})$/i)?.[1] ?? null;
}