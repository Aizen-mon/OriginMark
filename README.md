# OriginMark

Product authentication for fast-growing D2C brands. OriginMark prints a unique,
cryptographically signed code on every unit you ship (protein powder, supplements,
skincare, anything). Shoppers scan it to check the pack is genuine, with no app and
no login. You see where copies show up.

> OriginMark grew out of the MediScan pharma prototype, which lives on separately.

## What it does

| For shoppers | For brands |
| --- | --- |
| Scan the QR with any phone camera, or with the in-app scanner at `/scan` (with photo upload and type-the-code fallbacks) |
| See the product, batch and dates | Separate workspace per brand, with owner / admin / viewer roles |
| Get a clear verdict: genuine, already claimed, seen in several cities, recalled, or fake | Add any product with free-form details (flavour, size, net weight…) |
| Claim the pack so nobody else can reuse the code | Create a batch and get one signed code per unit; download print-ready PDF labels or CSV |
| See the city and time of earlier scans of the same code | Upload many batches at once from CSV |
| Optionally leave a phone number, only with consent | Dashboard: scans by city, scans over time, hotspot map, duplicate alerts |
| Unlock rewards by claiming: warranty, loyalty points, lab report | Set claim rewards per product, override them per batch |
| | See who claimed, loyalty members and points; recall a batch; export registered customers |

### How a code works

Each brand gets its own Ed25519 key pair when the workspace is created. The private
key is encrypted at rest with `MASTER_ENCRYPTION_KEY`. Every unit gets a random
96-bit serial, and the printed code is

```
<kid>.<serial>.<signature>      e.g.  r-S40bXO.LliFETHYpHY83rWL.49HmSPw9…
```

where `signature = Ed25519(brandKey, "om1|<kid>|<serial>")`. The QR encodes
`PUBLIC_SCAN_BASE_URL/s/<code>`.

- Codes can't be guessed or minted without the brand's private key.
- A forged or edited code fails verification, and the brand gets a "forged code" alert.
- Anyone with the brand's public key (Settings → Signing key) can verify a code offline.

### How duplicates are caught

A signed code can still be photocopied, so every scan is recorded with an
approximate city and time:

1. **First scan** → "Genuine product", with a button to claim it.
2. **Claim** → the unit is tied to the claimer's browser (a random device ID,
   stored only as a keyed hash). Claiming is atomic, so only one person wins.
3. **A different device scans a claimed code** → "This code was already claimed in
   Mumbai on 16 Dec", plus an alert on the brand dashboard.
4. **The same code appears in N different cities** (default 2, configurable) →
   "Scanned in several cities" and a `multi_city` alert.
5. **Recalled batch** → shoppers are told not to use it.

Rescans from the same device within 10 minutes don't count twice.

### Customer rewards

Brands give buyers a reason to claim (and so register as the real owner):

- **Warranty**: N months from the claim date.
- **Loyalty points**: N points per claim, added up per phone number within the brand.
- **Lab report / certificate link**: an https link revealed only to the buyer who claimed.

Rewards are set on each product and can be replaced for a single batch (a promo
run, or a batch with its own lab report). Warranty and points are tied to a person,
so they need the buyer's phone with consent, either when claiming or afterwards
from the same device. The certificate is unlocked by claiming alone. Granted
rewards are stored with the claim, so later config changes don't alter them.
Phones are encrypted; loyalty accounts are matched by a keyed hash of the number.

**Phone verification.** Before warranty and points are tied to a number, the buyer
types a 6-digit code texted to it. The pack is claimed straight away; only the
rewards wait for the code. Codes expire after 10 minutes, allow 5 wrong tries, can
be resent every 30 seconds, and a number gets at most 5 texts an hour. Only hashes
of codes are stored. `SMS_PROVIDER` picks the sender:

