const crypto = require("node:crypto");
const fs = require("node:fs/promises");
const path = require("node:path");
const { destination, clean, createVisitorNetwork, nonPublic, attribution, boundedInt, classify, isAnalyticsTest } = require("./traffic-model");
const { maskedPublicIp, publicNetworkReference } = require("./security-audit");
const { report, campaignRows } = require("./traffic-report");
const CLIENT_ACTIVITIES = new Set([
  "listen_click", "download_click", "video_click", "streaming_click", "platform_external_click",
  "platform_embed_open", "platform_playback_start", "platform_playback_pause", "platform_playback_resume",
  "platform_playback_progress", "platform_playback_complete", "platform_measurement_unavailable", "link_click", "beat_preview", "music_preview",
]);

const DAY = 86400000;
const SESSION = 30 * 60000;
const ACTION = "mba_traffic";
const MAX_ACTIVE_PER_PAGE = 7200;
const PUBLIC_FILES = new Set([
  "/marketplace.html", "/main dashboard.html", "/index.html", "/artist-page.html", "/artist-page-2.html", "/download.html",
  "/videos.html", "/about.html", "/contact.html", "/upload.html",
]);
const COOKIE = { consent: "mba_traffic_consent", visitor: "mba_traffic_visitor", session: "mba_traffic_session", admin: "mba_traffic_admin" };

function cookies(request) {
  return Object.fromEntries(String(request.headers.cookie || "").split(";").map((part) => part.trim().split("=")));
}

function documentActivity(pathname, file, catalog) {
  if (pathname.startsWith("/listen/")) return "Viewed listening links";
  if (file === "/download.html") return "Viewed download page";
  if (file === "/marketplace.html") {
    const section = { beats: "Beats", music: "Music", artists: "Artists", producers: "Producers" }[pathname.split("/")[2]];
    return section ? `Viewed MBA Music Hub — ${section}` : "Viewed MBA Music Hub";
  }
  if (file === "/artist-page.html" || file === "/artist-page-2.html") {
    if (pathname.split("/")[2] === "beats") return catalog?.releaseId ? "Viewed beat" : "Viewed producer beats";
    if (pathname.split("/")[2] === "music") return "Viewed music catalog";
    return "Viewed artist or producer profile";
  }
  return file === "/videos.html" ? "Viewed videos" : "Viewed page";
}

function navigation(request) {
  const { headers } = request;
  return request.method === "GET" && (!headers["sec-fetch-dest"] || headers["sec-fetch-dest"] === "document") &&
    !/prefetch|prerender/i.test(`${headers["sec-purpose"] || ""} ${headers.purpose || ""}`);
}

function reply(response, status, value, headers = {}) {
  response.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff", ...headers,
  });
  response.end(typeof value === "string" ? value : JSON.stringify(value));
}

async function body(request, max = 48000) {
  if (!/^application\/json(?:;|$)/i.test(request.headers["content-type"] || "")) throw new InputError("JSON is required");
  const chunks = [];
  let length = 0;
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    length += chunk.length;
    if (length > max) throw new InputError("Request too large");
    chunks.push(chunk);
  }
  try {
    const result = JSON.parse(Buffer.concat(chunks).toString());
    if (!result || typeof result !== "object" || Array.isArray(result)) throw new Error();
    return result;
  } catch {
    throw new InputError("Invalid request");
  }
}

class InputError extends Error {}

