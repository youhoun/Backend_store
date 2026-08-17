const fetch = require("node-fetch");
const { createHmac, timingSafeEqual } = require("crypto");

const BASE_URL = "https://api.tolasaint.com";

function apiKey() {
  const key = process.env.TOLASAINT_API_KEY;
  if (!key) throw new Error("TOLASAINT_API_KEY is not set");
  return key;
}

async function createPayment({ amount, currency, reference }) {
  const res = await fetch(`${BASE_URL}/v1/payment`, {
    method: "POST",
    headers: {
      "x-api-key": apiKey(),
      "content-type": "application/json",
    },
    body: JSON.stringify({ amount, currency, reference }),
  });

  const json = await res.json();
  if (!res.ok) {
    const err = new Error(json?.message || "Tola Saint create payment failed");
    err.status = res.status;
    err.body = json;
    throw err;
  }
  return json;
}

async function getPaymentStatus(id) {
  const res = await fetch(
    `${BASE_URL}/v1/payment/status?id=${encodeURIComponent(id)}`,
    { headers: { "x-api-key": apiKey() } }
  );

  const json = await res.json();
  if (!res.ok) {
    const err = new Error(json?.message || "Tola Saint status check failed");
    err.status = res.status;
    err.body = json;
    throw err;
  }
  return json;
}

// Verifies the x-webhook-signature header against a recomputed HMAC,
// exactly as documented at https://tolasaint.com/dashboard/docs#webhooks
function verifyWebhook(headers, rawBody) {
  const secret = process.env.TOLASAINT_WEBHOOK_SECRET;
  if (!secret) throw new Error("TOLASAINT_WEBHOOK_SECRET is not set");

  const ts = headers["x-webhook-timestamp"];
  const sig = headers["x-webhook-signature"] || "";
  if (!ts || !sig) return false;

  const expected =
    "sha256=" +
    createHmac("sha256", secret).update(ts + "." + rawBody).digest("hex");

  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

module.exports = { createPayment, getPaymentStatus, verifyWebhook };