| Value | Use |
|---|---|
| `console` (default) | Local development. The code is printed in the API log and shown on the page in a "Test mode" note. Refused in production. |
| `msg91` | India. Needs an MSG91 account, `MSG91_AUTH_KEY`, and a DLT-approved OTP template (`MSG91_TEMPLATE_ID`) containing `##OTP##`. |
| `twilio` | Other countries. `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, and `TWILIO_FROM` (a number or Messaging Service SID). |
| `off` | No verification: rewards are granted as soon as a number is entered. |

### Follow-ups (SMS and WhatsApp)

Brands can set up automatic messages to buyers who registered a claim with their phone and agreed to be contacted. The console's **Follow-ups** page has three starting templates: a thank-you, a reorder reminder N days after the claim, and a warning N days before the warranty ends.

- Placeholders: `{product}`, `{brand}`, `{points}`, `{link}`, `{warranty_until}`. A stop link is added to every message, and one tap on it stops all follow-ups from that brand.
- Messages only go out between 9 am and 8 pm (`FOLLOWUP_TIMEZONE`, default `Asia/Kolkata`). Each buyer gets at most one follow-up every two days. The same follow-up is never sent twice for a claim, even with several API servers running.
- The API sends due follow-ups every 10 minutes. Admins can also press **Send due now** or send a test to their own number.
- Providers (`MESSAGING_PROVIDER`):
  - `console` logs messages locally.
  - `twilio` sends SMS through `TWILIO_FROM` and/or WhatsApp through `TWILIO_WHATSAPP_FROM`, with a Content SID for WhatsApp templates.
  - `meta` uses the WhatsApp Cloud API.
  - `off` disables follow-ups.
- WhatsApp only lets a business start a chat with a template Meta has approved. Create the template with the variables `{{1}}` product, `{{2}}` brand, `{{3}}` points, `{{4}}` link and `{{5}}` stop link. SMS in India also needs DLT-registered templates with your provider.

### Team and signing keys

**Invites.** Owners invite teammates by email from Settings, as admin or viewer.
The email has a link that works for 7 days, once, and only for someone signed in
with that verified email address. The owner also sees the link, to share it if the
email doesn't arrive. `EMAIL_PROVIDER=console` logs emails (local);
`EMAIL_PROVIDER=resend` sends them with `RESEND_API_KEY` from a sender on a domain
verified in Resend (`EMAIL_FROM`).

**Key rotation.** Settings lists every signing key with how many codes it signed.
"Rotate key" retires the active key and creates a new one for future batches;
codes already printed keep verifying, so nothing needs reprinting. If an old key
leaks, "Revoke" makes every code it signed show "Not a genuine code" (you type the
key id to confirm, and it can't be undone).

## Project layout

```
server/                 Express 5 + TypeScript API (MongoDB / Mongoose)
  src/config/env.ts       validated env config, fails fast on missing secrets
  src/middleware/         auth (Clerk), tenant isolation, validation, errors
  src/modules/
    brands/               workspaces, members, signing keys
    products/             generic product model
    batches/              batch creation, CSV import, PDF/CSV code export
    codes/                Ed25519 code format, signing and verification
    scans/                public scan + claim endpoints, duplicate logic
    rewards/              warranty / points / certificate rules
    dashboard/ alerts/ customers/
  test/                   Vitest + Supertest against a real (in-memory) MongoDB
web/                    React 19 + Vite + Tailwind 4 + TypeScript
  src/pages/ScanPage.tsx  public, no-login scan page (/s/:code)
  src/pages/console/      brand console behind Clerk sign-in (/app)
```

## Running locally

Requirements: Node 20+, MongoDB (local or Atlas), a free [Clerk](https://clerk.com) app.

```bash
npm install

# 1. API config
cp server/.env.example server/.env
npm run keys:generate --workspace server   # paste the two lines into server/.env
# then fill in MONGODB_URI and the Clerk keys

# 2. Web config
cp web/.env.example web/.env.local          # add VITE_CLERK_PUBLISHABLE_KEY

