/* ===================================================
   BACKEND SERVER

   CODE OWNER GUIDE

   Runs the website server, MongoDB persistence, authentication, uploads, downloads, analytics, Stripe payments, Stripe Connect, and clean routes.
   Used by: the entire deployed MusicBusiness Arena website.
   Does not control visual styling directly.
=================================================== */

/* ===================================================
   SERVER SETUP AND ENVIRONMENT SETTINGS

   Controls the Node.js backend, folder paths, database
   names, Stripe keys, email settings, and session names.

   Used by:
   - The entire website backend.

   Editing this section affects backend configuration only.
=================================================== */
const { quotePurchase, matchesQuote, paidPricing, taxCheckoutOptions, checkoutTaxBehavior,
  checkoutPriceDescription } = require("./purchase-pricing");
const { createBeatLicenses } = require("./beat-licenses");
const { createCheckoutReconciliation } = require("./checkout-reconciliation");
const http = require("http");
const crypto = require("crypto");
const fsSync = require("fs");
const fs = require("fs/promises");
const path = require("path");
const { createTrafficMonitor } = require("./traffic-monitor");
const { saveProfileBanner } = require("./profile-banner-validation");
const { createSecurityEvidence, investigationAccount } = require("./security-evidence");
const { createNetworkGeolocation } = require("./network-geolocation");
const { createSecurityAudit } = require("./security-audit");
const { createVisitorNetwork } = require("./traffic-model");
const { salesReport } = require("./traffic-sales");
let MongoClient;
let Stripe;

try {
  ({ MongoClient } = require("mongodb"));
} catch {
  MongoClient = null;
}

try {
  Stripe = require("stripe");
} catch {
  Stripe = null;
}

const PORT = Number(process.env.PORT || 8010);
const HOST = process.env.HOST || "0.0.0.0";
const ROOT = __dirname;
const DATA_DIR = path.join(ROOT, "data");
const UPLOAD_DIR = path.resolve(process.env.UPLOAD_DIR || path.join(ROOT, "uploads"));
const DB_FILE = path.join(DATA_DIR, "musicbusiness-arena.json");
const MONGODB_URI = process.env.MONGODB_URI || "";
const MONGODB_DB_NAME = process.env.MONGODB_DB_NAME || "musicbusinessarena";
const MONGODB_COLLECTION = process.env.MONGODB_COLLECTION || "siteStore";
const STORE_DOCUMENT_ID = "musicbusiness-arena";
const analyticsDatabase = async () => await connectMongo() ? mongoClient.db(MONGODB_DB_NAME) : null;
const visitorNetwork = createVisitorNetwork();
const geoDirectory = process.env.MBA_GEOIP_DIR || (process.env.RENDER === "true" ? "/var/data/geoip" : "");
const geolocation = createNetworkGeolocation({ directory: geoDirectory });
const evidenceUri = process.env.SECURITY_EVIDENCE_MONGODB_URI || "";
const evidenceDbName = process.env.SECURITY_EVIDENCE_MONGODB_DB || "mbaSecurityEvidence";
let evidenceClient;
const securityEvidence = createSecurityEvidence({
  database: async () => {
    if (!MongoClient || !evidenceUri || evidenceUri === MONGODB_URI || evidenceDbName === MONGODB_DB_NAME) {
      throw new Error("Separate security evidence storage is required.");
    }
    evidenceClient ||= new MongoClient(evidenceUri, { serverSelectionTimeoutMS: 3000 });
    return evidenceClient.db(evidenceDbName);
  },
});
if (securityEvidence.enabled) securityEvidence.initialize()
  .then(() => console.info("Restricted IP evidence storage ready"))
  .catch(() => console.warn("Restricted IP evidence storage initialization failed"));
const securityAudit = createSecurityAudit({
  database: analyticsDatabase, network: visitorNetwork, evidence: securityEvidence, locate: geolocation.lookup,
});
const trafficMonitor = createTrafficMonitor({
  database: analyticsDatabase,
  visitorNetwork,
  locate: geolocation.lookup,
  readStore,
  device: visitorDevice,
  ownerName: ownerAnalyticsName,
});
function envValue(...keys) {
  for (const key of keys) {
    const value = process.env[key];
    if (value) return String(value).trim();
  }
  return "";
}

const STRIPE_SECRET_KEY = envValue(
  "STRIPE_SECRET_KEY",
  "STRIPE_SECRET",
  "STRIPE_API_KEY",
  "Stripe Secret key",
  "Stripe Secret Key"
);
const STRIPE_DEFAULT_CURRENCY = (process.env.STRIPE_DEFAULT_CURRENCY || "usd").toLowerCase();
const ARTIST_PAYOUT_PERCENT = 80;
const PLATFORM_SERVICE_FEE_PERCENT = 10;
const PAYMENT_PROCESSING_FEE_PERCENT = 5;
const PLATFORM_OPERATIONS_FEE_PERCENT = 5;
const STORE_MANAGER_PASSWORD = envValue("STORE_MANAGER_PASSWORD", "ADMIN_PASSWORD");
const STORE_MANAGER_PASSWORD_HASH = envValue("STORE_MANAGER_PASSWORD_HASH", "ADMIN_PASSWORD_HASH");
const RESEND_API_KEY = envValue("RESEND_API_KEY");
const ARTIST_EMAIL_FROM = envValue("ARTIST_EMAIL_FROM", "EMAIL_FROM") || "MusicBusiness Arena <noreply@musicbusinessarena.com>";
const CONTACT_EMAIL_FROM = envValue("CONTACT_EMAIL_FROM", "EMAIL_FROM") || ARTIST_EMAIL_FROM;
const CONTACT_GENERAL_EMAIL = normalizeEmail(envValue("CONTACT_GENERAL_EMAIL") || "musicbusinessarena@gmail.com");
const CONTACT_ARTIST_SUPPORT_EMAIL = normalizeEmail(envValue("CONTACT_ARTIST_SUPPORT_EMAIL", "CONTACT_ARTIST_EMAIL") || "musicbuzzarenaartists@gmail.com");
const CONTACT_COPYRIGHT_EMAIL = normalizeEmail(envValue("CONTACT_COPYRIGHT_EMAIL", "CONTACT_DMCA_EMAIL") || "musicbuzzarenaartists@gmail.com");
const CONTACT_PAYOUT_EMAIL = normalizeEmail(envValue("CONTACT_PAYOUT_EMAIL") || CONTACT_GENERAL_EMAIL);
const CONTACT_TECHNICAL_EMAIL = normalizeEmail(envValue("CONTACT_TECHNICAL_EMAIL") || CONTACT_GENERAL_EMAIL);
const OWNER_ARTIST_NAME = envValue("OWNER_ARTIST_NAME") || "Focuzman";
const OWNER_ARTIST_EMAIL = normalizeEmail(envValue("OWNER_ARTIST_EMAIL") || "focuzmanmusic@gmail.com");
const OWNER_ARTIST_INITIAL_PASSWORD = envValue("OWNER_ARTIST_INITIAL_PASSWORD") || "Focuzmanmbaacct@123";
const OWNER_MANAGER_EMAIL = normalizeEmail(envValue("OWNER_MANAGER_EMAIL", "STORE_MANAGER_EMAIL") || "kingsncrown@gmail.com");
const OWNER_MANAGER_INITIAL_PASSWORD = envValue("OWNER_MANAGER_INITIAL_PASSWORD", "STORE_MANAGER_INITIAL_PASSWORD");
const RETIRED_MANAGER_DEFAULT_PASSWORD = "Mbamanagersacct@123";
const SESSION_COOKIE_NAME = "mba_store_manager";
const ARTIST_SESSION_COOKIE_NAME = "mba_artist_session";
const ARTIST_SESSION_COOKIE_PREFIX = `${ARTIST_SESSION_COOKIE_NAME}_`;
const ARTIST_SESSION_MAX_AGE_SECONDS = 60 * 60 * 24 * 365 * 20;
const STORE_MANAGER_SESSION_MAX_AGE_SECONDS = 60 * 60 * 24 * 400;
const ADMIN_SESSION_DIR = path.join(DATA_DIR, "manager-sessions");
const TOKEN_TTL_MS = 1000 * 60 * 60 * 24;
const isProduction = process.env.NODE_ENV === "production";
const SESSION_SIGNING_SECRET = envValue("SESSION_SECRET", "COOKIE_SECRET") || "musicbusinessarena-stable-session-secret";

let mongoClient;
let storeCollection;
let cachedStore = null;
let storeWriteQueue = Promise.resolve();
let adminSessionCollection;
const artistSessions = new Map();
const stripe = STRIPE_SECRET_KEY && Stripe ? Stripe(STRIPE_SECRET_KEY) : null;
const hasValidStripeSecretKey = /^sk_(test|live)_/.test(STRIPE_SECRET_KEY);
const stripeConnectReady = Boolean(stripe && hasValidStripeSecretKey);
const stripeApiMode = STRIPE_SECRET_KEY.startsWith("sk_live_") ? "live" : STRIPE_SECRET_KEY.startsWith("sk_test_") ? "test" : "";

const PROTECTED_ANALYTICS_FIELDS = new Set([
  "artistPageVisits",
  "clicks",
  "donations",
  "downloadPageVisits",
  "downloads",
  "earnings",
  "followers",
  "musicPageVisits",
  "plays",
  "profileViews",
  "revenue",
  "streamingClicks",
  "videoPageVisits",
  "views",
]);

const PROTECTED_ANALYTICS_OBJECTS = new Set(["platformClicks", "videoAnalytics"]);

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".m4a": "audio/mp4",
  ".aac": "audio/aac",
  ".ogg": "audio/ogg",
};

const MEDIA_EXTENSIONS = new Set([".mp3", ".wav", ".m4a", ".aac", ".ogg", ".mp4", ".webm"]);

/* ===================================================
   DEFAULT WEBSITE DATA

   Provides starter data when MongoDB or the local JSON file
   does not already have saved website information.

   Used by:
   - Public pages
   - Artist Dashboard
   - Store Manager

   Saved MongoDB data takes priority over these defaults.
=================================================== */
function defaultStore() {
  return {
    site: {
      logo: "Mba Logos/MusicBusiness Logo.png",
      title: "MusicBusiness Arena",
      tagline: "Where Artists Connect. Fans Support. Music Thrives.",
      intro: "Discover releases from independent artists.",
      primaryCta: "Browse Music",
      secondaryCta: "Upload",
      footerTagline: "Artist Profiles. Music Downloads. Streaming Links.",
      footerDescription: "MusicBusiness Arena is a platform for artists to showcase their music, share streaming links, and sell downloadable songs directly to fans.",
      copyrightText: "© 2026 MusicBusiness Arena. All rights reserved.",
      favicon: "Mba Logos/MBA Favicon.png",
      socials: {
        x: "",
        facebook: "",
        instagram: "",
        youtube: "",
        tiktok: "",
        twitch: "",
      },
      legalPages: {},
      subscriberTemplates: {
        subjects: [],
        messages: [],
      },
      featuredArtistId: "artist-focuzman",
      commissionRate: 10,
      videos: {
        mainVideoUrl: "https://www.youtube.com/watch?v=5-YcPo7bsqs",
        mainVideoTitle: "Focuzman Video",
        shortVideoUrl: "https://www.youtube.com/shorts/07x9uu4EQiA",
        tiktokUrl: "",
        moreVideosUrl: "https://www.youtube.com/@Focuzman/videos",
        moreShortsUrl: "https://www.youtube.com/@Focuzman/shorts",
      },
    },
    artists: [
      {
        id: "artist-focuzman",
        name: "Focuzman",
        handle: "@focuzman",
        bio:
          "Focuzman is an African-born, Chicago-based artist creating music inspired by gratitude, hope, and real-life experiences.",
        photo: "assets/sample/images/too-late-to-quit-cover.png",
        banner: "assets/sample/images/let-the-hustle-pay-cover.jpg",
        socials: {
          instagram: "https://www.instagram.com/focuzman/",
          facebook: "https://www.facebook.com/Focuzmanmusic",
          x: "https://x.com/RealFocuzman",
          youtube: "https://www.youtube.com/@Focuzman",
          tiktok: "https://www.tiktok.com/@focuzmanmusic",
          website: "https://musicbusinessarena.com",
        },
        status: "approved",
        followers: 405,
        createdAt: "2026-06-01T00:00:00.000Z",
      },
    ],
    releases: [
      {
        id: "release-let-the-hustle-pay",
        artistId: "artist-focuzman",
        artistName: "Focuzman",
        title: "Let The Hustle Pay",
        releaseType: "Single",
        genre: "Afrobeats",
        secondaryGenre: "Afropop",
        mood: ["Motivation", "Happy"],
        songBio:
          "A motivational afrobeat release about staying focused, working hard, and trusting the reward of honest effort.",
        releaseDate: "2025-10-22",
        producer: "crespinbeat",
        country: "United States",
        cityState: "Chicago, Illinois",
        location: "Chicago, Illinois, United States",
        price: 0.99,
        previewStart: 0,
        previewEnd: 60,
        previewDuration: 60,
        donationAmount: 5,
        donationLink: "",
        cover: "assets/sample/images/let-the-hustle-pay-cover.jpg",
        audioUrl: "assets/sample/audio/let-the-hustle-pay.mp3",
        audioName: "let-the-hustle-pay.mp3",
        streaming: {
          youtubeMusic: "https://music.youtube.com/@Focuzman",
          spotify: "https://open.spotify.com/artist/3VG7dgwn6IYHZWl2tkTkrD",
          audiomack: "https://audiomack.com/focuzman/song/let-the-hustle-pay",
          soundcloud: "https://soundcloud.com/user-768411131",
        },
        downloads: 6,
        earnings: 0,
        donations: 0,
        status: "approved",
        createdAt: "2026-06-08T10:00:00.000Z",
      },
      {
        id: "release-i-love-music",
        artistId: "artist-focuzman",
        artistName: "Focuzman",
        title: "I Love music",
        releaseType: "Single",
        genre: "Hip-Hop/Rap",
        secondaryGenre: "Pop",
        mood: ["Energy", "Creative"],
        songBio: "A freestyle release celebrating the love of music and creative expression.",
        releaseDate: "2026-06-08",
        producer: "",
        country: "United States",
        cityState: "Chicago, Illinois",
        location: "Chicago, Illinois, United States",
        price: 0.99,
        previewStart: 0,
        previewEnd: 60,
        previewDuration: 60,
        donationAmount: 5,
        donationLink: "",
        cover: "assets/sample/images/i-love-music-cover.png",
        audioUrl: "assets/sample/audio/i-love-music.mp3",
        audioName: "i-love-music.mp3",
        streaming: {},
        downloads: 0,
        earnings: 0,
        donations: 0,
        status: "approved",
        createdAt: "2026-06-08T09:00:00.000Z",
      },
      {
        id: "release-too-late-to-quit",
        artistId: "artist-focuzman",
        artistName: "Focuzman",
        title: "Too Late to Quit",
        releaseType: "Single",
        genre: "Electronic",
        secondaryGenre: "Pop",
        mood: ["Motivation", "Hope"],
        songBio: "A hopeful motivational song about refusing to quit when the vision is still alive.",
        releaseDate: "2026-04-11",
        producer: "",
        country: "United States",
        cityState: "Chicago IL",
        location: "Chicago IL, United States",
        price: 0.99,
        previewStart: 0,
        previewEnd: 60,
        previewDuration: 60,
        donationAmount: 5,
        donationLink: "",
        cover: "assets/sample/images/too-late-to-quit-cover.png",
        audioUrl: "assets/sample/audio/too-late-to-quit.mp3",
        audioName: "too-late-to-quit.mp3",
        streaming: {
          youtubeMusic: "https://music.youtube.com/@Focuzman",
        },
        downloads: 6,
        earnings: 0,
        donations: 0,
        status: "approved",
        createdAt: "2026-06-08T08:00:00.000Z",
      },
      {
        id: "release-easy",
        artistId: "artist-focuzman",
        artistName: "Focuzman",
        title: "Easy",
        releaseType: "Single",
        genre: "Afrobeats",
        secondaryGenre: "Afropop",
        mood: ["Inspirational", "Focus"],
        songBio: "An Afrobeats release built around focus, confidence, and steady movement.",
        releaseDate: "2026-02-03",
        producer: "",
        country: "United States",
        cityState: "Chicago, Illinois",
        location: "Chicago, Illinois, United States",
        price: 0.99,
        previewStart: 0,
        previewEnd: 60,
        previewDuration: 60,
        donationAmount: 5,
        donationLink: "",
        cover: "assets/sample/images/easy-cover.jpg",
        audioUrl: "assets/sample/audio/easy.m4a",
        audioName: "easy.m4a",
        streaming: {},
        downloads: 0,
        earnings: 0,
        donations: 0,
        status: "approved",
        createdAt: "2026-06-08T07:00:00.000Z",
      },
    ],
    donations: [],
    transactions: [],
    analyticsArchive: [],
    auditLogs: [],
    contactMessages: [],
    visitorEvents: [],
    artistSubscribers: [],
    artistAccounts: [],
    storeManagerAccounts: [],
  };
}

/* ===================================================
   DATABASE AND FILE STORAGE

   Controls how MusicBusiness Arena reads and saves data.
   The backend prefers MongoDB when configured, with the
   local JSON file used as a fallback.

   Used by:
   - Artist uploads
   - Analytics
   - Store Manager
   - Public pages
=================================================== */
async function ensureStorage() {
  await fs.mkdir(DATA_DIR, { recursive: true });
  await fs.mkdir(path.join(UPLOAD_DIR, "images"), { recursive: true });
  await fs.mkdir(path.join(UPLOAD_DIR, "audio"), { recursive: true });
}

async function connectMongo() {
  if (!MONGODB_URI) return null;
  if (storeCollection) return storeCollection;
  if (!MongoClient) {
    throw new Error("MongoDB is configured, but the mongodb package is not installed. Run npm install.");
  }

  mongoClient = new MongoClient(MONGODB_URI);
  await mongoClient.connect();
  storeCollection = mongoClient.db(MONGODB_DB_NAME).collection(MONGODB_COLLECTION);
  await storeCollection.createIndex({ _id: 1 });
  return storeCollection;
}

/* ===================================================
   SAFE DATA MERGING AND PERMANENCE

   Controls how saved website data is protected and merged.
   This section helps prevent existing releases, artist data,
   analytics, and payment records from being erased by mistake.

   Used whenever the website saves store data.
=================================================== */
function mergeStore(store) {
  return {
    ...defaultStore(),
    ...(store || {}),
    site: { ...defaultStore().site, ...(store?.site || {}) },
    artists: Array.isArray(store?.artists) ? store.artists : [],
    releases: Array.isArray(store?.releases) ? store.releases : [],
    donations: Array.isArray(store?.donations) ? store.donations : [],
    transactions: Array.isArray(store?.transactions) ? store.transactions : [],
    analyticsArchive: Array.isArray(store?.analyticsArchive) ? store.analyticsArchive : [],
    auditLogs: Array.isArray(store?.auditLogs) ? store.auditLogs : [],
    contactMessages: Array.isArray(store?.contactMessages) ? store.contactMessages : [],
    visitorEvents: Array.isArray(store?.visitorEvents) ? store.visitorEvents : [],
    artistSubscribers: Array.isArray(store?.artistSubscribers) ? store.artistSubscribers : [],
    artistAccounts: Array.isArray(store?.artistAccounts) ? store.artistAccounts : [],
    storeManagerAccounts: Array.isArray(store?.storeManagerAccounts) ? store.storeManagerAccounts : [],
  };
}

