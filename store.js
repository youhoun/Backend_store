// Very small file-backed store for payment orders + purchases.
// Good enough for a low-volume lecture-unlock flow.
// For higher volume, swap this for a real database (Postgres/SQLite).

const fs = require("fs");
const path = require("path");

const DB_PATH = path.join(__dirname, "orders.json");
const PURCHASES_PATH = path.join(__dirname, "purchases.json");
const USERS_PATH = path.join(__dirname, "users.json");

// A user counts as "online" if we've heard from them (login or
// heartbeat) within this window.
const ONLINE_WINDOW_MS = 90 * 1000;

function load() {
  try {
    return JSON.parse(fs.readFileSync(DB_PATH, "utf8"));
  } catch {
    return {};
  }
}

function save(data) {
  fs.writeFileSync(DB_PATH, JSON.stringify(data, null, 2));
}

function loadPurchases() {
  try {
    return JSON.parse(fs.readFileSync(PURCHASES_PATH, "utf8"));
  } catch {
    return {};
  }
}

function savePurchases(data) {
  fs.writeFileSync(PURCHASES_PATH, JSON.stringify(data, null, 2));
}

function normEmail(email) {
  return String(email || "").trim().toLowerCase();
}

function loadUsers() {
  try {
    return JSON.parse(fs.readFileSync(USERS_PATH, "utf8"));
  } catch {
    return {};
  }
}

function saveUsers(data) {
  fs.writeFileSync(USERS_PATH, JSON.stringify(data, null, 2));
}

// users keyed by lowercased email:
// { [email]: { name, loginCount, firstLogin, lastLogin, lastSeen } }

// Called every time someone signs in (demo login or Google login).
function recordLogin(email, name) {
  const key = normEmail(email);
  if (!key) return null;

  const db = loadUsers();
  const now = Date.now();
  const existing = db[key];

  db[key] = {
    name: name || existing?.name || key,
    loginCount: (existing?.loginCount || 0) + 1,
    firstLogin: existing?.firstLogin || now,
    lastLogin: now,
    lastSeen: now,
  };

  saveUsers(db);
  return db[key];
}

// Called periodically while the app is open and a user is signed in,
// so the admin dashboard can tell who's currently online.
function heartbeat(email) {
  const key = normEmail(email);
  if (!key) return null;

  const db = loadUsers();
  if (!db[key]) return null; // not logged in yet — ignore stray pings

  db[key].lastSeen = Date.now();
  saveUsers(db);
  return db[key];
}

// Combines users.json + purchases.json into the rows the admin
// dashboard needs: login count, online/offline, books bought/owned.
function listUserStats() {
  const users = loadUsers();
  const purchases = loadPurchases();
  const now = Date.now();

  const emails = new Set([
    ...Object.keys(users),
    ...Object.keys(purchases),
  ]);

  return Array.from(emails).map((email) => {
    const user = users[email] || {};
    const owned = Object.keys(purchases[email] || {});

    return {
      email,
      name: user.name || email,
      loginCount: user.loginCount || 0,
      firstLogin: user.firstLogin || null,
      lastLogin: user.lastLogin || null,
      lastSeen: user.lastSeen || null,
      online: Boolean(user.lastSeen && now - user.lastSeen < ONLINE_WINDOW_MS),
      booksBought: owned.length,
      booksOwned: owned.length,
      purchasedLectureIds: owned,
    };
  }).sort((a, b) => (b.lastSeen || 0) - (a.lastSeen || 0));
}

// orders keyed by tolasaint payment id:
// { [id]: { lectureId, reference, userEmail, status, amount, currency, createdAt, updatedAt } }

function createOrder(id, order) {
  const db = load();
  db[id] = { ...order, createdAt: Date.now(), updatedAt: Date.now() };
  save(db);
  return db[id];
}

// Updates an order's status, and — if the new status is "paid" — records
// a permanent purchase for that user/lecture so it can never be bought
// again, and so /api/purchases/:email can list it under "My Books".
function updateStatus(id, status) {
  const db = load();
  if (!db[id]) return null;
  db[id].status = status;
  db[id].updatedAt = Date.now();
  save(db);

  if (status === "paid") {
    recordPurchase(db[id].userEmail, db[id].lectureId, id);
  }

  return db[id];
}

function getOrder(id) {
  const db = load();
  return db[id] || null;
}

// Find an order by the reference we generated (used by the webhook,
// since Tola Saint's webhook payload may key off id or reference).
function findByReference(reference) {
  const db = load();
  const id = Object.keys(db).find((k) => db[k].reference === reference);
  return id ? { id, ...db[id] } : null;
}

// purchases keyed by lowercased email:
// { [email]: { [lectureId]: { orderId, purchasedAt } } }

function recordPurchase(email, lectureId, orderId) {
  const key = normEmail(email);
  if (!key || !lectureId) return null;

  const db = loadPurchases();
  if (!db[key]) db[key] = {};

  // Idempotent — if it's already recorded (e.g. webhook + poll both
  // fired), don't overwrite the original purchase timestamp.
  if (!db[key][lectureId]) {
    db[key][lectureId] = { orderId, purchasedAt: Date.now() };
    savePurchases(db);
  }

  return db[key][lectureId];
}

function hasPurchased(email, lectureId) {
  const key = normEmail(email);
  const db = loadPurchases();
  return Boolean(key && db[key] && db[key][lectureId]);
}

// Returns the list of lectureIds a user already owns.
function listPurchases(email) {
  const key = normEmail(email);
  const db = loadPurchases();
  return Object.keys(db[key] || {});
}

module.exports = {
  createOrder,
  updateStatus,
  getOrder,
  findByReference,
  recordPurchase,
  hasPurchased,
  listPurchases,
  recordLogin,
  heartbeat,
  listUserStats,
};
