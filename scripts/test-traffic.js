const assert = require("node:assert/strict");
const { Readable, Writable } = require("node:stream");
const { finished } = require("node:stream/promises");
const { test } = require("node:test");
const { EventEmitter } = require("node:events");
const { salesReport } = require("../traffic-sales");
const { createSecurityEvidence, investigationAccount } = require("../security-evidence");
const { createSecurityAudit } = require("../security-audit");
const { createVisitorNetwork, attribution, destination, classify, proxyList, visitorIp, csv } = require("../traffic-model");
const { createTrafficMonitor } = require("../traffic-monitor");
const { campaignRows, report } = require("../traffic-report");
const { dashboard, historicalRows } = require("../traffic-dashboard");

const thresholds = { suspicious: 30, bot: 75 };

test("untrusted forwarded IPs are ignored and trusted chains are read right to left", () => {
  const allow = proxyList("10.1.0.0/16,2001:db8::/32");
  const request = (remoteAddress) => ({
    socket: { remoteAddress },
    headers: { "x-forwarded-for": "1.1.1.1, 8.8.8.8, 10.1.3.4", "cf-connecting-ip": "9.9.9.9" },
  });
  assert.equal(visitorIp(request("::ffff:10.1.0.5"), allow), "8.8.8.8");
  assert.equal(visitorIp(request("192.0.2.1"), allow), "192.0.2.1");
  assert.equal(visitorIp({ socket: { remoteAddress: "10.1.0.5" }, headers: {} }, allow), "");
  assert.throws(() => proxyList("0.0.0.0/0"));
});

test("Render ingress requires a trusted connection and matching Cloudflare forwarding", () => {
  const network = createVisitorNetwork({
    RENDER: "true", RENDER_SERVICE_NAME: "musicbusinessarena", TRAFFIC_TRUSTED_PROXY_CIDRS: "10.29.10.142/32",
  });
  const request = { socket: { remoteAddress: "10.29.10.142" }, headers: {
    "x-forwarded-for": "192.0.2.80, 8.8.8.8, 104.16.0.10",
    "cf-connecting-ip": "8.8.8.8", "cf-ray": "a71f4d54ce5ae655-DEN", "true-client-ip": "192.0.2.80", "cf-ipcountry": "US",
  } };
  assert.deepEqual(network(request), { ip: "8.8.8.8", country: "US" });
  const production = createVisitorNetwork({ RENDER: "true", RENDER_SERVICE_NAME: "musicbusinessarena" });
  for (const remoteAddress of ["10.24.190.24", "10.25.88.24", "10.29.10.142", "10.31.182.144"]) {
    assert.equal(production({ ...request, socket: { remoteAddress } }).ip, "8.8.8.8");
  }
  assert.equal(production({ ...request, socket: { remoteAddress: "10.32.0.1" } }).ip, "");
  assert.equal(network({ ...request, socket: { remoteAddress: "10.29.10.143" } }).ip, "");
  assert.equal(network({ ...request, headers: { ...request.headers, "cf-connecting-ip": "9.9.9.9" } }).ip, "");
  assert.equal(network({ ...request, headers: { ...request.headers, "cf-ray": "" } }).ip, "");
  assert.equal(network({ ...request, headers: { ...request.headers, "x-forwarded-for": "8.8.8.8, 10.29.10.1" } }).ip, "");
  assert.equal(network({ ...request, headers: { ...request.headers, "x-forwarded-for": "x".repeat(2049) } }).ip, "");
  assert.equal(network({ ...request, headers: { ...request.headers, "cf-connecting-ip": "2001:4860:4860::8888",
    "x-forwarded-for": "2001:4860:4860:0:0:0:0:8888, 2606:4700::1" } }).ip, "2001:4860:4860::8888");
});

test("campaign attribution distinguishes explicit ad tags and strips raw click IDs", () => {
  const label = (query, ref = "") => attribution(new URL(query, "https://musicbusinessarena.com"), ref, () => "pseudonym");
  assert.equal(label("/?utm_source=instagram&utm_medium=paid_social&fbclid=abc", "https://facebook.com/").source, "Instagram Ads");
  assert.equal(label("/?fbclid=abc").source, "Meta (placement unknown)");
  assert.equal(label("/?ttclid=abc").source, "TikTok Ads");
  assert.equal(label("/?utm_source=facebook&utm_medium=paid_social").source, "Facebook Ads");
  assert.equal(label("/?utm_source=pinterest&utm_medium=cpc").source, "Pinterest Ads");
  assert.equal(label("/?msclkid=abc").source, "Microsoft Ads");
  assert.equal(label("/?utm_source=tiktok").source, "TikTok");
  assert.equal(label("/", "https://open.spotify.com/track/123").source, "Spotify");
  assert.equal(label("/", "https://music.youtube.com/watch?v=123").source, "YouTube Music");
  assert.equal(label("/", "https://music.apple.com/us/song/example").source, "Apple Music");
  assert.equal(label("/", "https://www.musicbusinessarena.com/crownbeats").source, "Direct");
  assert.equal(label("/?gclid=abc").clickIds.gclid, "pseudonym");
  assert.equal(label("/", "https://www.google.com/search?q=abc").source, "Google");
  assert.equal(label("/", "https://evil.com/?ref=facebook.com").source, "evil.com");
});

test("historical source reporting recovers saved signals and labels missing sources", async () => {
  const events = [
    { createdAt: "2024-05-01T00:00:00Z", eventType: "page_view", source: "Direct", pagePath: "/?ttclid=fixture" },
    { createdAt: "2024-05-01T01:00:00Z", eventType: "page_view", source: "Other referral", referrer: "https://open.spotify.com/" },
    { createdAt: "2024-05-01T02:00:00Z", eventType: "page_view", source: "Direct", pagePath: "/" },
  ];
  const params = new URLSearchParams({ range: "all" });
  const workspace = { historical: true, events };
  const result = await report(null, params, thresholds, false, false, workspace);
  assert.deepEqual(result.rows.map((row) => row.source), ["Source unavailable", "Spotify", "TikTok Ads"]);
  params.set("source", "Source unavailable");
  const matched = await report(null, params, thresholds, true, false, workspace);
  assert.match(matched, /"Source unavailable"/);
  assert.match(matched, /"recordedSource"/);
  assert.doesNotMatch(matched, /"Spotify"|"TikTok Ads"/);
});

