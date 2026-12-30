const { isIP } = require("node:net");
const { clean, csv, isPaidTraffic, reportTrafficType, isAnalyticsTest, matchesAnalyticsAudience, attribution, UTM_KEYS } = require("./traffic-model");

const { performanceReport } = require("./traffic-performance");

const LEVELS = ["Likely Human", "Suspicious", "Likely Bot", "Unverified"];
const PLATFORMS = {
  spotify: "Spotify", appleMusic: "Apple Music", youtubeMusic: "YouTube Music", amazonMusic: "Amazon Music",
  audiomack: "Audiomack", tidal: "TIDAL", soundcloud: "SoundCloud", deezer: "Deezer", itunes: "iTunes",
  pandora: "Pandora", iHeartRadio: "iHeartRadio",
};
const CLASSES = {
  page_view: "visit", platform_external_click: "external", streaming_click: "legacy-link",
  platform_embed_open: "embed", platform_playback_start: "play", platform_playback_complete: "complete",
  platform_playback_pause: "pause", platform_playback_resume: "resume", platform_playback_progress: "progress",
};
const FILTERS = ["source", "country", "region", "city", "device", "trafficType", "campaign", "artistId", "releaseId", "platform",
  "classification", "type", "visitorId", "sessionId", "reason"];
const FIELDS = ["at", "activity", "type", "visitorId", "sessionId", "maskedIp", "country", "region", "city", "provider",
  "asn", "network", "networkRef", "device", "browser", "source", "campaign", "artist", "song", "platform", "pathname", "sessionSeconds",
  "activeSeconds", "listeningSeconds", "verification", "verificationReason", "score", "classification", "reasons", "landing", "redirectIssued",
  "internal", "trafficType", "operatingSystem", "visitorType", "firstTouchSource", "firstTouchCampaign",
  "landingPage", "exitPage", "referrer", "recordedSource", "visitorEvidence", "visitorName", "deviceFamily", ...UTM_KEYS.map((key) => `utm_${key}`), "clickSignals"];
const STREAM_TYPES = ["external", "embed", "play", "complete", "pause", "resume", "progress", "legacy-link"];

function maskedIp(value) {
  if (typeof value !== "string") return null;
  const ip = value.replace(/^::ffff:(?=\d)/i, "");
  if (isIP(ip) === 4) return `${ip.split(".").slice(0, 2).join(".")}.×.×`;
  if (isIP(ip) === 6) return `${ip.split(":").slice(0, 2).join(":")}::×`;
  return null;
}

function historicalAttribution(event) {
  const recordedSource = clean(event.source);
  const generic = !recordedSource || /^(Unknown|Direct|Organic|Other referral|Referral|Internal|Unverified|Source unavailable)$/i.test(recordedSource);
  const url = new URL("https://musicbusinessarena.com");
  const pagePath = clean(event.pagePath, 4000);
  if (pagePath.startsWith("/") && !pagePath.startsWith("//")) url.search = pagePath.split("?")[1]?.split("#")[0] || "";
  const recovered = attribution(url, event.referrer, () => "present");
  const source = isPaidTraffic(recovered.source) || (generic && recovered.source !== "Direct")
    ? recovered.source : recordedSource || "Direct";
  const trafficType = reportTrafficType(source, event.trafficType ||
    (recovered.trafficType !== "Unknown" ? recovered.trafficType :
      /^(Google|Google Search|Bing|DuckDuckGo|Organic)$/i.test(source) ? "Organic" : "Unknown"));
  return {
    source, trafficType, recordedSource, referrer: recovered.referrer, campaign: event.campaign || recovered.campaign,
    ...Object.fromEntries(UTM_KEYS.map((key) => [`utm_${key}`, recovered.tags[key]])),
    clickSignals: Object.keys(recovered.clickIds).join(", "),
  };
}

