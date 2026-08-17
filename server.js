require("dotenv").config();
const express = require("express");
const cors = require("cors");
const store = require("./store");
const tolasaint = require("./tolasaint");

const app = express();
const PORT = process.env.PORT || 3000;

// Fixed price for every paid lecture — the desktop app never gets to
// decide the amount; only the backend does.
const LECTURE_PRICE = "0.03";
const LECTURE_CURRENCY = "USD";

// The only account allowed to see the admin dashboard / stats.
const ADMIN_EMAIL = "youhounx@gmail.com";

// Whitelist of paid lecture ids. Must match the `paidLectures` paths
// used in the Qt app (mainwindow.cpp). Keeps requests to known items.
const PAID_LECTURES = new Set([
  "paid/Python Programming - CodeKhmerLearning.pdf",
  "paid/c_programming.pdf",
  "paid/Git Notes for Professionals.pdf",
  "paid/Linux commands Notes for Professionals.pdf",
  "paid/PHP Notes for Professionals.pdf",
  "paid/Node.js Notes for Professionals.pdf",
  "paid/JavaScript - CodeKhmerLearning.pdf",
  "paid/Learning MongoDB.pdf",
  "paid/PostgreSQL Notes for Professionals.pdf",
  "paid/Robotics, AI, and Humanity.pdf",
  "paid/PHP - CodeKhmerLearning.pdf",
  "paid/ReactJS - CodeKhmerLearning.pdf",
]);

app.use(cors());

// The webhook route needs the raw body to verify the HMAC signature,
// so it gets its own raw-body parser, mounted BEFORE the JSON parser.
app.post(
  "/webhook/tolasaint",
  express.raw({ type: "*/*" }),
  (req, res) => {
    const rawBody = req.body.toString("utf8");

    let valid = false;
    try {
      valid = tolasaint.verifyWebhook(req.headers, rawBody);
    } catch (e) {
      console.error("Webhook verify error:", e.message);
    }

    if (!valid) {
      return res.status(401).json({ error: "invalid signature" });
    }

    let payload;
    try {
      payload = JSON.parse(rawBody);
    } catch {
      return res.status(400).json({ error: "invalid json" });
    }

    const id = payload.id || payload.payment_id;
    const status = payload.status;

    if (id && status) {
      store.updateStatus(id, status);
    }

    res.json({ received: true });
  }
);

app.use(express.json());

app.get("/health", (req, res) => res.json({ ok: true }));

// Start a payment for a given lecture id (its relative asset path).
// Requires the signed-in user's email so we can tie the purchase to
// their account and refuse to sell them the same lecture twice.
app.post("/api/payments", async (req, res) => {
  try {
    const { lectureId, userEmail } = req.body || {};

    if (!lectureId || !PAID_LECTURES.has(lectureId)) {
      return res.status(400).json({ error: "unknown lectureId" });
    }

    const email = String(userEmail || "").trim().toLowerCase();
    if (!email || !email.includes("@")) {
      return res.status(400).json({ error: "userEmail is required" });
    }

    // Already owns it — don't create a new payment, just tell the
    // client so it can unlock the PDF straight away.
    if (store.hasPurchased(email, lectureId)) {
      return res.json({ alreadyOwned: true, lectureId });
    }

    const reference = `lec-${Buffer.from(lectureId)
      .toString("base64url")
      .slice(0, 24)}-${Date.now()}`;

    const payment = await tolasaint.createPayment({
      amount: LECTURE_PRICE,
      currency: LECTURE_CURRENCY,
      reference,
    });

    store.createOrder(payment.id, {
      lectureId,
      reference,
      userEmail: email,
      status: payment.status || "pending",
      amount: LECTURE_PRICE,
      currency: LECTURE_CURRENCY,
    });

    res.json({
      id: payment.id,
      qr: payment.qr,
      qr_link: payment.qr_link,
      expires_at: payment.expires_at,
      status: payment.status || "pending",
      alreadyOwned: false,
    });
  } catch (e) {
    console.error("create payment error:", e.message, e.body);
    res.status(e.status || 500).json({ error: e.message });
  }
});

// Poll the status of a payment. Also asks Tola Saint directly so the
// client gets a fresh answer even if the webhook hasn't arrived yet.
// store.updateStatus() records the purchase once status is "paid", so
// this also covers clients that never receive the webhook.
app.get("/api/payments/:id/status", async (req, res) => {
  try {
    const { id } = req.params;
    const local = store.getOrder(id);
    if (!local) return res.status(404).json({ error: "unknown payment id" });

    const remote = await tolasaint.getPaymentStatus(id);
    if (remote.status && remote.status !== local.status) {
      store.updateStatus(id, remote.status);
    }

    res.json({
      id,
      lectureId: local.lectureId,
      status: remote.status || local.status,
    });
  } catch (e) {
    console.error("status check error:", e.message, e.body);
    res.status(e.status || 500).json({ error: e.message });
  }
});

// List the lectures a user already owns, so the desktop app can build
// "My Books" and skip straight to "Read" instead of "Buy" for them.
app.get("/api/purchases/:email", (req, res) => {
  const email = String(req.params.email || "").trim().toLowerCase();
  if (!email || !email.includes("@")) {
    return res.status(400).json({ error: "invalid email" });
  }
  res.json({ email, lectureIds: store.listPurchases(email) });
});

// Called by the desktop app right after a successful sign-in (demo or
// Google). Records/updates the user so the admin dashboard can show
// login counts and "last seen".
app.post("/api/login", (req, res) => {
  const email = String((req.body || {}).email || "").trim().toLowerCase();
  const name = String((req.body || {}).name || "").trim();

  if (!email || !email.includes("@")) {
    return res.status(400).json({ error: "email is required" });
  }

  const user = store.recordLogin(email, name);
  res.json({ ok: true, user });
});

// Called periodically (e.g. every 30s) by the desktop app while a
// user is signed in and the app is open, so we know they're online.
app.post("/api/heartbeat", (req, res) => {
  const email = String((req.body || {}).email || "").trim().toLowerCase();
  if (!email) return res.status(400).json({ error: "email is required" });

  store.heartbeat(email);
  res.json({ ok: true });
});

// Admin-only: per-user stats — logins, online/offline, books bought,
// books owned. Gated on the fixed admin email; this is a lightweight
// check (the caller's claimed email), fine for this small single-admin
// app but not a substitute for real auth if this ever handles
// sensitive data.
app.get("/api/admin/users", (req, res) => {
  const requester = String(req.query.adminEmail || "").trim().toLowerCase();

  if (requester !== ADMIN_EMAIL) {
    return res.status(403).json({ error: "not authorized" });
  }

  res.json({ users: store.listUserStats() });
});

app.listen(PORT, () => {
  console.log(`Sabai Books payments backend listening on port ${PORT}`);
});
