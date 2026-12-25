/**
 * Message Central — VerifyNow OTP API
 * Docs: https://www.messagecentral.com/product/verify-now/api
 *
 *  The static auth token (MC_…) from the dashboard is sent as the authToken header.
 *  1. POST /verification/v3/send?countryCode&customerId&flowType&mobileNumber&otpLength → data.verificationId
 *  2. GET  /verification/v3/validateOtp?countryCode&mobileNumber&verificationId&customerId&code&flowType
 *        → data.verificationStatus === "VERIFICATION_COMPLETED"
 */
import { ApiError } from "../utils/ApiError.js";
import { fetchWithTimeout, safeJson } from "../utils/helpers.js";
import { logger } from "../utils/logger.js";
import { getOtpConfig } from "./otpConfig.js";

const BASE = "https://cpaas.messagecentral.com";

const ERRORS = {
  400: [400, "Invalid request to the OTP service"],
  409: [429, "An OTP was already sent. Please wait before requesting another."],
  501: [503, "OTP service is not configured correctly"],
  505: [400, "This OTP request is no longer valid. Please request a new OTP."],
  506: [429, "An OTP was already sent to this number. Please wait a minute and try again."],
  511: [400, "Unsupported country code"],
  700: [400, "Verification failed. Please request a new OTP."],
  702: [400, "Incorrect OTP. Please check and try again."],
  703: [400, "This OTP was already used. Please request a new OTP."],
  705: [400, "OTP has expired. Please request a new one."],
  800: [429, "Too many attempts. Please try again after some time."],
};

function mapError(code, fallbackMsg) {
  const [status, msg] = ERRORS[Number(code)] ?? [502, fallbackMsg || "Could not reach the OTP service. Please try again."];
  return new ApiError(status, msg, { code: `OTP_${code ?? "UPSTREAM"}` });
}

/** Calls an endpoint with the saved auth token. */
async function call(cfg, path, params, method) {
  if (!cfg.customerId || !cfg.authToken) {
    logger.error("Message Central is not set up. Add the Customer ID and auth token in Admin → Settings → Payments & OTP.");
    throw ApiError.unavailable("OTP service is not set up yet. Please try again later.", { code: "OTP_NOT_CONFIGURED" });
  }
  let res;
  try {
    res = await fetchWithTimeout(`${BASE}${path}?${new URLSearchParams(params)}`, { method, headers: { authToken: cfg.authToken, accept: "*/*" } });
  } catch (err) {
    logger.error({ err: err.message, path }, "Message Central request failed");
    throw ApiError.unavailable("OTP service is unreachable. Please try again.");
  }
  if (res.status === 401 || res.status === 403) {
    logger.error({ status: res.status, path }, "Message Central rejected the credentials");
    throw ApiError.unavailable("OTP service is not available right now. Please try again later.", { code: "OTP_AUTH" });
  }
  return { res, json: await safeJson(res) };
}

/** Sends an OTP. Returns { verificationId, timeout }. */
export async function sendOtp(phone10) {
  const cfg = await getOtpConfig();
  const { res, json } = await call(
    cfg,
    "/verification/v3/send",
    {
      countryCode: cfg.countryCode,
      customerId: cfg.customerId,
      flowType: cfg.flowType,
      mobileNumber: phone10,
      otpLength: String(cfg.length),
    },
    "POST",
  );
  const code = json?.responseCode ?? json?.data?.responseCode;
  if (Number(code) === 200 && json?.data?.verificationId) {
    return { verificationId: String(json.data.verificationId), timeout: Number(json.data.timeout) || 60 };
  }
  logger.warn({ status: res.status, code, msg: json?.message }, "Message Central send OTP failed");
  throw mapError(code, json?.message);
}

/** Validates an OTP. Resolves true on success, throws ApiError otherwise. */
export async function validateOtp(phone10, verificationId, code) {
  const cfg = await getOtpConfig();
  const { res, json } = await call(
    cfg,
    "/verification/v3/validateOtp",
    {
      countryCode: cfg.countryCode,
      mobileNumber: phone10,
      verificationId,
      customerId: cfg.customerId,
      code,
      flowType: cfg.flowType,
    },
    "GET",
  );
  const rc = json?.responseCode ?? json?.data?.responseCode;
  if (Number(rc) === 200 && json?.data?.verificationStatus === "VERIFICATION_COMPLETED") return true;
  logger.info({ status: res.status, code: rc, vs: json?.data?.verificationStatus }, "Message Central OTP not verified");
  throw mapError(Number(rc) === 200 ? 700 : rc, json?.message);
}

/** Checks an auth token without sending an SMS: a dummy validation is answered with 401/403 only when the token is wrong. */
export async function checkCredentials(cfg) {
  try {
    await call(cfg, "/verification/v3/validateOtp", { countryCode: cfg.countryCode, mobileNumber: "9000000000", verificationId: "1", customerId: cfg.customerId, code: "000000", flowType: cfg.flowType }, "GET");
  } catch (err) {
    if (err.code === "OTP_AUTH") throw ApiError.badRequest("Message Central rejected this auth token. Copy it again from the Message Central dashboard.", { code: "OTP_AUTH" });
    throw err;
  }
}