test("destination validation and CSV formula protection", () => {
  assert.equal(destination("spotify", "https://open.spotify.com/track/a"), "https://open.spotify.com/track/a");
  assert.equal(destination("spotify", "https://open.spotify.com.example.org/a"), null);
  assert.equal(destination("spotify", "https://account@open.spotify.com/a"), null);
  assert.equal(destination("youtubeMusic", "https://www.youtube.com/redirect?q=example.org"), null);
  assert.equal(destination("toString", "https://example.org"), null);
  assert.equal(csv([["=SUM(A1)", 'a"b']]), `"'=SUM(A1)","a""b"`);
});

test("verification and independent evidence contribute without classifying VPN or short visits as bots", () => {
  assert.equal(classify({ network: { vpn: true }, verification: { status: "failed" } }, thresholds).classification, "Unverified");
  assert.equal(classify({ server: { automation: true } }, thresholds).classification, "Suspicious");
  assert.equal(classify({ server: { automation: true }, behavior: { webdriver: true } }, thresholds).classification, "Likely Bot");
  assert.equal(classify({ verification: { status: "passed" }, behavior: { touches: 4 } }, thresholds).classification, "Likely Human");
});

function fakeDatabase() {
  const tables = new Map();
  const indexes = [];
  let insertedId = 0;
  const read = (doc, key) => key.split(".").reduce((value, part) => value?.[part], doc);
  function matches(doc, query) {
    return Object.entries(query).every(([key, expected]) => {
      if (key === "$or") return expected.some((clause) => matches(doc, clause));
      const value = read(doc, key);
      if (expected && typeof expected === "object" && !(expected instanceof Date)) {
        if ("$exists" in expected) return (value !== undefined) === expected.$exists;
        if ("$ne" in expected) return value !== expected.$ne;
        if ("$gt" in expected && !(value > expected.$gt)) return false;
        if ("$gte" in expected && !(value >= expected.$gte)) return false;
        if ("$lte" in expected && !(value <= expected.$lte)) return false;
        if ("$gt" in expected || "$gte" in expected || "$lte" in expected) return true;
      }
      return JSON.stringify(value) === JSON.stringify(expected);
    });
  }
  function assign(doc, key, val) {
    const steps = key.split(".");
    const end = steps.pop();
    const owner = steps.reduce((value, step) => value[step] ??= {}, doc);
    owner[end] = structuredClone(val);
  }
  return {
    tables, indexes,
    collection(name) {
      if (!tables.has(name)) tables.set(name, new Map());
      const rows = tables.get(name);
      return {
        createIndex: async (key, options) => indexes.push([name, key, options]),
        findOne: async (query) => structuredClone([...rows.values()].find((doc) => matches(doc, query)) || null),
        async findOneAndUpdate(query, update, options) {
          await this.updateOne(query, update, options);
          return this.findOne(query);
        },
        countDocuments: async (query) => [...rows.values()].filter((doc) => matches(doc, query)).length,
        find(query) {
          const matched = [...rows.values()].filter((doc) => matches(doc, query));
          const cursor = {
            sort() { matched.sort((a, b) => +b.at - +a.at); return cursor; },
            skip(count) { matched.splice(0, count); return cursor; },
            limit(count) { matched.splice(count); return cursor; },
            async toArray() { return matched; },
          };
          return cursor;
        },
        async insertOne(record) {
          record = { _id: ++insertedId, ...record };
          if (rows.has(record._id)) throw Object.assign(new Error("Duplicate"), { code: 11000 });
          rows.set(record._id, structuredClone(record));
        },
        async updateOne(query, update, options = {}) {
          let row = [...rows.values()].find((doc) => matches(doc, query));
          const inserted = !row;
          if (!row && !options.upsert) return { matchedCount: 0, upsertedCount: 0 };
          if (!row) row = { _id: query._id };
          const changes = { ...(inserted ? update.$setOnInsert : {}), ...update.$set };
          for (const [key, value] of Object.entries(update.$max || {})) {
            if (read(row, key) === undefined || read(row, key) < value) changes[key] = value;
          }
          for (const [key, value] of Object.entries(update.$inc || {})) changes[key] = (read(row, key) || 0) + value;
          for (const [key, value] of Object.entries(changes)) assign(row, key, value);
          rows.set(row._id, row);
          return { matchedCount: inserted ? 0 : 1, upsertedCount: Number(inserted) };
        },
      };
    },
  };
}

