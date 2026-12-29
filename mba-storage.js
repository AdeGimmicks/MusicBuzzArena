/* ===================================================
   FRONTEND DATA STORAGE HELPER

   CODE OWNER GUIDE

   Loads and saves website data through backend APIs, with local fallback behavior for development.
   Used by: public pages, artist dashboard, and Store Manager.
   Does not decide page layout.
=================================================== */

/* ===================================================
   DEFAULT FRONTEND STORE

   Provides starter website data for the browser if saved
   backend data has not loaded yet.

   Used by:
   - Public pages
   - Artist Dashboard
   - Store Manager
=================================================== */
const MBA_DEFAULT_STORE = {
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
    commissionRate: 15,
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
};

/* ===================================================
   STORE API SETTINGS AND CACHE

   Controls where browser pages load/save website data and
   how long a loaded copy is cached before refreshing.
=================================================== */
const MBA_STORAGE_KEY = "musicbusiness-arena-store";
const MBA_API_BASE = window.location.protocol === "file:" ? "http://127.0.0.1:8010" : "";
const MBA_CACHE_TTL = 30000;
let storeCache = null;
let storeCacheAt = 0;
let storeCacheEndpoint = "";
let storeRequest = null;
let storeRequestEndpoint = "";

/* ===================================================
   STORE LOADING AND SAVING

   Loads data from the backend, saves data back to the backend,
   and notifies other pages when data has changed.
=================================================== */
function apiUrl(path) {
  return `${MBA_API_BASE}${path}`;
}

function cloneDefaultStore() {
  return JSON.parse(JSON.stringify(MBA_DEFAULT_STORE));
}

function cacheStore(store) {
  storeCache = store;
  storeCacheAt = Date.now();
  return store;
}

function isArtistDashboardStore() {
  return document.body?.classList.contains("artist-console-body") || /^\/artist-dashboard(?:\.html)?$/.test(window.location.pathname);
}

function artistDashboardRequestHeaders(headers = {}) {
  const artistId = isArtistDashboardStore()
    ? new URLSearchParams(window.location.search).get("artist")
    : "";
  return artistId ? { ...headers, "X-MBA-Artist-Id": artistId } : headers;
}

function storeEndpoint(options = {}) {
  if (options.artist === true || isArtistDashboardStore()) return "/api/artist/store";
  return "/api/store";
}

function notifyStoreSaved(store) {
  window.dispatchEvent(new CustomEvent("mba:store-saved", { detail: { store } }));
}

let initialCatalog;
function readInitialCatalog() {
  if (initialCatalog !== undefined) return initialCatalog;
  const data = document.getElementById("mbaInitialCatalog");
  try {
    initialCatalog = data ? JSON.parse(data.textContent) : null;
  } catch {
    initialCatalog = null;
  }
  return initialCatalog;
}

async function loadStore(options = {}) {
  const force = options === true || options.force === true;
  const endpoint = storeEndpoint(options);
  const artistDashboardRequest = endpoint === "/api/artist/store";
  if (!force && storeCache && storeCacheEndpoint === endpoint && Date.now() - storeCacheAt < MBA_CACHE_TTL) {
    return storeCache;
  }

  if (!force && storeRequest && storeRequestEndpoint === endpoint) return storeRequest;

  try {
    storeRequestEndpoint = endpoint;
    storeRequest = fetch(apiUrl(endpoint), {
      credentials: "same-origin",
      headers: artistDashboardRequest ? artistDashboardRequestHeaders() : {},
    })
      .then(async (response) => {
        if (response.ok) return response.json();
        if (artistDashboardRequest) {
          const payload = await response.json().catch(() => ({}));
          throw new Error(payload.error || "This artist session is no longer available.");
        }
        return null;
      })
      .then((store) => {
        if (!store) return null;
        storeCacheEndpoint = endpoint;
        return cacheStore(store);
      })
      .finally(() => {
        storeRequest = null;
        storeRequestEndpoint = "";
      });
    const store = await storeRequest;
    if (store) return store;
  } catch (error) {
    if (artistDashboardRequest) throw error;
    // File mode fallback.
  }

  try {
    return cacheStore(JSON.parse(localStorage.getItem(MBA_STORAGE_KEY)) || cloneDefaultStore());
  } catch {
    return cacheStore(cloneDefaultStore());
  }
}

async function saveStore(store, options = {}) {
  const endpoint = storeEndpoint(options);
  try {
    const response = await fetch(apiUrl(endpoint), {
      method: "POST",
      headers: artistDashboardRequestHeaders({
        "Content-Type": "application/json",
      }),
      credentials: "same-origin",
      keepalive: options.keepalive === true,
      body: JSON.stringify({
        store,
        deletions: options.deletions || {},
        clears: options.clears || [],
      }),
    });

    if (response.ok) {
      const saved = await response.json();
      storeCacheEndpoint = endpoint;
      cacheStore(saved);
      try {
        localStorage.setItem(MBA_STORAGE_KEY, JSON.stringify(saved));
      } catch {
        // Large media saves to the local server; browser storage is only a small convenience cache.
      }
      notifyStoreSaved(saved);
      return saved;
    }
    if (endpoint === "/api/artist/store") {
      const payload = await response.json().catch(() => ({}));
      throw new Error(payload.error || `The artist dashboard could not save this step (${response.status}). Please try again.`);
    }
  } catch (error) {
    if (endpoint === "/api/artist/store") throw error;
    if (window.location.protocol === "file:") {
      throw new Error("Open http://127.0.0.1:8010/upload so uploads save to your computer.");
    }
  }

  try {
    localStorage.setItem(MBA_STORAGE_KEY, JSON.stringify(store));
    notifyStoreSaved(store);
    return cacheStore(store);
  } catch {
    throw new Error("The browser storage is full. Use http://127.0.0.1:8010/upload for uploads.");
  }
}

