/**
 * Message Central (OTP) credentials. They live only in the database (Setting "otp", auth token encrypted)
 * and are managed in Admin → Settings → Payments & OTP. Changes apply without a restart.
 */
import { env } from "../config/env.js";
import { decrypt, encrypt } from "./secrets.js";
import { getSetting, setSetting } from "./settings.js";

const KEY = "otp";

export async function getOtpConfig() {
  const saved = await getSetting(KEY, {});
  return {
    // the fixed dev OTP must never work in production; elsewhere it is used until credentials are saved
    provider: env.isProd ? "messagecentral" : saved.provider || "console",
    customerId: saved.customerId || "",
    authToken: decrypt(saved.authTokenEnc),
    countryCode: "91",
    flowType: saved.flowType || "SMS",
    length: env.OTP_LENGTH, // the website's login page has 6 boxes
  };
}

export async function saveOtpConfig({ provider, customerId, authToken, flowType }) {
  await setSetting(KEY, { provider, customerId, flowType, authTokenEnc: encrypt(authToken) });
}

/** What the admin panel may see: the token is masked. */
export async function otpStatus() {
  const c = await getOtpConfig();
  return {
    provider: c.provider,
    customerId: c.customerId,
    tokenHint: c.authToken ? `${c.authToken.slice(0, 6)}••••${c.authToken.slice(-4)}` : "",
    flowType: c.flowType,
    length: c.length,
    configured: !!(c.customerId && c.authToken),
    testModeAllowed: !env.isProd,
  };
}
