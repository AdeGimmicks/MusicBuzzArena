const crypto = require("node:crypto");
const fs = require("node:fs/promises");
const path = require("node:path");
const { destination, clean, proxyList, visitorIp, nonPublic, attribution, boundedInt, classify } = require("./traffic-model");
const { report, campaignRows } = require("./traffic-report");

const DAY = 86400000;
const SESSION = 30 * 60000;
const ACTION = "mba_traffic";
const MAX_ACTIVE_PER_PAGE = 7200;
const PUBLIC_FILES = new Set(["/marketplace.html", "/main dashboard.html", "/index.html", "/artist-page.html", "/artist-page-2.html", "/download.html", "/videos.html"]);
const COOKIE = { consent: "mba_traffic_consent", visitor: "mba_traffic_visitor", session: "mba_traffic_session", admin: "mba_traffic_admin" };

function cookies(request) {
  return Object.fromEntries(String(request.headers.cookie || "").split(";").map((part) => part.trim().split("=")));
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

function createTrafficMonitor({ env = process.env, database, readStore, device, fetcher = fetch }) {
  const secret = env.TRAFFIC_SIGNING_SECRET || "";
  const adminPassword = env.TRAFFIC_ADMIN_PASSWORD || "";
  let origin;
  let trusted = () => false;
  try {
    origin = new URL(env.TRAFFIC_ORIGIN);
    if (!["https:", "http:"].includes(origin.protocol) || origin.username || origin.password) throw new Error();
    trusted = proxyList(env.TRAFFIC_TRUSTED_PROXY_CIDRS || "");
  } catch {
    origin = null;
  }
  const enabled = env.TRAFFIC_MONITOR_ENABLED === "true" && secret.length >= 32 && origin &&
    (origin.protocol === "https:" || ["localhost", "127.0.0.1"].includes(origin.hostname));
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
        await Promise.all([
          ...[sessions, visits, clicks, network, tokens, coverage].map((collection) =>
            collection.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 })),
          visits.createIndex({ at: -1 }), clicks.createIndex({ at: -1 }),
          visits.createIndex({ visitorId: 1, at: -1 }), clicks.createIndex({ visitorId: 1, at: -1 }),
          visits.createIndex({ sessionId: 1, at: -1 }), clicks.createIndex({ sessionId: 1, at: -1 }),
          clicks.createIndex({ sessionId: 1, releaseId: 1, platform: 1, at: -1 }),
          sessions.createIndex({ source: 1, campaign: 1, startedAt: 1 }),
          coverage.createIndex({ date: 1 }),
          campaigns.createIndex({ date: -1, source: 1, campaign: 1 }),
        ]);
        return { sessions, visits, clicks, network, tokens, campaigns, coverage };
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
    const ip = visitorIp(request, trusted);
    return { ip, ipId: ip ? digest(`address:${ip}`) : "" };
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

  function sessionFor(request, page, response) {
    const saved = cookies(request);
    const visitor = verify("visitor", saved[COOKIE.visitor])?.id || crypto.randomUUID();
    let session = verify("session", saved[COOKIE.session]);
    const adClick = Object.values(page.attribution.clickIds)[0] || "";
    const newAdClick = adClick && session?.adClick !== adClick;
    const newCampaign = page.attribution.campaign && session?.campaign !== page.attribution.campaign;
    const newSource = page.attribution.source !== "Direct" && session?.source !== page.attribution.source;
    if (!session || session.visitor !== visitor || newCampaign || newSource || newAdClick) {
      session = {
        id: crypto.randomUUID(), visitor, start: page.at, landingId: page.id,
        source: page.attribution.source, campaign: page.attribution.campaign, adClick,
      };
    }
    response.setHeader("Set-Cookie", [
      cookie(COOKIE.consent, "yes", retention * 86400),
      cookie(COOKIE.visitor, sign("visitor", { id: visitor }, retention * DAY), retention * 86400),
      cookie(COOKIE.session, sign("session", session, SESSION), SESSION / 1000),
    ]);
    return session;
  }

  async function savePage(session, page, request) {
    if (!rate(`session-pages:${session.id}`, 120, 60000)) return;
    const { ip, ipId } = networkDetails(request);
    const at = new Date(page.at);
    const expiresAt = new Date(page.at + retention * DAY);
    const { sessions, visits, network } = await collections();
    const sessionUpdate = {
      $setOnInsert: {
        visitorId: session.visitor, source: session.source, campaign: session.campaign,
        attribution: page.attribution, landingPage: page.pathname, startedAt: new Date(session.start),
        device: page.device, userAgent: page.userAgent, ipId, network: { type: "Unknown" },
        verification: { status: "unavailable" },
      },
      $max: { "server.automation": page.server.automation, lastSeenAt: at, expiresAt },
    };
    const inserted = await sessions.updateOne({ _id: session.id }, sessionUpdate, { upsert: true }).catch((error) => {
      if (error.code !== 11000) throw error;
      return sessions.updateOne({ _id: session.id }, sessionUpdate);
    });
    await visits.updateOne({ _id: page.id }, { $setOnInsert: {
      sessionId: session.id, visitorId: session.visitor, pathname: page.pathname, kind: page.kind,
      artistId: page.artistId, artist: page.artist, releaseId: page.releaseId, song: page.song,
      landing: session.landingId === page.id, at, expiresAt,
    } }, { upsert: true });
    if (page.server.automation) background(saveRisk(sessions, session.id));
    if (inserted.upsertedCount) {
      background(lookupNetwork(ip, ipId, network).then(async (result) => {
        await sessions.updateOne({ _id: session.id }, { $set: { network: result } });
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

  function document(request, response, url, file, catalog) {
    if (!enabled || url.host !== origin.host || !navigation(request) || !PUBLIC_FILES.has(file)) return null;
    const userAgent = clean(request.headers["user-agent"], 300);
    const page = {
      id: crypto.randomUUID(), at: Date.now(), pathname: clean(url.pathname, 350), kind: file,
      artistId: catalog?.artistId || "", artist: catalog?.artistName || "",
      releaseId: catalog?.releaseId || "", song: catalog?.releaseTitle || "",
      attribution: attribution(new URL(url.pathname + url.search, origin), request.headers.referer, digest),
      userAgent, device: device(userAgent),
      server: { automation: /bot\b|crawler|spider|slurp|preview|facebookexternalhit|facebot|headless|curl\/|wget\/|python-requests/i.test(userAgent) },
    };
    const consent = request.headers["sec-gpc"] === "1" ? "no" : cookies(request)[COOKIE.consent];
    if (aggregateEnabled) {
      const countryHeader = clean(request.headers["cf-ipcountry"], 8).toUpperCase();
      const edgeProof = clean(request.headers["x-mba-country-proof"], 256);
      const country = edgeSecret.length >= 32 && equal(edgeProof, edgeSecret) && /^[A-Z]{2}$/.test(countryHeader) && countryHeader !== "XX"
        ? countryHeader : "Unknown";
      response.once("finish", () => {
        if (response.statusCode === 200) background(saveCoverage(page, consent === "yes", country));
      });
    }
    const { ipId } = networkDetails(request);
    if (!rate(`documents:${ipId}`, 180, 60000)) return null;
    if (consent === "yes") {
      const session = sessionFor(request, page, response);
      page.sessionId = session.id;
      response.once("finish", () => background(savePage(session, page, request)));
    }
    const choice = ["yes", "no"].includes(consent) ? consent : "ask";
    return `<script src="/traffic-client.js?v=automatic-arrivals" defer data-choice="${choice}" data-page="${sign("page", page, 2 * 3600000)}"></script>`;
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
      sessionId: session.id, visitorId: session.visitor, source: current.source, campaign: current.campaign,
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
    if (!canVerifyLinks || url.host !== origin.host || (!enabled && !outbound)) {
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
      if (request.method === "POST" && request.headers.origin !== origin.origin) {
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
          const result = await report(historical ? null : await collections(), url.searchParams, thresholds, exportMode, aggregateEnabled,
            historical ? { historical, events: (await readStore()).visitorEvents || [] } : {});
          const visitMonth = url.searchParams.get("month");
          const monthSuffix = /^\d{4}-(0[1-9]|1[0-2])$/.test(visitMonth || "") ? `-${visitMonth}` : "";
          const filename = url.searchParams.get("type") === "visit" ? `website-visits${monthSuffix}.csv` : "analytics-records.csv";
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

  return { document, handle, enabled: Boolean(enabled) };
}

module.exports = { createTrafficMonitor };