function historicalRows(events) {
  const names = Object.fromEntries(Object.entries(PLATFORMS).map(([id, name]) => [name.toLowerCase(), id]));
  const durations = new Map();
  const acquisition = new Map();
  const rows = [];
  for (const event of events) {
    const time = Date.parse(event.createdAt);
    if (!Number.isFinite(time)) continue;
    const sessionId = event.sessionId || null;
    if (sessionId) {
      const span = durations.get(sessionId) || [time, time];
      durations.set(sessionId, [Math.min(span[0], time), Math.max(span[1], time)]);
    }
    const type = Object.hasOwn(CLASSES, event.eventType) ? CLASSES[event.eventType] : event.eventType || "other";
    const platform = event.platformKey || (type === "legacy-link" ?
      names[String(event.platformName || event.activity || "").replace(/^Opened\s+/i, "").trim().toLowerCase()] : "") || null;
    const acquired = historicalAttribution(event);
    const sessionKey = sessionId && event.visitorId ? JSON.stringify([event.visitorId, sessionId]) : null;
    const known = acquired.trafficType !== "Unknown" ||
      !/^(Unknown|Direct|Other referral|Referral|Internal|Unverified|Source unavailable)$/i.test(acquired.source);
    if (sessionKey && known && (!acquisition.has(sessionKey) || time < acquisition.get(sessionKey).time)) {
      acquisition.set(sessionKey, { time, acquired });
    }
    rows.push({
      at: new Date(time).toISOString(), type, activity: event.activity || event.eventType,
      visitorId: event.visitorId || null, sessionId, maskedIp: maskedIp(event.ipAddress),
      country: event.country || "Unknown", region: event.region, city: event.city, device: event.device, browser: event.browser,
      operatingSystem: event.operatingSystem, ...acquired, artist: event.artistName, artistId: event.artistId, song: event.releaseTitle,
      releaseId: event.releaseId, platform: platform || (STREAM_TYPES.includes(type) ? "Unknown platform" : null),
      pathname: String(event.pagePath || "").split("?")[0],
      listeningPage: type === "visit" && (event.pageType === "listen_page" || event.activity === "Viewed listening links"),
      internal: event.internal === true || acquired.recordedSource === "Internal",
      classification: "Unverified", visitorEvidence: "Not assessed", reasons: "Earlier tracking did not collect visitor verification evidence",
      listeningSeconds: event.playbackMeasurement === "supported" && /^platform_playback_/.test(event.eventType)
        ? event.listeningSeconds : null,
    });
  }
  for (const row of rows) {
    const span = durations.get(row.sessionId);
    if (span) row.sessionSeconds = Math.floor((span[1] - span[0]) / 1000);
    const first = row.visitorId && row.sessionId && acquisition.get(JSON.stringify([row.visitorId, row.sessionId]));
    if (first && row.trafficType === "Unknown" && /^(Unknown|Direct|Other referral|Referral|Unverified|Source unavailable)$/i.test(row.source)) {
      row.source = first.acquired.source;
      row.trafficType = first.acquired.trafficType;
      row.referrer ||= first.acquired.referrer;
      row.campaign ||= first.acquired.campaign;
    }
    // Apply after source recovery: older page visits can inherit Stripe from a linked session.
    // Owner confirmed these historical Stripe referral visits were their testing.
    if (row.type === "visit" && row.at < "2026-12-31T00:00:00.000Z" &&
        [row.source, row.recordedSource].some((source) =>
          /^(?:https:\/\/)?(?:checkout|billing)\.stripe\.com\/?$/i.test(source || ""))) row.internal = true;
  }
  return rows;
}

function filterRows(rows, params) {
  const filters = FILTERS.map((key) => [key, clean(params.get(key), 240)]).filter(([, value]) => value);
  const search = clean(params.get("q"), 120).toLowerCase();
  const audience = params.get("audience");
  return rows.filter((row) =>
    matchesAnalyticsAudience(audience, row.internal, row.classification) &&
    filters.every(([key, value]) => key === "reason" ? String(row.reasons || "").split("; ").includes(value) : String(row[key] ?? "") === value) &&
    (params.get("paid") !== "true" || row.trafficType === "Paid") &&
    (params.get("landing") !== "true" || row.landing === true) &&
    (params.get("measured") !== "true" || (row.sessionId && Number.isFinite(row.activeSeconds))) &&
    (params.get("stream") !== "true" || STREAM_TYPES.includes(row.type)) &&
    (params.get("verifiedRedirect") !== "true" || (row.redirectIssued === true && row.verification === "passed")) &&
    (!params.get("month") || row.at.slice(0, 7) === params.get("month")) &&
    (!params.get("day") || row.at.slice(0, 10) === params.get("day")) &&
    (!search || FIELDS.some((key) => String(row[key] ?? "").toLowerCase().includes(search))));
}

function distinct(rows) {
  const people = new Map();
  for (const row of rows) {
    if (row.visitorId && (!people.has(row.visitorId) || people.get(row.visitorId).at < row.at)) people.set(row.visitorId, row);
  }
  return [...people.values()];
}

