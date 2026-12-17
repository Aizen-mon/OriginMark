import "dotenv/config";
import { loadEnv } from "./config/env.js";
import { connectDb } from "./db/connect.js";
import { createApp } from "./app.js";
import { clerkAuthProvider } from "./middleware/auth.js";
import { makeGeoResolver } from "./lib/geo.js";
import { makeOtpSender } from "./lib/sms.js";
import { makeMailer } from "./lib/email.js";
import { makeMessenger } from "./lib/messaging.js";
import { runFollowUps } from "./modules/followups/service.js";
import { httpRiskModel, rulesModel } from "./modules/risk/model.js";
import { makeAiClient } from "./lib/ai.js";

async function main() {
  const env = loadEnv();
  await connectDb(env.MONGODB_URI);
  const messenger = makeMessenger(env);
  const ai = makeAiClient(env);
  const app = createApp({
    env,
    auth: clerkAuthProvider(env.CLERK_PUBLISHABLE_KEY, env.CLERK_SECRET_KEY, env.CLERK_CLOCK_SKEW_MS),
    geo: makeGeoResolver(env.GEO_PROVIDER),
    otp: makeOtpSender(env),
    mailer: makeMailer(env),
    messenger,
    risk: env.RISK_MODEL_URL ? httpRiskModel(env.RISK_MODEL_URL) : rulesModel,
    ai,
  });
  console.log(`Phone verification: ${env.SMS_PROVIDER}. Invite email: ${env.EMAIL_PROVIDER}. Follow-ups: ${env.MESSAGING_PROVIDER}.`);
  if (messenger) {
    // Sends due follow-ups every 10 minutes. Several servers can run this at once:
    // each message is claimed under a unique index before it goes out.
    const tick = () =>
      runFollowUps({
        messenger,
        pepper: env.HASH_PEPPER,
        masterKey: env.MASTER_ENCRYPTION_KEY,
        scanBaseUrl: env.PUBLIC_SCAN_BASE_URL,
        timeZone: env.FOLLOWUP_TIMEZONE,
      })
        .then((r) => r.sent + r.failed > 0 && console.log(`Follow-ups: ${r.sent} sent, ${r.failed} failed`))
        .catch((err) => console.error("Follow-up run failed:", err instanceof Error ? err.message : err));
    setInterval(tick, 10 * 60_000).unref();
    setTimeout(tick, 30_000).unref();
  }
  if (!ai) console.log("Insights assistant: off (AI_PROVIDER=off).");
  else {
    // Don't block startup on the model server; just say whether it's ready.
    void ai.health().then((h) => console.log(`Insights assistant: ${ai.label}. ${h.ok ? "Ready." : `Not ready: ${h.message}`}`));
  }
  app.listen(env.PORT, () => {
    console.log(`${env.APP_NAME} API listening on :${env.PORT}`);
  });
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