/* ===================================================
   ANALYTICS HELPERS

   Sends page visit and click increments to the backend so
   analytics can remain permanently recorded.
=================================================== */
async function incrementAnalytics(entityType, entityId, field) {
  const response = await fetch(apiUrl("/api/analytics-increment"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ entityType, entityId, field }),
    keepalive: true,
  });
  if (!response.ok) return null;
  return response.json();
}

const recordedVisitorPageViews = new Set();

function visitorId() {
  const key = "mba-anonymous-visitor-id";
  try {
    let value = localStorage.getItem(key);
    if (!value) {
      value = crypto.randomUUID?.() || `visitor-${Date.now()}-${Math.random().toString(16).slice(2)}`;
      localStorage.setItem(key, value);
    }
    return value;
  } catch {
    return `session-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  }
}

function visitorSessionId() {
  const key = "mba-visitor-session-id";
  try {
    let value = sessionStorage.getItem(key);
    if (!value) {
      value = crypto.randomUUID?.() || `session-${Date.now()}-${Math.random().toString(16).slice(2)}`;
      sessionStorage.setItem(key, value);
    }
    return value;
  } catch {
    return `session-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  }
}

function visitorLandingContext() {
  const key = "mba-visitor-landing";
  const params = new URLSearchParams(window.location.search);
  const attributionKeys = ["utm_source", "utm_medium", "utm_campaign", "utm_id", "gclid", "gbraid", "wbraid", "fbclid", "ttclid", "msclkid"];
  const attribution = Object.fromEntries(attributionKeys.filter((name) => params.get(name)).map((name) => [
    name, name.endsWith("clid") || name.endsWith("braid") ? "present" : params.get(name).slice(0, 120),
  ]));
  const context = { referrer: document.referrer || "", utmSource: params.get("utm_source") || "", attribution };
  try {
    const saved = JSON.parse(sessionStorage.getItem(key) || "null");
    const externalReferrer = /^https?:\/\//i.test(context.referrer) &&
      new URL(context.referrer).hostname.replace(/^www\./, "") !== location.hostname.replace(/^www\./, "");
    if (saved && !Object.keys(attribution).length && !externalReferrer) return saved;
    sessionStorage.setItem(key, JSON.stringify(context));
    return context;
  } catch {
    return context;
  }
}

async function trackVisitorEvent(details = {}) {
  const eventType = details.eventType || "page_view";
  const pagePath = `${window.location.pathname}${window.location.search}`;
  const dedupeKey = `${eventType}:${pagePath}:${details.artistId || ""}:${details.releaseId || ""}`;
  if (eventType === "page_view" && recordedVisitorPageViews.has(dedupeKey)) return null;
  if (eventType === "page_view") recordedVisitorPageViews.add(dedupeKey);
  const landing = visitorLandingContext();

  try {
    const response = await fetch(apiUrl("/api/visitor-event"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        visitorId: visitorId(),
        sessionId: visitorSessionId(),
        eventType,
        activity: details.activity || "",
        pageType: details.pageType || "page",
        pagePath,
        pageTitle: document.title,
        artistId: details.artistId || "",
        artistName: details.artistName || "",
        releaseId: details.releaseId || "",
        releaseTitle: details.releaseTitle || "",
        platformKey: details.platformKey || "",
        platformName: details.platformName || "",
        playbackSessionId: details.playbackSessionId || "",
        playbackMeasurement: details.playbackMeasurement || "",
        listeningSeconds: details.listeningSeconds,
        playbackPositionSeconds: details.playbackPositionSeconds,
        mediaDurationSeconds: details.mediaDurationSeconds,
        referrer: document.referrer || "",
        landingReferrer: landing.referrer || "",
        utmSource: landing.utmSource || "",
        landingAttribution: landing.attribution || {},
        language: navigator.language || "",
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || "",
      }),
      keepalive: true,
    });
    return response.ok ? response.json() : null;
  } catch {
    return null;
  }
}

/* ===================================================
   SHARED RELEASE HELPERS

   Creates IDs and returns approved public releases for use
   across public pages and dashboards.
=================================================== */
function uid(prefix) {
  return `${prefix}-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function approvedReleases(store) {
  return (store.releases || []).filter((release) => release.status === "approved");
}

window.MBA = {
  loadStore,
  readInitialCatalog,
  saveStore,
  incrementAnalytics,
  trackVisitorEvent,
  uid,
  approvedReleases,
  defaults: cloneDefaultStore,
};