function cloneValue(value) {
  return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function hasSavedValue(value) {
  if (value === undefined || value === null) return false;
  return true;
}

function mergeSavedValue(existing, incoming, key = "", options = {}) {
  if (!hasSavedValue(incoming)) return cloneValue(existing);

  const protectAllNumbers = options.protectAllNumbers || PROTECTED_ANALYTICS_OBJECTS.has(key);
  if (typeof incoming === "number" && (protectAllNumbers || PROTECTED_ANALYTICS_FIELDS.has(key))) {
    if (options.allowAnalyticsReset) return incoming;
    return Math.max(Number(existing || 0), incoming);
  }

  if (key === "downloaded") return Boolean(existing) || Boolean(incoming);

  if (isPlainObject(incoming)) {
    const source = isPlainObject(existing) ? existing : {};
    const merged = { ...cloneValue(source) };
    Object.entries(incoming).forEach(([childKey, childValue]) => {
      merged[childKey] = mergeSavedValue(source[childKey], childValue, childKey, {
        ...options,
        protectAllNumbers,
      });
    });
    return merged;
  }

  if (Array.isArray(incoming)) return incoming.length ? cloneValue(incoming) : cloneValue(existing || []);
  return cloneValue(incoming);
}

function mergeEntityLists(existingList, incomingList, options = {}) {
  const deletedIds = new Set((options.deletedIds || []).map(String));
  const incomingById = new Map(
    (Array.isArray(incomingList) ? incomingList : [])
      .filter((item) => item?.id)
      .map((item) => [String(item.id), item])
  );
  const merged = [];

  (Array.isArray(existingList) ? existingList : []).forEach((existing) => {
    const id = String(existing?.id || "");
    if (!id || deletedIds.has(id)) return;
    const incoming = incomingById.get(id);
    merged.push(incoming ? mergeSavedValue(existing, incoming, "", options) : cloneValue(existing));
    incomingById.delete(id);
  });

  incomingById.forEach((incoming, id) => {
    if (!deletedIds.has(id)) merged.push(cloneValue(incoming));
  });
  return merged;
}

function applyExplicitClears(store, clears = []) {
  for (const clear of Array.isArray(clears) ? clears : []) {
    const collectionName = clear?.collection;
    const entityId = String(clear?.id || "");
    const fields = Array.isArray(clear?.fields) ? clear.fields : [];
    let entity = null;
    if (collectionName === "site") {
      entity = store.site;
    } else if (entityId && ["artists", "releases"].includes(collectionName)) {
      entity = (store[collectionName] || []).find((item) => String(item.id) === entityId);
    }
    if (!entity) continue;
    const clearValue = Object.prototype.hasOwnProperty.call(clear, "value")
      ? clear.value
      : "";
    fields.forEach((field) => {
      if (typeof field === "string" && /^[a-zA-Z0-9_]+$/.test(field)) {
        entity[field] = cloneValue(clearValue);
      }
    });
  }
}

function archivedAnalyticsRecord(entity, entityType) {
  const isArtist = entityType === "artist";
  const analytics = {};
  PROTECTED_ANALYTICS_FIELDS.forEach((field) => {
    if (Object.prototype.hasOwnProperty.call(entity, field)) {
      analytics[field] = Number(entity[field] || 0);
    }
  });
  PROTECTED_ANALYTICS_OBJECTS.forEach((field) => {
    if (isPlainObject(entity[field])) analytics[field] = cloneValue(entity[field]);
  });
  return {
    id: `${entityType}-analytics-${entity.id}`,
    entityType,
    artistId: isArtist ? entity.id : entity.artistId,
    releaseId: isArtist ? "" : entity.id,
    title: isArtist ? entity.name || "Artist" : entity.title || "Untitled song",
    price: Number(entity.price || 0),
    ...analytics,
    archivedAt: new Date().toISOString(),
  };
}

function archiveDeletedAnalytics(existing, deletedArtistIds, deletedReleaseIds) {
  const archive = cloneValue(existing.analyticsArchive || []);
  const saveRecord = (entity, entityType) => {
    const snapshot = archivedAnalyticsRecord(entity, entityType);
    const index = archive.findIndex((item) => item.id === snapshot.id);
    if (index >= 0) archive[index] = mergeSavedValue(archive[index], snapshot);
    else archive.push(snapshot);
  };

  (existing.artists || []).forEach((artist) => {
    if (deletedArtistIds.has(String(artist.id))) saveRecord(artist, "artist");
  });
  (existing.releases || []).forEach((release) => {
    if (deletedReleaseIds.has(String(release.id))) saveRecord(release, "release");
  });
  return archive;
}

function withoutClientAnalytics(store) {
  const sanitized = cloneValue(store || {});
  for (const collectionName of ["artists", "releases"]) {
    for (const entity of sanitized[collectionName] || []) {
      PROTECTED_ANALYTICS_FIELDS.forEach((field) => delete entity[field]);
      PROTECTED_ANALYTICS_OBJECTS.forEach((field) => delete entity[field]);
    }
  }
  sanitized.donations = [];
  sanitized.transactions = [];
  sanitized.analyticsArchive = [];
  sanitized.auditLogs = [];
  sanitized.contactMessages = [];
  sanitized.visitorEvents = [];
  sanitized.artistSubscribers = [];
  return sanitized;
}

function withoutAnalyticsClears(clears) {
  return (Array.isArray(clears) ? clears : []).map((clear) => ({
    ...clear,
    fields: (Array.isArray(clear?.fields) ? clear.fields : []).filter(
      (field) => !PROTECTED_ANALYTICS_FIELDS.has(field) && !PROTECTED_ANALYTICS_OBJECTS.has(field)
    ),
  }));
}

function mergePersistentStore(existingStore, incomingStore, options = {}) {
  const existing = mergeStore(existingStore);
  const incoming = incomingStore && typeof incomingStore === "object" ? incomingStore : {};
  const deletions = options.deletions || {};
  const deletedArtistIds = new Set((deletions.artistIds || []).map(String));
  const deletedReleaseIds = new Set((deletions.releaseIds || []).map(String));

  for (const release of existing.releases || []) {
    if (deletedArtistIds.has(String(release.artistId || ""))) deletedReleaseIds.add(String(release.id || ""));
  }

  const analyticsArchive = options.archiveDeletedAnalytics
    ? archiveDeletedAnalytics(existing, deletedArtistIds, deletedReleaseIds)
    : options.allowAnalyticsReset && Array.isArray(incoming.analyticsArchive)
      ? cloneValue(incoming.analyticsArchive)
      : cloneValue(existing.analyticsArchive || []);

  const merged = {
    ...mergeSavedValue(existing, incoming, "", options),
    site: mergeSavedValue(existing.site, incoming.site || {}, "site", options),
    artists: mergeEntityLists(existing.artists, incoming.artists || [], {
      ...options,
      deletedIds: [...deletedArtistIds],
    }),
    releases: mergeEntityLists(existing.releases, incoming.releases || [], {
      ...options,
      deletedIds: [...deletedReleaseIds],
    }),
    donations: mergeEntityLists(existing.donations, incoming.donations || [], options),
    transactions: mergeEntityLists(existing.transactions, incoming.transactions || [], options),
    auditLogs: mergeEntityLists(existing.auditLogs, incoming.auditLogs || [], options),
    visitorEvents: mergeEntityLists(existing.visitorEvents, incoming.visitorEvents || [], options),
    artistSubscribers: mergeEntityLists(existing.artistSubscribers, incoming.artistSubscribers || [], options),
    artistAccounts: mergeEntityLists(existing.artistAccounts, incoming.artistAccounts || [], options),
    storeManagerAccounts: mergeEntityLists(existing.storeManagerAccounts, incoming.storeManagerAccounts || [], options),
    analyticsArchive,
  };

  applyExplicitClears(merged, options.clears);
  return mergeStore(merged);
}

async function readStore() {
  await ensureStorage();
  if (cachedStore) return cloneValue(cachedStore);

  const collection = await connectMongo();
  if (collection) {
    const document = await collection.findOne({ _id: STORE_DOCUMENT_ID });
    const store = mergeStore(document?.store);
    if (!store.artists.length && !store.releases.length) {
      const seededStore = defaultStore();
      await bootstrapOwnerAccounts(seededStore);
      await collection.updateOne(
        { _id: STORE_DOCUMENT_ID },
        {
          $set: {
            store: seededStore,
            updatedAt: new Date(),
          },
          $setOnInsert: {
            createdAt: new Date(),
          },
        },
        { upsert: true }
      );
      cachedStore = mergeStore(seededStore);
      return cloneValue(cachedStore);
    }
    const beforeBootstrap = JSON.stringify(store.artistAccounts || []) + JSON.stringify(store.storeManagerAccounts || []);
    await bootstrapOwnerAccounts(store);
    const afterBootstrap = JSON.stringify(store.artistAccounts || []) + JSON.stringify(store.storeManagerAccounts || []);
    if (beforeBootstrap !== afterBootstrap) {
      await collection.updateOne(
        { _id: STORE_DOCUMENT_ID },
        {
          $set: {
            store,
            updatedAt: new Date(),
          },
          $setOnInsert: {
            createdAt: new Date(),
          },
        },
        { upsert: true }
      );
    }
    cachedStore = store;
    return cloneValue(store);
  }

  try {
    const content = await fs.readFile(DB_FILE, "utf8");
    const store = mergeStore(JSON.parse(content));
    const beforeBootstrap = JSON.stringify(store.artistAccounts || []) + JSON.stringify(store.storeManagerAccounts || []);
    await bootstrapOwnerAccounts(store);
    const afterBootstrap = JSON.stringify(store.artistAccounts || []) + JSON.stringify(store.storeManagerAccounts || []);
    if (beforeBootstrap !== afterBootstrap) await fs.writeFile(DB_FILE, JSON.stringify(store, null, 2));
    cachedStore = store;
    return cloneValue(cachedStore);
  } catch {
    cachedStore = defaultStore();
    await bootstrapOwnerAccounts(cachedStore);
    await fs.writeFile(DB_FILE, JSON.stringify(cachedStore, null, 2));
    return cloneValue(cachedStore);
  }
}

async function persistStore(store) {
  await ensureStorage();
  const normalized = mergeStore(store);
  const collection = await connectMongo();
  if (collection) {
    await collection.updateOne(
      { _id: STORE_DOCUMENT_ID },
      {
        $set: {
          store: normalized,
          updatedAt: new Date(),
        },
        $setOnInsert: {
          createdAt: new Date(),
        },
      },
      { upsert: true }
    );
    cachedStore = cloneValue(normalized);
    return cloneValue(normalized);
  }

  await fs.writeFile(DB_FILE, JSON.stringify(normalized, null, 2));
  cachedStore = cloneValue(normalized);
  return cloneValue(normalized);
}

async function writeStore(store) {
  const snapshot = cloneValue(store);
  let saved;
  storeWriteQueue = storeWriteQueue.catch(() => {}).then(async () => {
    const existing = await readStore();
    saved = await persistStore(mergePersistentStore(existing, snapshot));
  });
  await storeWriteQueue;
  return cloneValue(saved);
}

async function mergeAndWriteStore(incomingStore, options = {}) {
  const incoming = cloneValue(incomingStore || {});
  let saved;
  storeWriteQueue = storeWriteQueue.catch(() => {}).then(async () => {
    const existing = await readStore();
    saved = await persistStore(mergePersistentStore(existing, incoming, options));
  });
  await storeWriteQueue;
  return cloneValue(saved);
}

async function mutateStore(mutator) {
  let result;
  storeWriteQueue = storeWriteQueue.catch(() => {}).then(async () => {
    const store = await readStore();
    result = await mutator(store);
    await persistStore(store);
  });
  await storeWriteQueue;
  return result;
}

function readRequestBody(request) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;

    request.on("data", (chunk) => {
      size += chunk.length;
      if (size > 700 * 1024 * 1024) {
        reject(new Error("Upload is too large for this local prototype."));
        request.destroy();
        return;
      }
      chunks.push(chunk);
    });

    request.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    request.on("error", reject);
  });
}

function readRequestBuffer(request, maxBytes = 300 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;

    request.on("data", (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(new Error("The selected file is too large. The maximum upload size is 300 MB."));
        request.destroy();
        return;
      }
      chunks.push(chunk);
    });
    request.on("end", () => resolve(Buffer.concat(chunks)));
    request.on("error", reject);
  });
}

function parseRequestBody(bodyText, request) {
  const contentType = String(request.headers["content-type"] || "").toLowerCase();
  if (!bodyText) return {};
  if (contentType.includes("application/x-www-form-urlencoded")) {
    return Object.fromEntries(new URLSearchParams(bodyText).entries());
  }
  return JSON.parse(bodyText);
}

function slugify(value) {
  return String(value || "musicbusiness")
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 80);
}

function extensionForMime(mimeType, fallback = ".bin") {
  return (
    {
      "image/jpeg": ".jpg",
      "image/png": ".png",
      "image/webp": ".webp",
      "image/svg+xml": ".svg",
      "audio/mpeg": ".mp3",
      "audio/mp3": ".mp3",
      "audio/wav": ".wav",
      "audio/x-wav": ".wav",
      "audio/mp4": ".m4a",
      "audio/aac": ".aac",
      "audio/ogg": ".ogg",
    }[mimeType] || fallback
  );
}

/* ===================================================
   UPLOAD FILE SAVING

   Saves uploaded images and audio files into the uploads
   folder and returns the public URL used by the website.

   Used by:
   - Artwork uploads
   - Song file uploads
   - Artist profile images
=================================================== */
async function saveDataUrl(dataUrl, folder, preferredName) {
  if (!dataUrl || !String(dataUrl).startsWith("data:")) return dataUrl || "";

  const match = String(dataUrl).match(/^data:([^;]+);base64,(.+)$/);
  if (!match) return "";

  const mimeType = match[1];
  const extension = extensionForMime(mimeType, path.extname(preferredName));
  const baseName = slugify(path.basename(preferredName || "upload", path.extname(preferredName || "")));
  const filename = `${Date.now()}-${baseName}${extension}`;
  const relativeFile = path.join("uploads", folder, filename).replace(/\\/g, "/");
  const absoluteFile = path.join(UPLOAD_DIR, folder, filename);

  await fs.mkdir(path.dirname(absoluteFile), { recursive: true });
  await fs.writeFile(absoluteFile, Buffer.from(match[2], "base64"));

  return relativeFile;
}

async function normalizeUploads(store) {
  store = store && typeof store === "object" ? store : {};
  const normalized = {
    site: { ...(store.site || {}) },
    artists: Array.isArray(store.artists) ? store.artists.map((artist) => ({ ...artist })) : [],
    releases: Array.isArray(store.releases) ? store.releases.map((release) => ({ ...release })) : [],
    donations: Array.isArray(store.donations) ? store.donations : [],
    transactions: Array.isArray(store.transactions) ? store.transactions : [],
    analyticsArchive: Array.isArray(store.analyticsArchive) ? store.analyticsArchive : [],
    artistAccounts: Array.isArray(store.artistAccounts) ? store.artistAccounts : [],
    storeManagerAccounts: Array.isArray(store.storeManagerAccounts) ? store.storeManagerAccounts : [],
  };

  if (normalized.site.logo !== undefined) normalized.site.logo = await saveDataUrl(normalized.site.logo, "images", "musicbusiness-logo.png");
  if (normalized.site.favicon !== undefined) normalized.site.favicon = await saveDataUrl(normalized.site.favicon, "images", "mba-favicon.png");

  const previousArtists = normalized.artists.length
    ? new Map(((await readStore()).artists || []).map((artist) => [artist.id, artist])) : new Map();
  for (const artist of normalized.artists) {
    if (artist.photo !== undefined) artist.photo = await saveDataUrl(artist.photo, "images", `${artist.name || "artist"}-photo.jpg`);
    if (artist.banner !== undefined) artist.banner = await saveProfileBanner(artist.banner, previousArtists.get(artist.id)?.banner, {
      loadLocal: async (value) => {
        const relative = value.replace(/^\//, "");
        const base = relative.startsWith("uploads/images/") ? UPLOAD_DIR : ROOT;
        const file = path.resolve(base, base === UPLOAD_DIR ? relative.slice("uploads/".length) : relative);
        const permitted = base === UPLOAD_DIR ? path.join(UPLOAD_DIR, "images") : path.join(ROOT, "assets");
        if (!file.startsWith(permitted + path.sep)) throw new Error("Upload the banner image first.");
        const stat = await fs.stat(file);
        if (stat.size > 20 * 1024 * 1024) throw new Error("Banner too large.");
        return fs.readFile(file);
      },
      save: (data) => saveDataUrl(data, "images", `${artist.name || "artist"}-banner.jpg`),
    });
  }

  for (const release of normalized.releases) {
    if (release.cover !== undefined) release.cover = await saveDataUrl(release.cover, "images", `${release.title || "release"}-cover.jpg`);
    if (Array.isArray(release.tracks)) {
      release.tracks = await Promise.all(
        release.tracks.map(async (track, index) => {
          const nextTrack = { ...track, order: Number(track.order || index + 1) };
          nextTrack.audioUrl = await saveDataUrl(
            nextTrack.audioData || nextTrack.audioUrl,
            "audio",
            nextTrack.audioName || `${release.title || "track"}-${index + 1}.mp3`
          );
          nextTrack.audioData = "";
          return nextTrack;
        })
      );
    }
    if (release.audioData !== undefined || release.audioUrl !== undefined) {
      release.audioUrl = await saveDataUrl(
        release.audioData || release.audioUrl,
        "audio",
        release.audioName || `${release.title || "song"}.mp3`
      );
      release.audioData = "";
    }
  }

  return normalized;
}

function sendJson(response, status, payload) {
  response.writeHead(status, {
    "Access-Control-Allow-Headers": "Content-Type, X-MBA-Artist-Id",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Origin": "*",
    "Content-Type": "application/json; charset=utf-8",
  });
  response.end(JSON.stringify(payload));
}

function validPlatformKey(value) {
  const key = String(value || "");
  return /^[a-zA-Z0-9_-]{1,64}$/.test(key) && !["__proto__", "constructor", "prototype"].includes(key);
}

/* ===================================================
   ANALYTICS RECORDING

   Updates visits, download counts, streaming clicks, and
   platform-specific click records.

   Used by:
   - Artist Dashboard analytics
   - Store Manager analytics
   - Listen and download pages
=================================================== */
async function recordStreamingClick(request, response) {
  const bodyText = await readRequestBody(request);
  const body = bodyText ? JSON.parse(bodyText) : {};
  const releaseId = String(body.releaseId || "");
  const platformKey = String(body.platformKey || "");

  if (!releaseId || !validPlatformKey(platformKey)) {
    sendJson(response, 400, { error: "A valid release and platform are required." });
    return;
  }

  const result = await mutateStore((store) => {
    const release = (store.releases || []).find((item) => item.id === releaseId);
    if (!release) return null;
    release.streamingClicks = Number(release.streamingClicks || 0) + 1;
    release.platformClicks = {
      ...(release.platformClicks || {}),
      [platformKey]: Number(release.platformClicks?.[platformKey] || 0) + 1,
    };
    return {
      streamingClicks: release.streamingClicks,
      platformClicks: release.platformClicks,
    };
  });

  if (!result) {
    sendJson(response, 404, { error: "Release not found." });
    return;
  }
  sendJson(response, 200, {
    ok: true,
    releaseId,
    platformKey,
    streamingClicks: result.streamingClicks,
    platformClicks: result.platformClicks,
  });
}

const ALLOWED_ANALYTICS_INCREMENTS = {
  artist: new Set(["artistPageVisits", "downloadPageVisits", "musicPageVisits", "profileViews", "videoPageVisits"]),
  release: new Set(["plays", "views"]),
};

async function incrementAnalytics(request, response) {
  const bodyText = await readRequestBody(request);
  const body = bodyText ? JSON.parse(bodyText) : {};
  const entityType = String(body.entityType || "");
  const entityId = String(body.entityId || "");
  const field = String(body.field || "");
  const allowedFields = ALLOWED_ANALYTICS_INCREMENTS[entityType];

  if (!entityId || !allowedFields?.has(field)) {
    sendJson(response, 400, { error: "A valid analytics entity and field are required." });
    return;
  }

  const result = await mutateStore((store) => {
    const collection = entityType === "artist" ? store.artists : store.releases;
    const entity = (collection || []).find((item) => String(item.id) === entityId);
    if (!entity) return null;
    entity[field] = Number(entity[field] || 0) + 1;
    return { value: entity[field] };
  });

  if (!result) {
    sendJson(response, 404, { error: "Analytics entity not found." });
    return;
  }

  sendJson(response, 200, { ok: true, entityType, entityId, field, value: result.value });
}

function ownerAnalyticsName() {
  return envValue("OWNER_MANAGER_DISPLAY_NAME") || OWNER_ARTIST_NAME;
}

function visitorDevice(userAgent) {
  const ua = String(userAgent || "");
  const device = /ipad|tablet/i.test(ua) ? "Tablet" : /mobile|iphone|android/i.test(ua) ? "Mobile" : "Desktop";
  const browser = /edg\//i.test(ua) ? "Edge" : /opr\//i.test(ua) ? "Opera" : /chrome|crios/i.test(ua) ? "Chrome" : /firefox|fxios/i.test(ua) ? "Firefox" : /safari/i.test(ua) ? "Safari" : "Other";
  const operatingSystem = /iphone|ipad|ios/i.test(ua) ? "iOS" : /android/i.test(ua) ? "Android" : /windows/i.test(ua) ? "Windows" : /macintosh|mac os/i.test(ua) ? "macOS" : /linux/i.test(ua) ? "Linux" : "Other";
  return { device, browser, operatingSystem, deviceFamily: /\biphone\b/i.test(ua) ? "iPhone" : "" };
}

async function recordVisitorEvent(request, response, internal) {
  // Existing player and link integrations post here. Page views come from the
  // HTML response and server-observed operations have their own event hooks.
  const origin = requestOrigin(request);
  if (request.headers.origin !== origin &&
      !(origin === "https://musicbusinessarena.com" && request.headers.origin === "https://www.musicbusinessarena.com")) {
    return sendJson(response, 403, { error: "Same-origin request required." });
  }
  let size = 0;
  const chunks = [];
  for await (const chunk of request) {
    size += chunk.length;
    if (size > 16000) return sendJson(response, 413, { error: "Activity request too large." });
    chunks.push(chunk);
  }
  let data;
  try { data = JSON.parse(Buffer.concat(chunks)); } catch {}
  if (!data || typeof data !== "object") return sendJson(response, 400, { error: "Invalid activity request." });
  trafficMonitor.clientActivity(request, data, internal);
  sendJson(response, 202, { ok: true });
}

/* ===================================================
   AUTHENTICATION, PASSWORDS, AND SESSIONS

   Controls cookies, password hashing, login sessions, and
   route protection for artists and Store Managers.

   Artist sessions and Store Manager sessions are separate.
=================================================== */
function parseCookies(cookieHeader = "") {
  return cookieHeader.split(";").reduce((cookies, part) => {
    const [name, ...valueParts] = part.trim().split("=");
    if (!name) return cookies;
    cookies[name] = decodeURIComponent(valueParts.join("=") || "");
    return cookies;
  }, {});
}

function normalizeEmail(value) {
  return String(value || "").trim().toLowerCase();
}

function normalizeArtistName(value) {
  return String(value || "").trim().replace(/\s+/g, " ");
}

function publicAccount(account) {
  if (!account) return null;
  return {
    id: account.id,
    artistId: account.artistId,
    artistName: account.artistName,
    email: account.email,
    emailVerified: Boolean(account.emailVerified),
    role: account.role || "artist",
    createdAt: account.createdAt || "",
  };
}

function managerStore(store) {
  const { artistAccounts, storeManagerAccounts, ...visible } = store;
  return visible;
}

function publicStore(store) {
  const sanitized = cloneValue(store || {});
  const subscriberCounts = (sanitized.artistSubscribers || []).reduce((counts, subscriber) => {
    if (subscriber?.status === "unsubscribed") return counts;
    const artistId = String(subscriber?.artistId || "");
    if (!artistId) return counts;
    counts.set(artistId, (counts.get(artistId) || 0) + 1);
    return counts;
  }, new Map());
  delete sanitized.artistAccounts;
  delete sanitized.storeManagerAccounts;
  delete sanitized.auditLogs;
  delete sanitized.contactMessages;
  delete sanitized.visitorEvents;
  delete sanitized.artistSubscribers;
  delete sanitized.transactions;
  const suspendedArtists = new Set(sanitized.artists.filter((artist) => artist.status === "suspended").map((artist) => artist.id));
  sanitized.releases = (sanitized.releases || []).filter((release) => release.status === "approved" && !suspendedArtists.has(release.artistId))
    .map((release) => ({ ...release, purchasePricing: releasePurchasePricing(release) }));
  if (sanitized.site) delete sanitized.site.subscriberTemplates;
  sanitized.artists = (sanitized.artists || []).map((artist) => {
    const publicArtist = { ...artist };
    publicArtist.subscriberCount = subscriberCounts.get(String(publicArtist.id || "")) || 0;
    delete publicArtist.stripeAccountId;
    delete publicArtist.stripeAccountStatus;
    delete publicArtist.stripeChargesEnabled;
    delete publicArtist.stripePayoutsEnabled;
    delete publicArtist.stripeDetailsSubmitted;
    delete publicArtist.stripeRequirementsDue;
    delete publicArtist.stripeLastCheckedAt;
    return publicArtist;
  });
  return sanitized;
}

function artistScopedStore(store, artistId) {
  const scoped = publicStore(store);
  scoped.artists = (scoped.artists || []).filter((artist) => String(artist.id) === String(artistId));
  scoped.releases = cloneValue(store.releases || []).filter((release) => String(release.artistId) === String(artistId));
  scoped.transactions = cloneValue((store.transactions || []).filter((transaction) => String(transaction.artistId) === String(artistId)));
  scoped.analyticsArchive = (scoped.analyticsArchive || []).filter((item) => String(item.artistId) === String(artistId));
  scoped.donations = (scoped.donations || []).filter((donation) => String(donation.artistId) === String(artistId));
  return scoped;
}

function hashToken(value) {
  return crypto.createHash("sha256").update(String(value || "")).digest("hex");
}

function randomToken() {
  return crypto.randomBytes(32).toString("base64url");
}

function passwordHash(password) {
  return new Promise((resolve, reject) => {
    const salt = crypto.randomBytes(16).toString("base64url");
    crypto.scrypt(String(password || ""), salt, 64, (error, derivedKey) => {
      if (error) reject(error);
      else resolve(`scrypt:${salt}:${derivedKey.toString("base64url")}`);
    });
  });
}

function verifyPassword(password, storedHash) {
  return new Promise((resolve) => {
    const [method, salt, hash] = String(storedHash || "").split(":");
    if (method !== "scrypt" || !salt || !hash) {
      resolve(false);
      return;
    }
    crypto.scrypt(String(password || ""), salt, 64, (error, derivedKey) => {
      if (error) {
        resolve(false);
        return;
      }
      const submitted = Buffer.from(derivedKey.toString("base64url"));
      const expected = Buffer.from(hash);
      resolve(submitted.length === expected.length && crypto.timingSafeEqual(submitted, expected));
    });
  });
}

function artistSessionCookieName(artistId = "") {
  if (!artistId) return ARTIST_SESSION_COOKIE_NAME;
  const suffix = crypto.createHash("sha256").update(String(artistId)).digest("hex").slice(0, 24);
  return `${ARTIST_SESSION_COOKIE_PREFIX}${suffix}`;
}

function artistSessionCookie(sessionId, options = {}) {
  const maxAge = options.clear ? 0 : ARTIST_SESSION_MAX_AGE_SECONDS;
  const expires = options.clear
    ? new Date(0)
    : new Date(Date.now() + ARTIST_SESSION_MAX_AGE_SECONDS * 1000);
  const parts = [
    `${artistSessionCookieName(options.artistId)}=${encodeURIComponent(sessionId || "")}`,
    "HttpOnly",
    "Path=/",
    "SameSite=Lax",
    `Max-Age=${maxAge}`,
    `Expires=${expires.toUTCString()}`,
  ];
  if (isProduction) parts.push("Secure");
  return parts.join("; ");
}

function encodeSessionPayload(payload) {
  return Buffer.from(JSON.stringify(payload)).toString("base64url");
}

function signSessionPayload(encodedPayload) {
  return crypto
    .createHmac("sha256", SESSION_SIGNING_SECRET)
    .update(encodedPayload)
    .digest("base64url");
}

function signedArtistSessionToken(session) {
  const encodedPayload = encodeSessionPayload(session);
  return `${encodedPayload}.${signSessionPayload(encodedPayload)}`;
}

function verifySignedSessionToken(token, expectedRole) {
  const [encodedPayload, signature] = String(token || "").split(".");
  if (!encodedPayload || !signature) return null;
  const expectedSignature = signSessionPayload(encodedPayload);
  const submitted = Buffer.from(signature);
  const expected = Buffer.from(expectedSignature);
  if (submitted.length !== expected.length || !crypto.timingSafeEqual(submitted, expected)) return null;
  try {
    const session = JSON.parse(Buffer.from(encodedPayload, "base64url").toString("utf8"));
    if (!session || session.role !== expectedRole) return null;
    return session;
  } catch {
    return null;
  }
}

function verifySignedArtistSessionToken(token) {
  const session = verifySignedSessionToken(token, "artist");
  if (!session) return null;
  try {
    if (!session.accountId || !session.artistId) return null;
    return session;
  } catch {
    return null;
  }
}

function cleanupArtistSessions() {
  for (const [sessionId, session] of artistSessions.entries()) {
    if (!session || !session.accountId || !session.artistId || session.role !== "artist") {
      artistSessions.delete(sessionId);
    }
  }
}

function createArtistSession(account) {
  cleanupArtistSessions();
  const session = {
    accountId: account.id,
    artistId: account.artistId,
    role: "artist",
    createdAt: Date.now(),
    persistent: true,
  };
  const sessionId = signedArtistSessionToken(session);
  artistSessions.set(sessionId, session);
  return sessionId;
}

function requestedArtistId(request) {
  const headerValue = String(request.headers["x-mba-artist-id"] || "").trim();
  if (headerValue) return headerValue;
  try {
    return String(new URL(request.url, `http://${request.headers.host || "localhost"}`).searchParams.get("artist") || "").trim();
  } catch {
    return "";
  }
}

function getArtistSession(request) {
  cleanupArtistSessions();
  const cookies = parseCookies(request.headers.cookie || "");
  const artistId = requestedArtistId(request);
  const cookieName = artistSessionCookieName(artistId);
  const sessionId = cookies[cookieName];
  if (!sessionId) return null;
  const session = artistSessions.get(sessionId) || verifySignedArtistSessionToken(sessionId);
  if (!session) return null;
  if (!session.accountId || !session.artistId || session.role === "store-manager") {
    artistSessions.delete(sessionId);
    return null;
  }
  if (artistId && String(session.artistId) !== artistId) return null;
  artistSessions.set(sessionId, session);
  return { sessionId, session, cookieName, requestedArtistId: artistId };
}

function responseHeaders(extra = {}) {
  return {
    "Access-Control-Allow-Headers": "Content-Type, X-MBA-Artist-Id",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Origin": "*",
    "Content-Type": "application/json; charset=utf-8",
    ...extra,
  };
}

function sendJsonWithHeaders(response, status, payload, headers = {}) {
  response.writeHead(status, responseHeaders(headers));
  response.end(JSON.stringify(payload));
}

function tokenUrl(request, pathname, token) {
  return `${requestOrigin(request)}${pathname}?token=${encodeURIComponent(token)}`;
}

async function sendArtistEmail(to, subject, body) {
  if (RESEND_API_KEY) {
    try {
      const response = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${RESEND_API_KEY}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          from: ARTIST_EMAIL_FROM,
          to: [to],
          subject,
          text: body,
        }),
      });
      if (response.ok) return;
      console.warn(`[Artist email] Resend failed with ${response.status}: ${await response.text()}`);
    } catch (error) {
      console.warn(`[Artist email] Resend request failed: ${error.message}`);
    }
  }
  // Development fallback: the link remains visible in server logs until email provider env vars are configured.
  console.log(`[Artist email] To: ${to}\nSubject: ${subject}\n${body}`);
}

