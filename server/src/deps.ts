import type { Env } from "./config/env.js";
import type { AuthProvider } from "./middleware/auth.js";
import type { GeoResolver } from "./lib/geo.js";
import type { OtpSender } from "./lib/sms.js";
import type { Mailer } from "./lib/email.js";
import type { RiskModel } from "./modules/risk/model.js";

export interface AppDeps {
  env: Env;
  auth: AuthProvider;
  geo: GeoResolver;
  /** Sends one-time codes to verify shoppers' phones; null when verification is off. */
  otp: OtpSender | null;
  mailer: Mailer;
  /** Scores fraud risk per scan: built-in rules, or an external model. */
  risk: RiskModel;
}
