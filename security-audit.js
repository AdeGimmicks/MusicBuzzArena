const { boundedInt, clean, csv, nonPublic, createVisitorNetwork } = require("./traffic-model");
const { createHmac, randomUUID } = require("node:crypto");
const { isIP } = require("node:net");

const DAY = 86400000;
const AUTH = /^(?:\/api\/(admin|artist|traffic)\/(login|logout|forgot-password|reset-password|register|verify|resend-verification)|\/artist-login(?:\.html)?)$/;
const DOWNLOAD = /^\/api\/(claim-download|beats\/(receipt|file|download))\b/;
const ADMIN = /^\/api\/(?:admin\/|traffic\/admin\/|beats\/(?:manager\/|settings$|upload$|stem-part$|update-legacy-prices$|generate-mp3$))|^\/api\/store$/;
const COLUMNS = ["at", "kind", "method", "route", "status", "ip", "country", "region", "city", "provider", "asn", "networkRef", "actor", "action"];

function maskedPublicIp(ip) {
  if (!isIP(ip) || nonPublic(ip)) return "";
  if (isIP(ip) === 4) return ip.split(".").slice(0, 2).join(".") + ".×.×";
  const [head] = ip.split("::");
  const parts = head.split(":").filter(Boolean);
  return [parts[0] || "0", parts[1] || "0"].join(":") + "::×";
}

function publicNetworkReference(ip, at, secret) {
  if (secret.length < 32 || !isIP(ip) || nonPublic(ip)) return "";
  return createHmac("sha256", secret).update(`security-network:${at.toISOString().slice(0, 10)}:${ip}`).digest("hex").slice(0, 20);
}