async function eventually(assertion) {
  for (let attempt = 0; attempt < 25; attempt++) {
    try { return assertion(); } catch (error) {
      if (attempt === 24) throw error;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
  }
}

test("HTTP handler flow covers consent, Turnstile replay, redirect dedupe and isolated admin sign-in", async () => {
  const origin = "http://127.0.0.1";
  const db = fakeDatabase();
  let sessionId;
  let siteverifyRequests = 0;
  const monitor = createTrafficMonitor({
    env: {
      TRAFFIC_MONITOR_ENABLED: "true", TRAFFIC_ORIGIN: origin, TRAFFIC_SIGNING_SECRET: "x".repeat(48),
      TRAFFIC_COUNTRY_EDGE_SECRET: "e".repeat(48),
      TRAFFIC_TRUSTED_PROXY_CIDRS: "127.0.0.1", IPINFO_TOKEN: "test-token", IPINFO_MODE: "plus",
      TRAFFIC_ADMIN_PASSWORD: "local-test-admin-password", TURNSTILE_SITE_KEY: "example", TURNSTILE_SECRET_KEY: "example-secret",
    },
    database: async () => db,
    readStore: async () => ({
      artists: [{ id: "a", name: "Artist" }],
      releases: [{ id: "r", artistId: "a", title: "Song", status: "approved", streaming: { spotify: "https://open.spotify.com/track/a" } }],
    }),
    device: () => ({ browser: "Chrome" }),
    fetcher: async (url) => {
      if (String(url).includes("api.ipinfo.io")) {
        assert.match(url, /8\.8\.8\.8$/);
        return { ok: true, json: async () => ({
          geo: { country_code: "IN", region: "Maharashtra", city: "Mumbai" },
          as: { asn: "AS12345", name: "Example ISP", type: "isp" },
        }) };
      }
      siteverifyRequests++;
      return { ok: true, json: async () => ({
        success: true, hostname: "127.0.0.1", action: "mba_traffic", cdata: sessionId, challenge_ts: new Date().toISOString(),
      }) };
    },
  });
  const cookies = new Map();
  async function request(path, data, extra = {}) {
    const url = new URL(path, origin);
    const request = Object.assign(Readable.from(data === undefined ? [] : [Buffer.from(JSON.stringify(data))]), {
      method: data === undefined ? "GET" : "POST",
      socket: { remoteAddress: "127.0.0.1" },
      headers: {
        cookie: [...cookies].map(([key, value]) => `${key}=${value}`).join("; "),
        ...(data === undefined ? {} : { origin, "content-type": "application/json" }), ...extra,
      },
    });
    if (url.pathname === "/activity-test") {
      monitor.clientActivity(request, data, false);
      return new Response(null, { status: 202 });
    }
    if (url.pathname === "/checkout-test") {
      return Response.json(monitor.checkoutMetadata(request));
    }
    const headers = new Headers();
    const chunks = [];
    let status = 200;
    const response = new Writable({
      write(chunk, encoding, callback) { chunks.push(chunk); callback(); },
    });
    response.statusCode = 200;
    response.setHeader = (name, value) => {
      headers.delete(name);
      for (const item of [].concat(value)) headers.append(name, item);
    };
    response.writeHead = (code, fields) => {
      status = code;
      response.statusCode = code;
      for (const [name, value] of Object.entries(fields)) response.setHeader(name, value);
    };
    if (!await monitor.handle(request, response, url)) {
      const tag = monitor.document(request, response, url, "/artist-page-2.html", {
        artistId: "a", artistName: "Artist", releaseId: "r", releaseTitle: "Song",
      });
      response.end(tag || "song");
    }
    await finished(response);
    headers.getSetCookie().forEach((header) => {
      const [key, value] = header.split(";")[0].split("=");
      cookies.set(key, value);
    });
    return new Response(Buffer.concat(chunks).toString(), { status, headers });
  }
  const landing = await request("/listen/artist/song?utm_source=facebook&utm_medium=paid_social&utm_id=campaign-a&fbclid=private");
  const html = await landing.text();
  const page = html.match(/data-page="([^"]+)"/)[1];
  assert.equal(landing.headers.getSetCookie().length, 0);
  await request("/listen/artist/song?utm_source=instagram", undefined, {
    "cf-ipcountry": "GB", "x-mba-country-proof": "e".repeat(48),
  });
  await request("/listen/artist/song?utm_source=instagram", undefined, { "cf-ipcountry": "US" });
  await eventually(() => assert.deepEqual(
    [...(db.tables.get("trafficCoverage")?.values() || [])].map((row) => [row.source, row.country, row.requests]).sort(),
    [["Facebook Ads", "Unknown", 1], ["Instagram", "GB", 1], ["Instagram", "Unknown", 1]]
  ));
  assert.equal(db.tables.get("trafficSessions").size, 0);
  assert.equal((await request("/api/traffic/admin/report")).status, 401);
  assert.equal((await request("/api/traffic/admin/dashboard?dataset=historical")).status, 401);
  assert.equal((await request("/api/traffic/admin/dashboard-export?dataset=historical")).status, 401);
  assert.equal((await request("/api/traffic/start", { page, consent: true }, { origin: "https://elsewhere.example" })).status, 403);
  assert.equal((await request("/api/traffic/start", { page, consent: true }, { "sec-gpc": "1" })).status, 403);
  assert.deepEqual(await (await request("/checkout-test")).json(), {});
  const start = await (await request("/api/traffic/start", { page, consent: true }, {
    "x-forwarded-for": "9.9.9.9, 8.8.8.8",
  })).json();
  sessionId = start.sessionId;
  await eventually(() => assert.equal(db.tables.get("trafficVisits")?.size, 1));
  assert.equal(db.tables.get("trafficSessions").get(sessionId).source, "Facebook Ads");
  assert.equal(db.tables.get("trafficSessions").get(sessionId).attribution.clickIds.fbclid.length, 43);
  await eventually(() => assert.equal(db.tables.get("trafficSessions").get(sessionId).network.city, "Mumbai"));
  assert.equal(db.tables.get("trafficSessions").get(sessionId).network.provider, "Example ISP");
  assert.equal(db.tables.get("trafficSessions").get(sessionId).firstTouch.source, "Facebook Ads");
  assert.equal(db.tables.get("trafficSessions").get(sessionId).visitorType, "New");
  await request("/crownbeats/beats", undefined, { referer: origin + "/listen/artist/song" });
  await eventually(() => assert.equal(db.tables.get("trafficVisits").size, 2));
  assert.equal(db.tables.get("trafficSessions").size, 1);
  assert.equal(db.tables.get("trafficSessions").get(sessionId).source, "Facebook Ads");
  assert.equal(db.tables.get("trafficSessions").get(sessionId).exitPage, "/crownbeats/beats");
  await request("/marketplace/beats", undefined, { referer: "https://checkout.stripe.com/" });
  await eventually(() => assert.equal(db.tables.get("trafficVisits").size, 3));
  assert.equal(db.tables.get("trafficSessions").size, 1);
  assert.equal(db.tables.get("trafficSessions").get(sessionId).exitPage, "/marketplace/beats");
  await request("/activity-test", { eventType: "beat_preview", pagePath: "/crownbeats/beats?secret=hidden" });
  await eventually(() => assert.equal(db.tables.get("trafficActivity").size, 1));
  assert.equal([...db.tables.get("trafficActivity").values()][0].pathname, "/crownbeats/beats");
  const metadata = { ...await (await request("/checkout-test")).json(), checkoutType: "beat_license" };
  assert.deepEqual(await monitor.transactionAttribution({ id: "fixture", payment_status: "unpaid", metadata }), {});
  const paid = { id: "fixture", payment_status: "paid", metadata };
  await Promise.all([monitor.transactionAttribution(paid), monitor.transactionAttribution(paid)]);
  assert.equal((await monitor.transactionAttribution(paid)).analytics.source, "Facebook Ads");
  assert.equal(db.tables.get("trafficActivity").size, 2);
  assert.equal(db.indexes.find(([name, , options]) => name === "trafficVisits" && options)?.[2].expireAfterSeconds, 0);
  const verify = (token) => request("/api/traffic/verify", { page: start.page, token }).then((res) => res.json());
  assert.equal((await verify("valid-token")).status, "passed");
  assert.equal((await verify("valid-token")).reason, undefined);
  assert.equal(siteverifyRequests, 1);
  assert.equal(db.tables.get("trafficSessions").get(sessionId).verification.status, "passed");
  const links = await (await request("/api/traffic/links", {
    page: start.page, links: [
      { releaseId: "r", platform: "spotify", url: "https://open.spotify.com/track/a" },
      { releaseId: "r", platform: "spotify", url: "https://elsewhere.example/track" },
    ],
  })).json();
  assert.equal(links.links[1], null);
  const activation = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
  const token = links.links[0].slice("/traffic-out/".length);
  assert.equal((await request("/api/traffic/click", { page: start.page, activation, token })).status, 202);
  const redirect = await request(`${links.links[0]}?activation=${activation}`);
  assert.equal(redirect.status, 302);
  assert.equal(redirect.headers.get("Location"), "https://open.spotify.com/track/a");
  await eventually(() => {
    assert.equal(db.tables.get("trafficOutbound").size, 1);
    const click = [...db.tables.get("trafficOutbound").values()][0];
    assert.equal(click.redirectIssued, true);
    assert.equal(click.browserClick, true);
    assert.equal(click.verification.status, "passed");
  });
  assert.equal((await request("/traffic-out/invalid")).status, 404);
  assert.equal((await request("/api/traffic/login", { password: "incorrect" })).status, 401);
  assert.equal((await request("/api/traffic/login", { password: "local-test-admin-password" })).status, 200);
  assert.equal((await request("/api/traffic/admin/logout", {})).status, 200);
  assert.equal((await request("/api/traffic/admin/report")).status, 401);
  await request("/crownbeats?utm_source=tiktok&utm_medium=paid_social&ttclid=sample");
  await eventually(() => assert.equal(db.tables.get("trafficSessions").size, 2));
  const newest = [...db.tables.get("trafficSessions").values()].find((entry) => entry.source === "TikTok Ads");
  assert.equal(newest.firstTouch.source, "Facebook Ads");
  assert.equal(newest.visitorType, "Returning");
  assert.equal((await request("/api/traffic/opt-out", {})).status, 200);
  assert.deepEqual(await (await request("/checkout-test")).json(), {});
  assert.equal((await request("/api/traffic/links", { page: start.page, links: [] })).status, 403);
  assert.equal((await request(links.links[0])).status, 302);
  assert.equal(db.tables.get("trafficOutbound").size, 1);
});