function contactInquiryLabel(inquiryType) {
  return {
    general: "General Inquiry",
    copyright: "Copyright / DMCA",
    artistSupport: "Artist Support",
    payout: "Payout / Download Support",
    technical: "Technical Issue",
  }[inquiryType] || "General Inquiry";
}

function normalizeContactInquiryType(value) {
  const key = String(value || "").trim().toLowerCase();
  if (["copyright", "dmca", "copyright-dmca", "copyright_dmca"].includes(key)) return "copyright";
  if (["artist", "artist-support", "artist_support", "support"].includes(key)) return "artistSupport";
  if (["payout", "download", "payment", "payout-download", "payout_download"].includes(key)) return "payout";
  if (["technical", "tech", "bug", "technical-issue", "technical_issue"].includes(key)) return "technical";
  return "general";
}

function inferContactInquiryType(inquiryType, subject, message) {
  const explicitType = normalizeContactInquiryType(inquiryType);
  if (explicitType !== "general") return explicitType;
  const text = `${subject || ""} ${message || ""}`.toLowerCase();
  if (/\b(dmca|copyright|infringement|takedown|stolen|unauthorized)\b/.test(text)) return "copyright";
  if (/\b(artist|profile|upload|account|login|password|song|beat|instrumental)\b/.test(text)) return "artistSupport";
  if (/\b(payout|payment|stripe|paid|download|refund|purchase|money|earning|revenue)\b/.test(text)) return "payout";
  if (/\b(error|bug|broken|technical|website|page|not working|issue)\b/.test(text)) return "technical";
  return "general";
}

function contactRecipientForType(inquiryType) {
  return {
    general: CONTACT_GENERAL_EMAIL,
    copyright: CONTACT_COPYRIGHT_EMAIL,
    artistSupport: CONTACT_ARTIST_SUPPORT_EMAIL,
    payout: CONTACT_PAYOUT_EMAIL,
    technical: CONTACT_TECHNICAL_EMAIL,
  }[inquiryType] || CONTACT_GENERAL_EMAIL;
}

function contactAutoReplyBody({ name, inquiryType, inquiryLabel, subject }) {
  const greeting = name ? `Hello ${name},` : "Hello,";
  const baseLines = [
    greeting,
    "",
    "Thank you for contacting MusicBusiness Arena. We received your message and routed it to the correct support channel.",
    "",
    `Inquiry Type: ${inquiryLabel}`,
    `Subject: ${subject}`,
    "",
  ];

  const typeLines = {
    general: [
      "Our team will review your message and reply if more information is needed.",
      "If your message is about a specific artist, release, download, payment, or account, please keep the artist name, song title, page link, and any receipt or screenshot available so we can review it faster.",
    ],
    copyright: [
      "We received your copyright / DMCA message. MusicBusiness Arena will review copyright reports under the platform policies and applicable notice-and-takedown procedures.",
      "Please keep the exact artist name, song or video title, public page link, proof of ownership or authorization, and any supporting documents available. If more information is needed, the platform may ask you for those details before taking action.",
      "If the report concerns content uploaded by an artist, the platform may notify the artist/uploader and give them a chance to respond. MusicBusiness Arena may hide, reject, remove, suspend, or delete content or accounts when appropriate, but this confirmation email is not a final decision on the claim.",
      "For privacy and security, MusicBusiness Arena does not automatically share private artist account details from this public contact form.",
    ],
    artistSupport: [
      "For artist account, upload, release, beat, instrumental, video, streaming link, download, login, or profile questions, please also check your Artist Dashboard for the latest account and release status.",
      "If your question is about a specific release, include the release title and the page link when replying. Our team will review your message and reply if account-specific help is needed.",
    ],
    payout: [
      "We received your payout / download-support message. Please check your Artist Dashboard for your current downloads, earnings, Stripe status, and payout information.",
      "MusicBusiness Arena generally processes artist payouts according to the platform payout policy. If an eligible payout is still pending, please allow normal processing time. Bank, Stripe, and business-day timing can sometimes take a few days after payout processing begins.",
      "If you believe a payout is missing, please keep the artist name, registered artist email, release title, download/payment details, and any Stripe or receipt information available. Our team will review the account record before giving a payout-specific answer.",
      "For security, detailed payout decisions are not sent from the public contact form unless the artist account can be verified.",
    ],
    technical: [
      "For technical issues, our team will review the page, account, or feature you reported.",
      "If possible, keep a screenshot, the exact page link, your device/browser, and the steps that caused the issue available in case we need more information.",
    ],
  }[inquiryType] || [];

  return [
    ...baseLines,
    ...typeLines,
    "",
    "MusicBusiness Arena",
    "https://musicbusinessarena.com",
  ].join("\n");
}

function escapeEmailHtml(value) {
  return String(value || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function emailTextToHtml(value) {
  return String(value || "")
    .split(/\n{2,}/)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean)
    .map((paragraph) => `<p>${escapeEmailHtml(paragraph).replace(/\n/g, "<br>")}</p>`)
    .join("");
}

async function sendContactEmail(to, subject, body, replyTo, htmlBody = "") {
  if (RESEND_API_KEY) {
    try {
      const payload = {
        from: CONTACT_EMAIL_FROM,
        to: [to],
        subject,
        text: body,
      };
      if (htmlBody) payload.html = htmlBody;
      if (replyTo) payload.reply_to = replyTo;
      const response = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${RESEND_API_KEY}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(payload),
      });
      if (response.ok) return true;
      console.warn(`[Contact email] Resend failed with ${response.status}: ${await response.text()}`);
    } catch (error) {
      console.warn(`[Contact email] Resend request failed: ${error.message}`);
    }
    return false;
  }
  console.log(`[Contact email] To: ${to}\nSubject: ${subject}\n${body}`);
  return true;
}

async function submitContactMessage(request, response) {
  const bodyText = await readRequestBody(request);
  const body = parseRequestBody(bodyText, request);
  const name = String(body.name || "").trim();
  const email = normalizeEmail(body.email);
  const subject = String(body.subject || "").trim();
  const message = String(body.message || "").trim();
  const inquiryType = inferContactInquiryType(body.inquiryType, subject, message);
  const inquiryLabel = contactInquiryLabel(inquiryType);
  const recipient = contactRecipientForType(inquiryType);

  if (!name || !email || !subject || !message) {
    sendJson(response, 400, { error: "Full name, email address, subject, and message are required." });
    return;
  }

  if (!recipient) {
    sendJson(response, 500, { error: "Contact email routing is not configured." });
    return;
  }

  const createdAt = new Date().toISOString();
  const record = {
    id: `contact-${Date.now()}-${randomToken().slice(0, 8)}`,
    name,
    email,
    inquiryType,
    inquiryLabel,
    subject,
    message,
    recipient,
    status: "pending",
    createdAt,
  };

  const emailSubject = `[${inquiryLabel}] ${subject}`;
  const emailBody = [
    "New MusicBusiness Arena contact message",
    "",
    `Inquiry Type: ${inquiryLabel}`,
    `Name: ${name}`,
    `Email: ${email}`,
    `Submitted: ${createdAt}`,
    "",
    "Subject:",
    subject,
    "",
    "Message:",
    message,
  ].join("\n");

  const delivered = await sendContactEmail(recipient, emailSubject, emailBody, email);
  record.status = delivered ? "sent" : "email_failed";
  let autoReplyDelivered = false;
  if (delivered) {
    autoReplyDelivered = await sendContactEmail(
      email,
      `We received your MusicBusiness Arena message: ${subject}`,
      contactAutoReplyBody({ name, inquiryType, inquiryLabel, subject }),
      recipient
    );
    record.autoReplyStatus = autoReplyDelivered ? "sent" : "email_failed";
  }
  await mutateStore((store) => {
    store.contactMessages = Array.isArray(store.contactMessages) ? store.contactMessages : [];
    store.contactMessages.unshift(record);
    store.contactMessages = store.contactMessages.slice(0, 500);
  });
  if (!delivered) {
    sendJson(response, 502, {
      error: "Your message was saved, but email delivery failed. Please try again later.",
      inquiryType,
    });
    return;
  }
  sendJson(response, 200, {
    ok: true,
    message: "Your message has been sent. Thank you for contacting MusicBusiness Arena.",
    inquiryType,
  });
}

async function subscribeToArtist(request, response) {
  const bodyText = await readRequestBody(request);
  const body = parseRequestBody(bodyText, request);
  const artistId = String(body.artistId || "").trim();
  const releaseId = String(body.releaseId || "").trim();
  const email = normalizeEmail(body.email);
  const sourceUrl = String(body.sourceUrl || "").trim().slice(0, 500);

  if (!artistId || !email) {
    sendJson(response, 400, { error: "Artist and email address are required." });
    return;
  }

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    sendJson(response, 400, { error: "Please enter a valid email address." });
    return;
  }

  const result = await mutateStore((store) => {
    const artist = (store.artists || []).find((item) => String(item.id) === artistId);
    if (!artist || String(artist.status || "approved").toLowerCase() !== "approved") {
      return { error: "This artist is not available for subscriptions." };
    }

    const now = new Date().toISOString();
    store.artistSubscribers = Array.isArray(store.artistSubscribers) ? store.artistSubscribers : [];
    const existing = store.artistSubscribers.find(
      (subscriber) => String(subscriber.artistId || "") === artistId && normalizeEmail(subscriber.email) === email
    );
    const release = releaseId
      ? (store.releases || []).find(
          (item) => String(item.id || "") === releaseId && String(item.artistId || "") === artistId
        )
      : null;

    if (existing) {
      const wasUnsubscribed = existing.status === "unsubscribed";
      const needsWelcomeEmail = wasUnsubscribed || !existing.welcomeEmailSentAt;
      existing.status = "active";
      existing.updatedAt = now;
      existing.lastSourceUrl = sourceUrl;
      if (releaseId) existing.lastReleaseId = releaseId;
      const completedReleases = Array.isArray(existing.completedComplimentaryListenReleaseIds)
        ? existing.completedComplimentaryListenReleaseIds.map(String)
        : [];
      return {
        ok: true,
        subscriberId: existing.id,
        alreadySubscribed: true,
        sendWelcomeEmail: needsWelcomeEmail,
        artist,
        release,
        artistName: artist.name || "this artist",
        followerCount: Number(artist.followers || artist.follows || 0),
        subscriberCount: store.artistSubscribers.filter(
          (subscriber) => String(subscriber.artistId || "") === artistId && subscriber.status !== "unsubscribed"
        ).length,
        complimentaryListenCompleted: releaseId ? completedReleases.includes(releaseId) : false,
      };
    }

    const subscriberId = `artist-subscriber-${Date.now().toString(36)}-${crypto.randomBytes(6).toString("hex")}`;
    store.artistSubscribers.push({
      id: subscriberId,
      artistId,
      artistName: artist.name || "",
      releaseId,
      email,
      sourceUrl,
      status: "active",
      consentText: "I agree to receive updates from MusicBusiness Arena about this artist.",
      completedComplimentaryListenReleaseIds: [],
      createdAt: now,
      updatedAt: now,
    });

    artist.followers = Number(artist.followers || artist.follows || 0) + 1;
    return {
      ok: true,
      subscriberId,
      alreadySubscribed: false,
      sendWelcomeEmail: true,
      artist,
      release,
      artistName: artist.name || "this artist",
      followerCount: Number(artist.followers || artist.follows || 0),
      subscriberCount: store.artistSubscribers.filter(
        (subscriber) => String(subscriber.artistId || "") === artistId && subscriber.status !== "unsubscribed"
      ).length,
      complimentaryListenCompleted: false,
    };
  });

  if (result?.error) {
    sendJson(response, 404, { error: result.error });
    return;
  }

  const welcomeEmailAttempted = Boolean(result?.sendWelcomeEmail);
  const welcomeEmailSent = welcomeEmailAttempted
    ? await sendSubscriberWelcomeEmail(request, email, result.artist, result.release)
    : false;

  if (welcomeEmailAttempted && result?.subscriberId) {
    await mutateStore((store) => {
      const subscriber = (store.artistSubscribers || []).find(
        (item) => String(item.id || "") === String(result.subscriberId)
      );
      if (!subscriber) return;
      const now = new Date().toISOString();
      subscriber.welcomeEmailLastAttemptAt = now;
      subscriber.welcomeEmailStatus = welcomeEmailSent ? "sent" : "failed";
      if (welcomeEmailSent) subscriber.welcomeEmailSentAt = now;
    });
  }

  sendJson(response, 200, {
    ok: true,
    alreadySubscribed: Boolean(result?.alreadySubscribed),
    artistName: result?.artistName || "this artist",
    followerCount: Number(result?.followerCount || result?.subscriberCount || 0),
    subscriberCount: Number(result?.subscriberCount || 0),
    complimentaryListenCompleted: Boolean(result?.complimentaryListenCompleted),
    welcomeEmailAttempted,
    welcomeEmailSent,
    message: welcomeEmailAttempted && !welcomeEmailSent
      ? `Your subscription to ${result?.artistName || "this artist"} was saved, but the welcome email could not be delivered. Check the address and try again.`
      : welcomeEmailSent
        ? `You are subscribed to ${result?.artistName || "this artist"}. Check your email for the song link.`
        : `You are already subscribed to ${result?.artistName || "this artist"}.`,
  });
}

function subscriberForComplimentaryListen(store, artistId, email) {
  const normalizedEmail = normalizeEmail(email);
  if (!artistId || !normalizedEmail) return null;
  return (store.artistSubscribers || []).find(
    (subscriber) =>
      String(subscriber.artistId || "") === String(artistId) &&
      normalizeEmail(subscriber.email) === normalizedEmail &&
      (subscriber.status || "active") !== "unsubscribed"
  );
}

function subscriberCompletedRelease(subscriber, releaseId) {
  const completed = Array.isArray(subscriber?.completedComplimentaryListenReleaseIds)
    ? subscriber.completedComplimentaryListenReleaseIds.map(String)
    : [];
  return completed.includes(String(releaseId || ""));
}

async function complimentaryListenStatus(request, response, url) {
  const artistId = String(url.searchParams.get("artistId") || "").trim();
  const releaseId = String(url.searchParams.get("releaseId") || "").trim();
  const email = normalizeEmail(url.searchParams.get("email") || "");
  const store = await readStore();
  const subscriber = subscriberForComplimentaryListen(store, artistId, email);
  sendJson(response, 200, {
    ok: true,
    registered: Boolean(subscriber),
    completed: subscriberCompletedRelease(subscriber, releaseId),
  });
}

async function completeComplimentaryListen(request, response) {
  const bodyText = await readRequestBody(request);
  const body = parseRequestBody(bodyText, request);
  const artistId = String(body.artistId || "").trim();
  const releaseId = String(body.releaseId || "").trim();
  const email = normalizeEmail(body.email);

  if (!artistId || !releaseId || !email) {
    sendJson(response, 400, { error: "Artist, release, and email are required." });
    return;
  }

  const result = await mutateStore((store) => {
    const artist = (store.artists || []).find((item) => String(item.id || "") === artistId);
    const release = (store.releases || []).find(
      (item) =>
        String(item.id || "") === releaseId &&
        String(item.artistId || "") === artistId &&
        item.releaseType !== "Beat / Instrumental" &&
        item.allowComplimentaryFullListen === true
    );
    const subscriber = subscriberForComplimentaryListen(store, artistId, email);
    if (!artist || !release) return { error: "This complimentary listen is not available." };
    if (!subscriber) return { error: "Subscribe before completing the complimentary listen." };

    subscriber.completedComplimentaryListenReleaseIds = Array.isArray(subscriber.completedComplimentaryListenReleaseIds)
      ? subscriber.completedComplimentaryListenReleaseIds.map(String)
      : [];
    if (!subscriber.completedComplimentaryListenReleaseIds.includes(releaseId)) {
      subscriber.completedComplimentaryListenReleaseIds.push(releaseId);
    }
    subscriber.lastCompletedComplimentaryListenAt = new Date().toISOString();
    subscriber.updatedAt = subscriber.lastCompletedComplimentaryListenAt;
    return { ok: true, artist, release };
  });

  if (result?.error) {
    sendJson(response, 400, { error: result.error });
    return;
  }

  sendJson(response, 200, {
    ok: true,
    completed: true,
    downloadUrl: releasePublicPath("download", result.release, result.artist),
    price: Number(result.release.price || 0),
  });
}

function subscriberReleaseUrl(request, artist, release) {
  if (!artist || !release) return "";
  const artistPart = slugify(artist.slug || artist.handle || artist.name || artist.id);
  const releasePart = slugify(release.slug || release.title || release.id);
  const type = release.downloadOnly === true || release.releaseType === "Beat / Instrumental" ? "download" : "listen";
  return `${requestOrigin(request)}/${type}/${artistPart}/${releasePart}`;
}

