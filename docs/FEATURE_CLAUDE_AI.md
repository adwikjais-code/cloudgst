# Claude AI Panel (🤖 AI) — v6.3.77

App ke GST Portal tab me naya **🤖 AI** button aur Claude AI panel joda gaya hai. Ye
Cloud Bridge (`server.js`) ke naye `/api/ai/*` endpoints se chalta hai.

## Kaise chalu karein (ek hi baar)

1. [console.anthropic.com](https://console.anthropic.com) par account bana kar **API key** banayein.
2. Railway / Render → aapki service → **Variables** me ye add karein:
   - `ANTHROPIC_API_KEY` = `sk-ant-...` (apni key)
   - `CLAUDE_MODEL` = `claude-3-5-haiku-20241022` (optional; sasti/fast model — badal sakte hain)
3. Server restart/deploy hone dein.
4. App me GST Portal tab → **🤖 AI** → status me likha aana chahiye: `✅ AI ready hai`.

> 🔐 Key sirf server par rehti hai. App kabhi key nahi bhejta/maangta — browser sirf
> `x-api-secret` ke saath bridge se baat karta hai (jaise baaki endpoints).

## Kya kar sakta hai

| Button | Kya bhejta hai | Jawab |
|---|---|---|
| 📩 Notice summary | Gmail notice log / clients ke noticeStatus | har notice ka summary + risk + agla step |
| 📊 2B / ITC summary | client.portalData (IGST/CGST/SGST/cess, suppliers, E-com TCS) | ITC ka overview + mismatch hints |
| 👥 Client priority | clients list (filed/dueMon/noticeStatus) | pending filing/notice wale priority list |
| 💬 WhatsApp reminders | `dueMon > 0`, `filed=false` ya notice wale clients | har client ke liye reminder message |
| Ask AI (sawaal box) | aapka sawaal (GST/accounting) | seedha jawab (Hinglish) |

AI ka scope sirf GST/accounting tak rakha gaya hai — isse bahar ke sawaal par wo vinamrata se
mana kar deta hai. Bulk data (max 30,000 characters) hi bheja jata hai aur passwords/mobile jaisi
cheezein payload me nahi jaati.

## Endpoints (bridge)

| Endpoint | Kaam |
|---|---|
| `GET /api/ai/status` | `{ enabled, model }` — app button/panel isse decide karta hai (key kabhi return nahi) |
| `POST /api/ai/ask` | body: `{ task, payload, question }` → `{ ok, text, model, usage }` |

`task`: `ask` \| `notices` \| `gstr2b` \| `clients` \| `followup`

Error codes jo app handle karta hai: `ai_disabled` (503), `claude_401` (key galat),
`claude_timeout` (504), `claude_network`, `claude_bad_response`.

## Testing (bina asli key)

`npm test` me `test/ai.test.js` fake Anthropic server chala kar verify karta hai —
status/disabled path, auth guard (401), bad task (400), Claude 401 ka saaf hint, aur helper parsing.
Asli network call tests me kabhi nahi hoti.