test("analytics drill-down and CSV include all 1,000 external clicks without treating them as streams", () => {
  const events = Array.from({ length: 1000 }, (_, index) => ({
    createdAt: new Date(Date.UTC(2026, 11, 4) + index * 1000).toISOString(),
    visitorId: `v${index % 12}`, sessionId: `s${index % 12}`, eventType: "platform_external_click",
    platformKey: "spotify", ipAddress: "198.51.100.32", source: "Facebook",
  }));
  events.push({ ...events[0], eventType: "page_view", pagePath: "/listen/artist/song?utm_source=facebook" });
  events.push({ ...events[0], eventType: "platform_playback_start", playbackMeasurement: "supported", listeningSeconds: 4 });
  events.push({ ...events[0], eventType: "streaming_click" });
  const rows = historicalRows(events);
  const view = dashboard(rows, new URLSearchParams());
  const spotify = view.platforms.find((row) => row.platform === "spotify");
  assert.equal(spotify.external, 1000);
  assert.equal(spotify.unique, 12);
  assert.equal(spotify.play, 1);
  assert.equal(view.summary.levels.Unverified, 1);
  assert.equal(view.funnel.external, 1);
  const params = new URLSearchParams({ records: "true", platform: "spotify", type: "external", page: "20", sort: "at", direction: "asc" });
  const page = dashboard(rows, params);
  assert.equal(page.total, spotify.external);
  assert.equal(page.pages, 20);
  assert.equal(page.rows.length, 50);
  assert.equal(page.rows[0].maskedIp, "198.51.×.×");
  const exported = dashboard(rows, params, true);
  assert.equal(exported.split("\r\n").length, 1001);
  assert.ok(!exported.includes("198.51.100.32"));
  const history = dashboard([], new URLSearchParams({ records: "true", history: "true", visitorId: "v0", direction: "asc" }), false, rows);
  assert.ok(history.rows.some((row) => row.type === "visit" && row.pathname === "/listen/artist/song"));
  assert.ok(history.rows.some((row) => row.type === "play" && row.listeningSeconds === 4));
});

test("all recorded history includes old visits in totals, details, and CSV", async () => {
  const event = (date, id) => ({ createdAt: date, eventType: "page_view", visitorId: id });
  const workspace = { historical: true, events: [
    event("2024-06-01T12:00:00Z", "original-visitor"), event("2026-01-01T12:00:00Z", "recent-visitor"),
  ] };
  const run = (params, exportMode = false) =>
    report(null, new URLSearchParams(params), thresholds, exportMode, false, workspace);
  const dashboard = await run({ range: "all", start: "2025-01-01" });
  assert.equal(dashboard.summary.visits, 2);
  assert.equal(dashboard.summary.levels.Unverified, 2);
  assert.equal(dashboard.firstVisitDay, "2024-06-01");
  const details = await run({ range: "all", records: "true", type: "visit", sort: "at", direction: "asc" });
  assert.equal(details.total, 2);
  assert.equal(details.rows[0].visitorId, "original-visitor");
  assert.match(await run({ range: "all", type: "visit" }, true), /"original-visitor"/);
  const custom = await run({ start: "2025-01-01", end: "2026-01-01" });
  assert.equal(custom.summary.visits, 1);
});