async function sendSubscriberWelcomeEmail(request, email, artist, release) {
  if (!email || !artist) return false;
  const artistName = artist.name || artist.handle || "this artist";
  const releaseTitle = release?.title || "the artist's music";
  const destinationUrl = release
    ? subscriberReleaseUrl(request, artist, release)
    : subscriberArtistUrl(request, artist);
  const coverUrl = release?.cover ? checkoutImageUrl(requestOrigin(request), release.cover) : "";
  const subject = `Thank you for subscribing to ${artistName}`;
  const emailBody = [
    `Thank you for subscribing to ${artistName} on MusicBusiness Arena.`,
    "",
    release ? `You were listening to ${releaseTitle}.` : `Visit ${artistName}'s page for music and updates.`,
    `Listen here: ${destinationUrl}`,
    "",
    `We will send you new music and important updates from ${artistName}.`,
    "You are receiving this because you subscribed to this artist on MusicBusiness Arena.",
    "If you no longer want these updates, reply to this email with unsubscribe.",
  ].join("\n");
  const releaseBlock = release
    ? `
      <div style="border:1px solid #e5e7eb;border-radius:14px;margin:24px 0;overflow:hidden;background:#ffffff;">
        ${coverUrl ? `<img src="${escapeEmailHtml(coverUrl)}" alt="${escapeEmailHtml(releaseTitle)} cover" style="display:block;width:100%;max-height:420px;object-fit:cover;">` : ""}
        <div style="padding:18px;">
          <p style="color:#6b7280;font-size:13px;font-weight:700;letter-spacing:.08em;margin:0 0 8px;text-transform:uppercase;">${escapeEmailHtml(release.releaseType || "Release")}</p>
          <h2 style="color:#111827;font-size:24px;line-height:1.25;margin:0;">${escapeEmailHtml(releaseTitle)}</h2>
        </div>
      </div>
    `
    : "";
  const emailHtml = `
    <div style="background:#f5f1e4;padding:24px;">
      <div style="background:#ffffff;border-radius:16px;color:#111827;font-family:Arial,sans-serif;margin:0 auto;max-width:640px;padding:28px;">
        <p style="color:#f4bd27;font-size:13px;font-weight:800;letter-spacing:.12em;margin:0 0 10px;text-transform:uppercase;">MusicBusiness Arena</p>
        <h1 style="font-size:28px;line-height:1.2;margin:0 0 18px;">Thank you for subscribing to ${escapeEmailHtml(artistName)}</h1>
        <p style="color:#374151;font-size:16px;line-height:1.65;margin:0;">You will receive new music and important updates from ${escapeEmailHtml(artistName)}.</p>
        ${releaseBlock}
        <p style="margin:24px 0;"><a href="${escapeEmailHtml(destinationUrl)}" style="background:#111827;border-radius:999px;color:#ffffff;display:inline-block;font-weight:800;padding:12px 20px;text-decoration:none;">${release ? "Listen to the song" : "Visit artist page"}</a></p>
        <hr style="border:0;border-top:1px solid #e5e7eb;margin:24px 0;">
        <p style="color:#6b7280;font-size:13px;line-height:1.6;margin:0;">You are receiving this because you subscribed to updates for ${escapeEmailHtml(artistName)} on MusicBusiness Arena. If you no longer want these updates, reply to this email with unsubscribe.</p>
      </div>
    </div>
  `;
  return sendContactEmail(email, subject, emailBody, CONTACT_GENERAL_EMAIL, emailHtml);
}

function subscriberArtistCatalogUrl(request, artist, releases = []) {
  if (!artist) return "";
  const artistPart = slugify(artist.slug || artist.handle || artist.name || artist.id);
  const artistReleases = releases.filter((release) => String(release.artistId || "") === String(artist.id || ""));
  const approved = artistReleases.filter((release) => (release.status || "approved") === "approved");
  const usesBeats = approved.length && approved.every((release) => release.downloadOnly === true || release.releaseType === "Beat / Instrumental");
  return `${requestOrigin(request)}/${artistPart}/${usesBeats ? "beats" : "music"}`;
}

function subscriberArtistUrl(request, artist, section = "home", releases = []) {
  if (!artist) return "";
  const artistPart = slugify(artist.slug || artist.handle || artist.name || artist.id);
  if (!artistPart) return requestOrigin(request);
  if (section === "catalog") return subscriberArtistCatalogUrl(request, artist, releases);
  if (section === "videos") return `${requestOrigin(request)}/${artistPart}/videos`;
  return `${requestOrigin(request)}/${artistPart}`;
}

function subscriberCustomUrl(request, customUrl) {
  const value = String(customUrl || "").trim();
  if (!value) return "";
  if (/^https?:\/\//i.test(value)) return value;
  if (value.startsWith("/")) return `${requestOrigin(request)}${value}`;
  return `${requestOrigin(request)}/${value.replace(/^\/+/, "")}`;
}

function subscriberDestinationUrl(request, artist, release, releases, linkTarget, customUrl) {
  if (linkTarget === "custom") return subscriberCustomUrl(request, customUrl);
  if (linkTarget === "artist-home") return subscriberArtistUrl(request, artist, "home", releases);
  if (linkTarget === "artist-catalog") return subscriberArtistUrl(request, artist, "catalog", releases);
  if (linkTarget === "artist-videos") return subscriberArtistUrl(request, artist, "videos", releases);
  if (linkTarget === "release-listen" && release) return `${requestOrigin(request)}${releasePublicPath("listen", release, artist)}`;
  if (linkTarget === "release-download" && release) return `${requestOrigin(request)}${releasePublicPath("download", release, artist)}`;
  if (release) return subscriberReleaseUrl(request, artist, release);
  return subscriberArtistUrl(request, artist, "home", releases);
}

async function sendSubscriberUpdate(request, response) {
  const bodyText = await readRequestBody(request);
  const body = parseRequestBody(bodyText, request);
  const artistId = String(body.artistId || "").trim();
  const subject = String(body.subject || "").trim();
  const messageText = String(body.message || "").trim();
  const releaseId = String(body.releaseId || "").trim();
  const linkTarget = String(body.linkTarget || "release-auto").trim();
  const customUrl = String(body.customUrl || "").trim();

  if (!artistId || !subject || !messageText) {
    sendJson(response, 400, { error: "Artist, subject, and message are required." });
    return;
  }

  const store = await readStore();
  const artist = (store.artists || []).find((item) => String(item.id || "") === artistId);
  if (!artist) {
    sendJson(response, 404, { error: "Artist not found." });
    return;
  }

  const release = releaseId
    ? (store.releases || []).find((item) => String(item.id || "") === releaseId && String(item.artistId || "") === artistId)
    : null;
  const destinationUrl = subscriberDestinationUrl(request, artist, release, store.releases || [], linkTarget, customUrl);
  const releaseCoverUrl = release?.cover ? checkoutImageUrl(requestOrigin(request), release.cover) : "";
  const recipients = (store.artistSubscribers || [])
    .filter((subscriber) => String(subscriber.artistId || "") === artistId)
    .filter((subscriber) => (subscriber.status || "active") !== "unsubscribed")
    .map((subscriber) => normalizeEmail(subscriber.email))
    .filter(Boolean);
  const uniqueRecipients = [...new Set(recipients)];

  if (!uniqueRecipients.length) {
    sendJson(response, 400, { error: "This artist does not have active subscribers yet." });
    return;
  }

  const artistName = artist.name || artist.handle || "this artist";
  const bodyLines = [
    `MusicBusiness Arena update for ${artistName}`,
    "",
    messageText,
  ];
  if (destinationUrl) {
    bodyLines.push("", `Open this update here: ${destinationUrl}`);
  }
  bodyLines.push(
    "",
    "You are receiving this because you subscribed to updates for this artist on MusicBusiness Arena.",
    "If you no longer want these updates, reply to this email with unsubscribe."
  );
  const emailBody = bodyLines.join("\n");
  const releaseBlock = release
    ? `
      <div style="border:1px solid #e5e7eb;border-radius:14px;margin:24px 0;overflow:hidden;background:#ffffff;">
        ${releaseCoverUrl ? `<img src="${escapeEmailHtml(releaseCoverUrl)}" alt="${escapeEmailHtml(release.title || "Release")} cover" style="display:block;width:100%;max-height:420px;object-fit:cover;">` : ""}
        <div style="padding:18px;">
          <p style="color:#6b7280;font-size:13px;font-weight:700;letter-spacing:.08em;margin:0 0 8px;text-transform:uppercase;">${escapeEmailHtml(release.releaseType || "Release")}</p>
          <h2 style="color:#111827;font-size:24px;line-height:1.25;margin:0 0 14px;">${escapeEmailHtml(release.title || "Untitled release")}</h2>
          ${destinationUrl ? `<a href="${escapeEmailHtml(destinationUrl)}" style="background:#111827;border-radius:999px;color:#ffffff;display:inline-block;font-weight:800;padding:12px 20px;text-decoration:none;">Open Link</a>` : ""}
        </div>
      </div>
    `
    : "";
  const destinationBlock = !release && destinationUrl
    ? `<p style="margin:24px 0;"><a href="${escapeEmailHtml(destinationUrl)}" style="background:#111827;border-radius:999px;color:#ffffff;display:inline-block;font-weight:800;padding:12px 20px;text-decoration:none;">Open Link</a></p>`
    : "";
  const emailHtml = `
    <div style="background:#f5f1e4;padding:24px;">
      <div style="background:#ffffff;border-radius:16px;color:#111827;font-family:Arial,sans-serif;margin:0 auto;max-width:640px;padding:28px;">
        <p style="color:#f4bd27;font-size:13px;font-weight:800;letter-spacing:.12em;margin:0 0 10px;text-transform:uppercase;">MusicBusiness Arena</p>
        <h1 style="font-size:28px;line-height:1.2;margin:0 0 18px;">Update from ${escapeEmailHtml(artistName)}</h1>
        <div style="color:#374151;font-size:16px;line-height:1.65;">${emailTextToHtml(messageText)}</div>
        ${releaseBlock}
        ${destinationBlock}
        <hr style="border:0;border-top:1px solid #e5e7eb;margin:24px 0;">
        <p style="color:#6b7280;font-size:13px;line-height:1.6;margin:0;">You are receiving this because you subscribed to updates for ${escapeEmailHtml(artistName)} on MusicBusiness Arena. If you no longer want these updates, reply to this email with unsubscribe.</p>
      </div>
    </div>
  `;
  let sentCount = 0;
  let failedCount = 0;

  for (const recipient of uniqueRecipients) {
    const delivered = await sendContactEmail(recipient, subject, emailBody, CONTACT_GENERAL_EMAIL, emailHtml);
    if (delivered) sentCount += 1;
    else failedCount += 1;
  }

  await mutateStore((nextStore) => {
    nextStore.auditLogs = Array.isArray(nextStore.auditLogs) ? nextStore.auditLogs : [];
    nextStore.auditLogs.unshift({
      id: `subscriber-update-${Date.now().toString(36)}-${crypto.randomBytes(6).toString("hex")}`,
      action: "Sent subscriber update",
      artistId,
      artistName,
      releaseId,
      linkTarget,
      destinationUrl,
      subject,
      sentCount,
      failedCount,
      createdAt: new Date().toISOString(),
      reason: "Store Manager subscriber message",
    });
    nextStore.auditLogs = nextStore.auditLogs.slice(0, 1000);
  });

  sendJson(response, failedCount ? 207 : 200, {
    ok: failedCount === 0,
    sentCount,
    failedCount,
    recipientCount: uniqueRecipients.length,
  });
}

function timingSafeEqualText(left, right) {
  const leftBuffer = Buffer.from(String(left || ""));
  const rightBuffer = Buffer.from(String(right || ""));
  if (leftBuffer.length !== rightBuffer.length) return false;
  return crypto.timingSafeEqual(leftBuffer, rightBuffer);
}

function configuredAdminPassword() {
  if (OWNER_MANAGER_EMAIL && OWNER_MANAGER_INITIAL_PASSWORD) return true;
  if (STORE_MANAGER_PASSWORD || STORE_MANAGER_PASSWORD_HASH) return true;
  return !isProduction;
}

function verifyAdminPassword(password) {
  const submitted = String(password || "");
  if (STORE_MANAGER_PASSWORD_HASH) {
    const hash = crypto.createHash("sha256").update(submitted).digest("hex");
    return timingSafeEqualText(hash, STORE_MANAGER_PASSWORD_HASH);
  }

  const expected = STORE_MANAGER_PASSWORD || (isProduction ? "" : "admin123");
  return expected ? timingSafeEqualText(submitted, expected) : false;
}

function sessionCookie(sessionId, options = {}) {
  const maxAge = options.clear ? 0 : STORE_MANAGER_SESSION_MAX_AGE_SECONDS;
  const expires = options.clear
    ? new Date(0)
    : new Date(Date.now() + STORE_MANAGER_SESSION_MAX_AGE_SECONDS * 1000);
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(sessionId || "")}`,
    "HttpOnly",
    "Path=/",
    "SameSite=Lax",
    `Max-Age=${maxAge}`,
    `Expires=${expires.toUTCString()}`,
  ];
  if (isProduction) parts.push("Secure");
  return parts.join("; ");
}

async function managerSessionsCollection() {
  if (!MONGODB_URI) return null;
  if (!adminSessionCollection) {
    await connectMongo();
    const collection = mongoClient.db(MONGODB_DB_NAME).collection("managerSessions");
    await collection.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
    adminSessionCollection = collection;
  }
  return adminSessionCollection;
}

function managerCredentialVersion(sessionId, account) {
  const credential = account ? account.passwordHash : STORE_MANAGER_PASSWORD_HASH || STORE_MANAGER_PASSWORD || (isProduction ? "" : "admin123");
  return credential ? crypto.createHmac("sha256", sessionId).update(credential).digest("hex") : "";
}

async function createAdminSession(account = null) {
  const sessionId = randomToken();
  const tokenHash = hashToken(sessionId);
  const session = {
    _id: tokenHash,
    accountId: account?.id || "legacy-admin",
    email: account?.email || "",
    role: "store-manager",
    credentialVersion: managerCredentialVersion(sessionId, account),
    expiresAt: new Date(Date.now() + STORE_MANAGER_SESSION_MAX_AGE_SECONDS * 1000),
  };
  const collection = await managerSessionsCollection();
  if (collection) {
    await collection.insertOne(session);
  } else {
    await fs.mkdir(ADMIN_SESSION_DIR, { recursive: true, mode: 0o700 });
    await fs.writeFile(path.join(ADMIN_SESSION_DIR, tokenHash), JSON.stringify(session), { mode: 0o600, flag: "wx" });
  }
  return sessionId;
}

async function getAdminSession(request) {
  const match = /(?:^|;\s*)mba_store_manager=([A-Za-z0-9_-]{43})(?=;|$)/.exec(request.headers.cookie || "");
  if (!match) return null;
  const tokenHash = hashToken(match[1]);
  const collection = await managerSessionsCollection();
  const session = collection ? await collection.findOne({ _id: tokenHash }) :
    await fs.readFile(path.join(ADMIN_SESSION_DIR, tokenHash), "utf8").then(JSON.parse).catch((error) => {
      if (error.code === "ENOENT") return null;
      throw error;
    });
  if (session?.role !== "store-manager" || !(new Date(session.expiresAt) > new Date())) return null;
  const account = session.accountId === "legacy-admin" ? null :
    (await readStore()).storeManagerAccounts.find((item) => item.id === session.accountId);
  if (session.accountId !== "legacy-admin" && !account) return null;
  if (session.credentialVersion !== managerCredentialVersion(match[1], account)) return null;
  return { tokenHash, session: account ? { ...session, email: account.email } : session, owner: account?.ownerAccount === true };
}

async function revokeAdminSession(adminSession) {
  if (!adminSession) return;
  const collection = await managerSessionsCollection();
  if (collection) await collection.deleteOne({ _id: adminSession.tokenHash });
  else await fs.rm(path.join(ADMIN_SESSION_DIR, adminSession.tokenHash), { force: true });
}

function isStoreManagerRequest(request) {
  const url = new URL(request.url, `http://${request.headers.host}`);
  const pathname = decodeURIComponent(url.pathname);
  return pathname === "/store-manager" || pathname === "/store-manager.html";
}

function isArtistDashboardRequest(request) {
  const url = new URL(request.url, `http://${request.headers.host}`);
  const pathname = decodeURIComponent(url.pathname);
  return pathname === "/artist-dashboard" || pathname === "/artist-dashboard.html";
}

function sendAdminUnauthorized(response) {
  sendJson(response, 401, { error: "Store Manager login required." });
}

function adminAuditLogEntry(session, action, reason) {
  return {
    id: `audit-${Date.now()}-${crypto.randomBytes(6).toString("hex")}`,
    createdAt: new Date().toISOString(),
    action,
    storeManagerAccountId: session?.accountId || "legacy-admin",
    storeManagerEmail: session?.email || "",
    reason,
  };
}

function auditReasonForAdminSave(payload = {}) {
  const reasons = [];
  const deletions = payload.deletions || {};
  if ((deletions.artistIds || []).length) reasons.push(`deleted artists: ${deletions.artistIds.join(", ")}`);
  if ((deletions.releaseIds || []).length) reasons.push(`deleted releases: ${deletions.releaseIds.join(", ")}`);
  if ((payload.clears || []).length) reasons.push("cleared saved fields");
  if (payload.resetAnalytics === true) reasons.push("reset analytics records");
  return reasons.join("; ");
}

function sendArtistUnauthorized(response) {
  sendJson(response, 401, { error: "Artist login required." });
}

function accountByEmail(store, email) {
  const normalized = normalizeEmail(email);
  return (store.artistAccounts || []).find((account) => normalizeEmail(account.email) === normalized);
}

function accountByArtistId(store, artistId) {
  return (store.artistAccounts || []).find((account) => String(account.artistId) === String(artistId));
}

function artistByName(store, artistName) {
  const normalized = normalizeArtistName(artistName).toLowerCase();
  return (store.artists || []).find((artist) => normalizeArtistName(artist.name).toLowerCase() === normalized);
}

function accountByVerificationToken(store, token) {
  const tokenHash = hashToken(token);
  return (store.artistAccounts || []).find(
    (account) => account.emailVerificationTokenHash === tokenHash && Number(account.emailVerificationExpiresAt || 0) > Date.now()
  );
}

function accountByResetToken(store, token) {
  const tokenHash = hashToken(token);
  return (store.artistAccounts || []).find(
    (account) => account.passwordResetTokenHash === tokenHash && Number(account.passwordResetExpiresAt || 0) > Date.now()
  );
}

function managerAccountByEmail(store, email) {
  const normalized = normalizeEmail(email);
  return (store.storeManagerAccounts || []).find((account) => normalizeEmail(account.email) === normalized);
}

function managerAccountByResetToken(store, token) {
  const tokenHash = hashToken(token);
  return (store.storeManagerAccounts || []).find(
    (account) => account.passwordResetTokenHash === tokenHash && Number(account.passwordResetExpiresAt || 0) > Date.now()
  );
}

function publicManagerAccount(account) {
  if (!account) return null;
  return {
    id: account.id,
    email: account.email,
    role: account.role || "store-manager",
    createdAt: account.createdAt || "",
    updatedAt: account.updatedAt || "",
  };
}

