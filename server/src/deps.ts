import type { Env } from "./config/env.js";
import type { AuthProvider } from "./middleware/auth.js";
import type { GeoResolver } from "./lib/geo.js";
import type { OtpSender } from "./lib/sms.js";
import type { Mailer } from "./lib/email.js";
import type { Messenger } from "./lib/messaging.js";

export interface AppDeps {
  env: Env;
  auth: AuthProvider;
  geo: GeoResolver;
  /** Sends one-time codes to verify shoppers' phones; null when verification is off. */
  otp: OtpSender | null;
  mailer: Mailer;
  /** Sends follow-ups to consented customers; null when follow-ups are off. */
  messenger: Messenger | null;
}