test("automatic requests use their own stored counts and date, source, and country filters", async () => {
  const counts = [{ _id: { day: "2024-06-01", source: "Direct", country: "US" }, requests: 12, optedIn: 2, automationUa: 1 }];
  let match;
  const db = { coverage: { aggregate: (pipeline) => {
    match = pipeline[0].$match;
    return { toArray: async () => counts };
  } } };
  const params = new URLSearchParams({ range: "all", coverage: "true", source: "Direct", country: "US" });
  const result = await report(db, params, thresholds, false, true, {});
  assert.equal(match.date.$gte, "0001-01-01");
  assert.equal(match.source, "Direct");
  assert.equal(match.country, "US");
  assert.deepEqual(result, { available: true, coverage: [{ ...counts[0]._id, requests: 12, optedIn: 2, automationUa: 1 }] });
  assert.match(await report(db, params, thresholds, true, true, {}), /"2024-06-01","Direct","US","12"/);
  assert.deepEqual(await report(null, params, thresholds, false, false, {}), { available: false, coverage: [] });
});

test("campaign report counts only landings, uses unique visitors, and separates clicks from redirects", async () => {
  const day = "2026-12-04";
  const date = new Date(day);
  const session = { source: "Facebook Ads", campaign: "test", verification: { status: "passed" }, network: { country: "GB" } };
  const common = { visitorId: "v", sessionId: "s", at: date, session };
  const events = [
    { ...common, eventKind: "Outbound activity", platform: "spotify", redirectIssued: true, browserClick: true, verification: session.verification, network: session.network },
    { ...common, eventKind: "Page visit", landing: true, behavior: { activeSeconds: 4 } },
    { ...common, eventKind: "Page visit", landing: false },
  ];
  const input = { date: day, source: session.source, campaign: session.campaign, currency: "USD", countries: ["US"], spend: 20, impressions: 200, reportedClicks: 5, reportedVisits: 4 };
  const campaigns = campaignRows({ rows: [input] }, (value) => value);
  assert.throws(() => campaignRows({ rows: [input, input] }, (value) => value));
  const db = {
    visits: { aggregate: () => ({ async *[Symbol.asyncIterator]() { yield* events; }, close: async () => {} }) },
    campaigns: { find: () => ({ sort() { return this; }, limit() { return this; }, toArray: async () => campaigns }) },
  };
  const result = await report(db, new URLSearchParams({ start: day, end: day }), thresholds, false);
  assert.equal(result.summary.visits, 2);
  assert.equal(result.summary.uniqueVisitors, 1);
  assert.equal(result.summary.verifiedRedirects, 1);
  assert.equal(result.summary.averageActiveSeconds, 4);
  assert.equal(result.campaigns[0].visits, 1);
  assert.equal(result.campaigns[0].difference, 4);
  assert.equal(result.campaigns[0].outside, 1);
  assert.equal(result.campaigns[0].costPerVerified, 20);
  const exported = await report(db, new URLSearchParams({ start: day, end: day, platform: "spotify" }), thresholds, true);
  assert.equal(exported.split("\r\n").length, 2);

  const params = new URLSearchParams({ start: day, end: day, campaignReport: "true", campaignSearch: "TEST" });
  const campaignPage = await report(db, params, thresholds, false, false, {});
  assert.equal(campaignPage.total, 1);
  assert.equal(campaignPage.campaigns[0].costPerHuman, 20);
  const campaignCsv = await report(db, params, thresholds, true, false, {});
  assert.match(campaignCsv, /"costPerHuman"/);
  assert.equal(campaignCsv.split("\r\n").length, 2);
  params.set("campaignSearch", "no match");
  assert.equal((await report(db, params, thresholds, false, false, {})).total, 0);
});

test("public page preparation does not connect to MongoDB synchronously", () => {
  let attempts = 0;
  const env = {
    TRAFFIC_MONITOR_ENABLED: "true", TRAFFIC_ORIGIN: "https://musicbusinessarena.com", TRAFFIC_SIGNING_SECRET: "x".repeat(48),
  };
  const options = {
    database: async () => { attempts++; throw new Error("Simulated outage"); },
    device: () => ({}),
  };
  const request = { method: "GET", headers: {}, socket: { remoteAddress: "127.0.0.1" } };
  const url = new URL("/listen/a/song", env.TRAFFIC_ORIGIN);
  const enabled = createTrafficMonitor({ env, ...options });
  const disabled = createTrafficMonitor({ env: { ...env, TRAFFIC_MONITOR_ENABLED: "false" }, ...options });
  const response = new Writable({ write(chunk, encoding, callback) { callback(); } });
  assert.match(enabled.document(request, response, url, "/artist-page-2.html"), /data-choice="ask"/);
  assert.equal(disabled.document(request, {}, url, "/artist-page-2.html"), null);
  assert.equal(attempts, 0);
});


