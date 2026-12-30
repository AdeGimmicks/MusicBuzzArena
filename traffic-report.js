const { clean, classify, csv, isPaidTraffic, reportTrafficType, isAnalyticsTest, matchesAnalyticsAudience, UTM_KEYS } = require("./traffic-model");
const { dashboard, historicalRows, CLASSES: ACTIVITY_TYPES } = require("./traffic-dashboard");
const { salesRows } = require("./traffic-sales");
const DAY = 86400000;
const CLASSES = ["Likely Human", "Suspicious", "Likely Bot", "Unverified"];
const MAX_EVENTS = 100000;

function invalid(message) {
  throw Object.assign(new Error(message), { name: "TrafficInputError" });
}

function dateString(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value || "")) invalid("Use dates in YYYY-MM-DD format");
  const date = new Date(`${value}T00:00:00Z`);
  if (!Number.isFinite(+date) || date.toISOString().slice(0, 10) !== value) invalid("Invalid date");
  return date;
}

function campaignRows(data, digest) {
  if (!Array.isArray(data.rows) || !data.rows.length || data.rows.length > 100) invalid("Submit 1 to 100 daily campaign rows");
  const ids = new Set();
  return data.rows.map((row) => {
    const date = dateString(row?.date).toISOString().slice(0, 10);
    const source = clean(row?.source, 60);
    const campaign = clean(row?.campaign);
    const currency = clean(row?.currency || "USD", 3).toUpperCase();
    if (!campaign || !["Facebook Ads", "Instagram Ads", "Google Ads", "TikTok Ads", "Microsoft Ads", "YouTube Ads", "LinkedIn Ads", "Snapchat Ads", "Pinterest Ads", "Reddit Ads", "X Ads", "Other paid traffic", "Meta Ads (placement unknown)"].includes(source) ||
      !/^[A-Z]{3}$/.test(currency)) invalid("A supported ad source, campaign and three-letter currency are required");
    if (row.countries !== undefined && (!Array.isArray(row.countries) || row.countries.length > 50)) invalid("Invalid country list");
    const countries = [...new Set((row.countries || []).map((country) => clean(country, 10).toUpperCase()))];
    if (countries.some((country) => !/^[A-Z]{2}$/.test(country))) invalid("Use two-letter intended country codes");
    const number = (key, money = false) => {
      const value = row[key];
      if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > 1e10 || (!money && !Number.isSafeInteger(value))) {
        invalid(`Invalid campaign value for ${key}`);
      }
      return value;
    };
    const _id = digest(JSON.stringify([date, source, campaign]));
    if (ids.has(_id)) invalid("Each campaign, source and date can appear once per import");
    ids.add(_id);
    return {
      _id, date, source, campaign, currency, countries, spend: number("spend", true), impressions: number("impressions"),
      reportedClicks: number("reportedClicks"), reportedVisits: number("reportedVisits"),
    };
  });
}

function tally(map, key) {
  map.set(key, (map.get(key) || 0) + 1);
}

