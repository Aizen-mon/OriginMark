import type { Env } from "./config/env.js";
import type { AuthProvider } from "./middleware/auth.js";
import type { GeoResolver } from "./lib/geo.js";
import type { OtpSender } from "./lib/sms.js";
import type { Mailer } from "./lib/email.js";

export interface AppDeps {
  env: Env;
  auth: AuthProvider;
  geo: GeoResolver;
  /** Sends one-time codes to verify shoppers' phones; null when verification is off. */
  otp: OtpSender | null;
  mailer: Mailer;
}