test("security audit masks the trusted address, classifies repeated failures, limits requests, and exports safe columns", async () => {
  const db = fakeDatabase();
  const audit = createSecurityAudit({
    env: { TRAFFIC_TRUSTED_PROXY_CIDRS: "10.1.0.0/16" },
    database: async () => db,
  });
  for (let attempt = 1; attempt <= 21; attempt++) {
    const request = {
      method: "POST", socket: { remoteAddress: "10.1.0.2" },
      headers: { "x-forwarded-for": "9.9.9.9, 8.8.8.8", cookie: "session=private" },
      url: "/api/admin/login?token=private",
    };
    const response = Object.assign(new EventEmitter(), { statusCode: 401, getHeader: () => null });
    const guard = audit.observe(request, response, "/api/admin/login");
    assert.equal(guard.blocked, attempt > 20);
    if (guard.blocked) response.statusCode = 429;
    response.emit("finish");
  }
  await eventually(() => assert.equal(db.tables.get("securityAuditEvents").size, 22));
  const report = await audit.report(new URLSearchParams({ kind: "Alert" }), false);
  assert.equal(report.total, 1);
  assert.equal(report.rows[0].action, "Repeated authentication failures");
  assert.equal(report.rows[0].ip, "8.8.×.×");
  const exported = await audit.report(new URLSearchParams(), true);
  assert.doesNotMatch(exported, /8\.8\.8\.8|9\.9\.9\.9|private|token=/);
  assert.match(exported, /"Rate limit"/);
  assert.equal(db.indexes.find(([name, , options]) => name === "securityAuditEvents" && options)?.[2].expireAfterSeconds, 0);
});

test("revenue reports use confirmed transactions and keep currencies and support separate", () => {
  const fixture = { checkoutSessionId: "secret", paymentStatus: "paid", currency: "usd", amount: 5, createdAt: "2026-10-01",
    analytics: { source: "TikTok Ads", campaign: "october" } };
  const store = { transactions: [
    fixture, { ...fixture, amount: 99 }, { ...fixture, checkoutSessionId: "private2", type: "support", amount: 3 },
    { ...fixture, checkoutSessionId: "private3", currency: "eur" },
    { ...fixture, checkoutSessionId: "private4", paymentStatus: "unpaid" },
    { ...fixture, checkoutSessionId: "private5", analytics: { internal: true } },
  ] };
  const data = salesReport(store, new URLSearchParams());
  assert.equal(data.total, 3);
  assert.deepEqual(data.totals, [
    { currency: "USD", purchaseCount: 1, purchases: 5, supportCount: 1, support: 3 },
    { currency: "EUR", purchaseCount: 1, purchases: 5, supportCount: 0, support: 0 },
  ]);
  assert.doesNotMatch(salesReport(store, new URLSearchParams(), true), /secret|private/);
});


test("public page security entries work with opt-out and group by trusted network", async () => {
  const db = fakeDatabase();
  const audit = createSecurityAudit({
    env: { TRAFFIC_TRUSTED_PROXY_CIDRS: "10.1.0.0/16", TRAFFIC_SIGNING_SECRET: "a".repeat(48) },
    database: async () => db,
  });
  const request = {
    method: "GET", socket: { remoteAddress: "10.1.0.2" },
    headers: { "x-forwarded-for": "8.8.8.8", "sec-gpc": "1", cookie: "mba_traffic_consent=no" },
    url: "/download/example/sample?session_id=sensitive",
  };
  for (const headers of [request.headers, request.headers, { ...request.headers, "sec-purpose": "prefetch" }]) {
    const response = Object.assign(new EventEmitter(), { statusCode: 200, getHeader: () => null });
    audit.observe({ ...request, headers }, response, "/download/example/sample").page("/download.html");
    response.emit("finish");
  }
  await eventually(() => assert.equal(db.tables.get("securityAuditEvents").size, 2));
  const result = await audit.report(new URLSearchParams({ kind: "Page request" }), false);
  assert.equal(result.total, 2);
  assert.equal(result.rows[0].route, "/download.html");
  assert.equal(result.rows[0].ip, "8.8.×.×");
  assert.match(result.rows[0].networkRef, /^[0-9a-f]{20}$/);
  assert.equal(result.rows[0].networkRef, result.rows[1].networkRef);
  assert.doesNotMatch(JSON.stringify(result), /sensitive|consent|8\.8\.8\.8/);
});

test("restricted evidence encrypts complete IPs, audits disclosures first, and rejects altered or expired rows", async () => {
  const db = fakeDatabase();
  const evidence = createSecurityEvidence({ database: async () => db, env: {
    SECURITY_EVIDENCE_ENABLED: "true", SECURITY_EVIDENCE_MONGODB_URI: "configured",
    SECURITY_EVIDENCE_ADMIN_IDS: "investigator,legacy-admin",
    SECURITY_EVIDENCE_KEYS: JSON.stringify({ v1: "ab".repeat(32) }),
  } });
  const record = { _id: "security-event", kind: "Access denied", at: new Date(),
    expiresAt: new Date(Date.now() + 86400000), method: "GET", route: "/api/admin/", status: 403,
    networkRef: "a".repeat(20), country: "US" };
  const request = { day: record.at.toISOString().slice(0, 10), networkRef: record.networkRef, caseId: "CASE-001", mode: "view" };
  assert.equal(evidence.canInvestigate("legacy-admin"), false);
  await assert.rejects(evidence.investigate("other", request), { status: 403 });
  await evidence.retain({ ...record, kind: "Page request" }, "10.0.0.1");
  assert.equal(db.tables.has("securityIpEvidence"), false);
  await evidence.retain({ ...record, kind: "Page request" }, "8.8.8.8");
  const stored = db.tables.get("securityIpEvidence").get(record._id);
  assert.doesNotMatch(JSON.stringify(stored), /8\.8\.8\.8/);
  assert.equal((await evidence.investigate("investigator", request)).rows[0].ip, "8.8.8.8");
  assert.match((await evidence.investigate("investigator", { ...request, mode: "export" })).csv, /8\.8\.8\.8/);
  assert.equal(db.tables.get("securityIpAccessAudit").size, 2);
  const auditRows = db.tables.get("securityIpAccessAudit");
  const savedSet = auditRows.set;
  auditRows.set = () => { throw new Error("Audit storage unavailable"); };
  await assert.rejects(evidence.investigate("investigator", request), /Audit storage unavailable/);
  auditRows.set = savedSet;
  stored.route = "/changed";
  await assert.rejects(evidence.investigate("investigator", request));
  assert.equal(db.tables.get("securityIpAccessAudit").size, 3);
  stored.expiresAt = new Date(Date.now() - 1000);
  assert.deepEqual((await evidence.investigate("investigator", request)).rows, []);
  assert.doesNotMatch(JSON.stringify([...db.tables.get("securityIpAccessAudit").values()]), /8\.8\.8\.8/);
});

