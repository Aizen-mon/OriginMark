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

### Fraud risk score

Each scan gets a 0–100 risk score with reasons, from signals like impossible
travel between scans (two copies of one code), scans after a claim, many phones
in a day, scans outside the batch's "Sold in" markets, and forged codes on the
same network. High-risk scans raise alerts; brands mark alerts "Confirm fake" or
"False alarm", which labels data for training an AI model later. See
[docs/fraud-risk.md](docs/fraud-risk.md) for the signals and how to plug in a
model (`RISK_MODEL_URL`).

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

### Fake seller tracking

After a scan, shoppers are asked "Where did you buy this?". On a genuine scan the question is optional and folded away; when the scan warns that the code looks copied or was claimed by someone else, it opens straight away. The shopper picks the marketplace (Amazon, Flipkart, Meesho, a gym, an Instagram seller and so on), and can add the seller's name, a link to the listing, the price and a photo of the bill.

- Answers are grouped per seller. Spelling variants ("Muscle-Store India", "muscle store india") and seller links (`amazon.in/sp?seller=...`) land on the same seller. Gyms and pharmacies are also split by city.
- Each seller gets a **suspicion score** from 0 to 100. It rises with the share of reports where the pack already looked copied at scan time and the share of that seller's packs that later raised an alert. It is damped when there are only a few reports.
- In **Sellers** in the console, admins mark each seller as authorized, suspicious or takedown, add a note, view receipts and export a CSV to attach to marketplace takedown requests.
- **AI triage** on the Sellers page reads the evidence for every seller still awaiting review and groups entries that look like the same shop under different names, links or marketplaces (which exact matching misses, such as "MuscleStore India" on Amazon and "Muscle Store Official" on Flipkart). Each group gets a priority, a reason that cites the numbers, and a next step: request a takedown, investigate, keep watching, or confirm it's an authorized reseller. It uses the same free local model as Ask OriginMark, and it only reads: admins still set each seller's status.
  - The model sees sellers as short refs (S1, S2…) built from this brand's records only, with counts, cities, products and median price against the typical price. No database ids, phones or receipt images are sent. Its answer is validated, and refs it wasn't given are dropped.
  - If the model is off, unreachable or replies in the wrong format (after one retry), the page falls back to built-in rules (exact name matches across marketplaces, priority from the score) and says so.

  ![Seller triage](docs/qa/seller-triage.jpg)
- One report per pack and phone: sending again updates the answer. Receipt photos are shrunk in the browser (max 1280 px JPEG, which also drops EXIF location), checked to be real images on the server, and only visible to the brand's team.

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

### Ask OriginMark (AI insights assistant)

A chat page in the console ("Ask OriginMark") where brand teams ask questions in
plain words, such as "Where are fakes rising this month?" or "Which batches are
being copied the most?". An AI model answers by calling a small set of read-only
queries over that brand's own scans, alerts, claims, regions, batches and
products, then explains the numbers and suggests a next step.

![Insights assistant](docs/qa/insights-assistant.jpg)

