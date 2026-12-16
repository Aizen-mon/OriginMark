import "dotenv/config";
import { loadEnv } from "./config/env.js";
import { connectDb } from "./db/connect.js";
import { createApp } from "./app.js";
import { clerkAuthProvider } from "./middleware/auth.js";
import { makeGeoResolver } from "./lib/geo.js";
import { makeOtpSender } from "./lib/sms.js";
import { makeMailer } from "./lib/email.js";
import { makeAiClient } from "./lib/ai.js";

async function main() {
  const env = loadEnv();
  await connectDb(env.MONGODB_URI);
  const ai = makeAiClient(env);
  const app = createApp({
    env,
    auth: clerkAuthProvider(env.CLERK_PUBLISHABLE_KEY, env.CLERK_SECRET_KEY, env.CLERK_CLOCK_SKEW_MS),
    geo: makeGeoResolver(env.GEO_PROVIDER),
    otp: makeOtpSender(env),
    mailer: makeMailer(env),
    ai,
  });
  console.log(`Phone verification: ${env.SMS_PROVIDER}. Invite email: ${env.EMAIL_PROVIDER}.`);
  console.log(
    ai
      ? `Insights assistant: on (${ai.model}).`
      : "Insights assistant: off. Set ANTHROPIC_API_KEY in server/.env to turn it on (get a key at https://platform.claude.com).",
  );
  app.listen(env.PORT, () => {
    console.log(`${env.APP_NAME} API listening on :${env.PORT}`);
  });
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