test("shared sessions can challenge only the existing allowlisted owner for restricted evidence", () => {
  const owner = { id: "store-manager-owner", role: "store-manager", ownerAccount: true };
  const investigator = { id: "investigator", role: "store-manager", ownerAccount: false };
  const accounts = [investigator, owner];
  const allowed = (id) => ["store-manager-owner", "investigator"].includes(id);
  assert.equal(investigationAccount("legacy-admin", accounts, allowed), owner);
  assert.equal(investigationAccount("investigator", accounts, allowed), investigator);
  assert.equal(investigationAccount(null, accounts, allowed), null);
  assert.equal(investigationAccount("other", accounts, allowed), null);
  assert.equal(investigationAccount("legacy-admin", [investigator], allowed), null);
  assert.equal(investigationAccount("legacy-admin", accounts, (id) => id === investigator.id), null);
});

test("performance groups consented traffic and delivered files with deduplicated paid sales", async () => {
  const day = "2026-12-04";
  const tracked = { source: "Instagram Ads", campaign: "launch", network: { country: "NG" },
    attribution: { trafficType: "Paid" } };
  const organic = { source: "Google", network: { country: "NG" }, attribution: { trafficType: "Organic" } };
  const event = { visitorId: "v1", sessionId: "s1", at: new Date(day), session: tracked };
  const db = { visits: { aggregate: () => ({
    async *[Symbol.asyncIterator]() {
      yield { ...event, eventKind: "Page visit" };
      yield { ...event, eventKind: "Page visit" };
      yield { ...event, eventKind: "Page visit", session: organic };
      yield { ...event, eventKind: "Site activity", type: "download_click" };
      yield { ...event, eventKind: "Site activity", type: "download_delivered" };
      yield { ...event, eventKind: "Site activity", type: "purchase_completed" };
    },
    close: async () => {},
  }) } };
  const sale = { checkoutSessionId: "checkout1", paymentStatus: "paid", amount: 5, currency: "usd", createdAt: day,
    analytics: { source: "Instagram Ads", campaign: "launch", country: "ng" } };
  const workspace = { enhanced: true, store: { transactions: [
    sale, sale, { ...sale, checkoutSessionId: "checkout2", type: "support" },
    { ...sale, checkoutSessionId: "checkout3", paymentStatus: "open" },
    { ...sale, checkoutSessionId: "checkout4", currency: "eur", amount: 4 },
    { ...sale, checkoutSessionId: "checkout5", analytics: { ...sale.analytics, internal: true } },
  ] } };
  const params = new URLSearchParams({ start: day, end: day, group: "campaign", performance: "true", audience: "customers" });
  const run = (exportMode = false) => report(db, params, thresholds, exportMode, false, workspace);
  const result = await run();
  assert.equal(result.rows.length, 2);
  assert.deepEqual(result.rows[0], {
    trafficType: "Paid", source: "Instagram Ads", campaign: "launch", country: "NG",
    visits: 2, visitors: 1, downloads: 1, purchases: 2,
    revenue: [{ currency: "EUR", amount: 4 }, { currency: "USD", amount: 5 }],
  });
  assert.equal(result.rows[1].trafficType, "Organic");
  params.set("paid", "true");
  params.set("country", "NG");
  assert.equal((await run()).rows.length, 1);
  assert.match(await run(true), /"EUR 4.00 \| USD 5.00"/);
});

test("worldwide acquisition recognizes paid video tags and leaves untagged placement uncertain", () => {
  const source = (query, referrer) => attribution(new URL("https://musicbusinessarena.com/?" + query), referrer, () => "present");
  assert.equal(source("utm_source=youtube_ads&utm_medium=paid_video&gclid=test").source, "YouTube Ads");
  assert.equal(source("utm_source=instagram_ads&utm_medium=social_paid&fbclid=test").source, "Instagram Ads");
  assert.equal(source("epik=test").source, "Pinterest Ads");
  assert.equal(source("fbclid=test").trafficType, "Unknown");
  assert.equal(source("", "https://www.google.com.ng/").trafficType, "Organic");
});

test("legacy reporting retains original country and referral and recovers attribution by linked session", () => {
  const base = { visitorId: "visitor", sessionId: "session", eventType: "page_view", country: "US", region: "Illinois", city: "Chicago" };
  const rows = historicalRows([
    { ...base, createdAt: "2026-10-03T12:01:00Z", source: "Direct", pagePath: "/marketplace" },
    { ...base, createdAt: "2026-10-03T12:00:00Z", source: "Other referral", referrer: "https://www.google.com/search?q=private" },
    { ...base, visitorId: "other", createdAt: "2026-10-03T12:02:00Z", source: "Direct" },
  ]);
  assert.equal(rows[0].recordedSource, "Direct");
  assert.equal(rows[0].source, "Google");
  assert.equal(rows[0].trafficType, "Organic");
  assert.equal(rows[0].referrer, "https://www.google.com");
  assert.equal(rows[0].country, "US");
  assert.equal(rows[0].visitorEvidence, "Not assessed");
  assert.equal(rows[2].source, "Direct");
  assert.equal(rows[2].trafficType, "Unknown");
});

test("visits retain stored attribution and bot evidence without a joined session", async () => {
  const day = "2026-12-04";
  const event = {
    at: new Date(day), eventKind: "Page visit", visitorId: "v", sessionId: "s",
    source: "YouTube Ads", trafficType: "Paid", campaign: "launch", referrer: "https://www.youtube.com",
    network: { country: "NG", region: "Lagos", city: "Lagos", provider: "Network operator" },
    automation: true,
  };
  const db = { visits: { aggregate: () => ({
    async *[Symbol.asyncIterator]() { yield event; }, close: async () => {},
  }) } };
  const params = new URLSearchParams({ start: day, end: day, records: "true", audience: "bots" });
  const result = await report(db, params, thresholds, false, false, { enhanced: true });
  assert.equal(result.total, 1);
  const [row] = result.rows;
  assert.equal(row.source, "YouTube Ads");
  assert.equal(row.referrer, "https://www.youtube.com");
  assert.equal(row.provider, "Network operator");
  assert.equal(row.visitorEvidence, "Likely Bot");
  params.set("audience", "customers");
  assert.equal((await report(db, params, thresholds, false, false, { enhanced: true })).total, 0);
});