**It's free.** The assistant runs an open-source model on your own machine or
server with [Ollama](https://ollama.com). No paid API or key is needed.

**Setup (5 minutes):**

1. Install Ollama from [ollama.com/download](https://ollama.com/download) (Windows,
   macOS, Linux). It starts in the background and listens on `http://localhost:11434`.
2. Download a model that supports tool calling: `ollama pull qwen3:8b`
3. In `server/.env` keep the defaults: `AI_PROVIDER=ollama`,
   `AI_BASE_URL=http://localhost:11434`, `AI_MODEL=qwen3:8b`. Restart the API. The
   log says `Insights assistant: qwen3:8b via Ollama. Ready.`

**Hardware.** Pick the model to fit the machine that runs Ollama:

| Model | Download | Free RAM needed | Notes |
|---|---|---|---|
| `qwen3:8b` (default) | ~5 GB | ~8 GB | Good answers. A few seconds per answer with a GPU, roughly 20 to 60 seconds on a laptop CPU. |
| `qwen3:4b` | ~2.5 GB | ~4 GB | For smaller machines; answers are less careful. |
| `qwen3:14b` | ~9 GB | ~16 GB | Better answers if you have a GPU with 12 GB+ or lots of RAM. |

Any Ollama model with tool calling works; change `AI_MODEL` and pull it.

**Hosting.** The model must run somewhere the API can reach. Render's and most
small cloud plans don't have the memory for it, so either run Ollama on your own
PC or a spare machine and point `AI_BASE_URL` at it (over a private network or a
tunnel such as Tailscale), or rent a server with 8 GB+ RAM. Set `AI_PROVIDER=off`
to hide the assistant. If the model isn't reachable or isn't pulled, the page says
exactly that and the rest of the console works as normal.

**Other providers.** `AI_PROVIDER=openai` talks to any OpenAI-compatible server with
tool calling (LM Studio, llama.cpp server, vLLM), with `AI_API_KEY` if it needs
one. Adding another provider means implementing the small `AiClient` interface in
`server/src/lib/ai.ts`.

- **Tenant safety.** The brand comes from the signed-in member's workspace, never
  from the model. No tool takes a brand, user or record id; every query starts with
  that brand's id; tool input from the model is validated with zod, so it can only
  narrow a query. Tests check that another brand's cities and alerts never reach
  the model.
- **Privacy.** Tools return counts, names, cities and dates only: no phone
  numbers, device or IP hashes, or keys. With Ollama, no data leaves your servers.
- **Read only.** The assistant can't acknowledge alerts, recall batches or change
  anything; it points to the right page instead.
- **Limits.** At most 6 model calls per question and 20 questions per user per
  minute. Each answer lists which lookups it used.
- Code: `server/src/modules/insights/` (tools, the tool-use loop, routes),
  `server/src/lib/ai.ts` (model client) and `web/src/pages/console/Insights.tsx`.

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
  signed-in user elsewhere, and 20 questions/min per user to the insights assistant. Set `TRUST_PROXY=1` behind a CDN so limits use the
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

### Deploying for free (Cloudflare Pages + Render + MongoDB Atlas)

| Part | Host | Free plan notes |
|---|---|---|
| Website | Cloudflare Pages | Unlimited static traffic; `/api` calls run a small Pages Function (100,000 a day free). |
| API | Render (`render.yaml`) | Sleeps after 15 minutes idle; the next request waits about a minute. 750 hours a month. |
| Database | MongoDB Atlas M0 | 512 MB. |

The browser only talks to the website. `functions/api/[[path]].ts` forwards every
`/api` request to Render and adds the visitor's IP and city (from Cloudflare), so the
scan map, rate limits and duplicate-scan checks work as they would behind a CDN. It
also sends `EDGE_PROXY_SECRET`; with that set, the API refuses requests that skip the
proxy (except `/api/health`).

1. **Atlas**: create an M0 cluster (AWS, Singapore), a database user, and allow
   access from `0.0.0.0/0` (Render's free plan has no fixed IP). Copy the
   connection string and add the database name, e.g. `.../originmark?retryWrites=true&w=majority`.
2. **Render**: New > Blueprint, pick this repository. Fill in `MONGODB_URI`, the
   Clerk keys, `EDGE_PROXY_SECRET` (`openssl rand -base64 32`), and the website
   address for `CORS_ORIGINS` and `PUBLIC_SCAN_BASE_URL`.
3. **Cloudflare Pages**: connect the repository with root directory `/` (the repo
   root, so `functions/` is found), build command `npm run build --workspace web`,
   output directory `web/dist`. Variables: `VITE_CLERK_PUBLISHABLE_KEY`,
   `MONGOMS_DISABLE_POSTINSTALL=1`, and as encrypted secrets `API_ORIGIN` (the Render
   URL) and `EDGE_PROXY_SECRET` (same value as on Render). Leave `VITE_API_URL` empty.
4. **Optional, keep it awake**: add a repository variable `KEEPALIVE_URL` =
   `https://<site>/api/health`. `.github/workflows/keepalive.yml` then pings it every
   10 minutes, which keeps one free Render service awake within its 750 hours.

What the free setup leaves out, and how to turn it on later:

- **Insights assistant** (`AI_PROVIDER=off`): the Ollama model needs ~8 GB RAM, more
  than any free server. The chat is hidden; seller triage uses its built-in rules.
- **Phone codes before rewards** (`SMS_PROVIDER=off`): set `msg91` or `twilio` with keys.
- **Invite emails** (`EMAIL_PROVIDER=console`): the owner gets the invite link to
  share. Set `resend` once a domain is verified there.
- **Clerk**: development keys work on a `*.pages.dev` address (100-user cap,
  "Development mode" badge). Production keys need a domain you own.

### Other hosts

- **Web**: any static host. `web/vercel.json` is ready for Vercel (set the root
  directory to `web`, and `VITE_API_URL` to your API URL).
- **API**: any Node host works (Railway, Fly.io…): `npm ci --include=dev && npm run build
  --workspace server`, then `npm start --workspace server`. Set
  `NODE_ENV=production` and all variables from `server/.env.example`.
- **Scan locations** come from CDN geo headers. Put the API behind Cloudflare
  (enable "Add visitor location headers") or Vercel, or use the Pages proxy above
  (`GEO_PROVIDER=edge`); otherwise scans are recorded as "Unknown location" and the
  map stays empty.

## Not in v1 (planned)

- Blockchain anchoring (deliberately left out for now)
- **Trained fraud model.** Learn normal scan patterns per brand and flag unusual
  ones. Needs real scan history from pilots first; until then fraud scoring is
  rule-based and built so a model can plug in later.
- **Fake packaging check.** A buyer photographs the pack and an image model spots
  print, colour or font differences. Needs a few hundred real and fake photos per
  brand to train.
- **Reading receipt photos.** Triage counts receipts but can't read them yet. A
  local vision model (for example `qwen2.5vl` in Ollama) could pull the seller name,
  date and price off each bill.
- SMS/WhatsApp follow-ups to consented customers
- Matching seller reports to live marketplace listings automatically
- Redeeming loyalty points (today brands see balances and export them)