# 3. Run both (API on :4000, web on :5173 with /api proxied)
npm run dev
```

Open http://localhost:5173/app, sign in, create a workspace, add a product, create
a batch and download the labels. Scan one with your phone (or open its link from
the CSV) to see the shopper page.

### Demo data

To see the console as a busy brand would, seed a demo workspace owned by your
Clerk user (find your `user_...` id under Users in the Clerk dashboard):

```bash
npm run seed:demo --workspace server -- --owner user_xxx          # add --reset to rebuild it
```

It creates "PureForm Nutrition", a supplement brand with 5 products, rewards, 6
batches (one recalled) and about a month of scans from Indian cities, including
claims, loyalty members, copied codes, scans after a claim and forged codes. Scans
run through the real scan and claim services, so the alerts are the ones live
traffic would raise. It refuses to run when `NODE_ENV=production`.

### "Sign in required" after signing in

The API checks each Clerk sign-in token against its own clock. If your computer's
clock is off by more than a minute, tokens look expired or not yet valid and every
console page says your session could not be verified. Turn on "Set time
automatically" in your OS settings. For a machine whose clock you can't fix, raise
`CLERK_CLOCK_SKEW_MS` in `server/.env` (default 60000, max 300000).

### Testing the camera scanner on your phone

Browsers only allow the camera on https (or on `localhost`). To try the scanner
from a phone on the same Wi-Fi, run the web app with a self-signed certificate:

```bash
npm run dev:https --workspace web
```

Open the `https://<your-computer-ip>:5173/scan` address it prints on your phone and
accept the certificate warning.

### Tests

```bash
npm test          # server API + unit tests, web unit tests
npm run typecheck
```

Server tests start an in-memory MongoDB via `mongodb-memory-server` (downloaded on
first run). Set `MONGO_TEST_URI` to use an existing MongoDB instead, or
`MONGOMS_SYSTEM_BINARY` to point at a local `mongod`.

Covered: encryption at rest, Ed25519 signing and tamper detection, code parsing,
CSV formula-injection guard, env validation, CORS allow/deny, security headers,
rate limiting, query-injection attempts, tenant isolation between brands, roles,
batch generation and signature checks on every unit, PDF/CSV export, CSV import
validation, the full scan → claim → duplicate flow, multi-city alerts, forged
codes, recalls, phone capture with consent, and dashboard aggregates.

## Security notes

- **No secrets in git.** All secrets come from env vars and are validated at boot
  (`server/src/config/env.ts`). Only `.env.example` files are committed.
  `node_modules` is no longer tracked.
- **Rotate the old v1 secrets.** The v1 `QR_SECRET` and `JWT_SECRET` values were
  committed in git history. v2 uses neither, but treat them as public: replace
  them anywhere they're still used, and consider purging them from history.
- **CORS** allows only the origins in `CORS_ORIGINS`; production refuses `*`.
- **Rate limits**: 30 requests/min per IP on public scan endpoints, 300/min per
  signed-in user elsewhere. Set `TRUST_PROXY=1` behind a CDN so limits use the
  real client IP.
- **Input handling**: every request body and query is parsed with zod into plain
  values before it reaches MongoDB, so operator injection (`{"$gt": ""}`) and
  regex injection aren't possible. Search terms are regex-escaped. Text is stripped
  of control characters; React escapes on render. CSV exports neutralise
  spreadsheet formulas.
- **Tenant isolation**: every brand route goes through `requireMembership`, and
  every query is scoped with `brandScope(req)`. Non-members get 404, so workspace
  IDs can't be probed. Tests check this for each resource.
- **Privacy**: IPs and device IDs are stored only as keyed hashes
  (`HASH_PEPPER`). Phone numbers are optional, need explicit consent, are
  AES-256-GCM encrypted, shown masked, and exportable only by owners. Browser
  location is never requested; city comes from CDN headers.

## Deploying

- **Web**: any static host. `web/vercel.json` is ready for Vercel (set the root
  directory to `web`, and `VITE_API_URL` to your API URL).
- **API**: `render.yaml` is a ready Render blueprint. Any Node host works (Railway, Fly.io…): `npm ci && npm run build
  --workspace server`, then `npm start --workspace server`. Set
  `NODE_ENV=production` and all variables from `server/.env.example`.
- **Scan locations** come from CDN geo headers. Put the API behind Cloudflare
  (enable "Add visitor location headers") or Vercel; otherwise scans are recorded
  as "Unknown location" and the map stays empty.

## Not in v1 (planned)

- Blockchain anchoring and AI fraud scoring (deliberately left out for now)
- Redeeming loyalty points (today brands see balances and export them)