function groups(rows, key) {
  const counts = new Map();
  for (const row of rows) {
    const value = key === "day" ? row.at.slice(0, 10) : key === "month" ? row.at.slice(0, 7) : row[key];
    if (!value) continue;
    if (!counts.has(value)) counts.set(value, { value, count: 0, humans: 0, ...(key === "day" ? { paid: 0, organic: 0 } : {}) });
    const group = counts.get(value);
    group.count++;
    if (row.classification === "Likely Human") group.humans++;
    if (key === "day" && row.trafficType === "Paid") group.paid++;
    if (key === "day" && row.trafficType === "Organic") group.organic++;
  }
  return [...counts.values()].sort((a, b) => b.count - a.count || a.value.localeCompare(b.value));
}

function dashboard(rows, params, exportMode = false, historyRows = null, sales = []) {
  const withReadableSource = (row) => !row.source || /^(Direct|Unknown|Unverified|Internal|Other referral|Referral)$/i.test(row.source) && row.trafficType !== "Direct"
    ? { ...row, source: "Source unavailable" } : row;
  const readable = (row) => withReadableSource({
    ...row, internal: row.internal || isAnalyticsTest(row.source, row.campaign),
    trafficType: reportTrafficType(row.source, row.trafficType),
  });
  rows = rows.map(readable);
  if (historyRows) historyRows = historyRows.map(readable);
  // Visitor history covers all retained records for the visitor in this dataset.
  const history = params.get("history") === "true" && Boolean(clean(params.get("visitorId"), 240));
  if (params.get("performance") === "true") {
    return performanceReport(filterRows(rows, params), sales, params, exportMode);
  }
  const filtered = filterRows(rows, params);
  const visits = filtered.filter((row) => row.type === "visit");
  const classification = clean(params.get("classification"), 240);
  const visitorScope = new URLSearchParams(params);
  visitorScope.delete("classification");
  const people = distinct((classification ? filterRows(rows, visitorScope) : filtered).filter((row) => row.type === "visit"))
    .filter((row) => !classification || row.classification === classification);
  const levels = Object.fromEntries(LEVELS.map((level) => [level, people.filter((row) => row.classification === level).length]));
  const typeCounts = Object.fromEntries(groups(filtered, "type").map(({ value, count }) => [value, count]));
  const types = STREAM_TYPES;
  const platformRows = new Map();
  for (const row of filtered) {
    if (!types.includes(row.type)) continue;
    const platform = row.platform || "Unknown platform";
    if (!platformRows.has(platform)) platformRows.set(platform, []);
    platformRows.get(platform).push(row);
  }
  const platforms = [...new Set([...Object.keys(PLATFORMS), ...platformRows.keys()])].map((platform) => {
    const events = platformRows.get(platform) || [];
    const external = events.filter((row) => row.type === "external");
    return { platform, name: PLATFORMS[platform] || platform, activity: events.length, unique: distinct(external).length,
      ...Object.fromEntries(types.map((type) => [type, events.filter((row) => row.type === type).length])) };
  });
  let detail = filtered;
  if (history) detail = filterRows(historyRows || rows, new URLSearchParams({ visitorId: params.get("visitorId"), q: params.get("q") || "", audience: params.get("audience") || "customers" }));
  if (!history && params.get("detail") === "people") detail = people;
  if (!history && params.get("detail") === "quality") detail = people.filter((row) => row.classification === params.get("quality"));
  if (!history && params.get("detail") === "qualityReason") detail = people.filter((row) => String(row.reasons || "").split("; ").includes(params.get("qualityReason")));
  if (!history && params.get("detail") === "platformVisitors") detail = distinct(filtered.filter((row) => row.type === "external"));
  const firstVisit = new Map();
  const firstSongVisit = new Map();
  const journey = (row) => JSON.stringify([row.sessionId, row.releaseId]);
  const funnelScope = new URLSearchParams(params);
  funnelScope.delete("platform");
  const funnelVisits = params.get("platform") ? filterRows(rows, funnelScope).filter((row) => row.type === "visit") : visits;
  for (const row of funnelVisits) if (row.sessionId && (row.listeningPage || row.pathname?.startsWith("/listen/"))) {
    const previous = firstVisit.get(row.sessionId);
    if (!previous || row.at < previous.at) firstVisit.set(row.sessionId, row);
    const key = journey(row);
    const previousSong = firstSongVisit.get(key);
    if (!previousSong || row.at < previousSong.at) firstSongVisit.set(key, row);
  }
  const firstOutcome = (type) => {
    const outcomes = new Map();
    for (const row of filtered) {
      const entry = row.releaseId ? firstSongVisit.get(journey(row)) || firstSongVisit.get(journey({ sessionId: row.sessionId }))
        : firstVisit.get(row.sessionId);
      if (row.type !== type || !entry || row.at < entry.at) continue;
      const previous = outcomes.get(row.sessionId);
      if (!previous || row.at < previous.at) outcomes.set(row.sessionId, row);
    }
    return [...outcomes.values()];
  };
  const externalOutcomes = firstOutcome("external");
  const clicked = new Set(externalOutcomes.map((row) => row.sessionId));
  const funnels = {
    listen: [...firstVisit.values()], external: externalOutcomes, play: firstOutcome("play"),
    noExternal: [...firstVisit.values()].filter((row) => !clicked.has(row.sessionId)),
  };
  if (!history && Object.hasOwn(funnels, params.get("funnel"))) detail = funnels[params.get("funnel")];
  const field = FIELDS.includes(params.get("sort")) ? params.get("sort") : "at";
  const direction = params.get("direction") === "asc" ? 1 : -1;
  detail = [...detail].sort((a, b) => {
    if (a[field] == null || b[field] == null) {
      if (a[field] != b[field]) return a[field] == null ? 1 : -1;
    }
    const order = typeof a[field] === "number" && typeof b[field] === "number" ? a[field] - b[field] :
      String(a[field] ?? "").localeCompare(String(b[field] ?? ""));
    return direction * order || String(b.at).localeCompare(String(a.at));
  });
  if (exportMode) return csv([FIELDS, ...detail.map((row) => FIELDS.map((key) => row[key]))]);
  const limit = 50;
  const pages = Math.max(1, Math.ceil(detail.length / limit));
  const page = Math.min(pages, Math.max(1, Number.parseInt(params.get("page"), 10) || 1));
  if (params.get("records") === "true") return { rows: detail.slice((page - 1) * limit, page * limit), total: detail.length, page, pages };
  const reasons = new Map();
  for (const row of people) for (const reason of new Set(String(row.reasons || "").split("; ").filter(Boolean))) {
    reasons.set(reason, (reasons.get(reason) || 0) + 1);
  }
  const newInPeriod = new Set(visits.filter((row) => row.visitorType === "New").map((row) => row.visitorId));
  const measured = visits.filter((row) => Number.isFinite(row.activeSeconds));
  const activeBySession = new Map();
  for (const row of measured) if (row.sessionId) {
    activeBySession.set(row.sessionId, (activeBySession.get(row.sessionId) || 0) + row.activeSeconds);
  }
  const visitDates = groups(visits, "day").sort((a, b) => a.value.localeCompare(b.value));
  return {
    firstVisitDay: visitDates[0]?.value ?? null, lastVisitDay: visitDates.at(-1)?.value ?? null,
    summary: { verifiedRedirects: filtered.filter((row) => row.redirectIssued === true && row.verification === "passed").length,
      averageActiveSeconds: activeBySession.size ? [...activeBySession.values()].reduce((total, value) => total + value, 0) / activeBySession.size : null,
      visits: visits.length, visitors: people.length, levels, typeCounts,
      sessions: new Set(visits.map((row) => row.sessionId).filter(Boolean)).size,
      newVisitors: people.filter((row) => newInPeriod.has(row.visitorId)).length,
      returningVisitors: people.filter((row) => !newInPeriod.has(row.visitorId) && row.visitorType === "Returning").length,
      unknownVisitorStatus: people.filter((row) => !row.visitorType).length },
    paidSources: groups(visits.filter((row) => row.trafficType === "Paid"), "source"),
    visitQuality: Object.fromEntries(LEVELS.map((level) => [level, visits.filter((row) => row.classification === level).length])),
    months: groups(visits, "month").sort((a, b) => b.value.localeCompare(a.value)),
    sources: groups(visits, "source"), countries: groups(visits, "country"), trend: visitDates,
    regions: groups(visits, "region"), cities: groups(visits, "city"), trafficTypes: groups(visits, "trafficType"),
    platforms, funnel: Object.fromEntries(Object.entries(funnels).map(([key, events]) => [key, events.length])),
    options: Object.fromEntries(["source", "country", "region", "city", "device", "trafficType", "campaign", "artistId", "releaseId", "platform", "type"].map((key) => {
      const labels = new Map();
      for (const row of rows) if (row[key]) labels.set(row[key],
        key === "artistId" ? row.artist || row[key] : key === "releaseId" ? row.song || row[key] : PLATFORMS[row[key]] && key === "platform" ? PLATFORMS[row[key]] : row[key]);
      return [key, [...labels].sort((a, b) => String(a[1]).localeCompare(String(b[1]))).slice(0, 1000)];
    })),
    reasons: [...reasons].map(([value, count]) => ({ value, count })).sort((a, b) => b.count - a.count),
    rows: detail.slice((page - 1) * limit, page * limit), total: detail.length, page, pages,
  };
}

module.exports = { dashboard, historicalRows, CLASSES };