function createSecurityAudit({ database, env = process.env, network = createVisitorNetwork(env), evidence, locate = () => ({}) }) {
  const retention = boundedInt(env.SECURITY_RETENTION_DAYS, 90, 7, 365);
  const rateEnabled = env.SECURITY_RATE_LIMIT_ENABLED !== "false";
  const counters = new Map();
  const referenceSecret = env.TRAFFIC_SIGNING_SECRET || "";
  let collectionPromise;
  let lastWarning = 0;

  function collection() {
    if (!collectionPromise) collectionPromise = (async () => {
      const db = await database();
      if (!db) throw new Error("Security logging requires MongoDB.");
      const events = db.collection("securityAuditEvents");
      await Promise.all([
        events.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
        events.createIndex({ at: -1, _id: -1 }),
        events.createIndex({ kind: 1, at: -1, _id: -1 }),
      ]);
      return events;
    })().catch((error) => {
      collectionPromise = null;
      throw error;
    });
    return collectionPromise;
  }

  function count(key, window) {
    const now = Date.now();
    if (counters.size >= 10000) {
      for (const [id, value] of counters) if (value.until <= now) counters.delete(id);
      if (!counters.has(key) && counters.size >= 10000) return 0;
    }
    let entry = counters.get(key);
    if (!entry || entry.until <= now) {
      entry = { total: 0, until: now + window };
      counters.set(key, entry);
    }
    return ++entry.total;
  }

  function write(record, ip) {
    const at = new Date();
    const event = {
      ...record, ...locate(ip, record.country), _id: randomUUID(), at,
      networkRef: publicNetworkReference(ip, at, referenceSecret), expiresAt: new Date(+at + retention * DAY),
    };
    void collection().then(async (events) => {
      await events.insertOne(event);
      await evidence?.retain(event, ip);
    }).catch(() => {
      if (Date.now() - lastWarning > 60000) {
        lastWarning = Date.now();
        console.warn("Security audit or evidence write unavailable");
      }
    });
  }

  function observe(request, response, pathname) {
    const method = request.method;
    const auth = AUTH.test(pathname) && (method === "POST" || pathname === "/api/artist/verify");
    const download = DOWNLOAD.test(pathname);
    const mutation = ["POST", "PUT", "PATCH", "DELETE"].includes(method) &&
      (ADMIN.test(pathname) || pathname.startsWith("/api/artist/"));
    const { ip, country } = network(request);
    const route = auth || download ? pathname.split("/").slice(0, 4).join("/") :
      /^\/api\/(admin|artist|traffic|beats)(\/|$)/.exec(pathname)?.[0] || (pathname === "/api/store" ? pathname : "Other request");
    const routeLabel = /^\/api\/(admin|artist|traffic\/admin|beats)\/[a-z-]{1,40}$/.test(pathname) && mutation ? pathname : route;
    const evidenceAccess = pathname === "/api/traffic/admin/security-evidence" && method === "POST";
    const limited = (ip || evidenceAccess) && (auth && method === "POST" && !pathname.endsWith("/logout") || download || evidenceAccess);
    const limit = download ? 120 : evidenceAccess ? 10 : 20;
    const window = download ? 60000 : 900000;
    const overLimit = Boolean(limited && count(`limit:${download ? "download" : route}:${ip}`, window) > limit);
    let pageRoute = "";
    let actor = "";
    let actionLabel = "";
    response.once("finish", () => {
      const status = response.statusCode;
      const denied = [401, 403].includes(status);
      const badSignIn = auth && (pathname.endsWith("/login") || pathname.startsWith("/artist-login")) && (denied ||
        status === 302 && /^\/artist-login\?error=/i.test(String(response.getHeader("location") || "")));
      const redirectDenied = status === 302 && response.getHeader("location") === "/store-manager-login";
      const kind = status === 429 ? "Rate limit" : auth ? "Authentication" : denied || redirectDenied ? "Access denied" :
        mutation ? "Account or admin action" : download ? "Download request" : pageRoute ? "Page request" : "";
      const record = { method, route: kind === "Page request" ? pageRoute : routeLabel, status, ip: maskedPublicIp(ip), country, actor };
      if (kind && (kind === "Page request" || count(`audit:${kind}:${ip || "unknown"}`, 60000) <= 150)) write({ ...record, kind, ...(actionLabel ? { action: actionLabel } : {}) }, ip);
      if (!ip) return;
      const signals = [
        [badSignIn, "Repeated authentication failures", 5, 900000],
        [denied && !auth, "Repeated denied requests", 12, 300000],
        [status === 429, "Repeated rate limits", 5, 300000],
        [download, "High download request volume", 60, 60000],
        [pathname.startsWith("/api/"), "High application request volume", 500, 60000],
      ];
      for (const [matched, action, threshold, interval] of signals) {
        if (matched && count(`alert:${action}:${ip}`, interval) === threshold) write({ ...record, kind: "Alert", action }, ip);
      }
    });
    return {
      blocked: rateEnabled && overLimit,
      retryAfter: Math.ceil(window / 1000),
      identify: (session, name) => { if (session) actor = name ? clean(name, 80) + " (owner)" : "Store Manager"; },
      action: (label) => { actionLabel = label; },
      page: (route) => {
        if (method === "GET" && !/prefetch|prerender/i.test(`${request.headers["sec-purpose"] || ""} ${request.headers.purpose || ""}`)) {
          pageRoute = route;
        }
      },
    };
  }

  async function report(params, exportMode) {
    const query = { expiresAt: { $gt: new Date() } };
    for (const [param, operator, offset] of [["start", "$gte", 0], ["end", "$lt", DAY]]) {
      const value = params.get(param);
      if (!value) continue;
      const date = /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(value) : new Date(NaN);
      if (!Number.isFinite(+date) || date.toISOString().slice(0, 10) !== value) {
        throw Object.assign(new Error("Select valid UTC report dates."), { status: 400 });
      }
      (query.at ||= {})[operator] = new Date(+date + offset);
    }
    if (query.at?.$gte >= query.at?.$lt) throw Object.assign(new Error("The end date must be on or after the start date."), { status: 400 });
    const kind = clean(params.get("kind"), 40);
    if (kind) query.kind = kind;
    const search = clean(params.get("q"), 100);
    if (search) {
      const expression = new RegExp(search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
      query.$or = ["kind", "route", "actor", "ip", "country", "region", "city", "provider", "asn", "networkRef", "action"].map((key) => ({ [key]: expression }));
      if (/^\d{3}$/.test(search)) query.$or.push({ status: Number(search) });
    }
    const events = await collection();
    const limit = 50;
    const rowsQuery = events.find(query, { projection: { _id: 0, expiresAt: 0 }, maxTimeMS: 8000 }).sort({ at: -1, _id: -1 });
    if (exportMode) {
      const rows = await rowsQuery.limit(20001).toArray();
      if (rows.length > 20000) throw Object.assign(new Error("Narrow the date range to export up to 20,000 security records."), { status: 400 });
      return csv([COLUMNS, ...rows.map((row) => COLUMNS.map((key) => key === "at" ? row.at.toISOString() : row[key]))]);
    }
    const total = await events.countDocuments(query, { maxTimeMS: 8000 });
    const pages = Math.max(1, Math.ceil(total / limit));
    const page = Math.min(pages, boundedInt(params.get("page"), 1, 1, Number.MAX_SAFE_INTEGER));
    const rows = await rowsQuery.skip((page - 1) * limit).limit(limit).toArray();
    return { rows, total, page, pages, retention };
  }

  return { observe, report };
}

module.exports = { createSecurityAudit, maskedPublicIp, publicNetworkReference };
