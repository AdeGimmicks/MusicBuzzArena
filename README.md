# MusicBusiness Arena

MusicBusiness Arena is an independent music platform where artists can upload releases, connect streaming links, share videos, and sell paid song downloads.

This project is packaged for GitHub and Render deployment under the folder/repo name `MusicBuzzArena`.

## Features

- Public homepage with latest music releases
- Artist profile page
- Song listing page with streaming links and paid download actions
- Artist video page with YouTube video and shorts sections
- Artist upload dashboard
- Store manager/admin prototype
- Local upload storage for development
- MongoDB Atlas support for production site data
- Render persistent disk support for uploaded media

## Run Locally

```bash
npm install
npm start
```

Open:

```text
http://localhost:8010
```

## Production

This project includes:

- `render.yaml` for Render hosting
- `.env.example` for environment variables
- `scripts/verify-build.js` for production build verification
- MongoDB Atlas support through `MONGODB_URI`
- Custom domain setup for `musicbusinessarena.com`

See `DEPLOYMENT.md` for full deployment steps.

## Environment Variables

```text
NODE_ENV=production
HOST=0.0.0.0
MONGODB_URI=your_mongodb_atlas_connection_string
MONGODB_DB_NAME=musicbusinessarena
MONGODB_COLLECTION=siteStore
UPLOAD_DIR=/var/data/uploads
PUBLIC_SITE_URL=https://musicbusinessarena.com
```

### Visitor network geolocation

On Render the server automatically loads the free DB-IP City Lite and ASN Lite
monthly MMDB files into `/var/data/geoip` on the existing persistent disk.
Set `MBA_GEOIP_DIR` to an absolute private directory to enable the same loader
on another host. Allow HTTPS egress to `download.db-ip.com` for monthly updates.
The server checks daily and keeps the last loaded edition if an update fails.
Reserve about 300 MB of writable disk for downloads and monthly rotation with
the current editions. No account, API key, or per-lookup quota applies.

The lookup runs locally using the existing trusted public IP. Country, region,
and city describe the network's estimated location. The provider is the ASN
operator, which can be a carrier, VPN, or infrastructure company. Missing data
stays empty. Location enrichment applies to new records. Analytics visit
details and masked Security & Audit Logs share the same daily network
reference. IP masking, owner verification, audit, and retention stay in effect.
