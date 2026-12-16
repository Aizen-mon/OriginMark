import "dotenv/config";
import { loadEnv } from "./config/env.js";
import { connectDb } from "./db/connect.js";
import { createApp } from "./app.js";
import { clerkAuthProvider } from "./middleware/auth.js";
import { makeGeoResolver } from "./lib/geo.js";

async function main() {
  const env = loadEnv();
  await connectDb(env.MONGODB_URI);
  const app = createApp({
    env,
    auth: clerkAuthProvider(env.CLERK_PUBLISHABLE_KEY, env.CLERK_SECRET_KEY, env.CLERK_CLOCK_SKEW_MS),
    geo: makeGeoResolver(env.GEO_PROVIDER),
  });
  app.listen(env.PORT, () => {
    console.log(`${env.APP_NAME} API listening on :${env.PORT}`);
  });
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
