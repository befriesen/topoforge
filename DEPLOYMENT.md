# Deploying TopoForge to Your Hostinger VPS

This repository is pre-configured with a **3-way split architecture** backed by a single lightweight Node.js + SQLite server and **Caddy** (automatic Let's Encrypt HTTPS):

| Subdomain | Build | Purpose | Isolated Security |
| :--- | :--- | :--- | :--- |
| `design.yourdomain.com` | `dist-etsy` | **Etsy Design Companion** — generates short `TF-XXXX` codes to paste into Etsy's Personalization box (+ optional Return to Etsy button) | Zero pricing, zero checkout, zero STL code, zero admin APIs |
| `shop.yourdomain.com` | `dist-direct` | **Direct Storefront** — fixed-price Stripe Checkout (CAD/USD + CA/US shipping + optional Stripe Tax + confirmation emails) | Zero STL code, zero admin APIs |
| `admin.yourdomain.com` | `dist-admin` | **Private Workshop Admin** — look up `TF-XXXX` & `ORD-XXXX`, load exact map/GPX, export `400×400` STL + Job Sheet | HttpOnly signed session cookie login |

---

## 1. Point DNS Records to Your Hostinger VPS

In your domain DNS panel, create three `A` records pointing to your VPS IPv4 address:
- `design` → `<VPS_IP>`
- `shop` → `<VPS_IP>`
- `admin` → `<VPS_IP>`

## 2. Clone & Configure on the VPS

SSH into your Hostinger VPS (with Docker & Docker Compose installed):

```bash
git clone https://github.com/befriesen/topoforge.git
cd topoforge
cp .env.example .env
nano .env
```

Fill in:
- `BRAND_NAME`, `ETSY_DOMAIN`, `DIRECT_DOMAIN`, `ADMIN_DOMAIN`, `DIRECT_PUBLIC_URL`, `ADMIN_PUBLIC_URL`, and `ETSY_LISTING_URL`
- `ADMIN_PASSWORD` and a random `SESSION_SECRET` (`openssl rand -hex 32`)
- `FIXED_PRICE_CENTS`, `SHIPPING_CA_CENTS`, `SHIPPING_US_CENTS`, and `STRIPE_SECRET_KEY` / `STRIPE_WEBHOOK_SECRET`
- Email alerts: set `SHOP_NOTIFY_EMAIL` + `EMAIL_FROM`, plus either `RESEND_API_KEY` or your Hostinger `SMTP_HOST` / `SMTP_USER` / `SMTP_PASS`.

## 3. Launch with One Command

```bash
docker compose up -d --build
```

Caddy automatically provisions and renews HTTPS certificates for all three subdomains within ~15 seconds.

## 4. Stripe Webhook Setup (When Going Live)

In your Stripe Dashboard → **Developers → Webhooks → Add endpoint**:
- **Endpoint URL:** `https://shop.yourdomain.com/api/webhooks/stripe`
- **Event to listen for:** `checkout.session.completed`
- Copy the signing secret (`whsec_...`) into `STRIPE_WEBHOOK_SECRET` in `.env`, then run:

```bash
docker compose restart topoforge
```

## 5. Automated Daily SQLite Backups

All Etsy Design Codes, GPX tracks, and Direct orders live in `/app/data/topoforge.db`. Add a 1-line daily cron job (`crontab -e`) on your Hostinger VPS to take a safe online WAL backup every night at 3:00 AM (automatically keeping 30 days of snapshots in `/app/data/backups/`):

```cron
0 3 * * * cd /root/topoforge && docker compose exec -T topoforge node scripts/backup-db.mjs >> /var/log/topoforge-backup.log 2>&1
```

## 6. Updating Later

```bash
git pull && docker compose up -d --build
```
