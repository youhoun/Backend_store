# Sabai Books — Payments Backend

Tiny Express service that sits between the Qt desktop app and Tola Saint.
It's the only place your Tola Saint secret key ever lives.

## Endpoints

- `POST /api/payments` — body `{ "lectureId": "paid/c_programming.pdf" }`
  Creates a $0.03 USD KHQR payment and returns `{ id, qr, qr_link, expires_at, status }`.
- `GET /api/payments/:id/status` — returns `{ id, lectureId, status }`.
  Status is one of `pending`, `scanned`, `processing`, `paid`, `failed`, `expired`.
- `POST /webhook/tolasaint` — Tola Saint calls this when a payment's status changes.
- `POST /api/login` — body `{ email, name }`. Records a sign-in so the admin
  dashboard can show login counts and "last seen".
- `POST /api/heartbeat` — body `{ email }`. Called periodically by the desktop
  app while signed in, so the admin dashboard can show who's online.
- `GET /api/admin/users?adminEmail=youhounx@gmail.com` — admin only. Returns
  per-user stats: login count, last seen, online/offline, and books bought/owned.
- `GET /health` — simple health check.

## Run locally

```bash
npm install
cp .env.example .env   # then fill in your real keys
npm start
```

## Deploy to Render

1. Push this folder to a GitHub repo (or a subfolder of an existing one).
2. In the Render dashboard: **New > Web Service**, connect the repo.
3. Build command: `npm install`
4. Start command: `npm start`
5. Add environment variables under **Environment**:
   - `TOLASAINT_API_KEY`
   - `TOLASAINT_WEBHOOK_SECRET`
6. Deploy. Render gives you a URL like `https://sabai-books-payments.onrender.com`.
7. Back on [tolasaint.com/dashboard/webhooks](https://tolasaint.com/dashboard/webhooks),
   add a webhook pointing at:
   `https://sabai-books-payments.onrender.com/webhook/tolasaint`
   and copy the signing secret it gives you into `TOLASAINT_WEBHOOK_SECRET`.
8. In the Qt app (`mainwindow.cpp`), set `PAYMENTS_BACKEND_URL` to that same
   Render URL.

## Notes

- Orders persist to `orders.json` on disk. Render's free tier disk is
  ephemeral across deploys (fine for testing; swap in a real database —
  Postgres, SQLite on a persistent disk, etc. — before relying on this
  for real revenue).
- The `PAID_LECTURES` whitelist in `server.js` must be kept in sync with
  the `paidLectures` list in the Qt app's `mainwindow.cpp`.