function toPairs(map) {
  return [...map.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
}

async function report(db, params, thresholds, exportMode, aggregateEnabled = false, workspace = null) {
  const today = new Date().toISOString().slice(0, 10);
  const allHistory = Boolean(workspace && params.get("range") === "all");
  const start = dateString(allHistory ? "0001-01-01" : params.get("start") || new Date(Date.now() - 6 * DAY).toISOString().slice(0, 10));
  const end = dateString(allHistory ? today : params.get("end") || today);
  const endExclusive = new Date(+end + DAY);
  if (+end < +start) invalid("The end date must be on or after the start date.");
  if (!workspace && +endExclusive - +start > 93 * DAY) invalid("Choose a range of up to 93 UTC days");
  let sales = [];
  if (workspace?.store && !workspace.historical && params.get("performance") === "true") {
    const saleParams = new URLSearchParams(params);
    saleParams.set("start", start.toISOString().slice(0, 10));
    saleParams.set("end", end.toISOString().slice(0, 10));
    saleParams.delete("type");
    sales = salesRows(workspace.store, saleParams);
  }
  if (workspace?.historical) {
    const rows = historicalRows(workspace.events);
    return dashboard(rows.filter((row) => Date.parse(row.at) >= +start && Date.parse(row.at) < +endExclusive), params, exportMode, rows);
  }
  const filter = Object.fromEntries(["source", "campaign", "country", "classification", "artistId", "releaseId", "platform"]
    .map((key) => [key, clean(params.get(key), 160)]).filter(([, value]) => value));
  const coverageQuery = () => db.coverage.aggregate([
    { $match: {
      date: { $gte: start.toISOString().slice(0, 10), $lte: end.toISOString().slice(0, 10) },
      ...(filter.source ? { source: filter.source } : {}),
      ...(filter.country ? { country: filter.country === "Unknown" ? { $in: [null, "Unknown"] } : filter.country } : {}),
    } },
    { $group: { _id: { day: "$date", source: "$source", country: { $ifNull: ["$country", "Unknown"] } },
      requests: { $sum: "$requests" }, optedIn: { $sum: "$optedInAtRequest" }, automationUa: { $sum: "$automationUa" } } },
    { $sort: { "_id.day": -1, requests: -1, "_id.source": 1, "_id.country": 1 } },
  ], { maxTimeMS: 15000 }).toArray();
  if (workspace && params.get("coverage") === "true") {
    const records = aggregateEnabled ? await coverageQuery() : [];
    if (!exportMode) {
      return { available: aggregateEnabled, coverage: records.map((row) => ({
        ...row._id, requests: row.requests, optedIn: row.optedIn, automationUa: row.automationUa,
      })) };
    }
    return csv([["day", "source", "country", "requests", "optedIn", "automationUa"],
      ...records.map((row) => [row._id.day, row._id.source, row._id.country, row.requests, row.optedIn, row.automationUa])]);
  }
  const summary = {
    visits: 0, uniqueVisitors: 0, sessions: 0, outboundClicks: 0, redirects: 0, verifiedRedirects: 0,
    suspiciousRedirects: 0, botPercentage: null, averageActiveSeconds: null,
    classifications: Object.fromEntries(CLASSES.map((name) => [name, 0])),
  };
  const maps = Object.fromEntries(["countries", "sources", "networks", "platforms", "reasons", "daily"].map((name) => [name, new Map()]));
  const active = new Map();
  const visitors = new Map();
  const rows = [];
  const comparisons = new Map();
  const options = { artistId: new Map(), releaseId: new Map(), platform: new Map(), campaign: new Map(), source: new Map(), country: new Map() };
  const historyVisitor = workspace && params.get("history") === "true" ? clean(params.get("visitorId"), 240) : "";
  const dateFilter = historyVisitor ? { visitorId: historyVisitor } : { at: { $gte: start, $lt: endExclusive } };
  const fields = [
    "at", "kind", "pathname", "visitorId", "sessionId", "source", "campaign", "country", "region", "city", "network", "provider", "asn", "networkRef",
    "artist", "song", "platform", "activeSeconds", "firstLinkSeconds", "secondsBeforeClick", "verification", "verificationReason", "score",
    "classification", "reasons", "repeat", "browserClick", "redirectIssued",
  ];
  const campaignModeRequested = !workspace || params.get("campaignReport") === "true";
  const activityStages = workspace?.enhanced && db.activity && params.get("campaignReport") !== "true" ? [
    { $unionWith: { coll: "trafficActivity", pipeline: [{ $match: dateFilter }, { $set: { eventKind: "Site activity" } }] } },
  ] : [];
  const combined = db.visits.aggregate([
    { $match: dateFilter },
    { $set: { eventKind: "Page visit" } },
    { $unionWith: { coll: "trafficOutbound", pipeline: [{ $match: dateFilter }, { $set: { eventKind: "Outbound activity" } }] } },
    ...activityStages,
    { $sort: { at: -1, _id: 1 } },
    { $limit: MAX_EVENTS + 1 },
    { $lookup: { from: "trafficSessions", localField: "sessionId", foreignField: "_id", as: "session" } },
    { $set: { session: { $first: "$session" } } },
    { $project: { "session.userAgent": 0, "session.ipId": 0 } },
  ], { maxTimeMS: 15000, allowDiskUse: true, batchSize: 200 });
  let count = 0;
  try {
    for await (const event of combined) {
      if (++count > MAX_EVENTS) invalid("This date range contains more than 100,000 events. Select a shorter range.");
      const session = event.session || {};
      const isClick = event.eventKind === "Outbound activity";
      const isActivity = event.eventKind === "Site activity";
      const isVisit = !isClick && !isActivity;
      const verification = isClick ? event.verification : session.verification;
      const network = event.network || session.network;
      const inferredRisk = isClick && event.classification ? event : classify(session, thresholds);
      const risk = event.automation === true || session.server?.automation === true ?
        { ...inferredRisk, classification: "Likely Bot", reasons: [...new Set([...(inferredRisk.reasons || []), "Automation or crawler user agent"])] } :
        inferredRisk;
      const date = event.at.toISOString();
      const source = event.source || session.source || "Unknown";
      const campaign = event.campaign || session.campaign || "";
      const country = network?.country || (isClick && session.network?.country) || "Unknown";
      const owner = event.owner === true || session.owner === true;
      const internal = owner || event.internal === true || session.internal === true || isAnalyticsTest(source, campaign);
      const visitorName = owner ? workspace?.ownerName || "Owner" : undefined;
      const trafficType = reportTrafficType(source, event.trafficType || session.attribution?.trafficType);
      const row = {
        at: date, kind: event.eventKind, pathname: event.pathname, visitorId: event.visitorId, sessionId: event.sessionId,
        source, campaign, country, region: network?.region || (isClick ? session.network?.region : undefined),
        city: network?.city || (isClick ? session.network?.city : undefined), network: network?.type || (!isClick && session.network?.type) || "Unknown",
        provider: network?.provider, asn: network?.asn, networkRef: event.networkRef, artist: event.artist, song: event.song, platform: event.platform,
        activeSeconds: event.behavior?.activeSeconds, firstLinkSeconds: event.behavior?.firstLinkSeconds,
        secondsBeforeClick: event.secondsBeforeClick,
        verification: verification?.status || "unavailable", verificationReason: verification?.reason,
        score: workspace && !event.classification && !event.session ? null : risk.score, classification: risk.classification, reasons: (risk.reasons || []).join("; "),
        repeat: event.repeat, browserClick: event.browserClick, redirectIssued: event.redirectIssued,
      };
      if (workspace && params.get("campaignReport") !== "true") rows.push({
        ...row, type: isActivity ? (Object.hasOwn(ACTIVITY_TYPES, event.type) ? ACTIVITY_TYPES[event.type] : event.type) : isClick ? "external" : "visit",
        activity: isActivity ? event.activity || event.type.replaceAll("_", " ") :
          isClick ? `Clicked ${event.platform || "external link"}` : event.activity || row.kind,
        artistId: event.artistId, releaseId: event.releaseId, internal, trafficType,
        firstTouchSource: session.firstTouch?.source === "Direct" ? null : session.firstTouch?.source,
        firstTouchCampaign: session.firstTouch?.campaign, referrer: event.referrer || session.attribution?.referrer, visitorType: session.visitorType,
        landingPage: session.landingPage, exitPage: session.exitPage,
        operatingSystem: session.device?.operatingSystem, maskedIp: event.maskedIp || session.maskedIp,
        ...Object.fromEntries(UTM_KEYS.map((key) => [`utm_${key}`, session.attribution?.tags?.[key]])),
        clickSignals: Object.keys(session.attribution?.clickIds || {}).join(", "), listeningSeconds: event.listeningSeconds,
        visitorName, deviceFamily: session.device?.deviceFamily,
        visitorEvidence: owner ? visitorName + " (owner)" : internal ? "Store Manager" : risk.classification === "Likely Bot" ? "Likely Bot" :
          !event.session && !event.classification ? "Evidence unavailable" : risk.classification,
        landing: event.landing === true, device: session.device?.device, browser: session.device?.browser,
        sessionSeconds: session.lastSeenAt && session.startedAt
          ? Math.max(0, Math.floor((Math.max(+session.lastSeenAt, +event.at) - +session.startedAt) / 1000)) : null,
      });
      for (const [key, value, label] of [
        ["artistId", event.artistId, event.artist], ["releaseId", event.releaseId, event.song], ["platform", event.platform],
        ["campaign", campaign], ["source", source], ["country", country],
      ]) if (value) options[key].set(value, label || value);
      const suspicious = ["Suspicious", "Likely Bot"].includes(risk.classification);
      const comparisonScope = matchesAnalyticsAudience(params.get("audience"), internal, risk.classification) &&
        Object.entries({ country, region: row.region, city: row.city, device: session.device?.device, trafficType,
          classification: risk.classification, artistId: event.artistId, releaseId: event.releaseId })
          .every(([key, value]) => !params.get(key) || params.get(key) === value);
      if (campaignModeRequested && campaign && !isActivity && comparisonScope) {
        const key = JSON.stringify([date.slice(0, 10), source, campaign]);
        if (!comparisons.has(key)) comparisons.set(key, { visitors: new Map(), verified: 0, visits: 0 });
        const stats = comparisons.get(key);
        if (isClick) stats.verified += Number(row.redirectIssued === true && row.verification === "passed");
        else if (isVisit && event.landing === true) {
          stats.visits++;
          if (row.visitorId && !stats.visitors.has(row.visitorId)) stats.visitors.set(row.visitorId, { classification: row.classification, country });
        }
      }
      if (Object.entries(filter).some(([key, value]) => (["artistId", "releaseId"].includes(key) ? event[key] : row[key]) !== value)) continue;
      if (workspace) continue;
      if (exportMode) {
        rows.push(fields.map((key) => row[key]));
        continue;
      }
      if (rows.length < 300) rows.push(row);
      if (!visitors.has(row.visitorId)) visitors.set(row.visitorId, row.classification);
      if (!active.has(row.sessionId)) active.set(row.sessionId, null);
      if (isClick) {
        summary.outboundClicks++;
        summary.redirects += Number(row.redirectIssued === true);
        summary.verifiedRedirects += Number(row.redirectIssued === true && row.verification === "passed");
        summary.suspiciousRedirects += Number(suspicious);
        tally(maps.platforms, row.platform || "Unknown");
      } else {
        summary.visits++;
        if (row.activeSeconds !== undefined) active.set(row.sessionId, (active.get(row.sessionId) || 0) + row.activeSeconds);
      }
      tally(maps.countries, country);
      tally(maps.sources, source);
      tally(maps.networks, row.network);
      tally(maps.daily, date.slice(0, 10));
      for (const reason of risk.reasons || []) tally(maps.reasons, reason);
    }
  } finally {
    await combined.close();
  }
  const campaignMode = Boolean(workspace && params.get("campaignReport") === "true");
  const view = workspace && !campaignMode ? dashboard(rows, params, exportMode, null, sales) : null;
  const campaignExport = campaignMode && exportMode;
  if (workspace && !campaignMode) return view;
  if (exportMode && !campaignExport) return csv([fields, ...rows]);

  summary.uniqueVisitors = visitors.size;
  summary.sessions = active.size;
  for (const classification of visitors.values()) summary.classifications[classification]++;
  if (visitors.size) summary.botPercentage = 100 * summary.classifications["Likely Bot"] / visitors.size;
  const measured = [...active.values()].filter((value) => value !== null);
  if (measured.length) summary.averageActiveSeconds = measured.reduce((a, b) => a + b, 0) / measured.length;

  const saved = await db.campaigns.find({
    date: { $gte: start.toISOString().slice(0, 10), $lte: end.toISOString().slice(0, 10) },
    ...(filter.source ? { source: filter.source } : {}), ...(filter.campaign ? { campaign: filter.campaign } : {}),
  }, { projection: { _id: 0, updatedAt: 0 } }).sort({ date: -1, source: 1, campaign: 1 }).limit(501).toArray();
  const campaigns = saved.slice(0, 500).map((row) => {
    const stats = comparisons.get(JSON.stringify([row.date, row.source, row.campaign])) || { visitors: new Map(), verified: 0, visits: 0 };
    const matched = [...stats.visitors.values()];
    const humans = matched.filter((item) => item.classification === "Likely Human").length;
    const suspicious = matched.filter((item) => ["Likely Bot", "Suspicious"].includes(item.classification)).length;
    const ratio = (numerator, denominator) => denominator ? numerator / denominator : null;
    return {
      ...row, visitors: matched.length, visits: stats.visits, humans, verified: stats.verified,
      costPerVisitor: ratio(row.spend, matched.length), costPerHuman: ratio(row.spend, humans), costPerVerified: ratio(row.spend, stats.verified),
      suspiciousPercentage: ratio(suspicious * 100, matched.length), difference: row.reportedClicks - stats.visits,
      outside: row.countries.length ? matched.filter((item) => item.country !== "Unknown" && !row.countries.includes(item.country)).length : null,
      unknownCountry: matched.filter((item) => item.country === "Unknown").length,
    };
  });
  if (campaignMode) {
    const sort = clean(params.get("sort"), 24);
    const search = clean(params.get("campaignSearch"), 120).toLowerCase();
    const order = params.get("direction") === "asc" ? 1 : -1;
    const filtered = campaigns.filter((row) => [row.campaign, row.source, row.currency].some((value) => value.toLowerCase().includes(search)));
    if (["date", "source", "campaign", "spend", "reportedClicks", "visits", "difference", "humans", "costPerHuman"].includes(sort)) {
      filtered.sort((a, b) => {
        if (a[sort] == null || b[sort] == null) return Number(a[sort] == null) - Number(b[sort] == null);
        return order * (typeof a[sort] === "number" ? a[sort] - b[sort] : a[sort].localeCompare(b[sort]));
      });
    }
    if (!campaignExport) {
      const pages = Math.max(1, Math.ceil(filtered.length / 50));
      const page = Math.min(pages, Math.max(1, Number.parseInt(params.get("page"), 10) || 1));
      return { campaigns: filtered.slice((page - 1) * 50, page * 50), campaignsTruncated: saved.length > 500,
        total: filtered.length, pages, page };
    }
    const headers = ["date", "source", "campaign", "currency", "spend", "impressions", "reportedClicks", "reportedVisits",
      "visits", "difference", "visitors", "humans", "costPerHuman", "verified", "costPerVerified"];
    return csv([headers, ...filtered.map((row) => headers.map((key) => row[key]))]);
  }
  const coverage = workspace ? (aggregateEnabled ? (await coverageQuery()).map((row) => ({
    ...row._id, requests: row.requests, optedIn: row.optedIn, automationUa: row.automationUa,
  })) : null) : aggregateEnabled ? await db.coverage.aggregate([
    { $match: {
      date: { $gte: start.toISOString().slice(0, 10), $lte: end.toISOString().slice(0, 10) },
      ...(filter.source ? { source: filter.source } : {}),
    } },
    { $group: { _id: { source: "$source", country: { $ifNull: ["$country", "Unknown"] } },
      requests: { $sum: "$requests" }, optedIn: { $sum: "$optedInAtRequest" }, automationUa: { $sum: "$automationUa" } } },
    { $sort: { requests: -1 } },
  ]).toArray() : null;
  return {
    ...view,
    summary: workspace ? view.summary : summary, rows: workspace ? view.rows : rows, campaigns, coverage, campaignsTruncated: saved.length > 500,
    breakdowns: Object.fromEntries(Object.entries(maps).map(([name, map]) => [name, toPairs(map)])),
    options: Object.fromEntries(Object.entries(options).map(([key, map]) => [key, [...map].sort((a, b) => a[1].localeCompare(b[1])).slice(0, 1000)])),
  };
}

module.exports = { report, campaignRows };