function createTrafficMonitor({ env = process.env, database, readStore, device, ownerName = () => "Owner", fetcher = fetch, visitorNetwork = createVisitorNetwork(env), locate = () => ({}) }) {
  const secret = env.TRAFFIC_SIGNING_SECRET || "";
  const adminPassword = env.TRAFFIC_ADMIN_PASSWORD || "";
  let origin;
  try {
    origin = new URL(env.TRAFFIC_ORIGIN);
    if (!["https:", "http:"].includes(origin.protocol) || origin.username || origin.password) throw new Error();
  } catch {
    origin = null;
  }
  const enabled = env.TRAFFIC_MONITOR_ENABLED === "true" && secret.length >= 32 && origin &&
    (origin.protocol === "https:" || ["localhost", "127.0.0.1"].includes(origin.hostname));
  const configuredHost = origin?.hostname;
  const firstParty = (url) => url.host === origin?.host || (configuredHost === "musicbusinessarena.com" && url.host === "www.musicbusinessarena.com");
  const canVerifyLinks = secret.length >= 32 && origin;
  const aggregateEnabled = env.TRAFFIC_AGGREGATE_ENABLED !== "false";
  const edgeSecret = env.TRAFFIC_COUNTRY_EDGE_SECRET || "";
  const retention = boundedInt(env.TRAFFIC_RETENTION_DAYS, 90, 1, 365);
  const suspicious = boundedInt(env.TRAFFIC_SUSPICIOUS_THRESHOLD, 30, 20, 79);
  const thresholds = { suspicious, bot: boundedInt(env.TRAFFIC_BOT_THRESHOLD, 75, Math.max(60, suspicious + 1), 100) };
  if (thresholds.bot <= suspicious) thresholds.bot = suspicious + 15;
  const sitekey = env.TURNSTILE_SECRET_KEY ? clean(env.TURNSTILE_SITE_KEY, 100) : "";
  const rates = new Map();
  const ongoingLookups = new Map();
  let collectionsPromise;

  function digest(value) {
    return crypto.createHmac("sha256", secret).update(value).digest("base64url");
  }

  function equal(left, right) {
    const a = Buffer.from(left);
    const b = Buffer.from(right);
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  }

  function sign(kind, value, lifetime) {
    const data = Buffer.from(JSON.stringify({ ...value, exp: Date.now() + lifetime })).toString("base64url");
    return `${data}.${digest(`${kind}:${data}`)}`;
  }

  function verify(kind, token) {
    if (typeof token !== "string" || token.length > 12000) return null;
    const [data, hash, extra] = token.split(".");
    if (!hash || extra !== undefined || !equal(hash, digest(`${kind}:${data}`))) return null;
    try {
      const payload = JSON.parse(Buffer.from(data, "base64url").toString());
      return payload.exp > Date.now() ? payload : null;
    } catch {
      return null;
    }
  }

  function cookie(name, value, seconds, route = "/") {
    return `${name}=${value}; Path=${route}; Max-Age=${seconds}; SameSite=Lax; HttpOnly${origin.protocol === "https:" ? "; Secure" : ""}`;
  }

  function rate(key, limit, period) {
    const now = Date.now();
    if (rates.size >= 12000) {
      for (const [id, entry] of rates) if (entry.end <= now) rates.delete(id);
      if (!rates.has(key) && rates.size >= 12000) return false;
    }
    let entry = rates.get(key);
    if (!entry || entry.end <= now) {
      entry = { count: 0, end: now + period };
      rates.set(key, entry);
    }
    return ++entry.count <= limit;
  }

  async function collections() {
    if (!collectionsPromise) {
      collectionsPromise = (async () => {
        const db = await database();
        if (!db) throw new Error("Monitoring requires MongoDB");
        const sessions = db.collection("trafficSessions");
        const visits = db.collection("trafficVisits");
        const clicks = db.collection("trafficOutbound");
        const network = db.collection("trafficNetworkCache");
        const tokens = db.collection("trafficTurnstileTokens");
        const campaigns = db.collection("trafficCampaignReports");
        const coverage = db.collection("trafficCoverage");
        const activity = db.collection("trafficActivity");
        const visitors = db.collection("trafficVisitors");
        await Promise.all([
          ...[sessions, visits, clicks, network, tokens, coverage, activity, visitors].map((collection) =>
            collection.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 })),
          visits.createIndex({ at: -1 }), clicks.createIndex({ at: -1 }),
          visits.createIndex({ visitorId: 1, at: -1 }), clicks.createIndex({ visitorId: 1, at: -1 }),
          visits.createIndex({ sessionId: 1, at: -1 }), clicks.createIndex({ sessionId: 1, at: -1 }),
          clicks.createIndex({ sessionId: 1, releaseId: 1, platform: 1, at: -1 }),
          sessions.createIndex({ source: 1, campaign: 1, startedAt: 1 }),
          coverage.createIndex({ date: 1 }),
          activity.createIndex({ at: -1 }), activity.createIndex({ visitorId: 1, at: -1 }),
          campaigns.createIndex({ date: -1, source: 1, campaign: 1 }),
        ]);
        return { sessions, visits, clicks, network, tokens, campaigns, coverage, activity, visitors };
      })().catch((error) => {
        collectionsPromise = null;
        throw error;
      });
    }
    return collectionsPromise;
  }

  function background(promise) {
    promise.catch(() => {
      if (rate("error-log", 1, 60000)) console.warn("Traffic monitoring write unavailable");
    });
  }

  function networkDetails(request) {
    const { ip, country } = visitorNetwork(request);
    return { ip, country, ipId: ip ? digest(`address:${ip}`) : "" };
  }

  async function lookupNetwork(ip, ipId, cache) {
    if (!env.IPINFO_TOKEN || !ip || nonPublic(ip)) return { type: "Unknown" };
    if (ongoingLookups.has(ipId)) return ongoingLookups.get(ipId);
    if (ongoingLookups.size >= 32) return { type: "Unknown" };
    const lookup = (async () => {
      const cached = await cache.findOne({ _id: ipId, expiresAt: { $gt: new Date() } });
      if (cached) return cached.result;
      const enhanced = env.IPINFO_MODE === "plus";
      let result = { type: "Unknown" };
      let success = false;
      try {
        const response = await fetcher(`https://api.ipinfo.io/${enhanced ? "lookup" : "lite"}/${encodeURIComponent(ip)}`, {
          headers: { Authorization: `Bearer ${env.IPINFO_TOKEN}` }, signal: AbortSignal.timeout(2500), redirect: "error",
        });
        if (response.ok) {
          const data = await response.json();
          const flag = (value) => typeof value === "boolean" ? value : null;
          const type = data.is_hosting === true || data.as?.type === "hosting" ? "Hosting / data center"
            : data.is_mobile === true ? "Mobile" : data.as?.type === "isp" ? "ISP (residential possible)" : "Unknown";
          result = {
            country: clean(data.geo?.country_code || data.country_code, 2).toUpperCase(),
            region: clean(data.geo?.region), city: clean(data.geo?.city), provider: clean(data.as?.name || data.as_name),
            asn: clean(data.as?.asn || data.asn, 24), type,
            vpn: flag(data.anonymous?.is_vpn), proxy: flag(data.anonymous?.is_proxy), tor: flag(data.anonymous?.is_tor),
            suspicious: flag(data.is_anonymous),
          };
          success = true;
        }
      } catch {}
      await cache.updateOne({ _id: ipId }, { $set: { result, expiresAt: new Date(Date.now() + (success ? DAY : 300000)) } }, { upsert: true });
      return result;
    })().finally(() => ongoingLookups.delete(ipId));
    ongoingLookups.set(ipId, lookup);
    return lookup;
  }

  function acquisitionSnapshot(value) {
    return { source: value.source, campaign: value.campaign, trafficType: value.trafficType, referrer: value.referrer };
  }

  function sessionFor(request, page, response) {
    const saved = cookies(request);
    const visitor = verify("visitor", saved[COOKIE.visitor])?.id || crypto.randomUUID();
    let session = verify("session", saved[COOKIE.session]);
    const adClick = Object.values(page.attribution.clickIds)[0] || "";
    const newAdClick = adClick && session?.adClick !== adClick;
    const newCampaign = page.attribution.campaign && session?.campaign !== page.attribution.campaign;
    if (session && !page.attribution.acquired && isAnalyticsTest(session.source, session.campaign)) page.internal = true;
    const changedAudience = session && (Boolean(session.internal) !== page.internal || Boolean(session.owner) !== Boolean(page.owner));
    const newSource = page.attribution.acquired && page.attribution.source !== "Direct" && session?.source !== page.attribution.source;
    if (!session || session.visitor !== visitor || newCampaign || newSource || newAdClick || changedAudience) {
      session = {
        id: crypto.randomUUID(), visitor, start: page.at, landingId: page.id,
        ...acquisitionSnapshot(page.attribution), adClick, internal: page.internal, owner: page.owner === true,
      };
    }
    if (page.id === session.landingId) Object.assign(session, acquisitionSnapshot(page.attribution));
    response.setHeader("Set-Cookie", [
      cookie(COOKIE.consent, "yes", retention * 86400),
      cookie(COOKIE.visitor, sign("visitor", { id: visitor }, retention * DAY), retention * 86400),
      cookie(COOKIE.session, sign("session", session, SESSION), SESSION / 1000),
    ]);
    return session;
  }

  async function savePage(session, page, request) {
    if (!rate(`session-pages:${session.id}`, 120, 60000)) return;
    const { ip, ipId, country } = networkDetails(request);
    const at = new Date(page.at);
    const headerCountry = clean(request.headers["cf-ipcountry"], 2).toUpperCase();
    const proof = clean(request.headers["x-mba-country-proof"], 256);
    const verifiedEdge = edgeSecret.length >= 32 && equal(proof, edgeSecret);
    const edge = verifiedEdge && /^[A-Z]{2}$/.test(headerCountry) && headerCountry !== "XX"
      ? { country: headerCountry, region: clean(request.headers["x-mba-geo-region"]), city: clean(request.headers["x-mba-geo-city"]) }
      : { country };
    const geography = locate(ip, edge.country);
    for (const [key, value] of Object.entries(edge)) if (value) geography[key] = value;
    const expiresAt = new Date(page.at + retention * DAY);
    const { sessions, visits, network, visitors } = await collections();
    const visitor = await visitors.findOneAndUpdate({ _id: session.visitor }, {
      $setOnInsert: { firstSeenAt: at, firstSessionId: session.id, firstTouch: page.attribution },
      $max: { expiresAt },
    }, { upsert: true, returnDocument: "after" }).catch((error) => {
      if (error.code !== 11000) throw error;
      return visitors.findOne({ _id: session.visitor });
    });
    const sessionUpdate = {
      $setOnInsert: {
        visitorId: session.visitor, source: session.source, campaign: session.campaign,
        attribution: session.landingId === page.id ? page.attribution : null,
        firstTouch: visitor?.firstTouch, visitorType: visitor?.firstSessionId === session.id ? "New" : "Returning",
        landingPage: session.landingId === page.id ? page.pathname : "", startedAt: new Date(session.start),
        maskedIp: maskedPublicIp(ip), internal: page.internal, ...(page.owner && { owner: true }),
        device: page.device, userAgent: page.userAgent, ipId, network: { type: "Unknown", ...geography },
        verification: { status: "unavailable" },
      },
      $max: { "server.automation": page.server.automation, lastSeenAt: at, expiresAt },
    };
    if (session.landingId === page.id) {
      delete sessionUpdate.$setOnInsert.attribution;
      delete sessionUpdate.$setOnInsert.landingPage;
      sessionUpdate.$set = { attribution: page.attribution, landingPage: page.pathname };
    }
    const inserted = await sessions.updateOne({ _id: session.id }, sessionUpdate, { upsert: true }).catch((error) => {
      if (error.code !== 11000) throw error;
      return sessions.updateOne({ _id: session.id }, sessionUpdate);
    });
    await visits.updateOne({ _id: page.id }, { $setOnInsert: {
      sessionId: session.id, visitorId: session.visitor, pathname: page.pathname, kind: page.kind,
      artistId: page.artistId, artist: page.artist, releaseId: page.releaseId, song: page.song, activity: page.activity,
      internal: page.internal, ...(page.owner && { owner: true }), landing: session.landingId === page.id, at, expiresAt,
      ...acquisitionSnapshot(session), automation: page.server.automation === true,
      ...(ip && { maskedIp: maskedPublicIp(ip), networkRef: publicNetworkReference(ip, at, secret) }),
      ...(Object.keys(geography).length && { network: geography }),
    } }, { upsert: true });
    await sessions.updateOne({ _id: session.id, $or: [{ lastPageAt: { $lte: at } }, { lastPageAt: { $exists: false } }] },
      { $set: { exitPage: page.pathname, lastPageAt: at } });
    if (page.server.automation) background(saveRisk(sessions, session.id));
    if (inserted.upsertedCount && env.IPINFO_TOKEN) {
      background(lookupNetwork(ip, ipId, network).then(async (result) => {
        await sessions.updateOne({ _id: session.id }, { $set: { network: { ...result, ...geography } } });
        await saveRisk(sessions, session.id);
      }));
    }
  }

  async function saveRisk(sessions, id) {
    const current = await sessions.findOne({ _id: id });
    if (!current) return;
    // A concurrent signal update should leave the newer writer responsible for its snapshot.
    const signals = Object.fromEntries(["server", "behavior", "network", "verification"].map((key) =>
      [key, current[key] ?? { $exists: false }]));
    await sessions.updateOne({ _id: id, ...signals }, {
      $set: { risk: { ...classify(current, thresholds), thresholds, at: new Date() } },
    });
  }

  function document(request, response, url, file, catalog, internal = false, owner = false) {
    if (!enabled || !firstParty(url) || !navigation(request) || !PUBLIC_FILES.has(file)) return null;
    const userAgent = clean(request.headers["user-agent"], 300);
    const referrer = request.headers.referer;
    const paymentReturn = ["checkout", "support", "purchase", "cancelled"].some((name) => url.searchParams.has(name));
    const paymentReferrer = paymentReturn && /^https:\/\/(checkout|billing)\.stripe\.com(?:[/:]|$)/i.test(referrer || "");
    const acquisition = attribution(url, paymentReferrer ? "" : referrer, digest);
    const page = {
      id: crypto.randomUUID(), at: Date.now(), pathname: clean(url.pathname, 350), kind: file,
      artistId: catalog?.artistId || "", artist: catalog?.artistName || "",
      activity: documentActivity(url.pathname, file, catalog),
      releaseId: catalog?.releaseId || "", song: catalog?.releaseTitle || "",
      attribution: acquisition,
      userAgent, device: device(userAgent), owner, internal: owner || internal || isAnalyticsTest(acquisition.source, acquisition.campaign),
      server: { automation: /bot\b|crawler|spider|slurp|preview|facebookexternalhit|facebot|headless|curl\/|wget\/|python-requests/i.test(userAgent) },
    };
    const consent = request.headers["sec-gpc"] === "1" ? "no" : cookies(request)[COOKIE.consent];
    const savedSession = verify("session", cookies(request)[COOKIE.session]);
    const testNavigation = !acquisition.acquired && isAnalyticsTest(savedSession?.source, savedSession?.campaign);
    if (aggregateEnabled && !page.internal && !testNavigation) {
      const countryHeader = clean(request.headers["cf-ipcountry"], 8).toUpperCase();
      const edgeProof = clean(request.headers["x-mba-country-proof"], 256);
      const country = edgeSecret.length >= 32 && equal(edgeProof, edgeSecret) && /^[A-Z]{2}$/.test(countryHeader) && countryHeader !== "XX"
        ? countryHeader : visitorNetwork(request).country || "Unknown";
      response.once("finish", () => {
        if (response.statusCode === 200) background(saveCoverage(page, consent === "yes", country));
      });
    }
    const { ipId } = networkDetails(request);
    if (!rate(`documents:${ipId}`, 180, 60000)) return null;
    if (consent === "yes") {
      const session = sessionFor(request, page, response);
      page.sessionId = session.id;
      response.once("finish", () => {
        if (response.statusCode === 200) background(savePage(session, page, request));
      });
    }
    const choice = ["yes", "no"].includes(consent) ? consent : "ask";
    return `<script src="/traffic-client.js?v=visitor-monitoring" defer data-choice="${choice}" data-page="${sign("page", page, 2 * 3600000)}"></script>`;
  }


  function currentSession(request) {
    if (!enabled || request.headers["sec-gpc"] === "1") return null;
    const saved = cookies(request);
    if (saved[COOKIE.consent] !== "yes") return null;
    const session = verify("session", saved[COOKIE.session]);
    const visitor = verify("visitor", saved[COOKIE.visitor]);
    return session && visitor?.id === session.visitor ? session : null;
  }

  function recordActivity(request, details, internal = false) {
    const session = currentSession(request);
    if (!session || !rate(`activity:${session.id}`, 90, 60000)) return;
    const at = new Date();
    background(collections().then(async ({ activity, sessions }) => {
      const { dedupeId, ...fields } = details;
      const event = {
        ...fields, ...acquisitionSnapshot(session), ...(session.owner && { owner: true }), internal: internal || session.internal === true, at, sessionId: session.id, visitorId: session.visitor,
        expiresAt: new Date(+at + retention * DAY),
      };
      if (dedupeId) {
        const id = digest(`activity:${details.type}:${dedupeId}`);
        await activity.updateOne({ _id: id }, { $setOnInsert: event }, { upsert: true });
      } else if (details.type === "platform_playback_progress" && details.playbackId) {
        const id = digest(`progress:${session.id}:${details.playbackId}`);
        await activity.updateOne({ _id: id }, { $set: event }, { upsert: true });
      } else {
        await activity.insertOne(event);
      }
      await sessions.updateOne({ _id: session.id }, { $max: { lastSeenAt: at, expiresAt: event.expiresAt } });
    }));
  }

  function clientActivity(request, data, internal) {
    if (!CLIENT_ACTIVITIES.has(data.eventType)) return;
    const pathname = clean(data.pagePath, 350).split(/[?#]/, 1)[0];
    if (!pathname.startsWith("/") || pathname.startsWith("//")) return;
    recordActivity(request, {
      type: data.eventType, pathname, activity: clean(data.activity, 120),
      artistId: clean(data.artistId, 120), artist: clean(data.artistName, 160),
      releaseId: clean(data.releaseId, 120), song: clean(data.releaseTitle, 200),
      platform: clean(data.platformKey, 80), playbackId: clean(data.playbackSessionId, 120),
      listeningSeconds: data.playbackMeasurement === "supported" ? boundedInt(data.listeningSeconds, null, 0, 86400) : null,
    }, internal);
  }

  function checkoutMetadata(request, internal = false) {
    const session = currentSession(request);
    return session ? { mbaAnalyticsSession: session.id, ...((internal || session.internal) ? { mbaAnalyticsInternal: "1" } : {}) } : {};
  }

  async function transactionAttribution(checkout) {
    if (checkout.payment_status !== "paid" || !checkout.id) return {};
    const id = checkout.metadata?.mbaAnalyticsSession;
    if (!/^[a-f0-9-]{36}$/.test(id || "")) return {};
    try {
      const { sessions, activity } = await collections();
      const session = await sessions.findOne({ _id: id, expiresAt: { $gt: new Date() } });
      if (!session) return {};
      const at = new Date();
      const type = checkout.metadata.checkoutType === "support" ? "support_completed" : "purchase_completed";
      await activity.updateOne({ _id: digest(`paid:${checkout.id}`) }, { $setOnInsert: {
        type, at, visitorId: session.visitorId, sessionId: id, expiresAt: new Date(+at + retention * DAY),
        artistId: clean(checkout.metadata.artistId, 120), releaseId: clean(checkout.metadata.releaseId, 120),
        activity: type === "purchase_completed" ? "Completed purchase" : "Completed support payment",
        internal: session.internal === true || checkout.metadata.mbaAnalyticsInternal === "1",
        classification: session.server?.automation ? "Likely Bot" : session.risk?.classification || classify(session, thresholds).classification,
      } }, { upsert: true }).catch(() => {});
      return { analytics: {
        source: session.source, campaign: session.campaign, trafficType: session.attribution?.trafficType,
        country: session.network?.country, region: session.network?.region, city: session.network?.city,
        device: session.device?.device, internal: session.internal === true || checkout.metadata.mbaAnalyticsInternal === "1",
        classification: session.server?.automation ? "Likely Bot" : session.risk?.classification || classify(session, thresholds).classification,
      } };
    } catch {
      return {};
    }
  }

  async function saveCoverage(page, optedIn, country) {
    const date = new Date(page.at).toISOString().slice(0, 10);
    const source = page.attribution.source;
    const key = `${date}:${source}:${country}`;
    const { coverage } = await collections();
    await coverage.updateOne({ _id: key }, {
      $setOnInsert: { date, source, country, expiresAt: new Date(Date.parse(date) + (retention + 1) * DAY) },
      $inc: { requests: 1, optedInAtRequest: Number(optedIn), automationUa: Number(page.server.automation) },
    }, { upsert: true });
  }

  async function turnstile(token, sessionId, tokenCollection) {
    if (!sitekey) return { status: "unavailable" };
    if (!clean(token, 2048) || token.length > 2048) throw new InputError("Invalid verification token");
    const id = digest(`turnstile:${token}`);
    try {
      await tokenCollection.insertOne({ _id: id, expiresAt: new Date(Date.now() + 10 * 60000) });
    } catch (error) {
      if (error.code === 11000) return { status: "failed", reason: "reused_token" };
      throw error;
    }
    try {
      const response = await fetcher("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ secret: env.TURNSTILE_SECRET_KEY, response: token }),
        signal: AbortSignal.timeout(4000), redirect: "error",
      });
      if (!response.ok) return { status: "unavailable" };
      const data = await response.json();
      const time = Date.parse(data.challenge_ts);
      const valid = data.success === true && data.hostname === origin.hostname && data.action === ACTION &&
        data.cdata === sessionId && time <= Date.now() + 30000 && time >= Date.now() - 300000;
      return { status: valid ? "passed" : "failed", reason: valid ? "" : clean(data["error-codes"]?.[0], 80) || "invalid_claims" };
    } catch {
      return { status: "unavailable" };
    }
  }

  async function redirectStream(request, response, url) {
    const link = verify("out", url.pathname.slice("/traffic-out/".length));
    const target = link && destination(link.platform, link.url);
    if (!target || request.method !== "GET") return reply(response, 404, { error: "Streaming link unavailable" });
    const saved = cookies(request);
    const session = verify("session", saved[COOKIE.session]);
    if (enabled && navigation(request) && request.headers["sec-gpc"] !== "1" && saved[COOKIE.consent] === "yes" && session?.id === link.sessionId) {
      const at = new Date();
      const { ipId } = networkDetails(request);
      if (rate(`redirect:${ipId}`, 100, 60000) && rate(`clicks:${session.id}`, 80, 60000)) {
        const activation = clean(url.searchParams.get("activation"), 40);
        response.once("finish", () => background(saveClick(session, link, at, activation, true)));
      }
    }
    reply(response, 302, "", { Location: target, "Referrer-Policy": "no-referrer" });
  }

  async function saveClick(session, link, at, activation, issued) {
    const { sessions, clicks } = await collections();
    const current = await sessions.findOne({ _id: session.id });
    if (!current) return;
    const key = /^[a-f0-9-]{36}$/i.test(activation) ? activation : String(Math.floor(+at / 1000));
    const id = digest(`out:${session.id}:${link.releaseId}:${link.platform}:${key}`);
    const previous = await clicks.countDocuments({
      _id: { $ne: id }, sessionId: session.id, releaseId: link.releaseId, platform: link.platform,
      at: { $gte: new Date(+at - 10000), $lte: at },
    }, { limit: 10 });
    const burst = previous >= 3;
    const risk = classify({ ...current, server: { ...current.server, burst: current.server?.burst || burst } }, thresholds);
    const flags = issued ? { redirectIssued: true } : { browserClick: true };
    await clicks.updateOne({ _id: id }, { $max: flags, $setOnInsert: {
      sessionId: session.id, visitorId: session.visitor,
      ...acquisitionSnapshot({ ...session, ...current.attribution, source: current.source, campaign: current.campaign }),
      internal: current.internal, ...(current.owner && { owner: true }), automation: current.server?.automation,
      artistId: link.artistId, artist: link.artist, releaseId: link.releaseId, song: link.song, platform: link.platform,
      at, secondsBeforeClick: Math.max(0, Math.floor((+at - session.start) / 1000)), verification: current.verification,
      network: current.network, ...risk, repeat: previous > 0, expiresAt: new Date(+at + retention * DAY),
    } }, { upsert: true }).catch((error) => {
      if (error.code !== 11000) throw error;
      return clicks.updateOne({ _id: id }, { $max: flags });
    });
    if (burst) {
      await sessions.updateOne({ _id: session.id }, { $set: { "server.burst": true } });
      await saveRisk(sessions, session.id);
    }
  }

  async function mintLinks(data, session) {
    if (!Array.isArray(data.links) || data.links.length > 60) throw new InputError("Invalid streaming link list");
    const store = await readStore();
    const releases = new Map((store.releases || []).filter((release) => release.status === "approved").map((release) => [release.id, release]));
    const artists = new Map((store.artists || []).filter((artist) => artist.status !== "denied").map((artist) => [artist.id, artist]));
    return data.links.map((item) => {
      const release = releases.get(clean(item?.releaseId, 160));
      const artist = release && artists.get(release.artistId);
      const platform = clean(item?.platform, 40);
      const target = release && destination(platform, release.streaming?.[platform]);
      if (!artist || !target || target.length > 1500 || destination(platform, item?.url) !== target) return null;
      const link = {
        url: target, sessionId: session.id, platform, artistId: artist.id,
        artist: clean(artist.name), releaseId: release.id, song: clean(release.title),
      };
      return `/traffic-out/${sign("out", link, 2 * 3600000)}`;
    });
  }

  async function handle(request, response, url, context) {
    const route = url.pathname;
    const api = route.startsWith("/api/traffic/");
    const admin = ["/traffic-verification", "/traffic-verification.html", "/store-manager/analytics"].includes(route);
    const outbound = route.startsWith("/traffic-out/");
    if (!api && !admin && !outbound) return false;
    if (!canVerifyLinks || !firstParty(url) || (!enabled && !outbound)) {
      reply(response, 404, { error: "Traffic monitoring is unavailable" });
      return true;
    }
    try {
      if (outbound) {
        await redirectStream(request, response, url);
        return true;
      }
      if (admin && request.method === "GET") {
        if (!context && adminPassword.length < 16) reply(response, 503, { error: "Traffic administrator password must be configured" });
        else reply(response, 200, await fs.readFile(path.join(__dirname, "traffic-verification.html"), "utf8"), {
          "Content-Type": "text/html; charset=utf-8",
          "Content-Security-Policy": "default-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'",
          "Referrer-Policy": "no-referrer",
        });
        return true;
      }
      const { ipId } = networkDetails(request);
      const saved = cookies(request);
      const ipRateKey = ipId || "unknown";
      const requestOrigin = request.headers.origin;
      if (request.method === "POST" && requestOrigin !== origin.origin &&
          !(configuredHost === "musicbusinessarena.com" && requestOrigin === "https://www.musicbusinessarena.com")) {
        reply(response, 403, { error: "Same-origin request required" });
        return true;
      }
      if (!rate(`api:${ipRateKey}`, 240, 60000)) {
        reply(response, 429, { error: "Too many requests" });
        return true;
      }
      if (route === "/api/traffic/login" && request.method === "POST") {
        if (context) {
          reply(response, 401, { error: "Sign in through Store Manager to use Website Analytics." });
          return true;
        }
        if (!rate(`login:${ipRateKey}`, 6, 900000) || !rate("login-global", 60, 900000)) {
          reply(response, 429, { error: "Too many sign-in attempts" });
          return true;
        }
        const data = await body(request, 2048);
        if (adminPassword.length < 16 || !equal(digest(clean(data.password, 512)), digest(adminPassword))) {
          reply(response, 401, { error: "Incorrect password" });
        } else {
          reply(response, 200, { ok: true }, { "Set-Cookie": cookie(COOKIE.admin, sign("admin", { key: digest(adminPassword) }, 4 * 3600000), 14400, "/api/traffic/") });
        }
        return true;
      }
      if (route.startsWith("/api/traffic/admin/")) {
        const token = context ? null : verify("admin", saved[COOKIE.admin]);
        const authorized = context ? Boolean(context.sharedAdminSession) : adminPassword.length >= 16 && token?.key === digest(adminPassword);
        if (!authorized) {
          reply(response, 401, { error: "Traffic administrator sign-in required" });
          return true;
        }
        if (route.endsWith("/logout") && request.method === "POST") {
          reply(response, 200, { ok: true }, { "Set-Cookie": cookie(COOKIE.admin, "", 0, "/api/traffic/") });
          return true;
        }
        const workspace = ["/api/traffic/admin/dashboard", "/api/traffic/admin/dashboard-export"].includes(route) && request.method === "GET";
        if (workspace) {
          const historical = url.searchParams.get("dataset") === "historical";
          const exportMode = route.endsWith("-export");
          const store = !historical && url.searchParams.get("performance") === "true" ? await readStore() : null;
          const result = await report(historical ? null : await collections(), url.searchParams, thresholds, exportMode, aggregateEnabled,
            historical ? { historical, events: (await readStore()).visitorEvents || [] } : { enhanced: true, store, ownerName: clean(ownerName(), 80) || "Owner" });
          const visitMonth = url.searchParams.get("month");
          const monthSuffix = /^\d{4}-(0[1-9]|1[0-2])$/.test(visitMonth || "") ? `-${visitMonth}` : "";
          const filename = url.searchParams.get("performance") === "true" ? "traffic-performance.csv" : url.searchParams.get("type") === "visit" ? `website-visits${monthSuffix}.csv` : "analytics-records.csv";
          reply(response, 200, result, exportMode ? {
            "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${filename}"`,
          } : {});
          return true;
        }
        const db = await collections();
        if (route.endsWith("/campaigns") && request.method === "POST") {
          const rows = campaignRows(await body(request, 128000), (value) => crypto.createHash("sha256").update(value).digest("hex"));
          await db.campaigns.bulkWrite(rows.map(({ _id, ...row }) => ({
            updateOne: { filter: { _id }, update: { $set: { ...row, updatedAt: new Date() } }, upsert: true },
          })), { ordered: true });
          reply(response, 200, { saved: rows.length });
        } else if (["/api/traffic/admin/report", "/api/traffic/admin/export"].includes(route) && request.method === "GET") {
          const exportMode = route.endsWith("/export");
          const result = await report(db, url.searchParams, thresholds, exportMode, aggregateEnabled);
          reply(response, 200, result, exportMode ? {
            "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": 'attachment; filename="traffic-verification.csv"',
          } : {});
        } else reply(response, 404, { error: "Unknown traffic report" });
        return true;
      }
      if (request.method !== "POST") {
        reply(response, 405, { error: "POST required" });
        return true;
      }
      if (route === "/api/traffic/opt-out") {
        reply(response, 200, { ok: true }, { "Set-Cookie": [
          cookie(COOKIE.consent, "no", retention * 86400), cookie(COOKIE.visitor, "", 0), cookie(COOKIE.session, "", 0),
        ] });
        return true;
      }
      const data = await body(request);
      const page = verify("page", data.page);
      let session = verify("session", saved[COOKIE.session]);
      if (!page || request.headers["sec-gpc"] === "1") {
        reply(response, 403, { error: "Traffic signal unavailable" });
        return true;
      }
      if (route === "/api/traffic/start" && (saved[COOKIE.consent] === "yes" || data.consent === true)) {
        if (!rate(`starts:${ipRateKey}`, 60, 60000)) {
          reply(response, 429, { error: "Too many sessions" });
          return true;
        }
        if (context) {
          page.owner = context.sharedAdminSession?.owner === true;
          page.internal = Boolean(context.sharedAdminSession) || isAnalyticsTest(page.attribution.source, page.attribution.campaign);
        }
        session = sessionFor(request, page, response);
        // An existing opt-in is recorded on the HTML response. Only the first, opted-in page needs a write here.
        if (!page.sessionId || page.sessionId !== session.id) background(savePage(session, page, request));
        reply(response, 200, {
          sitekey, sessionId: session.id, action: ACTION,
          page: sign("page", { ...page, sessionId: session.id }, 2 * 3600000),
        });
        return true;
      }
      if (saved[COOKIE.consent] !== "yes" || !session || page.sessionId !== session.id) {
        reply(response, 403, { error: "Tracking consent and current session required" });
        return true;
      }
      if (route === "/api/traffic/links") {
        if (!rate(`mint:${session.id}`, 25, 60000)) {
          reply(response, 429, { error: "Streaming link limit reached" });
          return true;
        }
        const { sessions } = await collections();
        if (!await sessions.findOne({ _id: session.id }, { projection: { _id: 1 } })) {
          await savePage(session, page, request);
        }
        reply(response, 200, { links: await mintLinks(data, session) });
        return true;
      }
      if (route === "/api/traffic/click") {
        const token = verify("out", data.token);
        const activation = clean(data.activation, 40);
        if (!token || token.sessionId !== session.id || !destination(token.platform, token.url) ||
          !/^[a-f0-9-]{36}$/i.test(activation)) throw new InputError("Invalid streaming click");
        if (rate(`browser-clicks:${session.id}`, 80, 60000)) background(saveClick(session, token, new Date(), activation, false));
        reply(response, 202, { ok: true });
        return true;
      }
      const { sessions, visits, tokens } = await collections();
      if (route === "/api/traffic/verify") {
        if (!rate(`verify:${session.id}`, 3, 600000)) {
          reply(response, 429, { error: "Verification limit reached" });
          return true;
        }
        const verification = { ...await turnstile(data.token, session.id, tokens), at: new Date() };
        const existingSession = await sessions.findOne({ _id: session.id }, { projection: { _id: 1 } });
        if (!existingSession) await savePage(session, page, request);
        await sessions.updateOne({ _id: session.id, ...(verification.status === "passed" ? {} : { "verification.status": { $ne: "passed" } }) }, { $set: { verification } });
        background(saveRisk(sessions, session.id));
        reply(response, 200, { status: verification.status });
      } else if (route === "/api/traffic/behavior") {
        if (!rate(`behavior:${session.id}`, 36, 60000)) {
          reply(response, 429, { error: "Behavior rate limit reached" });
          return true;
        }
        const visibleLimit = Math.min(MAX_ACTIVE_PER_PAGE, Math.max(0, Math.floor((Date.now() - page.at) / 1000)));
        const count = (key, max = 10000) => boundedInt(data[key], 0, 0, max);
        const behavior = {
          activeSeconds: count("activeSeconds", visibleLimit), moves: count("moves"), touches: count("touches"),
          scrolls: count("scrolls"), links: count("links"), navigation: count("navigation"),
          rapid: data.rapid === true, webdriver: data.webdriver === true,
        };
        const firstClick = boundedInt(data.firstLinkSeconds, null, 0, visibleLimit);
        const applyBehavior = () => visits.updateOne({ _id: page.id, sessionId: session.id }, {
          $max: Object.fromEntries(Object.entries(behavior).map(([key, value]) => [`behavior.${key}`, value])),
          ...(firstClick !== null && behavior.links > 0 ? { $min: { "behavior.firstLinkSeconds": firstClick } } : {}),
        });
        let stored = await applyBehavior();
        if (!stored.matchedCount) {
          await savePage(session, page, request);
          stored = await applyBehavior();
        }
        if (stored.matchedCount) {
          const update = {
            activeSeconds: behavior.activeSeconds, moves: behavior.moves, touches: behavior.touches,
            scrolls: behavior.scrolls, links: behavior.links, rapid: behavior.rapid, webdriver: behavior.webdriver,
          };
          await sessions.updateOne({ _id: session.id }, {
            $max: Object.fromEntries(Object.entries(update).map(([key, value]) => [`behavior.${key}`, value])),
          });
          background(saveRisk(sessions, session.id));
        }
        reply(response, 200, { ok: true });
      } else reply(response, 404, { error: "Unknown traffic endpoint" });
    } catch (error) {
      if (error instanceof InputError || error.name === "TrafficInputError") reply(response, 400, { error: error.message });
      else {
        if (rate("error-log", 1, 60000)) console.warn("Traffic monitoring endpoint unavailable");
        reply(response, 503, { error: "Traffic monitoring storage is temporarily unavailable" });
      }
    }
    return true;
  }

  return { document, handle, enabled: Boolean(enabled), clientActivity, recordActivity, checkoutMetadata, transactionAttribution };
}

module.exports = { createTrafficMonitor };