async function bootstrapOwnerAccounts(store) {
  store.artistAccounts = Array.isArray(store.artistAccounts) ? store.artistAccounts : [];
  store.storeManagerAccounts = Array.isArray(store.storeManagerAccounts) ? store.storeManagerAccounts : [];

  if (OWNER_ARTIST_EMAIL && !accountByEmail(store, OWNER_ARTIST_EMAIL)) {
    const { artist, error } = ensureArtistForAccount(store, OWNER_ARTIST_NAME, OWNER_ARTIST_EMAIL);
    if (!error && artist) {
      store.artistAccounts.push({
        id: `artist-account-owner-${slugify(artist.name) || "artist"}`,
        artistId: artist.id,
        artistName: artist.name,
        email: OWNER_ARTIST_EMAIL,
        passwordHash: await passwordHash(OWNER_ARTIST_INITIAL_PASSWORD),
        emailVerified: true,
        emailVerificationTokenHash: "",
        emailVerificationExpiresAt: 0,
        passwordResetTokenHash: "",
        passwordResetExpiresAt: 0,
        role: "artist",
        ownerAccount: true,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      });
    }
  }

  if (OWNER_MANAGER_EMAIL && OWNER_MANAGER_INITIAL_PASSWORD && !managerAccountByEmail(store, OWNER_MANAGER_EMAIL)) {
    store.storeManagerAccounts.push({
      id: "store-manager-owner",
      email: OWNER_MANAGER_EMAIL,
      passwordHash: await passwordHash(OWNER_MANAGER_INITIAL_PASSWORD),
      passwordResetTokenHash: "",
      passwordResetExpiresAt: 0,
      role: "store-manager",
      ownerAccount: true,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
  }
}

function ensureArtistForAccount(store, artistName, email) {
  const name = normalizeArtistName(artistName);
  let artist = artistByName(store, name);
  if (artist) {
    if (accountByArtistId(store, artist.id)) {
      return { error: "That artist name already has an account." };
    }
    artist.email = artist.email || email;
    artist.status = artist.status || "approved";
    return { artist };
  }

  artist = {
    id: `artist-${slugify(name)}-${Date.now().toString(36)}`,
    name,
    handle: `@${slugify(name).replace(/-/g, "")}`,
    bio: "",
    photo: "",
    banner: "",
    socials: email ? { email: `mailto:${email}` } : {},
    email,
    status: "approved",
    followers: 0,
    createdAt: new Date().toISOString(),
  };
  store.artists.push(artist);
  return { artist };
}

/* ===================================================
   ARTIST ACCOUNT APIS

   Handles artist registration, email verification, login,
   logout, password reset, and account settings.

   Used by:
   - Artist Registration
   - Artist Login
   - Artist Dashboard
=================================================== */
async function createArtistAccount(request, response) {
  const bodyText = await readRequestBody(request);
  const body = bodyText ? JSON.parse(bodyText) : {};
  const artistName = normalizeArtistName(body.artistName);
  const email = normalizeEmail(body.email);
  const password = String(body.password || "");
  const confirmPassword = String(body.confirmPassword || "");

  if (!artistName || !email || !password || !confirmPassword) {
    sendJson(response, 400, { error: "Artist name, email, password, and confirmation are required." });
    return;
  }
  if (password.length < 8) {
    sendJson(response, 400, { error: "Password must be at least 8 characters." });
    return;
  }
  if (password !== confirmPassword) {
    sendJson(response, 400, { error: "Passwords do not match." });
    return;
  }

  let responsePayload = null;
  await mutateStore(async (store) => {
    store.artistAccounts = Array.isArray(store.artistAccounts) ? store.artistAccounts : [];
    if (accountByEmail(store, email)) {
      responsePayload = { status: 409, payload: { error: "An artist account already exists for this email." } };
      return;
    }
    const { artist, error } = ensureArtistForAccount(store, artistName, email);
    if (error) {
      responsePayload = { status: 409, payload: { error } };
      return;
    }

    const verificationToken = randomToken();
    const account = {
      id: `artist-account-${Date.now().toString(36)}-${crypto.randomBytes(6).toString("hex")}`,
      artistId: artist.id,
      artistName: artist.name,
      email,
      passwordHash: await passwordHash(password),
      emailVerified: false,
      emailVerificationTokenHash: hashToken(verificationToken),
      emailVerificationExpiresAt: Date.now() + TOKEN_TTL_MS,
      passwordResetTokenHash: "",
      passwordResetExpiresAt: 0,
      role: "artist",
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    store.artistAccounts.push(account);
    responsePayload = {
      status: 201,
      payload: {
        ok: true,
        account: publicAccount(account),
        verificationUrl: tokenUrl(request, "/artist-verify", verificationToken),
      },
    };
  });

  if (responsePayload?.payload?.verificationUrl) {
    await sendArtistEmail(
      email,
      "Verify your MusicBusiness Arena artist account",
      `Verify your artist account here: ${responsePayload.payload.verificationUrl}`
    );
  }
  sendJson(response, responsePayload?.status || 500, responsePayload?.payload || { error: "Registration failed." });
}

async function verifyArtistEmail(request, response) {
  const bodyText = await readRequestBody(request);
  const body = bodyText ? JSON.parse(bodyText) : {};
  const token = String(body.token || "");
  if (!token) {
    sendJson(response, 400, { error: "Verification token is required." });
    return;
  }

  let result = null;
  await mutateStore((store) => {
    const account = accountByVerificationToken(store, token);
    if (!account) {
      result = { status: 400, payload: { error: "Verification link is invalid or expired." } };
      return;
    }
    account.emailVerified = true;
    account.emailVerificationTokenHash = "";
    account.emailVerificationExpiresAt = 0;
    account.updatedAt = new Date().toISOString();
    result = { status: 200, payload: { ok: true, account: publicAccount(account) } };
  });
  sendJson(response, result.status, result.payload);
}

async function loginArtist(request, response) {
  const bodyText = await readRequestBody(request);
  const body = parseRequestBody(bodyText, request);
  const email = normalizeEmail(body.email || body.artistEmail);
  const password = String(body.password || body.artistPassword || "");
  const wantsHtml = String(request.headers.accept || "").includes("text/html");
  const next = String(body.next || "").startsWith("/artist-dashboard") ? String(body.next) : "/artist-dashboard";
  const store = await readStore();
  const account = accountByEmail(store, email);
  if (!account || !(await verifyPassword(password, account.passwordHash))) {
    if (wantsHtml) {
      redirect(response, "/artist-login?error=invalid");
      return;
    }
    sendJson(response, 401, { error: "Incorrect email or password." });
    return;
  }
  if (!account.emailVerified) {
    if (wantsHtml) {
      redirect(response, "/artist-login?error=verify");
      return;
    }
    sendJson(response, 403, { error: "Verify your email address before logging in." });
    return;
  }
  const sessionId = createArtistSession(account);
  const sessionCookies = [
    artistSessionCookie(sessionId),
    artistSessionCookie(sessionId, { artistId: account.artistId }),
  ];
  const dashboardUrl = new URL(next, "http://localhost");
  dashboardUrl.searchParams.set("artist", account.artistId);
  const artistDashboardLocation = `${dashboardUrl.pathname}${dashboardUrl.search}`;
  if (wantsHtml) {
    response.writeHead(302, {
      "Cache-Control": "no-store",
      Location: artistDashboardLocation,
      "Set-Cookie": sessionCookies,
    });
    response.end();
    return;
  }
  sendJsonWithHeaders(response, 200, { ok: true, artistId: account.artistId, account: publicAccount(account) }, {
    "Set-Cookie": sessionCookies,
  });
}

async function logoutArtist(request, response) {
  const artistSession = getArtistSession(request);
  if (artistSession) artistSessions.delete(artistSession.sessionId);
  const cookies = parseCookies(request.headers.cookie || "");
  const clearedCookies = [];
  if (artistSession) {
    clearedCookies.push(artistSessionCookie("", { clear: true, artistId: artistSession.session.artistId }));
    const legacySession = verifySignedArtistSessionToken(cookies[ARTIST_SESSION_COOKIE_NAME]);
    if (legacySession && String(legacySession.artistId) === String(artistSession.session.artistId)) {
      clearedCookies.push(artistSessionCookie("", { clear: true }));
    }
  }
  sendJsonWithHeaders(response, 200, { ok: true }, {
    ...(clearedCookies.length ? { "Set-Cookie": clearedCookies } : {}),
  });
}

async function sendArtistSession(request, response) {
  const artistSession = getArtistSession(request);
  const noStore = { "Cache-Control": "no-store" };
  if (!artistSession) {
    sendJsonWithHeaders(response, 200, { authenticated: false }, noStore);
    return;
  }
  const store = await readStore();
  const account = (store.artistAccounts || []).find((item) => item.id === artistSession.session.accountId);
  if (!account) {
    artistSessions.delete(artistSession.sessionId);
    const invalidSessionCookies = [
      artistSessionCookie("", { clear: true, artistId: artistSession.session.artistId }),
    ];
    if (!artistSession.requestedArtistId) invalidSessionCookies.push(artistSessionCookie("", { clear: true }));
    sendJsonWithHeaders(response, 200, { authenticated: false }, {
      ...noStore,
      "Set-Cookie": invalidSessionCookies,
    });
    return;
  }
  sendJsonWithHeaders(response, 200, {
    authenticated: true,
    artistId: account.artistId,
    account: publicAccount(account),
  }, {
    ...noStore,
    "Set-Cookie": artistSession.requestedArtistId
      ? artistSessionCookie(artistSession.sessionId, { artistId: account.artistId })
      : [
          artistSessionCookie(artistSession.sessionId),
          artistSessionCookie(artistSession.sessionId, { artistId: account.artistId }),
        ],
  });
}

async function forgotArtistPassword(request, response) {
  const bodyText = await readRequestBody(request);
  const body = bodyText ? JSON.parse(bodyText) : {};
  const email = normalizeEmail(body.email);
  let resetUrl = "";
  await mutateStore((store) => {
    const account = accountByEmail(store, email);
    if (!account) return;
    const token = randomToken();
    account.passwordResetTokenHash = hashToken(token);
    account.passwordResetExpiresAt = Date.now() + TOKEN_TTL_MS;
    account.updatedAt = new Date().toISOString();
    resetUrl = tokenUrl(request, "/artist-reset-password", token);
  });
  if (resetUrl) {
    await sendArtistEmail(email, "Reset your MusicBusiness Arena artist password", `Reset your password here: ${resetUrl}`);
  }
  sendJson(response, 200, { ok: true, message: "If that email exists, a password reset link has been sent." });
}

async function resetArtistPassword(request, response) {
  const bodyText = await readRequestBody(request);
  const body = bodyText ? JSON.parse(bodyText) : {};
  const token = String(body.token || "");
  const password = String(body.password || "");
  const confirmPassword = String(body.confirmPassword || "");
  if (!token || !password || !confirmPassword) {
    sendJson(response, 400, { error: "Token, password, and confirmation are required." });
    return;
  }
  if (password.length < 8) {
    sendJson(response, 400, { error: "Password must be at least 8 characters." });
    return;
  }
  if (password !== confirmPassword) {
    sendJson(response, 400, { error: "Passwords do not match." });
    return;
  }

  let result = null;
  await mutateStore(async (store) => {
    const account = accountByResetToken(store, token);
    if (!account) {
      result = { status: 400, payload: { error: "Password reset link is invalid or expired." } };
      return;
    }
    account.passwordHash = await passwordHash(password);
    account.passwordResetTokenHash = "";
    account.passwordResetExpiresAt = 0;
    account.updatedAt = new Date().toISOString();
    result = { status: 200, payload: { ok: true } };
  });
  sendJson(response, result.status, result.payload);
}

async function updateArtistAccount(request, response) {
  const artistSession = getArtistSession(request);
  if (!artistSession) {
    sendArtistUnauthorized(response);
    return;
  }
  const bodyText = await readRequestBody(request);
  const body = bodyText ? JSON.parse(bodyText) : {};
  const currentPassword = String(body.currentPassword || "");
  const nextEmail = normalizeEmail(body.email);
  const nextPassword = String(body.newPassword || "");
  const confirmPassword = String(body.confirmPassword || "");

  let result = null;
  await mutateStore(async (store) => {
    const account = (store.artistAccounts || []).find((item) => item.id === artistSession.session.accountId);
    if (!account || !(await verifyPassword(currentPassword, account.passwordHash))) {
      result = { status: 401, payload: { error: "Current password is incorrect." } };
      return;
    }
    if (nextEmail && nextEmail !== normalizeEmail(account.email)) {
      const existing = accountByEmail(store, nextEmail);
      if (existing && existing.id !== account.id) {
        result = { status: 409, payload: { error: "That email address is already registered." } };
        return;
      }
      account.email = nextEmail;
      const artist = (store.artists || []).find((item) => String(item.id) === String(account.artistId));
      if (artist) {
        artist.email = nextEmail;
        artist.socials = artist.socials || {};
        artist.socials.email = `mailto:${nextEmail}`;
      }
    }
    if (nextPassword) {
      if (nextPassword.length < 8) {
        result = { status: 400, payload: { error: "New password must be at least 8 characters." } };
        return;
      }
      if (nextPassword !== confirmPassword) {
        result = { status: 400, payload: { error: "New passwords do not match." } };
        return;
      }
      account.passwordHash = await passwordHash(nextPassword);
      account.passwordResetTokenHash = "";
      account.passwordResetExpiresAt = 0;
    }
    account.updatedAt = new Date().toISOString();
    result = { status: 200, payload: { ok: true, account: publicAccount(account) } };
  });
  sendJson(response, result.status, result.payload);
}

/* ===================================================
   STORE MANAGER ACCOUNT APIS

   Handles Store Manager login, logout, password reset, and
   session checks.

   Used by:
   - Store Manager Login
   - Store Manager Dashboard

   This does not authenticate artist accounts.
=================================================== */
async function loginStoreManager(request, response) {
  const bodyText = await readRequestBody(request);
  const body = bodyText ? JSON.parse(bodyText) : {};
  const email = normalizeEmail(body.email);
  const password = String(body.password || "");
  const store = await readStore();
  const account = email ? managerAccountByEmail(store, email) : null;

  if (account) {
    if (password === RETIRED_MANAGER_DEFAULT_PASSWORD || !(await verifyPassword(password, account.passwordHash))) {
      sendJson(response, 401, { error: "Incorrect Store Manager email or password." });
      return;
    }
    const sessionId = await createAdminSession(account);
    sendJsonWithHeaders(response, 200, { ok: true, account: publicManagerAccount(account) }, {
      "Set-Cookie": sessionCookie(sessionId),
    });
    return;
  }

  if (!email && verifyAdminPassword(password)) {
    const sessionId = await createAdminSession();
    sendJsonWithHeaders(response, 200, { ok: true, legacy: true }, {
      "Set-Cookie": sessionCookie(sessionId),
    });
    return;
  }

  sendJson(response, 401, { error: "Incorrect Store Manager email or password." });
}

async function forgotStoreManagerPassword(request, response) {
  const bodyText = await readRequestBody(request);
  const body = bodyText ? JSON.parse(bodyText) : {};
  const email = normalizeEmail(body.email);
  let resetUrl = "";
  await mutateStore((store) => {
    const account = managerAccountByEmail(store, email);
    if (!account) return;
    const token = randomToken();
    account.passwordResetTokenHash = hashToken(token);
    account.passwordResetExpiresAt = Date.now() + TOKEN_TTL_MS;
    account.updatedAt = new Date().toISOString();
    resetUrl = tokenUrl(request, "/store-manager-reset-password", token);
  });
  if (resetUrl) {
    await sendArtistEmail(email, "Reset your MusicBusiness Arena Store Manager password", `Reset your Store Manager password here: ${resetUrl}`);
  }
  sendJson(response, 200, { ok: true, message: "If that Store Manager email exists, a reset link has been sent." });
}

async function resetStoreManagerPassword(request, response) {
  const bodyText = await readRequestBody(request);
  const body = bodyText ? JSON.parse(bodyText) : {};
  const token = String(body.token || "");
  const password = String(body.password || "");
  const confirmPassword = String(body.confirmPassword || "");
  if (!token || !password || !confirmPassword) {
    sendJson(response, 400, { error: "Token, password, and confirmation are required." });
    return;
  }
  if (password.length < 8) {
    sendJson(response, 400, { error: "Password must be at least 8 characters." });
    return;
  }
  if (password !== confirmPassword) {
    sendJson(response, 400, { error: "Passwords do not match." });
    return;
  }

  let result = null;
  await mutateStore(async (store) => {
    const account = managerAccountByResetToken(store, token);
    if (!account) {
      result = { status: 400, payload: { error: "Password reset link is invalid or expired." } };
      return;
    }
    account.passwordHash = await passwordHash(password);
    account.passwordResetTokenHash = "";
    account.passwordResetExpiresAt = 0;
    account.updatedAt = new Date().toISOString();
    result = { status: 200, payload: { ok: true } };
  });
  sendJson(response, result.status, result.payload);
}

async function updateStoreManagerAccount(request, response, adminSession) {
  if (!adminSession || adminSession.session.accountId === "legacy-admin") {
    sendAdminUnauthorized(response);
    return;
  }
  const bodyText = await readRequestBody(request);
  const body = bodyText ? JSON.parse(bodyText) : {};
  const currentPassword = String(body.currentPassword || "");
  const nextEmail = normalizeEmail(body.email);
  const nextPassword = String(body.newPassword || "");
  const confirmPassword = String(body.confirmPassword || "");

  let result = null;
  await mutateStore(async (store) => {
    const account = (store.storeManagerAccounts || []).find((item) => item.id === adminSession.session.accountId);
    if (!account || !(await verifyPassword(currentPassword, account.passwordHash))) {
      result = { status: 401, payload: { error: "Current password is incorrect." } };
      return;
    }
    if (nextEmail && nextEmail !== normalizeEmail(account.email)) {
      const existing = managerAccountByEmail(store, nextEmail);
      if (existing && existing.id !== account.id) {
        result = { status: 409, payload: { error: "That Store Manager email is already registered." } };
        return;
      }
      account.email = nextEmail;
    }
    if (nextPassword) {
      if (nextPassword.length < 8) {
        result = { status: 400, payload: { error: "New password must be at least 8 characters." } };
        return;
      }
      if (nextPassword !== confirmPassword) {
        result = { status: 400, payload: { error: "New passwords do not match." } };
        return;
      }
      account.passwordHash = await passwordHash(nextPassword);
      account.passwordResetTokenHash = "";
      account.passwordResetExpiresAt = 0;
    }
    account.updatedAt = new Date().toISOString();
    result = { status: 200, payload: { ok: true, account: publicManagerAccount(account) } };
  });
  sendJson(response, result.status, result.payload);
}

/* ===================================================
   ARTIST DASHBOARD DATA APIS

   Sends and saves the website data an artist is allowed to
   manage from the Artist Dashboard.

   Used by:
   - Upload Song
   - Profile
   - Songs
   - Videos
   - Analytics
   - Earnings
=================================================== */
async function sendArtistStore(request, response) {
  const artistSession = getArtistSession(request);
  if (!artistSession) {
    sendArtistUnauthorized(response);
    return;
  }
  const store = await readStore();
  sendJson(response, 200, artistScopedStore(store, artistSession.session.artistId));
}

async function saveArtistStore(request, response) {
  const artistSession = getArtistSession(request);
  if (!artistSession) {
    sendArtistUnauthorized(response);
    return;
  }
  const store = await readStore();
  const account = (store.artistAccounts || []).find((item) => item.id === artistSession.session.accountId);
  if (!account || !account.emailVerified) {
    sendJson(response, 403, { error: "Verify your email address before publishing or saving uploads." });
    return;
  }

  const body = await readRequestBody(request);
  const payload = JSON.parse(body);
  const incoming = withoutClientAnalytics(await normalizeUploads(payload.store || payload));
  const artistId = artistSession.session.artistId;
  const scopedStore = {
    artists: (incoming.artists || []).filter((artist) => String(artist.id) === String(artistId)),
    releases: (incoming.releases || []).filter((release) => String(release.artistId) === String(artistId)),
  };
  const artist = store.artists.find((item) => item.id === artistId);
  if (artist?.status === "suspended") {
    scopedStore.artists.forEach((profile) => { profile.status = "suspended"; });
  }
  const existingReleases = new Map((store.releases || []).map((release) => [release.id, release]));
  for (const release of scopedStore.releases) {
    const previous = existingReleases.get(release.id);
    const isBeat = release.releaseType === "Beat / Instrumental";
    if (previous?.releaseType === "Beat / Instrumental" && !isBeat && await beatLicenses.usesLicenses(release.id)) {
      return sendJson(response, 409, { error: "A release with beat licenses must remain a Beat / Instrumental." });
    }
    const wasPublishedBeat = previous?.status === "approved" && previous.releaseType === "Beat / Instrumental";
    if (isBeat) {
      release.previewStart = 0;
      release.previewEnd = release.previewDuration = 30;
      release.allowComplimentaryFullListen = release.allowComplimentaryFullListen === true;
    }
    if (isBeat && release.status === "approved" && !wasPublishedBeat) {
      if (!await beatLicenses.canPublish(release.id)) {
        return sendJson(response, 409, { error: `“${release.title || "Untitled beat"}” needs one enabled license with its original audio files before it can go live. An original MP3 also provides the preview.` });
      }
      release.audioUrl ||= `/api/beats/preview?release=${encodeURIComponent(release.id)}`;
    }
  }
  const requestedReleaseDeletes = new Set((payload.deletions?.releaseIds || []).map(String));
  const allowedReleaseDeletes = (store.releases || [])
    .filter((release) => requestedReleaseDeletes.has(String(release.id)) && String(release.artistId) === String(artistId))
    .map((release) => release.id);
  const allowedClears = withoutAnalyticsClears(payload.clears).filter((clear) => {
    if (clear.collection === "artists") return String(clear.id) === String(artistId);
    if (clear.collection === "releases") {
      return (store.releases || scopedStore.releases || []).some(
        (release) => String(release.id) === String(clear.id) && String(release.artistId) === String(artistId)
      );
    }
    return false;
  });

  const saved = await mergeAndWriteStore(scopedStore, {
    deletions: { releaseIds: allowedReleaseDeletes },
    clears: allowedClears,
    allowAnalyticsReset: false,
    archiveDeletedAnalytics: true,
  });
  sendJson(response, 200, artistScopedStore(saved, artistId));
}

async function saveArtistMediaUpload(request, response, url) {
  const artistSession = getArtistSession(request);
  if (!artistSession) {
    sendArtistUnauthorized(response);
    return;
  }

  const store = await readStore();
  const account = (store.artistAccounts || []).find((item) => item.id === artistSession.session.accountId);
  if (!account || !account.emailVerified) {
    sendJson(response, 403, { error: "Verify your email address before saving uploads." });
    return;
  }

  const kind = url.searchParams.get("kind") === "image" ? "image" : "audio";
  const originalName = path.basename(url.searchParams.get("name") || (kind === "image" ? "artwork" : "audio"));
  const originalExtension = path.extname(originalName).toLowerCase();
  const allowedExtensions = kind === "image"
    ? new Set([".png", ".jpg", ".jpeg", ".webp", ".gif"])
    : new Set([".mp3", ".wav", ".m4a", ".aac", ".ogg", ".webm"]);
  if (!allowedExtensions.has(originalExtension)) {
    sendJson(response, 400, { error: kind === "image" ? "Use PNG, JPG, WEBP, or GIF artwork." : "Use an MP3, WAV, M4A, AAC, OGG, or WEBM audio file." });
    return;
  }

  try {
    const fileBuffer = await readRequestBuffer(request);
    if (!fileBuffer.length) {
      sendJson(response, 400, { error: "The selected upload file is empty." });
      return;
    }
    const folder = kind === "image" ? "images" : "audio";
    const baseName = slugify(path.basename(originalName, originalExtension)) || kind;
    const filename = `${Date.now()}-${baseName}${originalExtension}`;
    const absoluteFile = path.join(UPLOAD_DIR, folder, filename);
    await fs.mkdir(path.dirname(absoluteFile), { recursive: true });
    await fs.writeFile(absoluteFile, fileBuffer);
    sendJson(response, 200, { ok: true, url: `uploads/${folder}/${filename}` });
  } catch (error) {
    sendJson(response, 413, { error: error.message || "The selected file could not be uploaded." });
  }
}

/* ===================================================
   STRIPE PAYMENTS AND STRIPE CONNECT

   Controls paid downloads, checkout sessions, platform fees,
   artist payout calculations, and Stripe Connect onboarding.

   Used by:
   - Download pages
   - Artist Earnings
   - Store Manager payout monitoring

   This section should not be changed unless working on payments.
=================================================== */
const ZERO_DECIMAL_CURRENCIES = new Set([
  "bif",
  "clp",
  "djf",
  "gnf",
  "jpy",
  "kmf",
  "krw",
  "mga",
  "pyg",
  "rwf",
  "ugx",
  "vnd",
  "vuv",
  "xaf",
  "xof",
  "xpf",
]);

function requestOrigin(request) {
  if (process.env.PUBLIC_SITE_URL) return process.env.PUBLIC_SITE_URL.replace(/\/$/, "");
  const proto = request.headers["x-forwarded-proto"] || "http";
  const host = request.headers["x-forwarded-host"] || request.headers.host || `localhost:${PORT}`;
  return `${proto}://${host}`;
}

function normalizedCurrency(value) {
  const currency = String(value || STRIPE_DEFAULT_CURRENCY || "usd")
    .toLowerCase()
    .replace(/[^a-z]/g, "")
    .slice(0, 3);
  return currency || "usd";
}

function toMinorUnits(amount, currency) {
  const value = Number(amount || 0);
  if (!Number.isFinite(value) || value <= 0) return 0;
  return ZERO_DECIMAL_CURRENCIES.has(currency) ? Math.round(value) : Math.round(value * 100);
}

function fromMinorUnits(amount, currency) {
  const value = Number(amount || 0);
  if (!Number.isFinite(value) || value <= 0) return 0;
  return ZERO_DECIMAL_CURRENCIES.has(currency) ? value : value / 100;
}

function salePayoutBreakdownMinor(amountMinor) {
  const amount = Number(amountMinor || 0);
  if (!Number.isFinite(amount) || amount <= 0) {
    return {
      artistPayout: 0,
      platformServiceFee: 0,
      paymentProcessingFee: 0,
      platformOperationsFee: 0,
      totalDeductions: 0,
    };
  }
  const artistPayout = Math.max(0, Math.round(amount * (ARTIST_PAYOUT_PERCENT / 100)));
  const totalDeductions = Math.max(0, amount - artistPayout);
  const platformServiceFee = Math.max(0, Math.round(amount * (PLATFORM_SERVICE_FEE_PERCENT / 100)));
  const paymentProcessingFee = Math.max(0, Math.round(amount * (PAYMENT_PROCESSING_FEE_PERCENT / 100)));
  const platformOperationsFee = Math.max(0, totalDeductions - platformServiceFee - paymentProcessingFee);
  return {
    artistPayout,
    platformServiceFee,
    paymentProcessingFee,
    platformOperationsFee,
    totalDeductions,
  };
}

function releasePurchasePricing(release) {
  const currency = normalizedCurrency(release.currency);
  const subtotal = toMinorUnits(cleanCheckoutAmount(release.price, 0.99, 0.5), currency);
  return quotePurchase(subtotal, currency);
}

function purchasePayout(pricing) {
  const base = salePayoutBreakdownMinor(pricing.productSubtotal);
  return {
    ...base,
    platformOperationsFee: base.totalDeductions - base.platformServiceFee,
    paymentProcessingFee: pricing.paymentProcessingFee,
    totalDeductions: base.totalDeductions + pricing.paymentProcessingFee,
  };
}

function paidPriceRecord(pricing) {
  return {
    pricing,
    productSubtotal: fromMinorUnits(pricing.productSubtotal, pricing.currency),
    taxAmount: fromMinorUnits(pricing.taxAmount, pricing.currency),
    totalAmountDue: fromMinorUnits(pricing.totalAmountDue, pricing.currency),
  };
}

function checkoutMoney(minor, currency) {
  return new Intl.NumberFormat("en-US", { style: "currency", currency })
    .format(fromMinorUnits(minor, currency));
}

function cleanCheckoutAmount(value, fallback, minimum) {
  const amount = Number(value || fallback || 0);
  if (!Number.isFinite(amount)) return minimum;
  return Math.max(amount, minimum);
}

function checkoutImageUrl(origin, imagePath) {
  if (!imagePath) return "";
  if (/^https:\/\//i.test(imagePath)) return imagePath;
  if (/^http:\/\//i.test(imagePath)) return "";
  return `${origin}/${String(imagePath).replace(/^\/+/, "")}`;
}

function stripeAccountStatus(account = {}) {
  if (!account || !account.id) return "not_connected";
  if (account.charges_enabled && account.payouts_enabled && account.details_submitted) return "connected";
  if (account.details_submitted || account.requirements?.currently_due?.length || account.requirements?.eventually_due?.length) {
    return "pending_verification";
  }
  return "not_connected";
}

function stripeConnectErrorMessage(error, fallback = "Unable to open Stripe Connect onboarding.") {
  const message = String(error?.message || "");
  if (/dashboard\.stripe\.com\/connect|signed up for Connect|create new accounts/i.test(message)) {
    return "Stripe Connect is enabled, but Stripe rejected connected account creation for the configured API key. Confirm Render is using the live secret key from this Stripe Connect platform account.";
  }
  return message || fallback;
}

function saveArtistStripeSnapshot(artist, account = {}) {
  if (!artist || !account?.id) return artist;
  artist.stripeAccountId = account.id;
  artist.stripeAccountStatus = stripeAccountStatus(account);
  artist.stripeChargesEnabled = Boolean(account.charges_enabled);
  artist.stripePayoutsEnabled = Boolean(account.payouts_enabled);
  artist.stripeDetailsSubmitted = Boolean(account.details_submitted);
  artist.stripeRequirementsDue = [
    ...(account.requirements?.currently_due || []),
    ...(account.requirements?.past_due || []),
  ];
  artist.stripeLastCheckedAt = new Date().toISOString();
  return artist;
}

async function refreshArtistStripeStatus(store, artist) {
  if (!artist?.stripeAccountId || !stripeConnectReady) return artist;
  try {
    const account = await stripe.accounts.retrieve(artist.stripeAccountId);
    saveArtistStripeSnapshot(artist, account);
    await writeStore(store);
  } catch {
    artist.stripeAccountStatus = "pending_verification";
    artist.stripeLastCheckedAt = new Date().toISOString();
  }
  return artist;
}

function transactionGrossAmount(transaction) {
  return Number(transaction?.grossAmount ?? transaction?.amount ?? 0);
}

function transactionArtistPayout(transaction) {
  const gross = transactionGrossAmount(transaction);
  if (transaction?.payoutModel === "mba_80_20" && Number.isFinite(Number(transaction.artistPayout))) {
    return Number(transaction.artistPayout || 0);
  }
  return Math.max(0, gross * (ARTIST_PAYOUT_PERCENT / 100));
}

function pendingManualPayout(transaction) {
  return ["download", "support"].includes(transaction.type) &&
    (!transaction.paymentStatus || transaction.paymentStatus === "paid") &&
    (!transaction.payoutStatus || ["pending", "failed"].includes(transaction.payoutStatus)) &&
    !transaction.stripeTransferDestination && transactionArtistPayout(transaction) > 0;
}

function artistPayoutSummary(store, artistId) {
  const transactions = (store.transactions || []).filter((transaction) => String(transaction.artistId) === String(artistId));
  const downloadTransactions = transactions.filter((transaction) => transaction.type === "download");
  const totalEarnings = downloadTransactions.reduce((sum, transaction) => sum + transactionArtistPayout(transaction), 0);
  const totalPaidOut = downloadTransactions
    .filter((transaction) => transaction.payoutStatus === "paid")
    .reduce((sum, transaction) => sum + transactionArtistPayout(transaction), 0);
  const pendingBalance = downloadTransactions
    .filter((transaction) => transaction.payoutStatus === "processing")
    .reduce((sum, transaction) => sum + transactionArtistPayout(transaction), 0);
  const availableBalance = Math.max(0, totalEarnings - totalPaidOut - pendingBalance);
  const payoutHistory = downloadTransactions
    .filter((transaction) => transaction.payoutStatus || transaction.paidOutAt)
    .slice()
    .sort((a, b) => new Date(b.paidOutAt || b.createdAt || 0) - new Date(a.paidOutAt || a.createdAt || 0))
    .map((transaction) => ({
      id: transaction.id,
      amount: transactionArtistPayout(transaction),
      status: transaction.payoutStatus || "pending",
      date: transaction.paidOutAt || transaction.createdAt || "",
      releaseId: transaction.releaseId || "",
    }));
  return {
    totalEarnings,
    totalPaidOut,
    availableBalance,
    pendingBalance,
    nextEstimatedPayoutDate: "",
    payoutHistory,
  };
}

async function sendArtistStripeStatus(request, response) {
  const artistSession = getArtistSession(request);
  if (!artistSession) {
    sendArtistUnauthorized(response);
    return;
  }
  const store = await readStore();
  const artist = (store.artists || []).find((item) => String(item.id) === String(artistSession.session.artistId));
  if (!artist) {
    sendJson(response, 404, { error: "Artist profile not found." });
    return;
  }
  await refreshArtistStripeStatus(store, artist);
  sendJson(response, 200, {
    ok: true,
    stripeConfigured: stripeConnectReady,
    stripeMode: stripeApiMode,
    status: artist.stripeAccountStatus || (artist.stripeAccountId ? "pending_verification" : "not_connected"),
    accountId: artist.stripeAccountId || "",
    chargesEnabled: Boolean(artist.stripeChargesEnabled),
    payoutsEnabled: Boolean(artist.stripePayoutsEnabled),
    detailsSubmitted: Boolean(artist.stripeDetailsSubmitted),
    requirementsDue: artist.stripeRequirementsDue || [],
    ...artistPayoutSummary(store, artist.id),
  });
}

async function createArtistStripeAccountLink(request, response) {
  const artistSession = getArtistSession(request);
  if (!artistSession) {
    sendArtistUnauthorized(response);
    return;
  }
  if (!stripeConnectReady) {
    sendJson(response, 503, {
      error: "Stripe Connect is not configured. Add a valid STRIPE_SECRET_KEY in Render environment variables.",
    });
    return;
  }

  const store = await readStore();
  const account = (store.artistAccounts || []).find((item) => item.id === artistSession.session.accountId);
  const artist = (store.artists || []).find((item) => String(item.id) === String(artistSession.session.artistId));
  if (!account || !artist) {
    sendJson(response, 404, { error: "Artist account not found." });
    return;
  }

  if (!artist.stripeAccountId) {
    let stripeAccount;
    try {
      stripeAccount = await stripe.accounts.create({
        type: "express",
        email: account.email || undefined,
        business_profile: {
          name: artist.name || account.artistName || "MusicBusiness Arena Artist",
        },
        capabilities: {
          card_payments: { requested: true },
          transfers: { requested: true },
        },
        metadata: {
          artistId: artist.id,
          artistName: artist.name || account.artistName || "",
          platform: "MusicBusiness Arena",
        },
      });
    } catch (error) {
      sendJson(response, 400, {
        error: stripeConnectErrorMessage(error, "Unable to create a Stripe Connect Express account."),
      });
      return;
    }
    saveArtistStripeSnapshot(artist, stripeAccount);
    await writeStore(store);
  } else {
    await refreshArtistStripeStatus(store, artist);
    if ((artist.stripeAccountStatus || "") === "connected") {
      try {
        const loginLink = await stripe.accounts.createLoginLink(artist.stripeAccountId);
        sendJson(response, 200, { ok: true, url: loginLink.url, mode: "dashboard" });
      } catch (error) {
        sendJson(response, 400, { error: stripeConnectErrorMessage(error, "Unable to open Stripe Express Dashboard.") });
      }
      return;
    }
  }

  const origin = requestOrigin(request);
  const dashboardArtist = encodeURIComponent(artist.id);
  let accountLink;
  try {
    accountLink = await stripe.accountLinks.create({
      account: artist.stripeAccountId,
      refresh_url: `${origin}/artist-dashboard?artist=${dashboardArtist}&section=earnings&stripe=refresh`,
      return_url: `${origin}/artist-dashboard?artist=${dashboardArtist}&section=earnings&stripe=return`,
      type: "account_onboarding",
    });
  } catch (error) {
    sendJson(response, 400, { error: stripeConnectErrorMessage(error, "Unable to open Stripe Connect onboarding.") });
    return;
  }
  sendJson(response, 200, { ok: true, url: accountLink.url });
}

const beatLicenses = createBeatLicenses({
  database: async () => await connectMongo() ? mongoClient.db(MONGODB_DB_NAME) : null,
  readStore, artistSession: getArtistSession, adminSession: getAdminSession, stripe: hasValidStripeSecretKey ? stripe : null,
  origin: requestOrigin, privateDir: path.join(UPLOAD_DIR, ".beat-private"), uploadDir: UPLOAD_DIR,
  async payout(artist, pricing) {
    if (!artist.stripeAccountId) return {};
    const account = await stripe.accounts.retrieve(artist.stripeAccountId);
    if (!account.charges_enabled || !account.payouts_enabled) return {};
    return { transfer_data: { destination: account.id, amount: purchasePayout(pricing).artistPayout } };
  },
  recordSupport: recordSupportPayment,
  checkoutMetadata: trafficMonitor.checkoutMetadata,
  recordActivity: trafficMonitor.recordActivity,
  recordDownload: (session) => paidDownloadPurchase(session.id, session.metadata.releaseId, { recordOnly: true }),
  async recordSale(order, session) {
    const attribution = await trafficMonitor.transactionAttribution(session);
    return mutateStore((store) => {
      if (store.transactions.some((transaction) => transaction.checkoutSessionId === session.id)) return;
      const amount = (order.pricing?.advertisedTotal ?? order.offer.cents) / 100;
      const breakdown = order.pricing ? purchasePayout(order.pricing) : salePayoutBreakdownMinor(order.offer.cents);
      const destination = session.metadata?.stripeTransferDestination || "";
      store.transactions.push({
        ...attribution,
        id: `beat-${session.id}`, checkoutSessionId: session.id, artistId: order.artistId, releaseId: order.releaseId,
        type: "download", license: order.offer.key, amount, grossAmount: amount, currency: "usd", paymentStatus: "paid",
        releaseTitle: order.title, buyerCountry: session.customer_details?.address?.country || "",
        ...(order.pricing ? paidPriceRecord(order.pricing) : {}),
        artistPayout: breakdown.artistPayout / 100, platformFee: breakdown.platformServiceFee / 100,
        paymentProcessingFee: breakdown.paymentProcessingFee / 100, platformOperationsFee: breakdown.platformOperationsFee / 100,
        totalDeductions: breakdown.totalDeductions / 100, payoutModel: "mba_80_20",
        payoutStatus: destination ? "processing" : "pending", stripeTransferDestination: destination, createdAt: order.paidAt.toISOString(),
      });
    });
  },
  sendJson: (response, status, payload) => sendJsonWithHeaders(response, status, payload, { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" }),
});

const checkoutReconciliation = createCheckoutReconciliation({
  database: analyticsDatabase, stripe: hasValidStripeSecretKey ? stripe : null,
  recordDownload: (session) => paidDownloadPurchase(session.id, session.metadata.releaseId, { recordOnly: true }),
  recordSupport: recordSupportPayment,
});

async function createCheckoutSession(request, response, adminSession) {
  if (!stripe) {
    sendJson(response, 503, {
      error: "Stripe is not configured. Add STRIPE_SECRET_KEY in Render environment variables.",
    });
    return;
  }

  if (!hasValidStripeSecretKey) {
    sendJson(response, 503, {
      error: "Render STRIPE_SECRET_KEY must be the Stripe secret key that starts with sk_live_ or sk_test_. Do not use a publishable, restricted, mobile, or webhook key.",
    });
    return;
  }

  const bodyText = await readRequestBody(request);
  const body = bodyText ? JSON.parse(bodyText) : {};
  const store = await readStore();
  const release = (store.releases || []).find((item) => item.id === body.releaseId && item.status === "approved");

  if (!release) {
    sendJson(response, 404, { error: "Release not found." });
    return;
  }

  if (body.type !== "support" && await beatLicenses.usesLicenses(release.id)) {
    sendJson(response, 409, { error: "Choose this beat’s license from the MBA Music Hub Beats page." });
    return;
  }

  const artist = (store.artists || []).find((item) => item.id === release.artistId) || {};
  if (artist.status === "suspended") {
    sendJson(response, 404, { error: "Release not found." });
    return;
  }
  const checkoutType = body.type === "support" ? "support" : "download";
  const artistLabel = artist.name || release.artistName || "Independent Artist";
  const pricing = checkoutType === "download" ? releasePurchasePricing(release) : null;
  const currency = pricing?.currency || normalizedCurrency(body.currency || release.currency);
  const unitAmount = pricing?.advertisedTotal ?? toMinorUnits(cleanCheckoutAmount(body.amount, 5, 1), currency);

  if (pricing && !matchesQuote(body.pricing, pricing)) {
    return sendJson(response, 409, { error: "Price changed. Refresh this page to review the current total." });
  }
  if (!Number.isSafeInteger(unitAmount) || unitAmount < 1 || unitAmount > 99999999) {
    return sendJson(response, 400, { error: "This price is outside the supported payment range." });
  }
  if (pricing && !/^[a-f0-9-]{36}$/.test(body.checkoutAttempt || "")) {
    return sendJson(response, 400, { error: "Refresh this page to start a new checkout." });
  }

  if (artist.stripeAccountId) await refreshArtistStripeStatus(store, artist);
  const origin = requestOrigin(request);
  const payoutBreakdown = pricing ? purchasePayout(pricing) : salePayoutBreakdownMinor(unitAmount);
  const connectedAccountId =
    artist.stripeAccountStatus === "connected" && artist.stripeAccountId
      ? artist.stripeAccountId
      : "";
  const artistTransferMinor = connectedAccountId ? payoutBreakdown.artistPayout : 0;
  const productName = checkoutType === "support"
    ? `Support ${artistLabel}`
    : `Download ${release.title || "song"} by ${artistLabel}`;
  const metadata = {
    ...trafficMonitor.checkoutMetadata(request, Boolean(adminSession)),
    checkoutType,
    releaseId: release.id,
    artistId: release.artistId || "",
    artistName: artistLabel,
    releaseTitle: release.title || "",
    artistPayoutPercent: String(ARTIST_PAYOUT_PERCENT),
    platformFeePercent: String(PLATFORM_SERVICE_FEE_PERCENT),
    ...(pricing ? { purchasePricing: JSON.stringify(pricing) }
      : { paymentProcessingFeePercent: String(PAYMENT_PROCESSING_FEE_PERCENT) }),
    ...(pricing ? {} : { platformOperationsFeePercent: String(PLATFORM_OPERATIONS_FEE_PERCENT) }),
    platformFeeMinor: String(payoutBreakdown.platformServiceFee),
    paymentProcessingFeeMinor: String(payoutBreakdown.paymentProcessingFee),
    platformOperationsFeeMinor: String(payoutBreakdown.platformOperationsFee),
    totalDeductionMinor: String(payoutBreakdown.totalDeductions),
    artistTransferMinor: String(artistTransferMinor),
    artistPayoutMinor: String(payoutBreakdown.artistPayout),
    stripeTransferDestination: connectedAccountId,
    stripeTransferMode: connectedAccountId ? "automatic_destination" : "pending_connect",
  };
  const productData = {
    name: productName,
    description: checkoutType === "support"
      ? `Artist support payment on MusicBusiness Arena.`
      : checkoutPriceDescription(pricing, (minor) => checkoutMoney(minor, currency)),
  };
  const imageUrl = checkoutImageUrl(origin, release.cover);
  if (imageUrl) productData.images = [imageUrl];
  const downloadPath = releasePublicPath("download", release, artist);

  const sessionParams = {
    mode: "payment",
    ...(pricing ? { adaptive_pricing: { enabled: false }, ...taxCheckoutOptions() } : {}),
    payment_method_types: ["card"],
    line_items: [
      {
        quantity: 1,
        price_data: {
          currency,
          unit_amount: unitAmount,
          ...(pricing ? checkoutTaxBehavior() : {}),
          product_data: productData,
        },
      },
    ],
    metadata,
    payment_intent_data: { metadata },
    success_url: checkoutType === "support"
      ? `${origin}${downloadPath}?support=success&support_session_id={CHECKOUT_SESSION_ID}`
      : `${origin}${downloadPath}?checkout=success&type=${checkoutType}&session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: checkoutType === "support"
      ? `${origin}${downloadPath}?support=cancelled#supportArtist`
      : `${origin}${downloadPath}?checkout=cancelled`,
  };

  if (connectedAccountId) {
    if (!pricing) sessionParams.payment_intent_data.application_fee_amount = payoutBreakdown.totalDeductions;
    sessionParams.payment_intent_data.transfer_data = {
      destination: connectedAccountId,
      ...(pricing ? { amount: artistTransferMinor } : {}),
    };
  }

  if (checkoutType === "download" && release.releaseType === "Beat / Instrumental") {
    if (await beatLicenses.usesLicenses(release.id)) {
      return sendJson(response, 409, { error: "Choose this beat’s license from the MBA Music Hub Beats page." });
    }
    sessionParams.expires_at = Math.floor(Date.now() / 3600_000) * 3600 + 23 * 3600;
  }
  const requestOptions = pricing ? { idempotencyKey: `download-${release.id}-${body.checkoutAttempt}` } : {};
  const session = await stripe.checkout.sessions.create(sessionParams, requestOptions);
  // Persist before handing out the checkout URL so payment recording survives a closed tab.
  if (MONGODB_URI) await checkoutReconciliation.track(session);
  trafficMonitor.recordActivity(request, {
    type: "checkout_started", activity: checkoutType === "support" ? "Started support checkout" : "Started music checkout",
    pathname: downloadPath, releaseId: release.id, song: release.title, artistId: artist.id, artist: artistLabel, dedupeId: session.id,
  }, Boolean(adminSession));
  sendJson(response, 200, { url: session.url });
}

async function supportPaymentStatus(request, response, url) {
  if (!stripe || !hasValidStripeSecretKey) {
    sendJson(response, 503, { error: "Stripe is not configured." });
    return;
  }

  const sessionId = url.searchParams.get("session_id");
  if (!sessionId) {
    sendJson(response, 400, { error: "Stripe checkout session is required." });
    return;
  }

  let session;
  try {
    session = await stripe.checkout.sessions.retrieve(sessionId, {
      expand: ["payment_intent", "payment_intent.latest_charge.balance_transaction"],
    });
  } catch {
    sendJson(response, 404, { error: "Stripe checkout session was not found." });
    return;
  }

  const result = await recordSupportPayment(session);
  sendJson(response, result.status, result.payload);
}

async function recordSupportPayment(session) {
  if (session.payment_status !== "paid" || session.metadata?.checkoutType !== "support") {
    return { status: 403, payload: { error: "This artist support payment has not been completed." } };
  }

  const attribution = await trafficMonitor.transactionAttribution(session);
  const payload = await mutateStore((store) => {
    const release = store.releases.find((item) => item.id === session.metadata.releaseId);
    const artist = store.artists.find((item) => item.id === session.metadata.artistId);
    const paymentIntentId = typeof session.payment_intent === "string"
      ? session.payment_intent
      : session.payment_intent?.id || "";
    let transaction = (store.transactions || []).find(
      (item) => item.type === "support" && (
        item.checkoutSessionId === session.id || (paymentIntentId && item.paymentIntentId === paymentIntentId)
      )
    );

    if (!transaction) {
      const currency = normalizedCurrency(session.currency || release?.currency || "usd");
      const amountMinor = Number(session.amount_total || 0);
      const amount = fromMinorUnits(amountMinor, currency);
      const payoutBreakdown = salePayoutBreakdownMinor(amountMinor);
      const stripeTransferDestination = session.metadata?.stripeTransferDestination || "";
      const createdAt = new Date((session.created || Math.floor(Date.now() / 1000)) * 1000).toISOString();
      transaction = {
        ...attribution,
        id: `support-${session.id}`,
        releaseId: release?.id || session.metadata?.releaseId || "",
        artistId: session.metadata.artistId || "",
        type: "support",
        releaseTitle: release?.title || session.metadata.releaseTitle || "",
        buyerCountry: session.customer_details?.address?.country || "",
        amount,
        grossAmount: amount,
        paymentProcessingFee: fromMinorUnits(
          Number(session.metadata?.paymentProcessingFeeMinor || payoutBreakdown.paymentProcessingFee),
          currency
        ),
        platformFee: fromMinorUnits(
          Number(session.metadata?.platformFeeMinor || payoutBreakdown.platformServiceFee),
          currency
        ),
        platformOperationsFee: fromMinorUnits(
          Number(session.metadata?.platformOperationsFeeMinor || payoutBreakdown.platformOperationsFee),
          currency
        ),
        totalDeductions: fromMinorUnits(
          Number(session.metadata?.totalDeductionMinor || payoutBreakdown.totalDeductions),
          currency
        ),
        artistPayout: fromMinorUnits(
          Number(session.metadata?.artistTransferMinor || payoutBreakdown.artistPayout),
          currency
        ),
        currency,
        checkoutSessionId: session.id,
        paymentIntentId,
        paymentStatus: "paid",
        payoutStatus: stripeTransferDestination ? "processing" : "pending",
        payoutModel: "mba_80_20",
        stripeTransferDestination,
        stripeTransferMode: session.metadata?.stripeTransferMode || (stripeTransferDestination ? "automatic_destination" : "pending_connect"),
        createdAt,
      };
      store.transactions.push(transaction);
      store.donations.push({
        id: `donation-${session.id}`,
        artistId: session.metadata.artistId || "",
        releaseId: release?.id || session.metadata?.releaseId || "",
        amount,
        currency,
        checkoutSessionId: session.id,
        paymentIntentId,
        status: "paid",
        createdAt,
      });
      if (artist) artist.donations = Number(artist.donations || 0) + amount;
    }
    return {
      ok: true,
      artistId: session.metadata.artistId || "",
      artistName: artist?.name || session.metadata.artistName || "Independent Artist",
      amount: Number(transaction.amount || 0),
      currency: transaction.currency || session.currency || "usd",
    };
  });
  return { status: 200, payload };
}

/* ===================================================
   PAID DOWNLOAD ACCESS

   Controls one-time paid download access after a successful
   Stripe payment.

   Used by:
   - Download Song File button
   - Download Count analytics
=================================================== */
async function paidDownloadPurchase(sessionId, releaseId, { recordOnly = false } = {}) {
  if (!stripe || !hasValidStripeSecretKey) {
    return { status: 503, error: "Stripe is not configured." };
  }

  if (!sessionId) return { status: 400, error: "Stripe checkout session is required." };

  let session;
  try {
    session = await stripe.checkout.sessions.retrieve(sessionId, {
      expand: ["payment_intent", "payment_intent.latest_charge.balance_transaction"],
    });
  } catch {
    return { status: 404, error: "Stripe checkout session was not found." };
  }

  if (session.payment_status !== "paid" || session.metadata?.checkoutType !== "download") {
    return { status: 403, error: "This purchase has not been paid." };
  }

  if (releaseId && session.metadata?.releaseId !== releaseId) {
    return { status: 403, error: "This purchase does not match this song." };
  }

  const quote = session.metadata?.purchasePricing ? JSON.parse(session.metadata.purchasePricing) : null;
  const pricing = quote && paidPricing(quote, session);
  if (quote && !pricing) return { status: 403, error: "Payment does not match the purchase price." };

  const store = await readStore();
  const release = (store.releases || []).find((item) => item.id === session.metadata?.releaseId);
  if (!recordOnly && release?.status !== "approved") return { status: 404, error: "Release not found." };

  const paymentIntentId =
    typeof session.payment_intent === "string"
      ? session.payment_intent
      : session.payment_intent?.id || "";
  let transaction = (store.transactions || []).find(
    (item) => item.checkoutSessionId === session.id || (paymentIntentId && item.paymentIntentId === paymentIntentId)
  );

  if (!transaction) {
    const currency = normalizedCurrency(session.currency || release?.currency || "usd");
    const amountMinor = pricing?.advertisedTotal ?? Number(session.amount_total || 0);
    const amount = fromMinorUnits(amountMinor, currency);
    const paymentIntent = typeof session.payment_intent === "string" ? null : session.payment_intent;
    const balanceTransaction = paymentIntent?.latest_charge?.balance_transaction;
    const stripeActualFee = balanceTransaction?.currency ? fromMinorUnits(balanceTransaction.fee, balanceTransaction.currency) : undefined;
    const payoutBreakdown = pricing ? purchasePayout(pricing) : salePayoutBreakdownMinor(amountMinor);
    const platformFee = fromMinorUnits(
      Number(session.metadata?.platformFeeMinor || payoutBreakdown.platformServiceFee),
      currency
    );
    const paymentProcessingFee = fromMinorUnits(
      Number(session.metadata?.paymentProcessingFeeMinor || payoutBreakdown.paymentProcessingFee),
      currency
    );
    const platformOperationsFee = fromMinorUnits(
      Number(session.metadata?.platformOperationsFeeMinor || payoutBreakdown.platformOperationsFee),
      currency
    );
    const totalDeductions = fromMinorUnits(
      Number(session.metadata?.totalDeductionMinor || payoutBreakdown.totalDeductions),
      currency
    );
    const artistPayout = fromMinorUnits(
      Number(session.metadata?.artistPayoutMinor ?? (Number(session.metadata?.artistTransferMinor) || payoutBreakdown.artistPayout)),
      currency
    );
    const stripeTransferDestination = session.metadata?.stripeTransferDestination || "";
    transaction = {
      ...await trafficMonitor.transactionAttribution(session),
      id: `txn-${session.id}`,
      releaseId: session.metadata.releaseId,
      releaseTitle: release?.title || session.metadata.releaseTitle || "",
      buyerCountry: session.customer_details?.address?.country || "",
      artistId: session.metadata.artistId || release?.artistId || "",
      type: "download",
      amount,
      grossAmount: amount,
      ...(pricing ? paidPriceRecord(pricing) : {}),
      paymentProcessingFee,
      platformFee,
      platformOperationsFee,
      totalDeductions,
      artistPayout,
      artistPayoutPercent: ARTIST_PAYOUT_PERCENT,
      platformFeePercent: PLATFORM_SERVICE_FEE_PERCENT,
      ...(pricing ? {} : {
        paymentProcessingFeePercent: PAYMENT_PROCESSING_FEE_PERCENT,
        platformOperationsFeePercent: PLATFORM_OPERATIONS_FEE_PERCENT,
      }),
      stripeActualFee,
      stripeActualFeeCurrency: balanceTransaction?.currency,
      stripeApplicationFeeAmount: pricing ? 0 : totalDeductions,
      stripeTransferAmount: stripeTransferDestination ? artistPayout : 0,
      stripeTransferDestination,
      stripeTransferMode: session.metadata?.stripeTransferMode || (stripeTransferDestination ? "automatic_destination" : "pending_connect"),
      currency,
      checkoutSessionId: session.id,
      paymentIntentId,
      paymentStatus: "paid",
      downloaded: false,
      downloadedAt: "",
      payoutStatus: stripeTransferDestination ? "processing" : "pending",
      payoutModel: "mba_80_20",
      createdAt: new Date((session.created || Math.floor(Date.now() / 1000)) * 1000).toISOString(),
    };
    const next = transaction;
    transaction = await mutateStore((current) => {
      const existing = current.transactions.find(
        (item) => item.checkoutSessionId === session.id || (paymentIntentId && item.paymentIntentId === paymentIntentId)
      );
      if (existing) return existing;
      current.transactions.push(next);
      return next;
    });
    // Keep the caller's snapshot in sync when this request created the record.
    store.transactions.push(transaction);
  }

  return { status: 200, store, release, transaction, session };
}

async function sendDownloadStatus(request, response, url) {
  const result = await paidDownloadPurchase(url.searchParams.get("session_id"), url.searchParams.get("release"));
  if (result.status !== 200) {
    sendJson(response, result.status, { error: result.error });
    return;
  }

  sendJsonWithHeaders(response, 200, {
    ok: true,
    releaseId: result.release.id,
    downloaded: Boolean(result.transaction.downloaded),
    downloadedAt: result.transaction.downloadedAt || "",
    pricing: result.transaction.pricing || { currency: result.session.currency, totalAmountDue: result.session.amount_total },
  }, { "Cache-Control": "private, no-store" });
}

function downloadFilename(release, filePath) {
  const extension = path.extname(filePath || release.audioUrl || ".mp3") || ".mp3";
  return `${slugify(release.title || "song")}${extension}`;
}

async function claimPaidDownload(request, response, url, internal) {
  const result = await paidDownloadPurchase(url.searchParams.get("session_id"), url.searchParams.get("release"));
  if (result.status !== 200) {
    sendJson(response, result.status, { error: result.error });
    return;
  }

  const { store, release, transaction } = result;
  if (transaction.downloaded) {
    sendJson(response, 409, {
      error: "Thank you, this song has already been downloaded for this purchase.",
      downloaded: true,
      downloadedAt: transaction.downloadedAt || "",
    });
    return;
  }

  response.once("finish", () => {
    if ([200, 303].includes(response.statusCode)) trafficMonitor.recordActivity(request, {
      type: "download_delivered", activity: "Delivered music download", pathname: url.pathname,
      artistId: release.artistId, artist: store.artists.find((artist) => artist.id === release.artistId)?.name,
      releaseId: release.id, song: release.title, dedupeId: transaction.checkoutSessionId,
    }, internal);
  });
  if (/^https?:\/\//i.test(release.audioUrl || "")) {
    transaction.downloaded = true;
    transaction.downloadedAt = new Date().toISOString();
    release.downloads = Number(release.downloads || 0) + 1;
    await writeStore(store);
    response.writeHead(303, { Location: release.audioUrl });
    response.end();
    return;
  }

  const audioPath = String(release.audioUrl || "");
  const isUpload = audioPath.startsWith("uploads/");
  const filePath = isUpload ? path.join(ROOT, audioPath) : path.join(ROOT, audioPath.replace(/^\/+/, ""));
  const isAllowedPath = isUpload ? isPathInsideUploadRoot(filePath) : isPathInsideRoot(filePath);

  const privateAudio = path.relative(path.join(UPLOAD_DIR, ".beat-private"), filePath);
  const isPrivateAudio = !privateAudio || (!privateAudio.startsWith("..") && !path.isAbsolute(privateAudio));
  if (!audioPath || !isAllowedPath || isPrivateAudio || filePath.split(path.sep).includes(".beat-private")) {
    sendJson(response, 404, { error: "Song file is not available." });
    return;
  }

  try {
    const file = fsSync.readFileSync(filePath);
    const ext = path.extname(filePath).toLowerCase();
    transaction.downloaded = true;
    transaction.downloadedAt = new Date().toISOString();
    release.downloads = Number(release.downloads || 0) + 1;
    await writeStore(store);
    response.writeHead(200, {
      "Cache-Control": "no-store",
      "Content-Disposition": `attachment; filename="${downloadFilename(release, filePath)}"`,
      "Content-Type": MIME_TYPES[ext] || "application/octet-stream",
    });
    response.end(file);
  } catch {
    sendJson(response, 404, { error: "Song file is not available." });
  }
}

function isPathInsideRoot(filePath) {
  const relative = path.relative(ROOT, filePath);
  return relative && !relative.startsWith("..") && !path.isAbsolute(relative);
}

function isPathInsideUploadRoot(filePath) {
  const relative = path.relative(UPLOAD_DIR, filePath);
  return relative && !relative.startsWith("..") && !path.isAbsolute(relative);
}

/* ===================================================
   PUBLIC ROUTES AND STATIC FILE SERVING

   Maps clean public URLs to the correct HTML files and static
   assets.

   Used by:
   - Homepage
   - Artist pages
   - Music pages
   - Video pages
   - Upload and login pages
=================================================== */
const CLEAN_ROUTES = {
  "/": "/marketplace.html",
  "/marketplace": "/marketplace.html",
  "/home": "/index.html",
  "/music": "/artist-page.html",
  "/listen": "/artist-page-2.html",
  "/download": "/download.html",
  "/video": "/videos.html",
  "/upload": "/upload.html",
  "/artist-dashboard": "/artist-dashboard.html",
  "/artist-login": "/artist-login.html",
  "/artist-register": "/artist-register.html",
  "/artist-forgot-password": "/artist-forgot-password.html",
  "/artist-reset-password": "/artist-reset-password.html",
  "/artist-verify": "/artist-verify.html",
  "/store-manager": "/store-manager.html",
  "/store-manager-login": "/store-manager-login.html",
  "/store-manager-forgot-password": "/store-manager-forgot-password.html",
  "/store-manager-reset-password": "/store-manager-reset-password.html",
};

const MUSIC_HUB_CATEGORIES = new Map([
  ["/marketplace/music", "music"],
  ["/marketplace/beats", "beats"],
  ["/marketplace/artists", "artists"],
  ["/marketplace/producers", "producers"],
]);

function musicHubCategoryPage(html, category, pathname) {
  const title = category[0].toUpperCase() + category.slice(1);
  const search = html.match(/<form class="market-search"[\s\S]*?<\/form>/)[0]
    .replace('action="/"', `action="${pathname}"`);
  return html
    .replace("<title>MBA Music Hub", `<title>${title} | MBA Music Hub`)
    .replace('<body>', `<body data-music-hub-category="${category}">`)
    .replace(' data-category="discover" aria-current="page"', ' data-category="discover"')
    .replace(`data-category="${category}">${title}</a>`, `data-category="${category}" aria-current="page">${title}</a>`)
    .replace(/<section class="market-hero"[\s\S]*?<\/section>/, "")
    .replace(/<section class="market-section[^"]*" data-section="([^"]+)"[\s\S]*?<\/section>/g,
      (section, key) => key === category
        ? section.replace(/<h2([^>]*)>(.*?)<\/h2><a[^>]*>[\s\S]*?<\/a><\/div>/,
          (_, attributes, heading) => `<h1${attributes}>${heading}</h1></div>\n        ${search}`)
        : "")
    .replace(/<section class="market-join"[\s\S]*?<\/section>/, "");
}

const LEGACY_REDIRECTS = Object.fromEntries(Object.entries(CLEAN_ROUTES).map(([clean, file]) => [file, clean]));

function redirect(response, location, status = 302) {
  response.writeHead(status, {
    Location: location,
    "Cache-Control": "no-store",
  });
  response.end();
}

function artistSlug(artist = {}) {
  return slugify(artist.slug || artist.handle || artist.name || artist.id || "artist");
}

function releaseSlug(release = {}) {
  return slugify(release.slug || release.title || release.id || "song");
}

function releasePublicPath(type, release = {}, artist = {}) {
  const artistPart = artistSlug(artist);
  const releasePart = releaseSlug(release);
  return artistPart ? `/${type}/${artistPart}/${releasePart}` : `/${type}/${releasePart}`;
}

function artistBySlug(store, slug) {
  const wanted = slugify(slug);
  return (store.artists || []).find((artist) => artistSlug(artist) === wanted);
}

function cleanReleaseRouteForPath(pathname) {
  const parts = pathname.split("/").filter(Boolean);
  if (parts.length < 2 || parts.length > 3) return null;
  // Catalog slugs retain dots in release numbers such as 9.2.
  const [type, ...slugs] = parts;
  if (slugs.some((part) => !/^(?=[a-z0-9._-]*[a-z0-9])[a-z0-9._-]+$/i.test(part))) return null;
  if (type === "listen") return { file: "/artist-page-2.html", type };
  if (type === "download") return { file: "/download.html", type };
  return null;
}

async function releaseSocialContextForPath(request, pathname, queryReleaseId = "", getStore = readStore) {
  const parts = pathname.split("/").filter(Boolean);
  if (parts.length > 3 || !["listen", "download"].includes(parts[0]) || (parts.length < 2 && !queryReleaseId)) return null;
  const artistPart = parts.length === 3 ? parts[1] : "";
  const releasePart = parts.length === 3 ? parts[2] : parts[1];
  const store = await getStore();
  const artist = artistPart ? artistBySlug(store, artistPart) : null;
  const releases = store.releases || [];
  const release = (queryReleaseId && releases.find((item) => item.status === "approved" && item.id === queryReleaseId)) || releases.find((item) => {
    if ((item.status || "approved") !== "approved" || releaseSlug(item) !== slugify(releasePart)) return false;
    return artist ? String(item.artistId || "") === String(artist.id || "") : true;
  });
  const releaseArtist = (store.artists || []).find((item) => String(item.id || "") === String(release?.artistId || ""));
  if (!release || !releaseArtist || releaseArtist.status === "suspended") return null;

  const canonicalUrl = `${requestOrigin(request)}${releasePublicPath(parts[0], release, releaseArtist)}`;
  const artistName = releaseArtist.name || release.artistName || "Independent Artist";
  const releaseTitle = release.title || "Music release";
  const description = `Listen to ${releaseTitle} by ${artistName} on MusicBusiness Arena.`;
  const imageUrl = checkoutImageUrl(requestOrigin(request), release.cover || store.site?.logo || "");
  const context = { artistName, canonicalUrl, description, imageUrl, releaseTitle, artistId: releaseArtist.id, releaseId: release.id };
  if (parts[0] === "download" && release.status === "approved") {
    const select = (record, fields) => Object.fromEntries(fields.map((field) => [field, record[field]]));
    context.download = {
      release: {
        ...select(release, ["id", "title", "artistName", "cover", "releaseDate", "price", "currency", "releaseType", "audioUrl", "previewStart", "streaming", "allowComplimentaryFullListen"]),
        purchasePricing: releasePurchasePricing(release),
      },
      artist: select(releaseArtist, ["id", "name", "photo", "slug", "handle", "publicCatalogLabel"]),
    };
  }
  return context;
}

function applyReleaseSocialMetadata(html, context) {
  if (!context) return html;
  const title = `${context.releaseTitle} by ${context.artistName} | MusicBusiness Arena`;
  const imageTags = context.imageUrl
    ? `
    <meta property="og:image" content="${escapeEmailHtml(context.imageUrl)}" />
    <meta property="og:image:alt" content="${escapeEmailHtml(`${context.releaseTitle} cover`)}" />
    <meta name="twitter:image" content="${escapeEmailHtml(context.imageUrl)}" />`
    : "";
  const metadata = `
    <meta name="description" content="${escapeEmailHtml(context.description)}" />
    <link rel="canonical" href="${escapeEmailHtml(context.canonicalUrl)}" />
    <meta property="og:type" content="music.song" />
    <meta property="og:site_name" content="MusicBusiness Arena" />
    <meta property="og:title" content="${escapeEmailHtml(title)}" />
    <meta property="og:description" content="${escapeEmailHtml(context.description)}" />
    <meta property="og:url" content="${escapeEmailHtml(context.canonicalUrl)}" />${imageTags}
    <meta name="twitter:card" content="summary_large_image" />
    <meta name="twitter:title" content="${escapeEmailHtml(title)}" />
    <meta name="twitter:description" content="${escapeEmailHtml(context.description)}" />`;
  return html
    .replace(/<title>[^<]*<\/title>/i, `<title>${escapeEmailHtml(title)}</title>`)
    .replace(/<\/head>/i, `${metadata}\n  </head>`);
}

function renderDownloadContents(html, context) {
  if (!context?.download) return html;
  const { release, artist } = context.download;
  const artwork = release.cover || artist.photo || "Mba Logos/MusicBusiness Logo.png";
  const data = JSON.stringify(context.download).replace(/</g, "\\u003c");
  const content = `
    <article class="download-card">
      <div class="download-artwork-wrap">
        <img class="download-artwork" src="${escapeEmailHtml(artwork)}" alt="${escapeEmailHtml(context.releaseTitle)} artwork" fetchpriority="high">
      </div>
      <div class="download-info">
        <p class="download-eyebrow">Paid Download</p>
        <div class="download-title-row">
          <div>
            <h1>${escapeEmailHtml(context.releaseTitle)}</h1>
            <p class="download-subtitle">${escapeEmailHtml(context.artistName)}</p>
          </div>
        </div>
      </div>
    </article>
    <script type="application/json" id="downloadReleaseData">${data}</script>`;
  return html.replace("<!-- download release -->", () => content);
}

async function artistRouteForPath(pathname, getStore = readStore) {
  const parts = pathname.split("/").filter(Boolean);
  if (!parts.length || parts.length > 2) return null;
  if (parts.some((part) => part.includes("."))) return null;
  let [slug, section = "profile"] = parts;
  if (parts.length === 1 && /-dashboard$/i.test(slug)) {
    slug = slug.replace(/-dashboard$/i, "");
    section = "dashboard";
  }
  if (!["profile", "music", "beats", "videos", "video", "dashboard"].includes(section)) return null;
  const store = await getStore();
  const artist = artistBySlug(store, slug);
  if (!artist) return null;
  if (section === "beats") section = "music";
  const normalizedSection = section === "video" ? "videos" : section;
  const file =
    normalizedSection === "music"
      ? "/artist-page.html"
      : normalizedSection === "videos"
        ? "/videos.html"
        : normalizedSection === "dashboard"
          ? "/artist-dashboard.html"
          : "/index.html";
  return { artist, file, section: normalizedSection };
}

const PUBLIC_CATALOG_PAGES = new Set(["/marketplace.html", "/index.html", "/artist-page.html", "/artist-page-2.html", "/videos.html"]);

function embedPublicCatalog(html, store, artistId) {
  const select = (record, fields) => Object.fromEntries(fields.map((field) => [field, record[field]]));
  const artistFields = ["id", "status", "slug", "handle", "name", "photo", "banner", "bio", "socials", "featuredReleaseId", "bannerReleaseId", "followers", "follows"];
  const releaseFields = ["id", "status", "artistId", "artistName", "slug", "title", "cover", "genre", "secondaryGenre", "subGenre",
    "releaseType", "createdAt", "releaseDate", "catalogOrder", "location", "artistLocation", "mood", "moods", "songBio",
    "price", "bpm", "audioName", "audioUrl", "allowComplimentaryFullListen", "downloadOnly", "streaming", "streamingEmbeds",
    "previewStart", "previewEnd", "previewDuration", "plays"];
  const artists = (store.artists || []).filter((artist) => !artistId || artist.id === artistId).map((artist) => {
    const data = select(artist, artistFields);
    if (artist.videos) data.videos = select(artist.videos, ["mainVideoUrl", "mainVideoTitle", "shortVideoUrl", "tiktokUrl", "moreVideosUrl", "moreShortsUrl"]);
    return data;
  });
  const suspendedArtists = new Set((store.artists || []).filter((artist) => artist.status === "suspended").map((artist) => artist.id));
  const releases = (store.releases || []).filter((release) =>
    release.status === "approved" && !suspendedArtists.has(release.artistId) && (!artistId || release.artistId === artistId))
    .map((release) => {
      const data = { ...select(release, releaseFields), purchasePricing: releasePurchasePricing(release) };
      if (Array.isArray(release.tracks)) data.tracks = release.tracks.map((track) => select(track, ["id", "title", "order"]));
      return data;
    });
  const site = select(store.site || {}, ["title", "logo", "favicon", "tagline", "intro", "footerTagline", "footerDescription", "copyrightText", "socials"]);
  const payload = JSON.stringify({ site, artists, releases }).replace(/</g, "\\u003c");
  return html.replace("</head>", () => `<script type="application/json" id="mbaInitialCatalog">${payload}</script>\n</head>`);
}

function cacheControlFor(ext, pathname) {
  if (ext === ".html") return "no-cache";
  if (pathname.startsWith("/uploads/") || pathname.startsWith("/assets/")) return "public, max-age=604800";
  if ([".png", ".jpg", ".jpeg", ".gif", ".webp", ".svg", ".mp3", ".wav", ".m4a", ".aac", ".ogg"].includes(ext)) {
    return "public, max-age=604800";
  }
  if ([".css", ".js"].includes(ext)) return "public, max-age=300";
  return "no-cache";
}

async function serveStatic(request, response, adminSession, audit) {
  const url = new URL(request.url, `http://${request.headers.host}`);
  const requestedPath = decodeURIComponent(url.pathname);
  if (/\.mmdb(?:\.|$)/i.test(requestedPath) || path.posix.normalize(requestedPath).startsWith("/data/")) {
    response.writeHead(404);
    response.end("Not found");
    return;
  }
  if (requestedPath.split("/").some((part) => /^\.(?:env(?:\.|$)|beat-private$)/i.test(part))) {
    response.writeHead(404);
    response.end("Not found");
    return;
  }

  if (["/home", "/dashboard", "/main dashboard.html"].includes(requestedPath)) {
    redirect(response, `/${url.search}`);
    return;
  }

  const hubCategory = MUSIC_HUB_CATEGORIES.get(requestedPath);
  if (requestedPath === "/" || requestedPath === "/marketplace") {
    const legacyCategory = `/marketplace/${url.searchParams.get("category") || ""}`;
    if (MUSIC_HUB_CATEGORIES.has(legacyCategory)) {
      url.searchParams.delete("category");
      redirect(response, legacyCategory + url.search);
      return;
    }
  }

  if ((requestedPath === "/upload" || requestedPath === "/upload.html") && getArtistSession(request)) {
    redirect(response, "/artist-dashboard");
    return;
  }

  if (LEGACY_REDIRECTS[requestedPath]) {
    redirect(response, `${LEGACY_REDIRECTS[requestedPath]}${url.search}`);
    return;
  }

  if (isArtistDashboardRequest(request) && !getArtistSession(request)) {
    redirect(response, "/artist-login");
    return;
  }

  let pageStore;
  const getPageStore = () => (pageStore ??= readStore());
  const artistRoute = hubCategory || CLEAN_ROUTES[requestedPath] ? null : await artistRouteForPath(requestedPath, getPageStore);
  const cleanReleaseRoute = cleanReleaseRouteForPath(requestedPath);
  if (artistRoute?.section === "dashboard") {
    if (!getArtistSession(request)) {
      redirect(response, "/artist-login?next=/artist-dashboard");
      return;
    }
    redirect(response, `/artist-dashboard${url.search}`);
    return;
  }

  const pathname = cleanReleaseRoute?.file || artistRoute?.file || (hubCategory ? "/marketplace.html" : CLEAN_ROUTES[requestedPath]) || requestedPath;
  const filePath = pathname.startsWith("/uploads/")
    ? path.join(UPLOAD_DIR, pathname.replace(/^\/uploads\//, ""))
    : path.join(ROOT, pathname);

  const isAllowedPath = pathname.startsWith("/uploads/") ? isPathInsideUploadRoot(filePath) : isPathInsideRoot(filePath);
  if (!isAllowedPath) {
    response.writeHead(403);
    response.end("Forbidden");
    return;
  }

  try {
    const ext = path.extname(filePath).toLowerCase();
    const stat = await fs.stat(filePath);
    if (!stat.isFile()) throw new Error("Not a file");
    const headers = {
      "Access-Control-Allow-Origin": "*",
      "Cache-Control": cacheControlFor(ext, pathname),
      "Content-Type": MIME_TYPES[ext] || "application/octet-stream",
    };

    if (MEDIA_EXTENSIONS.has(ext)) {
      headers["Accept-Ranges"] = "bytes";
      const range = String(request.headers.range || "");
      const match = range.match(/^bytes=(\d*)-(\d*)$/);
      if (range && !match) {
        response.writeHead(416, { ...headers, "Content-Range": `bytes */${stat.size}` });
        response.end();
        return;
      }

      if (match) {
        const suffixLength = !match[1] && match[2] ? Number(match[2]) : 0;
        const start = suffixLength
          ? Math.max(0, stat.size - suffixLength)
          : Number(match[1] || 0);
        const end = suffixLength
          ? stat.size - 1
          : Math.min(Number(match[2] || stat.size - 1), stat.size - 1);

        if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || start > end || start >= stat.size) {
          response.writeHead(416, { ...headers, "Content-Range": `bytes */${stat.size}` });
          response.end();
          return;
        }

        response.writeHead(206, {
          ...headers,
          "Content-Length": end - start + 1,
          "Content-Range": `bytes ${start}-${end}/${stat.size}`,
        });
        if (request.method === "HEAD") response.end();
        else fsSync.createReadStream(filePath, { start, end }).pipe(response);
        return;
      }

      response.writeHead(200, { ...headers, "Content-Length": stat.size });
      if (request.method === "HEAD") response.end();
      else fsSync.createReadStream(filePath).pipe(response);
      return;
    }

    let file = await fs.readFile(filePath);
    if (hubCategory) file = Buffer.from(musicHubCategoryPage(file.toString("utf8"), hubCategory, requestedPath));
    let context = artistRoute?.artist ? {
      artistId: artistRoute.artist.id, artistName: artistRoute.artist.name,
    } : null;
    if (ext === ".html" && (cleanReleaseRoute || pathname === "/download.html")) {
      const isDownload = pathname === "/download.html";
      const routePath = requestedPath === "/download.html" ? "/download" : requestedPath;
      context = await releaseSocialContextForPath(request, routePath, isDownload ? url.searchParams.get("release") || "" : "", getPageStore);
      if (isDownload && context?.download?.release.releaseType === "Beat / Instrumental") {
        context.download.release.previewStart = 0;
        context.download.release.licensedBeat = await beatLicenses.usesLicenses(context.releaseId);
        if (context.download.release.licensedBeat) {
          context.download.release.audioUrl = `/api/beats/preview?release=${encodeURIComponent(context.releaseId)}`;
        }
      }
      const html = applyReleaseSocialMetadata(file.toString("utf8"), context);
      file = Buffer.from(isDownload ? renderDownloadContents(html, context) : html);
    }
    if (ext === ".html") {
      if (!/^\/(?:store-manager|artist-dashboard|traffic-verification|.*-reset-password|artist-verify)/i.test(pathname)) {
        // Use the resolved page type so arbitrary URL segments and query strings never enter the audit log.
        audit.page(hubCategory ? requestedPath : pathname);
      }
      if (PUBLIC_CATALOG_PAGES.has(pathname)) {
        try {
          const artistId = url.searchParams.has("release") && pathname === "/videos.html" ? null : context?.artistId;
          file = Buffer.from(embedPublicCatalog(file.toString("utf8"), await getPageStore(), artistId));
        } catch {
          // The browser can still request the catalog if it could not be included here.
        }
      }
      let client;
      try {
        client = trafficMonitor.document(request, response, url, pathname, context, Boolean(adminSession), adminSession?.owner === true);
      } catch {
        // Traffic monitoring is optional and must never stop the public page.
      }
      if (client) {
        file = Buffer.from(file.toString("utf8").replace(/<\/head>/i, `${client}\n</head>`));
        headers["Cache-Control"] = "private, no-store";
        const cookies = response.getHeader("Set-Cookie");
        if (cookies) headers["Set-Cookie"] = cookies;
      }
      if (trafficMonitor.enabled && pathname === "/store-manager.html") {
        file = Buffer.from(file.toString("utf8").replace(
          '<div class="manager-console-links">',
          '<div class="manager-console-links"><a href="/traffic-verification">Traffic Verification</a>'
        ));
      }
    }
    response.writeHead(200, { ...headers, "Content-Length": file.length });
    if (request.method === "HEAD") response.end();
    else response.end(file);
  } catch {
    response.writeHead(404);
    response.end("Not found");
  }
}

/* ===================================================
   API ROUTER

   Decides what should happen for each browser request.
   This section connects URLs to the correct backend function
   or public file.

   Used by every page request and every API request.
=================================================== */
async function handleRequest(request, response) {
  const url = new URL(request.url, `http://${request.headers.host}`);

  try {
    const audit = securityAudit.observe(request, response, url.pathname);
    if (audit.blocked) {
      return sendJsonWithHeaders(response, 429, { error: "Too many requests. Try again later." },
        { "Retry-After": String(audit.retryAfter), "Cache-Control": "no-store" });
    }
    const managerPage = isStoreManagerRequest(request);
    const analyticsPage = ["/store-manager/analytics", "/traffic-verification", "/traffic-verification.html"].includes(url.pathname);
    const analyticsAdminApi = url.pathname.startsWith("/api/traffic/admin/");
    const needsManagerSession = managerPage || analyticsPage || analyticsAdminApi ||
      url.pathname.startsWith("/api/admin/") || (url.pathname === "/api/store" && request.method === "POST");
    const hasManagerCookie = /(?:^|;\s*)mba_store_manager=/.test(request.headers.cookie || "");
    const isDocument = request.headers["sec-fetch-dest"] === "document" ||
      (!request.headers["sec-fetch-dest"] && (!path.extname(url.pathname) || url.pathname.endsWith(".html")));
    const isAnalyticsActivity = ["/api/traffic/start", "/api/visitor-event", "/api/create-checkout-session", "/api/claim-download"].includes(url.pathname) ||
      ["/api/beats/file", "/api/beats/checkout"].includes(url.pathname) || !url.pathname.startsWith("/api/") && isDocument;
    let adminSession = null;
    if (needsManagerSession) adminSession = await getAdminSession(request);
    else if (hasManagerCookie && isAnalyticsActivity) adminSession = await getAdminSession(request).catch(() => null);
    audit.identify(adminSession, adminSession?.owner ? ownerAnalyticsName() : "");
    if (url.pathname === "/api/traffic/admin/security-evidence" && request.method === "POST") {
      const headers = { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" };
      if (!adminSession) return sendAdminUnauthorized(response);
      if (request.headers.origin !== requestOrigin(request)) {
        return sendJsonWithHeaders(response, 403, { error: "Same-origin request required." }, headers);
      }
      try {
        let size = 0;
        const chunks = [];
        for await (const chunk of request) {
          size += chunk.length;
          if (size > 4096) return sendJsonWithHeaders(response, 413, { error: "Request too large." }, headers);
          chunks.push(chunk);
        }
        let body;
        try { body = JSON.parse(Buffer.concat(chunks)); } catch {
          return sendJsonWithHeaders(response, 400, { error: "Invalid investigation request." }, headers);
        }
        const sessionAccountId = adminSession.session.accountId;
        const sharedSession = sessionAccountId === "legacy-admin";
        const account = investigationAccount(sessionAccountId, (await readStore()).storeManagerAccounts, securityEvidence.canInvestigate);
        if (!account) return sendJsonWithHeaders(response, 403, { error: "Investigator access is required." }, headers);
        if (typeof body?.password !== "string" || !body.password || body.password.length > 512 ||
            (sharedSession && (body.password === RETIRED_MANAGER_DEFAULT_PASSWORD || verifyAdminPassword(body.password))) ||
            !(await verifyPassword(body.password, account.passwordHash))) {
          audit.action("Restricted IP verification failed");
          const error = sharedSession ? "Enter the password for the named Store Manager owner account." : "Confirm your Store Manager password.";
          return sendJsonWithHeaders(response, 403, { error }, headers);
        }
        audit.action(body.mode === "export" ? "Exported restricted IP evidence" : "Viewed restricted IP evidence");
        return sendJsonWithHeaders(response, 200, await securityEvidence.investigate(account.id, body), headers);
      } catch (error) {
        return sendJsonWithHeaders(response, error.status || 503,
          { error: error.status ? error.message : "Security evidence is temporarily unavailable." }, headers);
      }
    }
    const extraReport = /^\/api\/traffic\/admin\/(security|sales)(-export)?$/.exec(url.pathname);
    if (extraReport && request.method === "GET") {
      if (!adminSession) return sendAdminUnauthorized(response);
      const [, name, exportSuffix] = extraReport;
      try {
        const result = name === "security" ? await securityAudit.report(url.searchParams, Boolean(exportSuffix))
          : salesReport(await readStore(), url.searchParams, Boolean(exportSuffix));
        const headers = { "Cache-Control": "private, no-store" };
        if (exportSuffix) {
          response.writeHead(200, { ...headers, "Content-Type": "text/csv; charset=utf-8",
            "Content-Disposition": `attachment; filename="mba-${name}.csv"` });
          return response.end(result);
        }
        if (name === "security") {
          const sessionAccountId = adminSession.session.accountId;
          const account = securityEvidence.enabled
            ? investigationAccount(sessionAccountId, (await readStore()).storeManagerAccounts, securityEvidence.canInvestigate)
            : null;
          result.canInvestigate = Boolean(account);
          result.requiresOwnerVerification = Boolean(account && sessionAccountId === "legacy-admin");
        }
        return sendJsonWithHeaders(response, 200, result, headers);
      } catch (error) {
        return sendJsonWithHeaders(response, error.status || 503,
          { error: error.status ? error.message : "The report is temporarily unavailable." }, { "Cache-Control": "no-store" });
      }
    }
    if (analyticsAdminApi && url.pathname.endsWith("/logout") && request.method === "POST") {
      redirect(response, "/api/admin/logout", 307);
      return;
    }
    if (await trafficMonitor.handle(request, response, url, { sharedAdminSession: adminSession })) return;
    if (managerPage && !adminSession) {
      redirect(response, "/store-manager-login");
      return;
    }
    const publicAdminRoute = ["/api/admin/login", "/api/admin/session", "/api/admin/forgot-password",
      "/api/admin/reset-password", "/api/admin/logout"].includes(url.pathname);
    if (url.pathname.startsWith("/api/admin/") && !publicAdminRoute && !adminSession) {
      sendAdminUnauthorized(response);
      return;
    }

    if (request.method === "OPTIONS") {
      response.writeHead(204, {
        "Access-Control-Allow-Headers": "Content-Type, X-MBA-Artist-Id",
        "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
        "Access-Control-Allow-Origin": "*",
      });
      response.end();
      return;
    }

    if (url.pathname === "/api/store" && request.method === "GET") {
      sendJson(response, 200, publicStore(await readStore()));
      return;
    }

    if (url.pathname === "/api/contact-message" && request.method === "POST") {
      await submitContactMessage(request, response);
      return;
    }

    if (url.pathname === "/api/artist-subscribe" && request.method === "POST") {
      await subscribeToArtist(request, response);
      return;
    }

    if (url.pathname === "/api/complimentary-listen-status" && request.method === "GET") {
      await complimentaryListenStatus(request, response, url);
      return;
    }

    if (url.pathname === "/api/complimentary-listen-complete" && request.method === "POST") {
      await completeComplimentaryListen(request, response);
      return;
    }

    if (url.pathname === "/api/artist/session" && request.method === "GET") {
      await sendArtistSession(request, response);
      return;
    }

    if (url.pathname === "/api/artist/register" && request.method === "POST") {
      await createArtistAccount(request, response);
      return;
    }

    if (url.pathname === "/api/artist/verify" && request.method === "POST") {
      await verifyArtistEmail(request, response);
      return;
    }

    if (url.pathname === "/api/artist/login" && request.method === "POST") {
      await loginArtist(request, response);
      return;
    }

    if ((url.pathname === "/artist-login" || url.pathname === "/artist-login.html") && request.method === "POST") {
      await loginArtist(request, response);
      return;
    }

    if (url.pathname === "/api/artist/logout" && request.method === "POST") {
      await logoutArtist(request, response);
      return;
    }

    if (url.pathname === "/api/artist/forgot-password" && request.method === "POST") {
      await forgotArtistPassword(request, response);
      return;
    }

    if (url.pathname === "/api/artist/reset-password" && request.method === "POST") {
      await resetArtistPassword(request, response);
      return;
    }

    if (url.pathname === "/api/artist/account" && request.method === "POST") {
      await updateArtistAccount(request, response);
      return;
    }

    if (url.pathname === "/api/artist/store" && request.method === "GET") {
      await sendArtistStore(request, response);
      return;
    }

    if (url.pathname === "/api/artist/stripe-status" && request.method === "GET") {
      await sendArtistStripeStatus(request, response);
      return;
    }

    if (url.pathname === "/api/artist/connect-stripe" && request.method === "POST") {
      await createArtistStripeAccountLink(request, response);
      return;
    }

    if (url.pathname === "/api/download-status" && request.method === "GET") {
      await sendDownloadStatus(request, response, url);
      return;
    }

    if (url.pathname === "/api/claim-download" && request.method === "GET") {
      await claimPaidDownload(request, response, url, Boolean(adminSession));
      return;
    }

    if (url.pathname === "/api/support-status" && request.method === "GET") {
      await supportPaymentStatus(request, response, url);
      return;
    }

    if (url.pathname === "/api/health" && request.method === "GET") {
      sendJson(response, 200, {
        ok: true,
        storage: MONGODB_URI ? "mongodb" : "file",
        service: "MusicBusiness Arena",
      });
      return;
    }

    if (url.pathname === "/api/admin/session" && request.method === "GET") {
      sendJsonWithHeaders(response, 200, {
        authenticated: Boolean(adminSession),
        configured: configuredAdminPassword(),
        account: adminSession ? {
          id: adminSession.session.accountId,
          email: adminSession.session.email,
          role: adminSession.session.role,
        } : null,
      }, {
        "Cache-Control": "no-store",
      });
      return;
    }

    if (url.pathname === "/api/admin/login" && request.method === "POST") {
      if (!configuredAdminPassword() && !(await readStore()).storeManagerAccounts.length) {
        sendJson(response, 503, {
          error: "Store Manager password is not configured. Add STORE_MANAGER_PASSWORD in Render environment variables.",
        });
        return;
      }

      await loginStoreManager(request, response);
      return;
    }

    if (url.pathname === "/api/admin/forgot-password" && request.method === "POST") {
      await forgotStoreManagerPassword(request, response);
      return;
    }

    if (url.pathname === "/api/admin/reset-password" && request.method === "POST") {
      await resetStoreManagerPassword(request, response);
      return;
    }

    if (url.pathname === "/api/admin/account" && request.method === "POST") {
      audit.action("Store Manager account settings");
      await updateStoreManagerAccount(request, response, adminSession);
      return;
    }

    if (url.pathname === "/api/admin/store" && request.method === "GET") {
      sendJsonWithHeaders(response, 200, managerStore(await readStore()), { "Cache-Control": "private, no-store" });
      return;
    }

    if (url.pathname === "/api/admin/review-contact" && request.method === "POST") {
      const { id } = JSON.parse((await readRequestBuffer(request, 4096)).toString("utf8"));
      const reviewedAt = await mutateStore((store) => {
        const ticket = store.contactMessages.find((item) => item.id === id);
        if (!ticket) return "";
        if (!ticket.reviewedAt) {
          ticket.reviewedAt = new Date().toISOString();
          store.auditLogs.push(adminAuditLogEntry(adminSession.session, "Reviewed contact request", ticket.id));
        }
        return ticket.reviewedAt;
      });
      sendJson(response, reviewedAt ? 200 : 404, reviewedAt ? { reviewedAt } : { error: "Request no longer exists." });
      return;
    }

    if (url.pathname === "/api/admin/record-manual-payout" && request.method === "POST") {
      const { artistId, transactionIds } = JSON.parse((await readRequestBuffer(request, 256 * 1024)).toString("utf8"));
      if (!Array.isArray(transactionIds) || !transactionIds.length) {
        sendJson(response, 400, { error: "Select unpaid transactions first." });
        return;
      }
      const selected = new Set(transactionIds);
      const recorded = await mutateStore((store) => {
        const eligible = store.transactions.filter((transaction) =>
          transaction.artistId === artistId && selected.has(transaction.id) && pendingManualPayout(transaction));
        if (eligible.length !== selected.size) return 0;
        const paidAt = new Date().toISOString();
        for (const transaction of eligible) {
          Object.assign(transaction, { payoutStatus: "paid", paidOutAt: paidAt, updatedAt: paidAt });
        }
        store.auditLogs.push(adminAuditLogEntry(adminSession.session, "Recorded manual payout", `${artistId} · ${eligible.length} transactions`));
        return eligible.length;
      });
      sendJson(response, recorded ? 200 : 409, recorded ? { recorded } : { error: "Payout records changed. Refresh and verify the current balance." });
      return;
    }

    if (url.pathname === "/api/admin/subscriber-update" && request.method === "POST") {
      await sendSubscriberUpdate(request, response);
      return;
    }

    if (url.pathname === "/api/admin/logout" && request.method === "POST") {
      await revokeAdminSession(adminSession);
      response.writeHead(200, {
        "Access-Control-Allow-Headers": "Content-Type",
        "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
        "Access-Control-Allow-Origin": "*",
        "Content-Type": "application/json; charset=utf-8",
        "Set-Cookie": [sessionCookie("", { clear: true }),
          "mba_traffic_admin=; Path=/api/traffic/; Max-Age=0; HttpOnly; SameSite=Lax"],
      });
      response.end(JSON.stringify({ ok: true }));
      return;
    }

    if (url.pathname === "/api/admin/store" && request.method === "POST") {
      const body = await readRequestBody(request);
      const payload = JSON.parse(body);
      const incoming = await normalizeUploads(payload.store || payload);
      delete incoming.artistAccounts;
      delete incoming.storeManagerAccounts;
      delete incoming.transactions;
      delete incoming.donations;
      const auditReason = auditReasonForAdminSave(payload);
      if (auditReason) {
        audit.action("Store Manager catalog or account update");
        incoming.auditLogs = [
          ...(incoming.auditLogs || []),
          adminAuditLogEntry(adminSession.session, "Store Manager data update", auditReason),
        ];
      }
      const store = await mergeAndWriteStore(incoming, {
        deletions: payload.deletions || {},
        clears: payload.clears || [],
        allowAnalyticsReset: payload.resetAnalytics === true,
      });
      sendJsonWithHeaders(response, 200, managerStore(store), { "Cache-Control": "private, no-store" });
      return;
    }

    if (url.pathname === "/api/store" && request.method === "POST") {
      if (!adminSession) {
        sendAdminUnauthorized(response);
        return;
      }
      const body = await readRequestBody(request);
      const payload = JSON.parse(body);
      const incoming = withoutClientAnalytics(await normalizeUploads(payload.store || payload));
      delete incoming.artistAccounts;
      delete incoming.storeManagerAccounts;
      const store = await mergeAndWriteStore(incoming, {
        deletions: payload.deletions || {},
        clears: withoutAnalyticsClears(payload.clears),
        allowAnalyticsReset: false,
        archiveDeletedAnalytics: true,
      });
      sendJson(response, 200, publicStore(store));
      return;
    }

    if (url.pathname === "/api/artist/upload" && request.method === "POST") {
      await saveArtistMediaUpload(request, response, url);
      return;
    }

    if (url.pathname === "/api/artist/store" && request.method === "POST") {
      await saveArtistStore(request, response);
      return;
    }

    if (url.pathname === "/api/streaming-click" && request.method === "POST") {
      await recordStreamingClick(request, response);
      return;
    }

    if (url.pathname === "/api/visitor-event" && request.method === "POST") {
      await recordVisitorEvent(request, response, Boolean(adminSession));
      return;
    }

    if (url.pathname === "/api/analytics-increment" && request.method === "POST") {
      await incrementAnalytics(request, response);
      return;
    }

    if (url.pathname.startsWith("/api/beats/")) {
      await beatLicenses.handle(request, response, url, { internal: Boolean(adminSession) });
      return;
    }

    if (url.pathname === "/api/create-checkout-session" && request.method === "POST") {
      await createCheckoutSession(request, response, adminSession);
      return;
    }

    await serveStatic(request, response, adminSession, audit);
  } catch (error) {
    sendJson(response, error.name === "BannerValidationError" ? 400 : 500, { error: error.message || "Local server error" });
  }
}

ensureStorage().then(() => {
  http.createServer(handleRequest).listen(PORT, HOST, () => {
    console.log(`MusicBusiness Arena running at http://${HOST}:${PORT}`);
    geolocation.start();
    if (MONGODB_URI && hasValidStripeSecretKey) {
      const reconcile = async () => {
        try {
          const results = await Promise.allSettled([checkoutReconciliation.reconcile(), beatLicenses.reconcilePending()]);
          for (const result of results) if (result.status === "rejected") {
            console.error("Checkout reconciliation failed:", result.reason?.name || "Error");
          }
        } catch (error) {
          console.error("Checkout reconciliation failed:", error.name);
        } finally {
          setTimeout(reconcile, 60_000).unref();
        }
      };
      void reconcile();
    }
  });
});

process.on("SIGINT", async () => {
  await mongoClient?.close();
  process.exit(0);
});

process.on("SIGTERM", async () => {
  await mongoClient?.close();
  process.exit(0);
});
