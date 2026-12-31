# MusicBusiness Arena Deployment Guide

This project is ready to push to GitHub and host on Render with MongoDB Atlas as the database.

## Project Name

Use `MusicBuzzArena` as the GitHub folder/repository name if you want a shorter project name.
The public website brand remains `MusicBusiness Arena`.

## Local Development

Install dependencies:

```bash
npm install
```

Run the website:

```bash
npm start
```

Open:

```text
http://localhost:8010
```

Use the localhost address when uploading files. Opening the HTML files directly with `file://` cannot save uploads correctly.

## Environment Variables

Create `.env` locally from `.env.example` if needed. On Render, add these values in the dashboard or through `render.yaml`.

```text
NODE_ENV=production
HOST=0.0.0.0
MONGODB_URI=mongodb+srv://USERNAME:PASSWORD@CLUSTER.mongodb.net/?retryWrites=true&w=majority
MONGODB_DB_NAME=musicbusinessarena
MONGODB_COLLECTION=siteStore
UPLOAD_DIR=/var/data/uploads
PUBLIC_SITE_URL=https://musicbusinessarena.com
STORE_MANAGER_PASSWORD=replace_with_a_strong_private_password
STRIPE_SECRET_KEY=sk_live_your_private_key
STRIPE_DEFAULT_CURRENCY=usd
```

Do not commit `.env` to GitHub. Stripe keys and the Store Manager password must be added only in Render environment variables, never inside the source code.

## MongoDB Atlas

1. Create a MongoDB Atlas account.
2. Create a free or paid cluster.
3. Create a database user and password.
4. Add network access for Render. During first setup, you can allow `0.0.0.0/0`, then tighten it later.
5. Copy the Node.js connection string.
6. Put that connection string into Render as `MONGODB_URI`.

The website stores the main site data in MongoDB. Uploaded images and audio files are stored on the Render persistent disk at `/var/data/uploads`.

## Render Deployment

This repo includes `render.yaml`, so Render can create the web service from the GitHub repo.

Render settings:

```text
Runtime: Node
Build Command: npm install && npm run build
Start Command: npm start
Health Check Path: /api/health
```

The Render service also includes:

```text
Custom Domains:
musicbusinessarena.com
www.musicbusinessarena.com

Persistent Disk:
/var/data
```

The persistent disk keeps uploaded cover artwork, artist photos, and audio files from disappearing after redeploys.

## Stripe Checkout

MusicBusiness Arena uses Stripe Checkout for paid song downloads. The website code does not store Stripe keys. Add `STRIPE_SECRET_KEY` privately in Render, then redeploy.

Recommended Render values:

```text
PUBLIC_SITE_URL=https://musicbusinessarena.com
STRIPE_DEFAULT_CURRENCY=usd
```

Stripe can show cards, Apple Pay, Google Pay, and supported international payment methods depending on your Stripe account settings, domain verification, visitor device, and country. Paid downloads use Stripe Connect destination charges when an artist has connected Stripe: the platform transfers 80% of the product subtotal to the artist’s connected Stripe Express account and records its existing 10% commission on that subtotal.

New purchases include one processing-cost component in the advertised price for every payment method. The default USD estimate is 290 basis points plus 30 cents. Override it or configure another currency with `STRIPE_PROCESSING_RATES`, for example `{"usd":{"basisPoints":290,"fixedMinor":30}}`. Unconfigured currencies have no processing cost recovery. Stripe’s actual fees can vary by payment and settlement currency.

Set `STRIPE_AUTOMATIC_TAX=true` after setting up the applicable registrations and digital-product tax codes in Stripe Tax. Checkout then calculates applicable taxes from the buyer’s billing address and records them separately. The platform absorbs any difference between the configured estimate and the actual processor fee, including processing costs attributable to tax.

## Custom Domain

In Render:

1. Open the MusicBusiness Arena web service.
2. Go to `Settings` then `Custom Domains`.
3. Add `musicbusinessarena.com`.
4. Add `www.musicbusinessarena.com`.
5. Render will show the exact DNS records to add.

At your domain registrar, add the DNS records Render gives you. Usually this means:

```text
Root domain: A, ALIAS, or ANAME record provided by Render
www: CNAME record provided by Render
```

Use Render's exact values because DNS targets can change by service.

## GitHub Deployment Steps

From the project folder:

```bash
git init
git add .
git commit -m "Prepare MusicBusiness Arena for Render deployment"
git branch -M main
git remote add origin https://github.com/YOUR_USERNAME/MusicBuzzArena.git
git push -u origin main
```

Then connect that GitHub repo to Render.

## Important Production Notes

The current website is ready for Render hosting, MongoDB storage, persistent uploads, artist accounts, Store Manager access, and Stripe Connect onboarding. Before accepting large public traffic, the next production pieces should be reviewed:

- Stronger file validation for uploads
- Cloud storage such as S3, Cloudinary, or Backblaze when the platform grows

