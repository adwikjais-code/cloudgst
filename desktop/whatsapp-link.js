"use strict";

function buildWhatsAppProtocolUrl(phone, text) {
  const cleanPhone = String(phone || "").replace(/\D/g, "");
  const hasText = typeof text === "string" && text.length > 0;
  const params = [];
  if (cleanPhone) params.push(`phone=${encodeURIComponent(cleanPhone)}`);
  if (hasText) params.push(`text=${encodeURIComponent(text)}`);
  return params.length ? `whatsapp://send?${params.join("&")}` : "whatsapp://send";
}

function toWhatsAppDesktopUrl(rawUrl) {
  const s = String(rawUrl || "").trim();
  if (!s) return null;
  if (s.toLowerCase().startsWith("whatsapp://")) return s;
  let parsed;
  try {
    parsed = new URL(s);
  } catch (_) {
    return null;
  }
  const host = (parsed.hostname || "").toLowerCase();
  if (host === "wa.me" || host === "www.wa.me") {
    const pathPhone = decodeURIComponent(parsed.pathname || "").replace(/^\/+|\/+$/g, "");
    const phone = pathPhone || parsed.searchParams.get("phone") || "";
    const text = parsed.searchParams.has("text") ? parsed.searchParams.get("text") : "";
    return buildWhatsAppProtocolUrl(phone, text);
  }
  if (host === "api.whatsapp.com" || host === "web.whatsapp.com") {
    const p = (parsed.pathname || "").toLowerCase();
    if (p === "/send" || p === "/send/" || p === "/" || p === "") {
      const phone = parsed.searchParams.get("phone") || "";
      const text = parsed.searchParams.has("text") ? parsed.searchParams.get("text") : "";
      if (phone || text || p.startsWith("/send")) {
        return buildWhatsAppProtocolUrl(phone, text);
      }
    }
  }
  return null;
}

module.exports = { toWhatsAppDesktopUrl, buildWhatsAppProtocolUrl };
