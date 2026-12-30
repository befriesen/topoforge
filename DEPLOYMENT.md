# Deploying TopoForge to Your Hostinger VPS

TopoForge is pre-configured with a **3-way split architecture** backed by a single lightweight Node.js + SQLite server and **Caddy** (automatic Let's Encrypt HTTPS):

| Subdomain | Build | Purpose | Isolated Security |
| :--- | :--- | :--- | :--- |
| `design.yourdomain.com` | `dist-etsy` | **Etsy Design Companion** — generates short `TF-XXXX` codes to paste into Etsy's Personalization box (+ optional Return to Etsy button) | Zero pricing, zero checkout, zero STL code, zero admin APIs |
| `shop.yourdomain.com` | `dist-direct` | **Direct Storefront** — fixed-price Stripe Checkout (CAD/USD + CA/US shipping + optional Stripe Tax + confirmation emails) | Zero STL code, zero admin APIs |
| `admin.yourdomain.com` | `dist-admin` | **Private Workshop Admin** — look up `TF-XXXX` & `ORD-XXXX`, load exact map/GPX, export `400×400` STL + Job Sheet | HttpOnly signed session cookie login |

---

## Step 1: Point DNS Records to Your Hostinger VPS

In your domain DNS panel (Hostinger hPanel → **Domains → DNS / Nameservers**, or your registrar), create three `A` records pointing to your VPS IPv4 address (found in **VPS → Manage → Overview**):

- `design` → `<YOUR_VPS_IP>`
- `shop` → `<YOUR_VPS_IP>`
- `admin` → `<YOUR_VPS_IP>`

Also make sure ports **80** and **443** are allowed in **VPS → Manage → Security → Firewall** (they are open by default on Hostinger Docker templates).

---

## Step 2: Choose Your Deployment Method

### Option A (Easiest — Recommended): Hostinger VPS Docker Manager + GitHub

1. **Ensure Docker Manager is enabled on your VPS:**
   - In hPanel, go to **VPS → Manage** → click **Docker Manager** in the left sidebar (if not installed yet, click **Install**).
2. **Deploy from GitHub:**
   - Click **Compose → Compose from URL**.
   - Paste your repository's `docker-compose.yml` URL:
     ```
     https://github.com/befriesen/topoforge/blob/main/docker-compose.yml
     ```
   - Set **Project name** to `topoforge`.
3. **Add Environment Variables:**
   Copy `.env.example`, fill in your values, and paste them into Docker Manager's **Environment** field:
   ```env
   BRAND_NAME=TopoForge
   ETSY_DOMAIN=design.yourdomain.com
   DIRECT_DOMAIN=shop.yourdomain.com
   ADMIN_DOMAIN=admin.yourdomain.com
   DIRECT_PUBLIC_URL=https://shop.yourdomain.com
   ADMIN_PUBLIC_URL=https://admin.yourdomain.com
   ETSY_LISTING_URL=
   ADMIN_PASSWORD=your-strong-admin-password
   SESSION_SECRET=replace-with-random-64-char-hex
   FIXED_PRICE_CENTS=14500
   CURRENCY=CAD
   SHIPPING_CA_CENTS=1500
   SHIPPING_US_CENTS=2200
   STRIPE_AUTOMATIC_TAX=false
   STRIPE_SECRET_KEY=
   STRIPE_WEBHOOK_SECRET=
   SHOP_NOTIFY_EMAIL=you@yourdomain.com
   EMAIL_FROM=orders@yourdomain.com
   NOTIFY_ON_ETSY_DESIGN=false
   RESEND_API_KEY=
   ```
   *(Generate a random `SESSION_SECRET` with `openssl rand -hex 32`, or any 64-character random string.)*
4. **Click Deploy.**
   - Docker builds the app and starts both `topoforge` and `caddy`.
   - Within ~15–30 seconds, Caddy automatically provisions Let's Encrypt HTTPS certificates for all three subdomains.

#### Optional: Auto-Deploy on Every GitHub Push (GitHub Actions)

This repository includes `.github/workflows/deploy-hostinger.yml` using Hostinger's official `hostinger/deploy-on-vps@v2` action. To enable automatic redeploys whenever you push to `main`:

1. In Hostinger hPanel, go to **Account → API** and generate an API token.
2. Find your **VPS Virtual Machine ID** (from your VPS overview URL `https://hpanel.hostinger.com/vps/<VM_ID>/overview` or default hostname `srv<VM_ID>.hstgr.cloud`).
3. In GitHub, open **Settings → Secrets and variables → Actions**:
   - Under **Variables**, add `HOSTINGER_VM_ID` = `<your VM ID>`.
   - Under **Secrets**, add `HOSTINGER_API_KEY` = `<your Hostinger API token>`.
   - Under **Secrets**, add `TOPOFORGE_ENV` = your full `KEY=value` block from above (one per line).

From then on, every push to `main` (or clicking **Run workflow** in the Actions tab) automatically redeploys your VPS!

---

### Option B: Manual Deploy via SSH / Hostinger Web Console

Open **VPS → Manage → Browser Terminal** (or SSH into your VPS):

```bash
git clone https://github.com/befriesen/topoforge.git
cd topoforge
cp .env.example .env
nano .env
```

Fill in your domains, `ADMIN_PASSWORD`, `SESSION_SECRET`, Stripe keys, and email settings, then launch:

```bash
docker compose up -d --build
```

To update later over SSH:

```bash
cd topoforge && git pull && docker compose up -d --build
```

---

## Step 3: Stripe Webhook Setup (When Going Live)

In your Stripe Dashboard → **Developers → Webhooks → Add endpoint**:
- **Endpoint URL:** `https://shop.yourdomain.com/api/webhooks/stripe`
- **Event to listen for:** `checkout.session.completed`
- Copy the signing secret (`whsec_...`) into `STRIPE_WEBHOOK_SECRET` (in Docker Manager Environment / `TOPOFORGE_ENV` secret / `.env`), then restart or redeploy `topoforge`.

---

## Step 4: Automated Daily SQLite Backups

All Etsy Design Codes, GPX tracks, and Direct orders live in `/app/data/topoforge.db` (persisted in the `topoforge_data` Docker volume). Add a 1-line daily cron job (`crontab -e`) on your Hostinger VPS to take a safe online WAL backup every night at 3:00 AM (automatically keeping 30 days of snapshots in `/app/data/backups/`):

```cron
0 3 * * * docker exec $(docker ps -qf "name=topoforge") node scripts/backup-db.mjs >> /var/log/topoforge-backup.log 2>&1
```