For now, MongoDB Atlas plus Render persistent disk is enough for your first version and your own music uploads.


### Beat licenses

Beat Checkout uses the existing Stripe secret key. The server verifies Stripe payment when buyers
return and checks pending beat orders in the background. For immediate payment notifications,
optionally configure `/api/beats/webhook` with `checkout.session.completed` and
`checkout.session.expired`, then set `STRIPE_BEAT_WEBHOOK_SECRET` for the same Stripe mode.
Beat license settings and orders use MongoDB. Include `UPLOAD_DIR/.beat-private` in persistent
disk backups so previously purchased files remain available.

For an existing beat such as Beat No 1, the producer can open **Audio → Beat Licenses & Files**
in the Artist Dashboard to add a separate MP3 preview, originals and any stems, then save the
license prices and terms. Exclusive checkout becomes available 24 hours after activation, when
earlier checkout links have expired. Test fulfillment in Stripe test mode before using live mode.


## Store Manager stem generation

The Releases table has a **Generate Stems from WAV** action for beats. The
server reads the private original WAV and attaches a ZIP of four lossless FLAC
estimates. Existing stems and exclusive sales are protected. Managers can
download the saved WAV and attach a separately generated ZIP on any host.

To enable automatic separation, install FFmpeg on a host sized for Demucs
and create a Python environment with matching CPU versions of PyTorch and
Torchaudio (tested with 2.8.0) and `demucs==4.0.1` with `soundfile` for FLAC output. Set `STEM_PYTHON` to
that environment's Python executable. Set `TORCH_HOME` to a persistent model
cache if available. Run on a host with enough free memory for the application
and separator together. Keep automatic separation off on the 512 MB starter
instance. A manager can generate the archive locally with
`python scripts/generate-beat-stems.py original.wav stems.zip` and attach it
from the same dialog.

For Render on the 2 GB plan or above, use
`npm ci && npm run build && sh scripts/install-stem-runtime.sh` as the build
command and set `STEM_PYTHON=.stem-venv/bin/python` and
`TORCH_HOME=/var/data/stem-models` in the service environment. Keep the
existing upload disk attached. An authenticated manager can verify the
setup by generating stems for a beat with a saved WAV and no existing ZIP.


## Checkout recording and owner traffic

New ordinary music and support checkouts are stored in MongoDB's
`pendingMusicCheckouts` before their Stripe URL is returned. The server checks
up to 50 due sessions every minute, verifies payment with Stripe, and calls the
existing idempotent purchase/support recording functions. Failed checks retry;
unpaid sessions never become purchases. This works without optional analytics
consent and survives restarts. It covers checkouts created after this change;
it does not backfill earlier unrecorded payments. Local runs without MongoDB
continue to verify purchases on the customer's return.

The existing `/api/beats/webhook` also records ordinary music and support payments
when configured. Subscribe to `checkout.session.completed`,
`checkout.session.async_payment_succeeded`, and `checkout.session.expired` and set
`STRIPE_BEAT_WEBHOOK_SECRET` to that destination's signing secret for immediate
notifications. Background reconciliation does not require a webhook secret.
Beat license orders retain their existing pending-order reconciliation.

Stay signed in to Store Manager in the browser used for owner testing. Internal
checkout metadata is now retained even when detailed monitoring is declined or
its session expires. Stripe test-mode payments are excluded from customer sales.
Payments remain in the underlying transaction records for reconciliation.
Checkout/billing Stripe returns no longer replace the original acquisition source.

The owner identified the historical Stripe referral visits through December 30,
2026 as their own testing. The historical analytics view treats those page visits
as internal, retaining them under the internal/all audiences without deleting
history or modifying purchases. Later records are not classified as owner
activity based only on a Stripe referrer.

Automatic page-request counts include available referral/UTM source information;
detailed browser history and source-to-purchase attribution require monitoring
consent. When apps omit referrers, add UTM tags to shared campaign links, e.g.
`?utm_source=youtube&utm_medium=referral&utm_campaign=channel`.

### Universal profile banners

All artist and producer profile banners use a responsive 5:1 frame with a maximum display height of 280px. New and
replaced files must be exactly 1920 × 384 pixels. The Profile upload field shows
this requirement and opens an accessible crop dialog with zoom and horizontal/
vertical positioning. Users confirm a preview before the browser exports the
1920 × 384 JPEG for Save Profile. Cancel keeps the saved banner. Existing banners
can be adjusted through the same dialog.

The server decodes new or changed banner files with Sharp, checks their oriented
pixel dimensions, and rejects incompatible sizes with a 400 response. This
validation applies to artist and Store Manager saves, including previously
uploaded local image references. No external image fetch is required. Existing
unchanged files remain intact so unrelated profile/catalog saves keep working;
the global 5:1 frame fits them without stretching, letterboxing, or blur.

No artist-specific banner override remains. Profile photos and information retain
the existing layout below the shared banner. Render installs Sharp through the
existing npm build. Run `npm run test:banners` for crop and upload validation.