test("customer reports exclude marked tests by default while keeping them in internal reports", () => {
  const at = "2026-12-30T00:00:00Z";
  const rows = [
    { at, type: "visit", visitorId: "test", source: "Instagram Ads", campaign: "mba-recovery-check", classification: "Unverified" },
    { at, type: "visit", visitorId: "manager", source: "Direct", classification: "Unverified", internal: true },
    { at, type: "visit", visitorId: "bot", source: "Google", classification: "Likely Bot" },
    { at, type: "visit", visitorId: "customer", source: "Google", classification: "Unverified" },
  ];
  assert.equal(dashboard(rows, new URLSearchParams()).summary.visits, 1);
  assert.equal(dashboard(rows, new URLSearchParams({ audience: "internal" })).summary.visits, 2);
  assert.equal(dashboard(rows, new URLSearchParams({ audience: "bots" })).summary.visits, 1);
  assert.equal(dashboard(rows, new URLSearchParams({ audience: "all" })).summary.visits, 4);
});

test("only authenticated owner evidence names a visit and keeps it out of customer totals", async () => {
  const day = "2026-12-30";
  const event = { at: new Date(day), eventKind: "Page visit", network: { country: "US" } };
  const db = { visits: { aggregate: () => ({
    async *[Symbol.asyncIterator]() {
      yield { ...event, visitorId: "owner", owner: true, session: { device: { deviceFamily: "iPhone" } } };
      yield { ...event, visitorId: "shared", session: { internal: true } };
      yield { ...event, visitorId: "public", session: { device: { deviceFamily: "iPhone" } } };
    },
    close: async () => {},
  }) } };
  const params = new URLSearchParams({ start: day, end: day, records: "true" });
  const run = () => report(db, params, thresholds, false, false, { enhanced: true, ownerName: "Named owner" });
  assert.deepEqual((await run()).rows.map((row) => row.visitorId), ["public"]);
  params.set("audience", "internal");
  const rows = (await run()).rows;
  assert.equal(rows.find((row) => row.visitorId === "owner").visitorEvidence, "Named owner (owner)");
  assert.equal(rows.find((row) => row.visitorId === "owner").deviceFamily, "iPhone");
  assert.equal(rows.find((row) => row.visitorId === "shared").visitorEvidence, "Store Manager");
});

test("Stripe returns are not acquisition and tagged sources still survive", () => {
  const label = (query, ref) => attribution(new URL(query, "https://musicbusinessarena.com"), ref, () => "digest");
  for (const ref of ["https://checkout.stripe.com/", "https://billing.stripe.com/p/session"]) {
    assert.equal(label("/focuzman", ref).acquired, false);
    assert.equal(label("/?utm_source=youtube&utm_medium=referral", ref).source, "YouTube");
  }
  assert.equal(label("/", "https://checkout.stripe.com.attacker.example/").acquired, true);
  for (const [ref, source] of [["https://www.youtube.com/watch?v=example", "YouTube"],
    ["https://www.google.com/search?q=music", "Google"], ["https://www.instagram.com/", "Instagram"]]) {
    assert.equal(label("/", ref).source, source);
  }
});

test("owner checkout and Stripe test payments stay internal without consent or an active analytics session", async () => {
  const monitor = createTrafficMonitor({ env: {}, database: async () => null });
  const request = { headers: {} };
  assert.deepEqual(monitor.checkoutMetadata(request, true), { mbaAnalyticsInternal: "1" });
  assert.deepEqual(monitor.checkoutMetadata(request, false), {});
  for (const extra of [{ metadata: { mbaAnalyticsInternal: "1" } }, { livemode: false },
    { metadata: { mbaAnalyticsInternal: "1", mbaAnalyticsSession: "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee" } }]) {
    assert.deepEqual(await monitor.transactionAttribution({ id: "cs_test", payment_status: "paid", ...extra }),
      { analytics: { internal: true } });
  }
  assert.deepEqual(await monitor.transactionAttribution({ id: "cs_live", payment_status: "paid", livemode: true }), {});
});

test("owner-confirmed historical Stripe visits are excluded without excluding customer purchases or future visits", () => {
  const events = [
    { createdAt: "2026-12-29", eventType: "page_view", source: "checkout.stripe.com", visitorId: "owner" },
    { createdAt: "2026-12-29", eventType: "page_view", source: "YouTube", visitorId: "customer" },
    { createdAt: "2027-01-01", eventType: "page_view", source: "checkout.stripe.com", visitorId: "future" },
  ];
  const rows = historicalRows(events);
  assert.equal(rows[0].internal, true);
  assert.equal(rows[1].internal, false);
  assert.equal(rows[2].internal, false);
  assert.equal(dashboard(rows, new URLSearchParams()).summary.visits, 2);
  assert.equal(dashboard(rows, new URLSearchParams({ audience: "internal" })).summary.visits, 1);
});


test("historical visits inheriting Stripe from their linked session stay internal", () => {
  const rows = historicalRows([
    { createdAt: "2026-12-29T00:00:00Z", eventType: "page_view", source: "checkout.stripe.com", visitorId: "owner", sessionId: "session" },
    { createdAt: "2026-12-29T00:01:00Z", eventType: "page_view", source: "Unknown", visitorId: "owner", sessionId: "session" },
  ]);
  assert.equal(rows[1].source, "checkout.stripe.com");
  assert.equal(rows[1].internal, true);
  assert.equal(dashboard(rows, new URLSearchParams()).summary.visits, 0);
  assert.equal(dashboard(rows, new URLSearchParams({ audience: "internal" })).summary.visits, 2);
});
