/* ===================================================
   STORE MANAGER DASHBOARD SCRIPT

   CODE OWNER GUIDE

   Controls admin-only platform management, statistics, moderation tables, reports, and Store Manager settings.
   Used by: store-manager.html.
   Does not control artist uploads directly.
=================================================== */

/* ===================================================
   STORE MANAGER ELEMENTS AND STATE

   Collects the admin page elements and keeps the current
   Store Manager session and loaded website data.

   Used by:
   - store-manager.html
=================================================== */
const siteForm = document.querySelector("#siteForm");
const ARTIST_PAYOUT_PERCENT = 80;
const PLATFORM_SERVICE_FEE_PERCENT = 10;
const PAYMENT_PROCESSING_FEE_PERCENT = 5;
const PLATFORM_OPERATIONS_FEE_PERCENT = 5;
const siteMessage = document.querySelector("#siteMessage");
const managerWorkspaceTitle = document.querySelector("#managerWorkspaceTitle");
const managerSections = [...document.querySelectorAll(".manager-dashboard-section")];
const managerNavLinks = [...document.querySelectorAll("[data-manager-section]")];

const artistSearchInput = document.querySelector("#artistSearchInput");
const artistStatusFilter = document.querySelector("#artistStatusFilter");
const artistSortSelect = document.querySelector("#artistSortSelect");
const songSearchInput = document.querySelector("#songSearchInput");
const songArtistFilter = document.querySelector("#songArtistFilter");
const songStatusFilter = document.querySelector("#songStatusFilter");
const songGenreFilter = document.querySelector("#songGenreFilter");
const downloadSearchInput = document.querySelector("#downloadSearchInput");
const downloadArtistFilter = document.querySelector("#downloadArtistFilter");
const downloadCountryFilter = document.querySelector("#downloadCountryFilter");
const managerAnalyticsArtistSelect = document.querySelector("#managerAnalyticsArtistSelect");
const visitorRangeSelect = document.querySelector("#visitorRangeSelect");
const visitorDateInput = document.querySelector("#visitorDateInput");
const visitorSourceSelect = document.querySelector("#visitorSourceSelect");
const visitorSearchInput = document.querySelector("#visitorSearchInput");
const analyticsVisitorTable = document.querySelector("#analyticsVisitorTable");
const analyticsStreamingActivitySummary = document.querySelector("#analyticsStreamingActivitySummary");
const analyticsStreamingActivityTable = document.querySelector("#analyticsStreamingActivityTable");
const analyticsListeningConversionSummary = document.querySelector("#analyticsListeningConversionSummary");
const analyticsPlatformClickBreakdown = document.querySelector("#analyticsPlatformClickBreakdown");
const analyticsCountryClickBreakdown = document.querySelector("#analyticsCountryClickBreakdown");
const analyticsSourceClickBreakdown = document.querySelector("#analyticsSourceClickBreakdown");
const exportFilteredVisitorsCsvButton = document.querySelector("#exportFilteredVisitorsCsv");
const exportAllVisitorsCsvButton = document.querySelector("#exportAllVisitorsCsv");
const visitorExportMessage = document.querySelector("#visitorExportMessage");
const subscriberArtistSelect = document.querySelector("#subscriberArtistSelect");
const subscriberSearchInput = document.querySelector("#subscriberSearchInput");
const subscriberStatusFilter = document.querySelector("#subscriberStatusFilter");

const managerArtistTable = document.querySelector("#managerArtistTable");
const managerSongTable = document.querySelector("#managerSongTable");
const managerVideoTable = document.querySelector("#managerVideoTable");
const managerDownloadTable = document.querySelector("#managerDownloadTable");
const managerPayoutTable = document.querySelector("#managerPayoutTable");
const managerSubscriberTable = document.querySelector("#managerSubscriberTable");
const managerSupportTable = document.querySelector("#managerSupportTable");
const managerReportTable = document.querySelector("#managerReportTable");
const managerArtistForm = document.querySelector("#managerArtistForm");
const managerSongForm = document.querySelector("#managerSongForm");
const managerStreamingFields = document.querySelector("#managerStreamingFields");
const subscriberMessageForm = document.querySelector("#subscriberMessageForm");
const managerArtistMessage = document.querySelector("#managerArtistMessage");
const managerSongMessage = document.querySelector("#managerSongMessage");
const managerPayoutMessage = document.querySelector("#managerPayoutMessage");
const subscriberMessageStatus = document.querySelector("#subscriberMessageStatus");
const subscriberReleasePreview = document.querySelector("#subscriberReleasePreview");
const saveSubscriberSubjectTemplateButton = document.querySelector("#saveSubscriberSubjectTemplate");
const saveSubscriberMessageTemplateButton = document.querySelector("#saveSubscriberMessageTemplate");
const subscriberTemplateList = document.querySelector("#subscriberTemplateList");

let currentStore = window.MBA.defaults();
const LEGAL_EDITOR_FIELDS = [
  ["privacy", "legalPrivacy"],
  ["terms", "legalTerms"],
  ["copyright", "legalCopyright"],
  ["dmca", "legalDmca"],
  ["contact", "legalContact"],
  ["artistAgreement", "legalArtistAgreement"],
  ["payoutPolicy", "legalPayoutPolicy"],
  ["noRefundPolicy", "legalNoRefundPolicy"],
  ["about", "legalAbout"],
];
const SUBSCRIBER_SUBJECT_TEMPLATES = {
  "new-release": "New release from {artist}: {release}",
  "new-song": "{artist} just released a new song: {release}",
  "new-beat": "New beat from {artist}: {release}",
  "new-video": "New video from {artist}",
  "artist-news": "Update from {artist}",
};
const SUBSCRIBER_MESSAGE_TEMPLATES = {
  release:
    "Hi,\n\n{artist} has a new release on MusicBusiness Arena: {release}.\n\nTap the release link below to listen, watch, or download it now.\n\nThank you for supporting {artist} on MusicBusiness Arena.",
  beat:
    "Hi,\n\n{artist} has a new beat / instrumental available on MusicBusiness Arena: {release}.\n\nTap the release link below to preview it and download it from the artist's page.\n\nThank you for supporting {artist} on MusicBusiness Arena.",
  video:
    "Hi,\n\n{artist} has shared a new video update on MusicBusiness Arena.\n\nTap the link below to watch it and stay connected with the artist.\n\nThank you for supporting {artist} on MusicBusiness Arena.",
  news:
    "Hi,\n\n{artist} has a new update for subscribers on MusicBusiness Arena.\n\nStay tuned for more releases, videos, and important news from the artist.\n\nThank you for supporting {artist}.",
};
const SUBSCRIBER_BUILT_IN_TEMPLATE_LABELS = {
  "new-release": "New release announcement",
  "new-song": "New song announcement",
  "new-beat": "New beat / instrumental",
  "new-video": "New video update",
  "artist-news": "Artist news",
  release: "Release announcement",
  beat: "Beat / instrumental announcement",
  video: "Video announcement",
  news: "Artist news",
};

/* ===================================================
   ADMIN DATA LOAD AND SAVE

   Reads and saves platform-wide data that only the Store
   Manager can manage.

   Used by:
   - Artist management
   - Release management
   - Reports
   - Platform settings
=================================================== */
async function saveAdminStore(store, options = {}) {
  const response = await fetch("/api/admin/store", {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      store,
      deletions: options.deletions || {},
      clears: options.clears || [],
      resetAnalytics: options.resetAnalytics === true,
    }),
  });

  if (!response.ok) {
    const payload = await response.json().catch(() => ({}));
    throw new Error(payload.error || "Unable to save Store Manager changes.");
  }

  return response.json();
}

async function loadAdminStore() {
  const response = await fetch("/api/admin/store", { credentials: "same-origin", cache: "no-store" });
  if (response.status === 401) {
    window.location.replace("/store-manager-login");
    throw new Error("Store Manager sign-in required.");
  }
  if (!response.ok) throw new Error("Unable to load Store Manager data.");
  return response.json();
}

/* ===================================================
   SHARED STORE MANAGER HELPERS

   Formats money, dates, safe text, links, files, revenue,
   and payout calculations for the admin dashboard.
=================================================== */
async function postManagerAction(path, payload) {
  const response = await fetch(`/api/admin/${path}`, {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "Unable to save Store Manager changes.");
  return data;
}

function money(value, currency = "USD") {
  return new Intl.NumberFormat("en-US", { style: "currency", currency }).format(Number(value || 0));
}

function escapeText(value) {
  return String(value || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function escapeAttr(value) {
  return escapeText(value).replace(/"/g, "&quot;");
}

const MANAGER_EMBED_PLATFORM_KEYS = new Set([
  "spotify",
  "appleMusic",
  "youtubeMusic",
  "audiomack",
  "soundcloud",
  "deezer",
  "tidal",
  "amazonMusic",
]);

function renderManagerStreamingFields() {
  if (!managerStreamingFields) return;
  managerStreamingFields.innerHTML = STREAMING_LINKS.map(([label, key, icon]) => `
    <fieldset class="manager-streaming-platform">
      <legend><img src="${escapeAttr(icon)}" alt="">${escapeText(label)}</legend>
      <label>
        Track URL
        <input name="streaming_${escapeAttr(key)}" type="url" inputmode="url" placeholder="https://" />
      </label>
      ${MANAGER_EMBED_PLATFORM_KEYS.has(key)
        ? `<label>
            Official embed URL
            <input name="embed_${escapeAttr(key)}" type="text" inputmode="url" placeholder="Optional embed URL or iframe code" />
          </label>`
        : ""}
    </fieldset>
  `).join("");
}

renderManagerStreamingFields();

function message(node, text, type = "success") {
  if (!node) return;
  node.textContent = text;
  node.dataset.type = type;
}

function normalizeLink(value) {
  const trimmed = String(value || "").trim();
  if (!trimmed) return "";
  if (trimmed.startsWith("@")) return trimmed;
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (trimmed.includes(".") && !trimmed.includes(" ")) return `https://${trimmed}`;
  return trimmed;
}

function textFromLegalElement(node) {
  if (!node) return "";
  const lines = [];
  const walk = (element) => {
    if (!element || element.nodeType !== Node.ELEMENT_NODE) return;
    const tag = element.tagName.toLowerCase();
    if (["script", "style", "form", "footer", "nav"].includes(tag)) return;
    const text = element.textContent.trim().replace(/\s+/g, " ");
    if (!text) return;
    if (tag === "h1") {
      lines.push(`# ${text}`);
      return;
    }
    if (tag === "h2") {
      if (text.toLowerCase() === "contact form") return;
      lines.push(`## ${text}`);
      return;
    }
    if (tag === "li") {
      lines.push(`- ${text}`);
      return;
    }
    if (tag === "p") {
      lines.push(text);
      return;
    }
    [...element.children].forEach(walk);
  };
  [...node.children].forEach(walk);
  return lines.join("\n\n");
}

async function loadDefaultLegalEditorContent(textarea) {
  const page = textarea.dataset.defaultLegalPage;
  if (!page || textarea.value.trim()) return;
  try {
    const response = await fetch(page, { cache: "no-store" });
    if (!response.ok) return;
    const html = await response.text();
    const doc = new DOMParser().parseFromString(html, "text/html");
    const content = textFromLegalElement(doc.querySelector(".legal-container"));
    if (!textarea.value.trim()) textarea.value = content;
  } catch {
    // The saved Store Manager value remains editable even if a default page cannot be loaded.
  }
}

function populateLegalEditors(site = {}) {
  LEGAL_EDITOR_FIELDS.forEach(([key, field]) => {
    const textarea = siteForm[field];
    if (!textarea) return;
    textarea.value = site.legalPages?.[key] || "";
    loadDefaultLegalEditorContent(textarea);
  });
}

function slugify(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/^@/, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function artistSlug(artist) {
  return slugify(artist?.slug || artist?.handle || artist?.name || artist?.id || "artist");
}

function isDownloadOnlyRelease(release) {
  return release?.downloadOnly === true || release?.releaseType === "Beat / Instrumental";
}

function catalogLabelForArtist(artist, releases = currentStore.releases || []) {
  const approvedReleases = releases.filter((release) => release.artistId === artist?.id && (release.status || "approved") === "approved");
  if (approvedReleases.length && approvedReleases.every(isDownloadOnlyRelease)) return "Beats";
  return "Music";
}

function artistCatalogPath(artist) {
  const slug = artistSlug(artist);
  const label = catalogLabelForArtist(artist);
  return label === "Beats" ? `/${slug}/beats` : `/${slug}/music`;
}

function releaseCatalogPath(release) {
  const artist = (currentStore.artists || []).find((item) => item.id === release.artistId);
  if (!artist) return "/music";
  const path = artistCatalogPath(artist);
  return `${path}?${new URLSearchParams({ release: release.slug || release.id })}`;
}

function fileToDataUrl(file) {
  return new Promise((resolve, reject) => {
    if (!file) {
      resolve("");
      return;
    }
    const reader = new FileReader();
    reader.addEventListener("load", () => resolve(reader.result));
    reader.addEventListener("error", () => reject(reader.error));
    reader.readAsDataURL(file);
  });
}

function formatDate(value) {
  if (!value) return "Not recorded";
  try {
    return new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric" }).format(new Date(value));
  } catch {
    return value;
  }
}

function formatDateTime(value) {
  if (!value) return "Not recorded";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    second: "2-digit",
  }).format(date);
}

function releaseRevenue(release) {
  const sales = paidSales().filter((transaction) => transaction.releaseId === release.id);
  return sales.length ? sales.reduce((sum, transaction) => sum + transactionGross(transaction), 0)
    : Number(release.earnings || 0) || Number(release.downloads || 0) * Number(release.price || 0);
}

function artistReleases(artistId) {
  return currentStore.releases.filter((release) => release.artistId === artistId);
}

function artistRevenue(artistId) {
  return artistReleases(artistId).reduce((sum, release) => sum + releaseRevenue(release), 0);
}

function artistDownloads(artistId) {
  return artistReleases(artistId).reduce((sum, release) => sum + Number(release.downloads || 0), 0);
}

function artistTransactions(artistId) {
  return (currentStore.transactions || []).filter((transaction) => String(transaction.artistId) === String(artistId));
}

function paidSales() {
  return (currentStore.transactions || []).filter((transaction) =>
    transaction.type === "download" && (transaction.paymentStatus === "paid" || !transaction.paymentStatus));
}

function pendingManualPayout(transaction) {
  return ["download", "support"].includes(transaction.type) && (transaction.paymentStatus === "paid" || !transaction.paymentStatus) &&
    (transaction.payoutStatus === "pending" || transaction.payoutStatus === "failed" || !transaction.payoutStatus) &&
    !transaction.stripeTransferDestination && transactionNet(transaction) > 0;
}

function transactionGross(transaction) {
  return Number(transaction.grossAmount ?? transaction.amount ?? 0);
}

function transactionProcessorFee(transaction) {
  if (transaction.payoutModel === "mba_80_20" && Number.isFinite(Number(transaction.paymentProcessingFee))) {
    return Number(transaction.paymentProcessingFee || 0);
  }
  return transactionGross(transaction) * (PAYMENT_PROCESSING_FEE_PERCENT / 100);
}

function transactionPlatformFee(transaction) {
  if (transaction.payoutModel === "mba_80_20" && Number.isFinite(Number(transaction.platformFee))) {
    return Number(transaction.platformFee || 0);
  }
  return transactionGross(transaction) * (PLATFORM_SERVICE_FEE_PERCENT / 100);
}

function transactionOperationsFee(transaction) {
  if (transaction.payoutModel === "mba_80_20" && Number.isFinite(Number(transaction.platformOperationsFee))) {
    return Number(transaction.platformOperationsFee || 0);
  }
  return transactionGross(transaction) * (PLATFORM_OPERATIONS_FEE_PERCENT / 100);
}

function transactionNet(transaction) {
  if (transaction.payoutModel === "mba_80_20" && Number.isFinite(Number(transaction.artistPayout))) {
    return Number(transaction.artistPayout || 0);
  }
  return Math.max(0, transactionGross(transaction) * (ARTIST_PAYOUT_PERCENT / 100));
}

function payoutSummaryForArtist(artist) {
  const artistTxns = artistTransactions(artist.id);
  const grossSales = artistTxns.length
    ? artistTxns.reduce((sum, transaction) => sum + transactionGross(transaction), 0)
    : artistRevenue(artist.id);
  const processorFees = artistTxns.length
    ? artistTxns.reduce((sum, transaction) => sum + transactionProcessorFee(transaction), 0)
    : grossSales * (PAYMENT_PROCESSING_FEE_PERCENT / 100);
  const platformFees = artistTxns.length
    ? artistTxns.reduce((sum, transaction) => sum + transactionPlatformFee(transaction), 0)
    : grossSales * (PLATFORM_SERVICE_FEE_PERCENT / 100);
  const operationsFees = artistTxns.length
    ? artistTxns.reduce((sum, transaction) => sum + transactionOperationsFee(transaction), 0)
    : grossSales * (PLATFORM_OPERATIONS_FEE_PERCENT / 100);
  const netEarnings = artistTxns.length
    ? artistTxns.reduce((sum, transaction) => sum + transactionNet(transaction), 0)
    : grossSales * (ARTIST_PAYOUT_PERCENT / 100);
  const payableTransactions = artistTxns.filter(pendingManualPayout);
  const availableBalance = payableTransactions.reduce((sum, transaction) => sum + transactionNet(transaction), 0);
  const payoutStatus = artist.stripeAccountStatus === "connected"
    ? (availableBalance > 0 ? "pending" : "ready")
    : stripeStatusLabel(artist.stripeAccountStatus);
  return {
    artist,
    grossSales,
    processorFees,
    platformFees,
    operationsFees,
    netEarnings,
    availableBalance,
    payoutStatus,
    payableTransactions,
  };
}

function downloadCsv(filename, header, rows) {
  const lines = rows.map((row) => row.map((value) => {
    const cell = typeof value === "string" && /^[\t\r\n]|^\s*[=+@-]/.test(value) ? `'${value}` : String(value ?? "");
    return `"${cell.replace(/"/g, '""')}"`;
  }).join(","));
  const blob = new Blob([[header.join(","), ...lines].join("\n")], { type: "text/csv" });
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = filename;
  link.click();
  URL.revokeObjectURL(link.href);
}

function payoutCsvRows(artists) {
  return artists.map((artist) => {
    const summary = payoutSummaryForArtist(artist);
    return [
      artist.name || artist.handle || "Artist",
      stripeStatusLabel(artist.stripeAccountStatus),
      artistDownloads(artist.id),
      summary.grossSales,
      summary.processorFees,
      summary.platformFees,
      summary.operationsFees,
      summary.netEarnings,
      summary.availableBalance,
      summary.payoutStatus,
    ];
  });
}

function exportPayoutCsv(artists, filename = "musicbusinessarena-payouts.csv") {
  const header = ["Artist", "Stripe", "Downloads", "Gross Sales", "Processing Fee", "MBA Commission", "Operations Fee", "Artist Net", "Available", "Payout Status"];
  downloadCsv(filename, header, payoutCsvRows(artists));
}

function stripeStatusLabel(status) {
  if (status === "connected") return "connected";
  if (status === "pending_verification") return "pending verification";
  return "not connected";
}

function videoEntries() {
  return (currentStore.artists || []).flatMap((artist) => {
    const videos = artist.videos || {};
    return [
      ["YouTube", videos.mainVideoTitle || "Featured video", videos.mainVideoUrl],
      ["YouTube Shorts", "Short video", videos.shortVideoUrl],
      ["TikTok / Reels", "Short-form video", videos.tiktokUrl],
    ]
      .filter(([, , url]) => url)
      .map(([platform, title, url]) => ({ artist, platform, title, url, status: "Saved link", createdAt: artist.updatedAt || artist.createdAt }));
  });
}

function scopedAnalyticsArtist() {
  const artistId = managerAnalyticsArtistSelect?.value || "";
  return artistId ? (currentStore.artists || []).find((artist) => String(artist.id) === String(artistId)) || null : null;
}

function scopedAnalyticsReleases() {
  const artist = scopedAnalyticsArtist();
  const releases = currentStore.releases || [];
  return artist ? releases.filter((release) => String(release.artistId) === String(artist.id)) : releases;
}

function scopedAnalyticsTransactions() {
  const artist = scopedAnalyticsArtist();
  const transactions = currentStore.transactions || [];
  return artist ? transactions.filter((transaction) => String(transaction.artistId) === String(artist.id)) : transactions;
}

function scopedAnalyticsArtists() {
  const artist = scopedAnalyticsArtist();
  return artist ? [artist] : (currentStore.artists || []);
}

function platformClickItems(releases) {
  const totals = {};
  releases.forEach((release) => {
    Object.entries(release.platformClicks || {}).forEach(([platform, count]) => {
      totals[platform] = Number(totals[platform] || 0) + Number(count || 0);
    });
  });
  return Object.entries(totals)
    .map(([platform, clicks]) => ({ platform, title: platformLabel(platform), clicks }))
    .filter((item) => item.clicks > 0)
    .sort((a, b) => b.clicks - a.clicks || a.title.localeCompare(b.title));
}

function eventMatchesRelease(event, release) {
  if (!event || !release) return false;
  if (event.releaseId && release.id) return String(event.releaseId) === String(release.id);

  const eventTitle = String(event.releaseTitle || "").trim().toLowerCase();
  const releaseTitle = String(release.title || "").trim().toLowerCase();
  if (!eventTitle || eventTitle !== releaseTitle) return false;

  const eventArtist = String(event.artistName || "").trim().toLowerCase();
  const releaseArtist = String(release.artistName || "").trim().toLowerCase();
  return !eventArtist || !releaseArtist || eventArtist === releaseArtist;
}

function isListeningPageVisit(event) {
  return event?.eventType === "page_view" && (
    event.pageType === "listen_page" ||
    event.activity === "Viewed listening links" ||
    String(event.pagePath || "").startsWith("/listen/")
  );
}

function isPlatformSelectionEvent(event) {
  return ["streaming_click", "platform_embed_open", "platform_external_click"].includes(event?.eventType);
}

function isExternalPlatformClickEvent(event) {
  return ["platform_external_click", "streaming_click"].includes(event?.eventType);
}

function visitorEventIdentity(event) {
  return String(event?.visitorId || event?.ipAddress || event?.sessionId || event?.id || "unknown");
}

function listeningJourneyKey(event) {
  const journeyIdentity = String(event?.sessionId || visitorEventIdentity(event));
  const releaseKey = event?.releaseId || String(event?.pagePath || "").split("?")[0] || event?.releaseTitle || "unknown-release";
  return `${journeyIdentity}::${releaseKey}`;
}

function uniqueVisitorEvents(events) {
  const seen = new Set();
  return events.filter((event) => {
    const key = event.id || [event.eventType, event.createdAt, visitorEventIdentity(event), event.releaseId, event.platformKey].join("::");
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function isToday(value) {
  const date = new Date(value || 0);
  return !Number.isNaN(date.getTime()) && date.toDateString() === new Date().toDateString();
}

function releaseActivityTotals(release, events) {
  return events.reduce(
    (totals, event) => {
      if (!eventMatchesRelease(event, release)) return totals;
      if (isListeningPageVisit(event)) {
        totals.listeningPageVisits += 1;
        if (isToday(event.createdAt)) totals.todayListeningPageVisits += 1;
      }
      if (isPlatformSelectionEvent(event)) {
        totals.platformSelections += 1;
        if (isToday(event.createdAt)) totals.todayPlatformSelections += 1;
      }
      if (isExternalPlatformClickEvent(event)) {
        totals.externalClicks += 1;
        if (isToday(event.createdAt)) totals.todayExternalClicks += 1;
      }
      if (event.eventType === "platform_embed_open") totals.embeddedPlayerOpens += 1;
      return totals;
    },
    { listeningPageVisits: 0, todayListeningPageVisits: 0, platformSelections: 0, todayPlatformSelections: 0, externalClicks: 0, todayExternalClicks: 0, embeddedPlayerOpens: 0 }
  );
}

function platformPerformanceActivity(events, platformKey) {
  const platformEvents = events.filter((event) => streamingEventPlatformKey(event) === platformKey);
  const todayExternalClicks = platformEvents.filter((event) => isToday(event.createdAt) && isExternalPlatformClickEvent(event));
  const todaySources = Object.entries(todayExternalClicks.reduce((totals, event) => {
    const source = event.source || "Direct";
    totals[source] = Number(totals[source] || 0) + 1;
    return totals;
  }, {})).sort((a, b) => b[1] - a[1]);
  return {
    embeddedPlayerOpens: platformEvents.filter((event) => event.eventType === "platform_embed_open").length,
    externalClicks: platformEvents.filter((event) => ["platform_external_click", "streaming_click"].includes(event.eventType)).length,
    todayExternalClicks: todayExternalClicks.length,
    todaySources,
  };
}

function platformLabel(key) {
  return String(key || "Platform")
    .replace(/[-_]+/g, " ")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/\b\w/g, (char) => char.toUpperCase());
}

function artistVisitTotals(artists) {
  return artists.reduce(
    (totals, artist) => ({
      profileViews: totals.profileViews + Number(artist.profileViews || artist.followers || 0),
      artistPageVisits: totals.artistPageVisits + Number(artist.artistPageVisits || 0),
      musicPageVisits: totals.musicPageVisits + Number(artist.musicPageVisits || 0),
      videoPageVisits: totals.videoPageVisits + Number(artist.videoPageVisits || 0),
      downloadPageVisits: totals.downloadPageVisits + Number(artist.downloadPageVisits || 0),
    }),
    { profileViews: 0, artistPageVisits: 0, musicPageVisits: 0, videoPageVisits: 0, downloadPageVisits: 0 }
  );
}

function analyticsFinancials(releases, transactions) {
  const hasTransactions = transactions.length > 0;
  const gross = hasTransactions
    ? transactions.reduce((sum, transaction) => sum + transactionGross(transaction), 0)
    : releases.reduce((sum, release) => sum + releaseRevenue(release), 0);
  const processingFees = hasTransactions
    ? transactions.reduce((sum, transaction) => sum + transactionProcessorFee(transaction), 0)
    : gross * (PAYMENT_PROCESSING_FEE_PERCENT / 100);
  const platformFees = hasTransactions
    ? transactions.reduce((sum, transaction) => sum + transactionPlatformFee(transaction), 0)
    : gross * (PLATFORM_SERVICE_FEE_PERCENT / 100);
  const operationsFees = hasTransactions
    ? transactions.reduce((sum, transaction) => sum + transactionOperationsFee(transaction), 0)
    : gross * (PLATFORM_OPERATIONS_FEE_PERCENT / 100);
  const net = hasTransactions
    ? transactions.reduce((sum, transaction) => sum + transactionNet(transaction), 0)
    : gross * (ARTIST_PAYOUT_PERCENT / 100);
  return { gross, processingFees, platformFees, operationsFees, net };
}

function showArtistAnalytics(artistId) {
  if (managerAnalyticsArtistSelect) managerAnalyticsArtistSelect.value = artistId || "";
  renderAnalytics();
  showManagerSection("managerAnalytics");
}

/* ===================================================
   STORE MANAGER NAVIGATION AND PAGE SETUP

   Controls switching between admin sidebar sections and
   filling global site settings forms.
=================================================== */
function setText(selector, value) {
  const node = document.querySelector(selector);
  if (node) node.textContent = value;
}

function emptyState(text) {
  return `<p class="empty-state">${escapeText(text)}</p>`;
}

function showManagerSection(sectionId) {
  managerSections.forEach((section) => section.classList.toggle("is-active", section.id === sectionId));
  managerNavLinks.forEach((link) => link.classList.toggle("is-active", link.dataset.managerSection === sectionId));
  const section = managerSections.find((item) => item.id === sectionId);
  if (managerWorkspaceTitle && section) managerWorkspaceTitle.textContent = section.dataset.sectionTitle || "Store Manager";
  if (sectionId === "managerSongs" && managerBeatCatalog) void loadManagerBeatCatalog();
}

function applyLogo() {
  document.title = `Store Manager | ${currentStore.site?.title || "MusicBusiness Arena"}`;
  document.querySelectorAll("[data-logo]").forEach((img) => {
    img.src = currentStore.site?.logo || "Mba Logos/MusicBusiness Logo.png";
  });
  const favicon = document.querySelector('link[rel~="icon"]');
  if (favicon) favicon.href = currentStore.site?.favicon || "Mba Logos/MBA Favicon.png";
}

function fillSiteForm() {
  const site = currentStore.site || {};
  siteForm.title.value = site.title || "";
  siteForm.tagline.value = site.tagline || "";
  siteForm.intro.value = site.intro || "";
  siteForm.primaryCta.value = site.primaryCta || "";
  siteForm.secondaryCta.value = site.secondaryCta || "";
  siteForm.footerTagline.value = site.footerTagline || "";
  siteForm.footerDescription.value = site.footerDescription || "";
  siteForm.copyrightText.value = site.copyrightText || "";
  siteForm.commissionRate.value = site.commissionRate ?? 10;
  if (siteForm.socialX) siteForm.socialX.value = site.socials?.x || "";
  if (siteForm.socialFacebook) siteForm.socialFacebook.value = site.socials?.facebook || "";
  if (siteForm.socialInstagram) siteForm.socialInstagram.value = site.socials?.instagram || "";
  if (siteForm.socialYoutube) siteForm.socialYoutube.value = site.socials?.youtube || "";
  if (siteForm.socialTiktok) siteForm.socialTiktok.value = site.socials?.tiktok || "";
  if (siteForm.socialTwitch) siteForm.socialTwitch.value = site.socials?.twitch || "";
  populateLegalEditors(site);
  if (siteForm.googleAnalytics) siteForm.googleAnalytics.value = site.googleAnalytics || "";
  if (siteForm.facebookPixel) siteForm.facebookPixel.value = site.facebookPixel || "";
  if (siteForm.stripeSettings) siteForm.stripeSettings.value = site.stripeSettings || "";
  if (siteForm.emailSettings) siteForm.emailSettings.value = site.emailSettings || "";
}

function populateFilters() {
  const artists = currentStore.artists || [];
  const genres = [...new Set((currentStore.releases || []).map((release) => release.genre).filter(Boolean))].sort();
  const countries = [...new Set(downloadRecords().map((item) => item.country).filter(Boolean))].sort();

  [songArtistFilter, downloadArtistFilter, managerAnalyticsArtistSelect, subscriberArtistSelect, subscriberMessageForm?.artistId].forEach((select) => {
    if (!select) return;
    const value = select.value;
    const defaultLabel =
      select === managerAnalyticsArtistSelect
        ? "All artists analytics"
        : select === subscriberMessageForm?.artistId
          ? "Choose artist"
          : "All artists";
    select.replaceChildren(new Option(defaultLabel, ""));
    artists.forEach((artist) => select.append(new Option(artist.name || artist.handle || "Untitled artist", artist.id)));
    select.value = [...select.options].some((option) => option.value === value) ? value : "";
  });

  if (songGenreFilter) {
    const value = songGenreFilter.value;
    songGenreFilter.replaceChildren(new Option("All genres", ""));
    genres.forEach((genre) => songGenreFilter.append(new Option(genre, genre)));
    songGenreFilter.value = genres.includes(value) ? value : "";
  }

  if (downloadCountryFilter) {
    const value = downloadCountryFilter.value;
    downloadCountryFilter.replaceChildren(new Option("All countries", ""));
    countries.forEach((country) => downloadCountryFilter.append(new Option(country, country)));
    downloadCountryFilter.value = countries.includes(value) ? value : "";
  }
}

function renderList(containerId, items, emptyText) {
  const container = document.querySelector(containerId);
  if (!container) return;
  container.innerHTML = items.length
    ? items.map((item) => `<article><strong>${escapeText(item.title)}</strong><span>${escapeText(item.meta)}</span></article>`).join("")
    : emptyState(emptyText);
}

/* ===================================================
   DASHBOARD OVERVIEW

   Renders the Store Manager homepage cards and recent activity
   lists for total artists, releases, videos, downloads, revenue,
   payouts, and newest records.
=================================================== */
function renderDashboard() {
  const artists = currentStore.artists || [];
  const releases = currentStore.releases || [];
  const videos = videoEntries();
  const downloads = releases.reduce((sum, release) => sum + Number(release.downloads || 0), 0);
  const sales = paidSales();
  const saleReleaseIds = new Set(sales.map((sale) => sale.releaseId));
  const revenue = sales.reduce((sum, sale) => sum + transactionGross(sale), 0) +
    releases.filter((release) => !saleReleaseIds.has(release.id)).reduce((sum, release) => sum + releaseRevenue(release), 0);
  const pendingReviews = releases.filter((release) => (release.status || "pending") === "pending").length;

  setText("#managerTotalArtists", String(artists.length));
  setText("#managerTotalSongs", String(releases.length));
  setText("#managerTotalVideos", String(videos.length));
  setText("#managerTotalDownloads", String(downloads));
  setText("#managerTotalRevenue", money(revenue));
  setText("#managerPaidSales", String(sales.length));
  setText("#managerPendingPayouts", String((currentStore.transactions || []).filter(pendingManualPayout).length));
  setText("#managerPendingReviews", String(pendingReviews));
  setText("#managerOpenTickets", String((currentStore.contactMessages || []).filter((ticket) => !ticket.reviewedAt).length));

  renderList("#managerRecentActivity", releases.slice(0, 5).map((release) => ({ title: release.title || "Untitled release", meta: `${release.status || "pending"} | ${formatDate(release.updatedAt || release.createdAt)}` })), "Recent activity will appear here.");
  renderList("#managerNewestArtists", artists.slice(-5).reverse().map((artist) => ({ title: artist.name || artist.handle || "Untitled artist", meta: formatDate(artist.createdAt) })), "Newest artists will appear here.");
  renderList("#managerNewestSongs", releases.slice(0, 5).map((release) => ({ title: release.title || "Untitled release", meta: release.artistName || "Artist" })), "Newest releases will appear here.");
  renderList("#managerNewestDownloads", downloadRecords().filter((record) => record.sale).slice(0, 5).map((record) => ({
    title: record.title, meta: `${record.artist || "Artist"} · ${money(record.total, record.currency)} · ${formatDate(record.date)}`,
  })), "Confirmed payments will appear here.");
  renderList("#managerNewestSupport", (currentStore.contactMessages || []).slice(0, 5).map((item) => ({
    title: item.subject, meta: `${item.inquiryLabel || "Contact"} · ${formatDate(item.createdAt)}`,
  })), "Newest support requests will appear here.");
}

/* ===================================================
   ARTIST MANAGEMENT

   Controls artist search, filters, profile rows, suspend,
   reactivate, delete, and artist statistics shown to the
   Store Manager.
=================================================== */
function filteredArtists() {
  const query = String(artistSearchInput?.value || "").toLowerCase();
  const status = artistStatusFilter?.value || "";
  const sort = artistSortSelect?.value || "joinDate";
  let artists = (currentStore.artists || []).filter((artist) => {
    const haystack = [artist.name, artist.handle, artist.status].join(" ").toLowerCase();
    return (!query || haystack.includes(query)) && (!status || (artist.status || "approved") === status);
  });
  artists = artists.slice().sort((a, b) => {
    if (sort === "revenue") return artistRevenue(b.id) - artistRevenue(a.id);
    if (sort === "downloads") return artistDownloads(b.id) - artistDownloads(a.id);
    return new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime();
  });
  return artists;
}

function renderArtists() {
  if (!managerArtistTable) return;
  const artists = filteredArtists();
  managerArtistTable.innerHTML = artists.length
    ? `
      <div class="manager-table-header artist-columns">
        <span>Artist Name</span><span>Join Date</span><span>Releases</span><span>Videos</span><span>Downloads</span><span>Revenue</span><span>Status</span><span>Actions</span>
      </div>
      ${artists.map((artist) => `
        <article class="manager-table-row artist-columns" data-id="${artist.id}">
          <strong>${escapeText(artist.name || artist.handle || "Untitled artist")}</strong>
          <span>${formatDate(artist.createdAt)}</span>
          <span>${artistReleases(artist.id).length}</span>
          <span>${videoEntries().filter((video) => video.artist.id === artist.id).length}</span>
          <span>${artistDownloads(artist.id)}</span>
          <span>${money(artistRevenue(artist.id))}</span>
          <mark>${escapeText(artist.status || "approved")}</mark>
          <div class="manager-row-actions">
            <a href="${escapeAttr(artistCatalogPath(artist))}" target="_blank" rel="noreferrer">View Artist</a>
            <a href="/artist-dashboard?artist=${encodeURIComponent(artist.id)}" target="_blank" rel="noreferrer">Open Dashboard</a>
            <button type="button" data-artist-analytics="${artist.id}">Analytics</button>
            <button type="button" data-edit-artist="${artist.id}">Edit Artist</button>
            <button type="button" data-artist-status="suspended">Suspend Artist</button>
            <button type="button" data-artist-status="approved">Reactivate Artist</button>
            <button type="button" data-delete-artist="${artist.id}">Delete Artist</button>
            <button type="button" data-message-artist="${artist.id}">Send Message</button>
          </div>
        </article>
      `).join("")}
    `
    : emptyState("No artists match the current filters.");
}

/* ===================================================
   RELEASE MANAGEMENT

   Controls release search, artist filters, status filters,
   edit actions, remove actions, download counts, and streaming
   click totals for each release.
=================================================== */
function filteredSongs() {
  const query = String(songSearchInput?.value || "").toLowerCase();
  const artistId = songArtistFilter?.value || "";
  const status = songStatusFilter?.value || "";
  const genre = songGenreFilter?.value || "";
  return (currentStore.releases || []).filter((release) => {
    const haystack = [release.title, release.artistName, release.genre].join(" ").toLowerCase();
    return (!query || haystack.includes(query))
      && (!artistId || release.artistId === artistId)
      && (!status || (release.status || "pending") === status)
      && (!genre || release.genre === genre);
  });
}

let managerBeatCatalog;

async function loadManagerBeatCatalog() {
  try {
    const response = await fetch("/api/beats/catalog", { cache: "no-store" });
    if (!response.ok) throw new Error("Beat licenses could not be loaded.");
    const { beats } = await response.json();
    managerBeatCatalog = new Map(beats.map((beat) => [beat.releaseId, beat]));
  } catch {
    managerBeatCatalog = undefined;
  }
  renderSongs();
}

function useLicensePricing(release) {
  return release.releaseType === "Beat / Instrumental" &&
    (release.status !== "approved" || !managerBeatCatalog || managerBeatCatalog.has(release.id));
}

function beatPriceSummary(release) {
  if (!useLicensePricing(release)) return money(release.price || 0, release.currency || "USD");
  const record = managerBeatCatalog?.get(release.id);
  if (record?.sold) return "Exclusive sold";
  const prices = record?.offers.filter((offer) => !offer.waiting).map((offer) => offer.cents);
  if (prices?.length) return `Base from ${money(Math.min(...prices) / 100)}`;
  return record ? "No active licenses" : "Check Beat Licenses";
}

function renderSongs() {
  if (!managerSongTable) return;
  const releases = filteredSongs();
  managerSongTable.innerHTML = releases.length
    ? `
      <div class="manager-table-header song-columns">
        <span>Artwork</span><span>Release Title</span><span>Artist</span><span>Type</span><span>Price</span><span>Downloads</span><span>Revenue</span><span>Status</span><span>Date</span><span>Actions</span>
      </div>
      ${releases.map((release) => `
        <article class="manager-table-row song-columns" data-id="${release.id}">
          <img src="${escapeAttr(release.cover || "Mba Logos/MusicBusiness Logo.png")}" alt="">
          <strong>${escapeText(release.title || "Untitled release")}</strong>
          <span>${escapeText(release.artistName || "Artist")}</span>
          <span>${escapeText(release.releaseType || "Single")}</span>
          <span>${escapeText(beatPriceSummary(release))}</span>
          <span>${Number(release.downloads || 0)}</span>
          <span>${money(releaseRevenue(release))}</span>
          <mark>${escapeText(release.status || "pending")}</mark>
          <span>${formatDate(release.createdAt || release.releaseDate)}</span>
          <div class="manager-row-actions">
            ${release.status === "approved" ? `<a href="${escapeAttr(releaseCatalogPath(release))}" target="_blank" rel="noreferrer">View</a>` : ""}
            <button type="button" data-release-analytics="${release.id}">Analytics</button>
            <button type="button" data-edit-song="${release.id}">Edit</button>
            ${release.releaseType === "Beat / Instrumental" ? '<button type="button" data-generate-stems>Generate Stems from WAV</button>' : ""}
            <button type="button" data-song-status="approved" ${release.status === "approved" ? "disabled" : ""}>Approve</button>
            <button type="button" data-song-status="unpublished" ${release.status === "unpublished" ? "disabled" : ""}>Unpublish</button>
            <button type="button" data-song-status="denied">Reject</button>
            <button type="button" data-song-status="hidden">Hide</button>
            <button type="button" data-delete-song="${release.id}">Delete</button>
            <button type="button" data-feature-song="${release.id}">Feature</button>
          </div>
        </article>
      `).join("")}
    `
    : emptyState("No releases match the current filters.");
}

/* ===================================================
   VIDEO MANAGEMENT

   Shows uploaded artist videos and video links for Store
   Manager review.
=================================================== */
function renderVideos() {
  if (!managerVideoTable) return;
  const videos = videoEntries();
  managerVideoTable.innerHTML = videos.length
    ? `
      <div class="manager-table-header video-columns"><span>Thumbnail</span><span>Artist</span><span>Video Title</span><span>Platform</span><span>Date Added</span><span>Status</span><span>Actions</span></div>
      ${videos.map((video) => `
        <article class="manager-table-row video-columns">
          <span class="manager-thumb">Video</span>
          <strong>${escapeText(video.artist.name || "Artist")}</strong>
          <span>${escapeText(video.title)}</span>
          <span>${escapeText(video.platform)}</span>
          <span>${formatDate(video.createdAt)}</span>
          <mark>${escapeText(video.status)}</mark>
          <div class="manager-row-actions">
            ${/^https?:\/\//i.test(video.url) ? `<a href="${escapeAttr(video.url)}" target="_blank" rel="noopener noreferrer">Open Video</a>` : ""}
            <a href="/${encodeURIComponent(artistSlug(video.artist))}/videos" target="_blank" rel="noopener noreferrer">View Artist Videos</a>
          </div>
        </article>
      `).join("")}
    `
    : emptyState("Artist video links will appear here.");
}

/* ===================================================
   DOWNLOAD ANALYTICS

   Shows download records, download filters, recent downloads,
   and artist/release download totals.
=================================================== */
function downloadRecords() {
  const releases = new Map((currentStore.releases || []).map((release) => [release.id, release]));
  const artists = new Map((currentStore.artists || []).map((artist) => [artist.id, artist]));
  const downloads = paidSales();
  const support = (currentStore.transactions || []).filter((item) => item.type === "support" && item.paymentStatus === "paid");
  const sales = [...downloads, ...support];
  const releaseIds = new Set(downloads.map((sale) => sale.releaseId));
  const records = sales.map((sale) => {
    const release = releases.get(sale.releaseId);
    return { sale, release, artistId: sale.artistId, artist: artists.get(sale.artistId)?.name || release?.artistName,
      title: sale.type === "support" ? "Artist support payment" : release?.title || sale.releaseTitle || "Archived release",
      country: sale.country || sale.buyerCountry || "", date: sale.createdAt,
      total: sale.totalAmountDue ?? transactionGross(sale), currency: sale.currency || "usd",
      status: sale.downloaded ? "Paid · downloaded" : sale.license ? "Paid · licensed" : "Paid" };
  });
  for (const release of releases.values()) {
    if (!releaseIds.has(release.id) && Number(release.downloads) > 0) {
      records.push({ release, artistId: release.artistId, artist: release.artistName, title: release.title,
        country: "", date: "", total: releaseRevenue(release), currency: release.currency || "usd", status: "Legacy download total" });
    }
  }
  return records.sort((a, b) => new Date(b.date || 0) - new Date(a.date || 0));
}

function filteredDownloads() {
  const query = String(downloadSearchInput?.value || "").trim().toLowerCase();
  const artistId = downloadArtistFilter?.value || "";
  const country = downloadCountryFilter?.value || "";
  return downloadRecords().filter((record) => (!artistId || record.artistId === artistId) &&
    (!country || record.country === country) &&
    (!query || [record.title, record.artist, record.country].join(" ").toLowerCase().includes(query)));
}

function renderDownloads() {
  if (!managerDownloadTable) return;
  const rows = filteredDownloads();
  managerDownloadTable.innerHTML = rows.length
    ? `
      <div class="manager-table-header download-columns"><span>Release</span><span>Artist</span><span>License</span><span>Buyer Country</span><span>Total</span><span>Date</span><span>Status</span><span>Actions</span></div>
      ${rows.map((record, index) => `
        <article class="manager-table-row download-columns">
          <strong>${escapeText(record.title || "Untitled release")}</strong>
          <span>${escapeText(record.artist || "Artist")}</span>
          <span>${escapeText(record.sale?.license || "—")}</span>
          <span>${escapeText(record.country || "Not recorded")}</span>
          <span>${money(record.total, record.currency)}</span>
          <span>${formatDate(record.date)}</span>
          <mark>${escapeText(record.status)}</mark>
          <div class="manager-row-actions">
            <button type="button" data-download-view="${index}">View</button>
            <button type="button" data-download-export="${index}">Export</button>
          </div>
        </article>
      `).join("")}
    `
    : emptyState("No purchase records match these filters.");
}

function exportDownloads(records) {
  return downloadCsv("musicbusinessarena-downloads.csv",
    ["Release", "Artist", "License", "Buyer Country", "Date", "Currency", "Product Subtotal", "Stripe Processing Fee", "MBA Commission", "Operations Fee", "Artist Net", "Tax", "Total", "Downloads", "Status"],
    records.map(({ title, artist, sale, release, country, date, currency, total, status }) =>
      [title, artist, sale?.license, country, date, currency, sale?.productSubtotal,
        sale && transactionProcessorFee(sale), sale && transactionPlatformFee(sale), sale && transactionOperationsFee(sale),
        sale && transactionNet(sale), sale?.taxAmount, total, sale ? (sale.downloaded ? 1 : "") : release?.downloads, status]));
}

/* ===================================================
   PAYOUTS AND REVENUE MONITORING

   Shows Stripe Connect status, artist payout readiness,
   gross sales, platform fees, processing fees, and artist
   net earnings.

   This section does not expose artist bank information.
=================================================== */
function renderPayouts() {
  if (!managerPayoutTable) return;
  const artists = currentStore.artists || [];
  const transactions = currentStore.transactions || [];
  const connectedCount = artists.filter((artist) => artist.stripeAccountStatus === "connected").length;
  const pendingPayoutTotal = transactions
    .filter(pendingManualPayout)
    .reduce((sum, transaction) => sum + transactionNet(transaction), 0);
  const completedPayoutTotal = transactions
    .filter((transaction) => transaction.payoutStatus === "paid")
    .reduce((sum, transaction) => sum + transactionNet(transaction), 0);
  const failedPayoutCount = transactions.filter((transaction) => transaction.payoutStatus === "failed").length;

  setText("#payoutStripeConnected", String(connectedCount));
  setText("#payoutStripeNotConnected", String(Math.max(0, artists.length - connectedCount)));
  setText("#payoutPendingTotal", money(pendingPayoutTotal));
  setText("#payoutCompletedTotal", money(completedPayoutTotal));
  setText("#payoutFailedCount", String(failedPayoutCount));

  managerPayoutTable.innerHTML = artists.length
    ? `
      <div class="manager-table-header payout-columns"><span>Artist</span><span>Stripe</span><span>Downloads</span><span>Gross Sales</span><span>Processing Fee</span><span>MBA Commission</span><span>Operations Fee</span><span>Artist Net</span><span>Available</span><span>Payout Status</span><span>Actions</span></div>
      ${artists.map((artist) => {
        const summary = payoutSummaryForArtist(artist);
        return `
          <article class="manager-table-row payout-columns" data-id="${artist.id}">
            <strong>${escapeText(artist.name || artist.handle || "Artist")}</strong>
            <span>${escapeText(stripeStatusLabel(artist.stripeAccountStatus))}</span>
            <span>${artistDownloads(artist.id)}</span>
            <span>${money(summary.grossSales)}</span>
            <span>${money(summary.processorFees)}</span>
            <span>${money(summary.platformFees)}</span>
            <span>${money(summary.operationsFees)}</span>
            <span>${money(summary.netEarnings)}</span>
            <span>${money(summary.availableBalance)}</span>
            <mark>${escapeText(summary.payoutStatus)}</mark>
            <div class="manager-row-actions">
              <button type="button" data-payout-view="${artist.id}">View</button>
              <button type="button" data-payout-export="${artist.id}">Export</button>
              <button type="button" data-payout-paid="${artist.id}" ${summary.payableTransactions.length ? "" : "disabled"}>Mark Paid</button>
            </div>
          </article>
        `;
      }).join("")}
    `
    : emptyState("Payout records will appear when artists earn revenue.");
}

/* ===================================================
   SUBSCRIBER MANAGEMENT

   Shows private artist subscriber emails to the Store Manager
   and prepares audience update emails sent by MusicBusiness Arena.
=================================================== */
function activeSubscribers() {
  return (currentStore.artistSubscribers || []).filter((subscriber) => (subscriber.status || "active") !== "unsubscribed");
}

function subscriberArtistName(subscriber) {
  const artist = (currentStore.artists || []).find((item) => String(item.id) === String(subscriber.artistId));
  return artist?.name || subscriber.artistName || "Artist";
}

function subscribersForArtist(artistId) {
  return activeSubscribers().filter((subscriber) => String(subscriber.artistId || "") === String(artistId || ""));
}

function subscriberTemplates(type) {
  const templates = currentStore.site?.subscriberTemplates?.[type];
  return Array.isArray(templates) ? templates : [];
}

function customSubscriberTemplate(type, id) {
  return subscriberTemplates(type).find((template) => String(template.id || "") === String(id || ""));
}

function populateSubscriberTemplateSelects() {
  if (subscriberMessageForm?.subjectTemplate) {
    const selected = subscriberMessageForm.subjectTemplate.value || "new-release";
    subscriberMessageForm.subjectTemplate.replaceChildren(
      ...Object.keys(SUBSCRIBER_SUBJECT_TEMPLATES).map((key) => new Option(SUBSCRIBER_BUILT_IN_TEMPLATE_LABELS[key] || key, key)),
      ...subscriberTemplates("subjects").map((template) => new Option(template.name || "Saved subject", `saved:${template.id}`)),
      new Option("Custom subject", "custom")
    );
    subscriberMessageForm.subjectTemplate.value = [...subscriberMessageForm.subjectTemplate.options].some((option) => option.value === selected)
      ? selected
      : "new-release";
  }

  if (subscriberMessageForm?.messageTemplate) {
    const selected = subscriberMessageForm.messageTemplate.value || "release";
    subscriberMessageForm.messageTemplate.replaceChildren(
      ...Object.keys(SUBSCRIBER_MESSAGE_TEMPLATES).map((key) => new Option(SUBSCRIBER_BUILT_IN_TEMPLATE_LABELS[key] || key, key)),
      ...subscriberTemplates("messages").map((template) => new Option(template.name || "Saved message", `saved:${template.id}`)),
      new Option("Custom message", "custom")
    );
    subscriberMessageForm.messageTemplate.value = [...subscriberMessageForm.messageTemplate.options].some((option) => option.value === selected)
      ? selected
      : "release";
  }
}

function selectedSubscriberArtist() {
  const artistId = subscriberMessageForm?.artistId?.value || "";
  return (currentStore.artists || []).find((artist) => String(artist.id || "") === String(artistId));
}

function selectedSubscriberRelease() {
  const releaseId = subscriberMessageForm?.releaseId?.value || "";
  if (!releaseId) return null;
  return (currentStore.releases || []).find((release) => String(release.id || "") === String(releaseId));
}

function subscriberTemplateContext() {
  const artist = selectedSubscriberArtist();
  const release = selectedSubscriberRelease();
  return {
    artist: artist?.name || artist?.handle || "this artist",
    release: release?.title || "the new release",
  };
}

function fillSubscriberTemplate(template) {
  const context = subscriberTemplateContext();
  return String(template || "")
    .replace(/\{artist\}/g, context.artist)
    .replace(/\{release\}/g, context.release);
}

function applySubscriberSubjectTemplate() {
  if (!subscriberMessageForm?.subjectTemplate || !subscriberMessageForm?.subject) return;
  const value = subscriberMessageForm.subjectTemplate.value;
  const template = value.startsWith("saved:")
    ? customSubscriberTemplate("subjects", value.replace("saved:", ""))?.subject
    : SUBSCRIBER_SUBJECT_TEMPLATES[value];
  if (template) subscriberMessageForm.subject.value = fillSubscriberTemplate(template);
}

function applySubscriberMessageTemplate() {
  if (!subscriberMessageForm?.messageTemplate || !subscriberMessageForm?.message) return;
  const value = subscriberMessageForm.messageTemplate.value;
  const template = value.startsWith("saved:")
    ? customSubscriberTemplate("messages", value.replace("saved:", ""))?.message
    : SUBSCRIBER_MESSAGE_TEMPLATES[value];
  if (template) subscriberMessageForm.message.value = fillSubscriberTemplate(template);
}

function updateSubscriberTemplates() {
  applySubscriberSubjectTemplate();
  applySubscriberMessageTemplate();
}

function updateSubscriberReleasePreview() {
  if (!subscriberReleasePreview) return;
  const release = selectedSubscriberRelease();
  if (!release) {
    subscriberReleasePreview.innerHTML = "";
    return;
  }

  subscriberReleasePreview.innerHTML = `
    <img src="${escapeAttr(release.cover || "Mba Logos/MusicBusiness Logo.png")}" alt="">
    <div>
      <span>Selected Release</span>
      <strong>${escapeText(release.title || "Untitled release")}</strong>
      <p>${escapeText(release.releaseType || "Audio")} cover will be included in the email.</p>
    </div>
  `;
}

function renderSubscriberTemplateList() {
  if (!subscriberTemplateList) return;
  const subjects = subscriberTemplates("subjects").map((template) => ({ ...template, type: "subjects", kind: "Subject" }));
  const messages = subscriberTemplates("messages").map((template) => ({ ...template, type: "messages", kind: "Message" }));
  const rows = [...subjects, ...messages];
  subscriberTemplateList.innerHTML = rows.length
    ? `
      <div class="manager-table-header subscriber-template-columns"><span>Type</span><span>Name</span><span>Content</span><span>Actions</span></div>
      ${rows.map((template) => `
        <article class="manager-table-row subscriber-template-columns" data-id="${escapeAttr(template.id)}">
          <strong>${escapeText(template.kind)}</strong>
          <span>${escapeText(template.name || "Saved template")}</span>
          <span>${escapeText(template.subject || template.message || "")}</span>
          <div class="manager-row-actions">
            <button type="button" data-delete-subscriber-template="${escapeAttr(template.id)}" data-template-type="${escapeAttr(template.type)}">Delete</button>
          </div>
        </article>
      `).join("")}
    `
    : emptyState("Saved subject and message templates will appear here.");
}

async function saveSubscriberTemplate(type) {
  const isSubject = type === "subjects";
  const nameField = isSubject ? subscriberMessageForm?.subjectTemplateName : subscriberMessageForm?.messageTemplateName;
  const contentField = isSubject ? subscriberMessageForm?.subject : subscriberMessageForm?.message;
  const contentKey = isSubject ? "subject" : "message";
  const name = String(nameField?.value || "").trim();
  const content = String(contentField?.value || "").trim();
  if (!name || !content) {
    message(subscriberMessageStatus, "Add a template name and content before saving.", "error");
    return;
  }

  const site = currentStore.site || {};
  const subscriberTemplateStore = site.subscriberTemplates || {};
  const existingTemplates = Array.isArray(subscriberTemplateStore[type]) ? subscriberTemplateStore[type] : [];
  const existingIndex = existingTemplates.findIndex((template) => String(template.name || "").toLowerCase() === name.toLowerCase());
  const template = {
    id: existingTemplates[existingIndex]?.id || window.MBA.uid(`subscriber-${isSubject ? "subject" : "message"}`),
    name,
    [contentKey]: content,
    updatedAt: new Date().toISOString(),
  };
  if (!template.createdAt) template.createdAt = existingTemplates[existingIndex]?.createdAt || template.updatedAt;
  const nextTemplates = existingIndex >= 0
    ? existingTemplates.map((item, index) => (index === existingIndex ? template : item))
    : [...existingTemplates, template];

  currentStore.site = {
    ...site,
    subscriberTemplates: {
      subjects: subscriberTemplateStore.subjects || [],
      messages: subscriberTemplateStore.messages || [],
      [type]: nextTemplates,
    },
  };
  await saveAdminStore({ site: { subscriberTemplates: currentStore.site.subscriberTemplates } });
  currentStore = await loadAdminStore();
  populateSubscriberTemplateSelects();
  if (isSubject && subscriberMessageForm?.subjectTemplate) subscriberMessageForm.subjectTemplate.value = `saved:${template.id}`;
  if (!isSubject && subscriberMessageForm?.messageTemplate) subscriberMessageForm.messageTemplate.value = `saved:${template.id}`;
  renderSubscriberTemplateList();
  if (nameField) nameField.value = "";
  message(subscriberMessageStatus, `${isSubject ? "Subject" : "Message"} template saved.`);
}

async function deleteSubscriberTemplate(type, id) {
  const site = currentStore.site || {};
  const subscriberTemplateStore = site.subscriberTemplates || {};
  currentStore.site = {
    ...site,
    subscriberTemplates: {
      subjects: subscriberTemplateStore.subjects || [],
      messages: subscriberTemplateStore.messages || [],
      [type]: (subscriberTemplateStore[type] || []).filter((template) => String(template.id || "") !== String(id || "")),
    },
  };
  await saveAdminStore({ site: { subscriberTemplates: currentStore.site.subscriberTemplates } });
  currentStore = await loadAdminStore();
  populateSubscriberTemplateSelects();
  renderSubscriberTemplateList();
  message(subscriberMessageStatus, "Template deleted.");
}

function filteredSubscribers() {
  const artistId = subscriberArtistSelect?.value || "";
  const status = subscriberStatusFilter?.value || "";
  const query = String(subscriberSearchInput?.value || "").toLowerCase();
  return (currentStore.artistSubscribers || [])
    .filter((subscriber) => (!artistId || String(subscriber.artistId || "") === artistId))
    .filter((subscriber) => (!status || (subscriber.status || "active") === status))
    .filter((subscriber) => {
      if (!query) return true;
      return [subscriber.email, subscriberArtistName(subscriber), subscriber.status, subscriber.sourceUrl]
        .join(" ")
        .toLowerCase()
        .includes(query);
    })
    .slice()
    .sort((a, b) => new Date(b.createdAt || b.updatedAt || 0) - new Date(a.createdAt || a.updatedAt || 0));
}

function updateSubscriberReleaseOptions() {
  if (!subscriberMessageForm?.releaseId) return;
  const artistId = subscriberMessageForm.artistId.value || "";
  const releases = (currentStore.releases || []).filter((release) => String(release.artistId || "") === artistId);
  const value = subscriberMessageForm.releaseId.value;
  subscriberMessageForm.releaseId.replaceChildren(new Option("No release link", ""));
  releases.forEach((release) => {
    subscriberMessageForm.releaseId.append(new Option(release.title || "Untitled release", release.id));
  });
  subscriberMessageForm.releaseId.value = releases.some((release) => release.id === value) ? value : "";
  updateSubscriberReleasePreview();
}

function updateSubscriberRecipientPreview() {
  if (!subscriberMessageForm?.recipientPreview) return;
  const artistId = subscriberMessageForm.artistId.value || "";
  const count = artistId ? subscribersForArtist(artistId).length : 0;
  subscriberMessageForm.recipientPreview.value = artistId
    ? `${count} active subscriber${count === 1 ? "" : "s"}`
    : "Choose an artist to see recipient count";
}

function renderSubscribers() {
  const subscribers = currentStore.artistSubscribers || [];
  const active = activeSubscribers();
  const selectedArtistId = subscriberArtistSelect?.value || "";
  const selectedArtistCount = selectedArtistId ? subscribersForArtist(selectedArtistId).length : active.length;
  const artistIdsWithSubscribers = new Set(active.map((subscriber) => String(subscriber.artistId || "")).filter(Boolean));
  const latestSubscriber = active
    .slice()
    .sort((a, b) => new Date(b.createdAt || b.updatedAt || 0) - new Date(a.createdAt || a.updatedAt || 0))[0];
  const rows = filteredSubscribers();

  setText("#subscriberTotalCount", String(active.length));
  setText("#subscriberArtistCount", String(selectedArtistCount));
  setText("#subscriberArtistTotal", String(artistIdsWithSubscribers.size));
  setText("#subscriberLastDate", latestSubscriber ? formatDate(latestSubscriber.createdAt || latestSubscriber.updatedAt) : "None");
  populateSubscriberTemplateSelects();
  updateSubscriberReleaseOptions();
  updateSubscriberRecipientPreview();
  renderSubscriberTemplateList();

  if (!managerSubscriberTable) return;
  managerSubscriberTable.innerHTML = rows.length
    ? `
      <div class="manager-table-header subscriber-columns"><span>Email</span><span>Artist</span><span>Status</span><span>Subscribed</span><span>Source</span><span>Actions</span></div>
      ${rows.map((subscriber) => `
        <article class="manager-table-row subscriber-columns" data-id="${escapeAttr(subscriber.id)}">
          <strong>${escapeText(subscriber.email || "")}</strong>
          <span>${escapeText(subscriberArtistName(subscriber))}</span>
          <mark>${escapeText(subscriber.status || "active")}</mark>
          <span>${formatDate(subscriber.createdAt || subscriber.updatedAt)}</span>
          <span>${escapeText(subscriber.sourceUrl || subscriber.lastSourceUrl || "Listen page")}</span>
          <div class="manager-row-actions">
            <button type="button" data-message-subscriber-artist="${escapeAttr(subscriber.artistId || "")}">Message Artist Audience</button>
            <button type="button" data-copy-subscriber="${escapeAttr(subscriber.email || "")}">Copy Email</button>
          </div>
        </article>
      `).join("")}
    `
    : emptyState("Subscribers will appear here after visitors subscribe on artist listen pages.");
}

const VISITOR_SOURCE_GROUPS = {
  "YouTube and YouTube Ads": ["YouTube", "YouTube Ads", "YouTube Music", "YouTube Music Ads"],
  "Google and Google Ads": ["Google", "Google Search", "Google Ads"],
};

function legacyVisitorSource(event) {
  const recorded = String(event.source || "Direct");
  const page = new URL("https://musicbusinessarena.com");
  page.search = String(event.pagePath || "").split("?")[1]?.split("#")[0] || "";
  const tag = (page.searchParams.get("utm_source") || "").toLowerCase();
  const paid = /^(cpc|ppc|paid(?:[-_ ]?(?:search|video|social))?|ads|display|cpv)$/i.test(page.searchParams.get("utm_medium") || "");
  let host = "";
  try {
    host = new URL(event.referrer).hostname.toLowerCase();
  } catch {}
  const youtube = /^(youtube(?:_ads|_music)?|youtu\.be)$/.test(tag);
  const generic = /^(Direct|Internal|Unknown|Other referral|Referral|Source unavailable)$/i.test(recorded);
  if (youtube && paid) return "YouTube Ads";
  if (["gclid", "gbraid", "wbraid", "dclid"].some((key) => page.searchParams.get(key))) return "Google Ads";
  if (paid && /^(google|google_ads|adwords)$/.test(tag)) return "Google Ads";
  if (!generic) return recorded;
  if (youtube || (!tag && /(^|\.)(youtube\.com|youtu\.be)$/.test(host))) return "YouTube";
  if (/^(google|google_ads|adwords)$/.test(tag) || (!tag && /(^|\.)google\.(com|[a-z]{2}|(?:co|com)\.[a-z]{2})$/.test(host))) return "Google";
  return recorded;
}

function attributedVisitorEvents() {
  const lastExternalSourceByVisitor = new Map();
  return (currentStore.visitorEvents || [])
    .slice()
    .sort((a, b) => new Date(a.createdAt || 0) - new Date(b.createdAt || 0))
    .map((event) => {
      const source = legacyVisitorSource(event);
      const internalSource = source === "Internal" || source === "musicbusinessarena.com" || source.endsWith(".musicbusinessarena.com");
      const attributedSource = internalSource
        ? lastExternalSourceByVisitor.get(event.visitorId) || "Direct"
        : source;
      if (event.visitorId && attributedSource !== "Direct") lastExternalSourceByVisitor.set(event.visitorId, attributedSource);
      return { ...event, source: attributedSource };
    });
}

function scopedVisitorEvents() {
  const selectedArtist = scopedAnalyticsArtist();
  const events = attributedVisitorEvents();
  return selectedArtist
    ? events.filter((event) => String(event.artistId || "") === String(selectedArtist.id))
    : events;
}

function visitorCsvRows(events) {
  return events
    .slice()
    .sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0))
    .map((event) => [
      event.id,
      formatDateTime(event.createdAt),
      event.createdAt,
      event.visitorId,
      event.sessionId,
      event.ipAddress,
      event.source || "Direct",
      event.referrer,
      event.city,
      event.region,
      event.country,
      event.artistName || "Platform",
      event.releaseTitle,
      event.platformName,
      event.activity || "Page view",
      event.eventType,
      event.playbackMeasurement,
      event.playbackSessionId,
      event.listeningSeconds,
      event.playbackPositionSeconds,
      event.mediaDurationSeconds,
      event.pageType,
      event.pagePath,
      event.pageTitle,
      event.device,
      event.browser,
      event.operatingSystem,
      event.language,
      event.timezone,
    ]);
}

function exportVisitorCsv(events, scope, options = {}) {
  const header = [
    "Visit ID",
    "Date & Time (Device Timezone)",
    "Timestamp (UTC)",
    "Visitor ID",
    "Session ID",
    "IP Address",
    "Traffic Source",
    "Referrer",
    "City",
    "Region",
    "Country",
    "Artist",
    "Song / Release",
    "Streaming Platform",
    "Activity",
    "Event Type",
    "Playback Measurement",
    "Playback Session ID",
    "Listening Seconds",
    "Playback Position Seconds",
    "Media Duration Seconds",
    "Page Type",
    "Page Path",
    "Page Title",
    "Device",
    "Browser",
    "Operating System",
    "Language",
    "Visitor Timezone",
  ];
  const date = new Date().toISOString().slice(0, 10);
  const filename = options.filename || `musicbusinessarena-visitors-${scope}-${date}.csv`;
  downloadCsv(filename, header, visitorCsvRows(events));
  message(visitorExportMessage, options.message || `Downloaded ${events.length} ${scope === "all" ? "recorded" : "filtered"} visit${events.length === 1 ? "" : "s"}.`);
}

function visitorLocationLabel(event) {
  const parts = [event.city, event.region, event.country].filter(Boolean);
  return [...new Set(parts)].join(", ") || "Unknown";
}

function filteredVisitorEvents(events, options = {}) {
  const range = visitorRangeSelect?.value || "all";
  const exactDate = visitorDateInput?.value || "";
  const source = visitorSourceSelect?.value || "";
  const query = String(visitorSearchInput?.value || "").trim().toLowerCase();
  const cutoff = range === "all" ? 0 : Date.now() - Number(range || 30) * 24 * 60 * 60 * 1000;
  return events.filter((event) => {
    if (exactDate) {
      if (visitorActivityDateKey(event.createdAt) !== exactDate) return false;
    } else if (cutoff && new Date(event.createdAt || 0).getTime() < cutoff) return false;
    if (!options.ignoreSource && source) {
      const recordedSource = event.source || "Direct";
      if (Object.hasOwn(VISITOR_SOURCE_GROUPS, source) ? !VISITOR_SOURCE_GROUPS[source].includes(recordedSource) : recordedSource !== source) return false;
    }
    if (!query) return true;
    return [event.ipAddress, event.visitorId, event.sessionId, event.source, event.country, event.region, event.city, event.artistName, event.releaseTitle, event.platformName, event.activity, event.pagePath]
      .some((value) => String(value || "").toLowerCase().includes(query));
  });
}

const VISITOR_SOURCE_CATEGORIES = [
  "Direct",
  "Facebook",
  "Instagram",
  "X",
  "Threads",
  "YouTube",
  "TikTok",
  "LinkedIn",
  "Snapchat",
  "Telegram",
  "Reddit",
  "Pinterest",
  "Twitch",
  "Discord",
  "Spotify",
  "Google",
  "Bing",
  "Apple Music",
  "Audiomack",
  "Deezer",
  "Amazon",
  "Pandora",
  "iHeartRadio",
  "SoundCloud",
  "WhatsApp",
];

function populateVisitorSourceFilter(events) {
  if (!visitorSourceSelect) return;
  const selected = visitorSourceSelect.value;
  const recordedSources = [...new Set(events.map((event) => event.source).filter(Boolean))];
  const sources = [
    ...Object.keys(VISITOR_SOURCE_GROUPS),
    ...VISITOR_SOURCE_CATEGORIES,
    ...recordedSources.filter((source) => !VISITOR_SOURCE_CATEGORIES.includes(source)).sort(),
  ];
  visitorSourceSelect.replaceChildren(new Option("All sources", ""));
  sources.forEach((source) => visitorSourceSelect.append(new Option(source, source)));
  visitorSourceSelect.value = sources.includes(selected) ? selected : "";
}

function visitorSourceItems(events, options = {}) {
  const counts = {};
  if (options.includeEmpty) {
    VISITOR_SOURCE_CATEGORIES.forEach((source) => {
      counts[source] = { visits: 0, visitors: new Set() };
    });
  }
  events.forEach((event) => {
    const source = event.source || "Direct";
    if (!counts[source]) counts[source] = { visits: 0, visitors: new Set() };
    counts[source].visits += 1;
    counts[source].visitors.add(event.visitorId || event.ipAddress || event.id);
  });
  return Object.entries(counts)
    .map(([title, count]) => ({ title, visits: count.visits, uniqueVisitors: count.visitors.size }))
    .sort((a, b) => {
      if (!options.includeEmpty) return b.visits - a.visits || a.title.localeCompare(b.title);
      const aIndex = VISITOR_SOURCE_CATEGORIES.indexOf(a.title);
      const bIndex = VISITOR_SOURCE_CATEGORIES.indexOf(b.title);
      if (aIndex >= 0 || bIndex >= 0) return (aIndex < 0 ? 999 : aIndex) - (bIndex < 0 ? 999 : bIndex);
      return b.visits - a.visits || a.title.localeCompare(b.title);
    });
}

function visitorRowsMarkup(events) {
  const rows = events.slice().sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));
  return rows.length
    ? `
      <div class="manager-table-header visitor-columns"><span>Date & Time</span><span>IP / Visitor</span><span>Original Source</span><span>Country</span><span>Artist / Song</span><span>Platform</span><span>Activity</span><span>Device</span><span>Page</span></div>
      ${rows.map((event) => `
        <article class="manager-table-row visitor-columns">
          <strong>${escapeText(formatDateTime(event.createdAt))}</strong>
          <span title="${escapeAttr(event.visitorId || "")}">${escapeText(event.ipAddress || "Unknown")}<small>${escapeText(String(event.visitorId || "Unknown").slice(0, 13))}</small></span>
          <mark>${escapeText(event.source || "Direct")}</mark>
          <span title="${escapeAttr(visitorLocationLabel(event))}">${escapeText(event.country || "Unknown")}</span>
          <span>${escapeText(event.artistName || "Platform")}<small>${escapeText(event.releaseTitle || "No song selected")}</small></span>
          <strong>${escapeText(event.platformKey ? streamingEventPlatformName(event) : "—")}</strong>
          <span>${escapeText(visitorActivityLabel(event))}</span>
          <span>${escapeText(`${event.device || "Unknown"} · ${event.browser || "Unknown"}`)}</span>
          <span title="${escapeAttr(event.pagePath || "")}">${escapeText(event.pagePath || "/")}</span>
        </article>
      `).join("")}
    `
    : emptyState("Visitor activity will appear here after new public website visits are recorded.");
}

function visitorActivityLabel(event) {
  const activity = streamingActivityActionLabel(event);
  const listeningSeconds = Number(event.listeningSeconds || 0);
  return listeningSeconds > 0 && event.eventType?.startsWith("platform_playback_")
    ? `${activity} · ${formatListeningTime(listeningSeconds)}`
    : activity;
}

function visitorActivityDateKey(value) {
  const date = new Date(value || 0);
  if (Number.isNaN(date.getTime())) return "unknown";
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function visitorActivityDateLabel(key) {
  if (key === "unknown") return "Unknown date";
  const [year, month, day] = key.split("-").map(Number);
  const date = new Date(year, month - 1, day);
  const today = visitorActivityDateKey(new Date());
  const yesterdayDate = new Date();
  yesterdayDate.setDate(yesterdayDate.getDate() - 1);
  const yesterday = visitorActivityDateKey(yesterdayDate);
  if (key === today) return `Today · ${date.toLocaleDateString(undefined, { month: "long", day: "numeric", year: "numeric" })}`;
  if (key === yesterday) return `Yesterday · ${date.toLocaleDateString(undefined, { month: "long", day: "numeric", year: "numeric" })}`;
  return date.toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric", year: "numeric" });
}

function visitorDateGroupsMarkup(events, options = {}) {
  const groups = events.reduce((items, event) => {
    const key = visitorActivityDateKey(event.createdAt);
    if (!items.has(key)) items.set(key, []);
    items.get(key).push(event);
    return items;
  }, new Map());
  return [...groups.entries()]
    .sort(([a], [b]) => b.localeCompare(a))
    .map(([key, dayEvents], index) => {
      const platformActions = streamingActivityEvents(dayEvents).length;
      const uniqueVisitors = new Set(
        dayEvents.map((event) => event.visitorId || event.ipAddress).filter(Boolean)
      ).size;
      return `
      <details class="visitor-date-group" ${index === 0 ? "open" : ""}>
        <summary>
          <strong>${escapeText(visitorActivityDateLabel(key))}</strong>
          <span class="visitor-date-count">${dayEvents.length} total website activit${dayEvents.length === 1 ? "y" : "ies"} · ${platformActions} platform action${platformActions === 1 ? "" : "s"} · ${uniqueVisitors} visitor${uniqueVisitors === 1 ? "" : "s"}</span>
          <button class="secondary-button visitor-date-download" type="button" data-download-activity-date="${escapeAttr(key)}" data-download-activity-kind="${escapeAttr(options.kind || "visitors")}">Download All ${dayEvents.length}</button>
        </summary>
        <div class="manager-table visitor-date-table">${visitorRowsMarkup(dayEvents)}</div>
        <div class="visitor-date-footer">
          <button class="secondary-button visitor-date-download" type="button" data-download-activity-date="${escapeAttr(key)}" data-download-activity-kind="${escapeAttr(options.kind || "visitors")}">Download All ${dayEvents.length} Activities for This Day</button>
        </div>
      </details>
    `;
    }).join("");
}

function renderVisitorSourceCards(items, totalEvents) {
  const container = document.querySelector("#analyticsTrafficSourceBreakdown");
  if (!container) return;
  const selected = visitorSourceSelect?.value || "";
  const allVisitors = new Set(totalEvents.map((event) => event.visitorId || event.ipAddress).filter(Boolean)).size;
  const cards = [
    { title: "All Sources", visits: totalEvents.length, uniqueVisitors: allVisitors, value: "" },
    ...items.map((item) => ({ ...item, value: item.title })),
  ];
  container.innerHTML = cards.length
    ? cards.map((item) => `
        <button class="visitor-source-card${selected === item.value ? " is-active" : ""}" type="button" data-visitor-source="${escapeAttr(item.value)}" aria-controls="analyticsVisitorActivity" aria-pressed="${selected === item.value}">
          <strong>${escapeText(item.title)} Visitors</strong>
          <span>${item.visits} visit${item.visits === 1 ? "" : "s"}</span>
          <small>${item.uniqueVisitors} unique visitor${item.uniqueVisitors === 1 ? "" : "s"}</small>
        </button>
      `).join("")
    : emptyState("Traffic sources will appear after new public website visits are recorded.");
}

function renderVisitorActivity(events) {
  if (!analyticsVisitorTable) return;
  const selectedSource = visitorSourceSelect?.value || "";
  const recordedEvents = uniqueVisitorEvents(events);
  const platformClicks = recordedEvents.filter(isExternalPlatformClickEvent);
  const clickedJourneys = new Set(platformClicks.map(listeningJourneyKey));
  const listeningViews = recordedEvents.filter(isListeningPageVisit);
  const viewOnly = listeningViews.filter((event) => !clickedJourneys.has(listeningJourneyKey(event)));
  const otherActivity = recordedEvents.filter((event) => !isExternalPlatformClickEvent(event) && !isListeningPageVisit(event));
  setText("#analyticsVisitorActivityTitle", selectedSource ? `${selectedSource.split(" and ")[0]} Visitor Activity` : "Visitor Activity");

  const subsection = (title, description, rows, kind) => `
    <section class="visitor-activity-subsection">
      <div class="visitor-activity-subsection-heading"><h4>${escapeText(title)}</h4><p>${escapeText(description)}</p></div>
      ${rows.length
        ? `<div class="visitor-date-groups">${visitorDateGroupsMarkup(rows, { kind })}</div>`
        : emptyState(`No ${title.toLowerCase()} match the current filters.`)}
    </section>
  `;

  analyticsVisitorTable.innerHTML = [
    subsection("External platform clicks", `${platformClicks.length} verified website link click${platformClicks.length === 1 ? "" : "s"}; these are not claimed as streams.`, platformClicks, "platform-clicks"),
    subsection("Listening-page views with no platform click", `${viewOnly.length} view${viewOnly.length === 1 ? "" : "s"} where no external platform click was recorded for that visitor session and song.`, viewOnly, "view-only"),
    subsection("Other website activity", `${otherActivity.length} additional recorded event${otherActivity.length === 1 ? "" : "s"}, including embedded-player and playback activity.`, otherActivity, "visitors"),
  ].join("");
}

const STREAMING_ACTIVITY_EVENT_TYPES = new Set([
  "streaming_click",
  "platform_embed_open",
  "platform_playback_start",
  "platform_playback_pause",
  "platform_playback_resume",
  "platform_playback_progress",
  "platform_playback_complete",
  "platform_external_click",
  "platform_measurement_unavailable",
]);

function streamingEventPlatformKey(event) {
  if (event.platformKey) return event.platformKey;
  if (event.eventType !== "streaming_click") return "";
  const activity = String(event.activity || "").replace(/^Opened\s+/i, "").trim().toLowerCase();
  return STREAMING_LINKS.find(([title]) => title.toLowerCase() === activity)?.[1] || "";
}

function streamingEventPlatformName(event) {
  const key = streamingEventPlatformKey(event);
  return event.platformName || (key ? platformLabel(key) : "Unknown platform");
}

function streamingActivityActionLabel(event) {
  const platform = streamingEventPlatformName(event);
  if (event.eventType === "platform_embed_open") return `Clicked ${platform} Play button - embedded player opened`;
  if (event.eventType === "platform_external_click") return `Clicked ${platform} external link - opened website/app`;
  if (event.eventType === "streaming_click") return `Clicked ${platform} link (earlier record)`;
  return event.activity || event.eventType || "Activity";
}

function streamingListeningLabel(event) {
  if (event.eventType === "platform_external_click") return "Website/app link clicked";
  if (event.eventType === "streaming_click") return "Platform link clicked";
  if (event.playbackMeasurement === "unavailable") return "Playback tracking unavailable";
  return `${formatListeningTime(event.listeningSeconds)} listened`;
}

function formatListeningTime(value) {
  const seconds = Math.max(0, Math.round(Number(value || 0)));
  const minutes = Math.floor(seconds / 60);
  const remainder = seconds % 60;
  return minutes ? `${minutes}m ${remainder}s` : `${remainder}s`;
}

function streamingActivityEvents(events) {
  return events.filter((event) => STREAMING_ACTIVITY_EVENT_TYPES.has(event.eventType));
}

function streamingActivitySummaries(events) {
  const platformDefinitions = STREAMING_LINKS.map(([title, key]) => [key, title]);
  const recordedDefinitions = events
    .map((event) => [streamingEventPlatformKey(event), streamingEventPlatformName(event)])
    .filter(([key]) => key);
  const definitions = new Map([...platformDefinitions, ...recordedDefinitions]);

  return [...definitions.entries()].map(([key, title]) => {
    const platformEvents = events.filter((event) => streamingEventPlatformKey(event) === key);
    const listeningBySession = new Map();
    platformEvents.forEach((event) => {
      if (!event.playbackSessionId) return;
      listeningBySession.set(
        event.playbackSessionId,
        Math.max(listeningBySession.get(event.playbackSessionId) || 0, Number(event.listeningSeconds || 0))
      );
    });
    const measurementUnavailable = platformEvents.some((event) => event.playbackMeasurement === "unavailable");
    const measurementSupported = platformEvents.some((event) => event.playbackMeasurement === "supported") || ["spotify", "youtubeMusic", "soundcloud"].includes(key);
    return {
      key,
      title,
      embedOpens: platformEvents.filter((event) => event.eventType === "platform_embed_open").length,
      playbackStarts: platformEvents.filter((event) => event.eventType === "platform_playback_start").length,
      completions: platformEvents.filter((event) => event.eventType === "platform_playback_complete").length,
      externalClicks: platformEvents.filter((event) => ["platform_external_click", "streaming_click"].includes(event.eventType)).length,
      legacyInteractions: platformEvents.filter((event) => event.eventType === "streaming_click").length,
      listeningSeconds: [...listeningBySession.values()].reduce((sum, seconds) => sum + seconds, 0),
      measurementSupported: measurementSupported && !measurementUnavailable,
      sources: Object.entries(platformEvents.filter(isExternalPlatformClickEvent).reduce((totals, event) => {
        const source = event.source || "Direct";
        totals[source] = Number(totals[source] || 0) + 1;
        return totals;
      }, {})).sort((a, b) => b[1] - a[1]),
    };
  });
}

function listeningConversionBreakdown(views, clicks, labelForEvent) {
  const rows = new Map();
  const ensure = (label) => {
    const key = label || "Unknown";
    if (!rows.has(key)) rows.set(key, { label: key, views: 0, clicks: 0, clickers: new Set() });
    return rows.get(key);
  };
  views.forEach((event) => {
    ensure(labelForEvent(event)).views += 1;
  });
  clicks.forEach((event) => {
    const row = ensure(labelForEvent(event));
    row.clicks += 1;
    row.clickers.add(visitorEventIdentity(event));
  });
  return [...rows.values()]
    .map((row) => ({ ...row, uniqueClickers: row.clickers.size }))
    .sort((a, b) => b.clicks - a.clicks || b.views - a.views || a.label.localeCompare(b.label));
}

function breakdownRowsMarkup(rows, options = {}) {
  if (!rows.length) return `<p><small>No recorded data for this selection.</small></p>`;
  return rows.map((row) => `
    <p>
      <strong>${escapeText(row.label)}</strong>
      <small>${options.platformOnly
        ? `${row.clicks} external click${row.clicks === 1 ? "" : "s"} · ${row.uniqueClickers} visitor${row.uniqueClickers === 1 ? "" : "s"}`
        : `${row.views} view${row.views === 1 ? "" : "s"} · ${row.clicks} external click${row.clicks === 1 ? "" : "s"} · ${row.uniqueClickers} clicker${row.uniqueClickers === 1 ? "" : "s"}`}</small>
    </p>
  `).join("");
}

function renderListeningConversionSummary(events) {
  if (!analyticsListeningConversionSummary) return;
  const recordedEvents = uniqueVisitorEvents(events);
  const views = recordedEvents.filter(isListeningPageVisit);
  const clicks = recordedEvents.filter(isExternalPlatformClickEvent);
  const clickedJourneys = new Set(clicks.map(listeningJourneyKey));
  const viewOnly = views.filter((event) => !clickedJourneys.has(listeningJourneyKey(event)));
  const totalVisitors = new Set(views.map(visitorEventIdentity)).size;
  const uniqueClickers = new Set(clicks.map(visitorEventIdentity)).size;

  analyticsListeningConversionSummary.innerHTML = [
    ["Total visitors", totalVisitors, "Unique visitors who opened a listening-links page"],
    ["Listening-page views", views.length, "Recorded listening-links page opens"],
    ["External platform clicks", clicks.length, "Website/app link clicks; not confirmed streams"],
    ["Unique visitors who clicked", uniqueClickers, "Unique visitors or sessions with an external click"],
    ["View-only visits", viewOnly.length, "Listening-page views with no external platform click"],
  ].map(([label, value, note]) => `<article><span>${escapeText(label)}</span><strong>${value}</strong><small>${escapeText(note)}</small></article>`).join("");

  const platformRows = listeningConversionBreakdown([], clicks, (event) => streamingEventPlatformName(event));
  const countryRows = listeningConversionBreakdown(views, clicks, (event) => event.country || "Unknown");
  const sourceRows = listeningConversionBreakdown(views, clicks, (event) => event.source || "Direct");
  if (analyticsPlatformClickBreakdown) analyticsPlatformClickBreakdown.innerHTML = breakdownRowsMarkup(platformRows, { platformOnly: true });
  if (analyticsCountryClickBreakdown) analyticsCountryClickBreakdown.innerHTML = breakdownRowsMarkup(countryRows);
  if (analyticsSourceClickBreakdown) analyticsSourceClickBreakdown.innerHTML = breakdownRowsMarkup(sourceRows);
}

function renderStreamingPlatformActivity(events) {
  if (!analyticsStreamingActivitySummary || !analyticsStreamingActivityTable) return;
  const activityEvents = streamingActivityEvents(events);
  const summaries = streamingActivitySummaries(activityEvents);
  const exactDate = visitorDateInput?.value || "";
  const rangeLabel = exactDate
    ? visitorActivityDateLabel(exactDate)
    : visitorRangeSelect?.selectedOptions?.[0]?.textContent || "All recorded visits";
  setText(
    "#streamingActivityScopeNote",
    `Showing recorded platform actions for ${rangeLabel}. Play clicks open embedded players; external-link clicks open the platform website or app. Playback time is measured only when the platform provides a supported player API.`
  );
  analyticsStreamingActivitySummary.innerHTML = summaries.map((item) => `
    <article class="streaming-activity-card">
      <strong>${escapeText(item.title)}</strong>
      <span>${item.embedOpens} Play click${item.embedOpens === 1 ? "" : "s"} (embedded player opened)</span>
      <span>${item.playbackStarts} measured playback start${item.playbackStarts === 1 ? "" : "s"}</span>
      <span>${formatListeningTime(item.listeningSeconds)} measured listening</span>
      <span>${item.completions} completion${item.completions === 1 ? "" : "s"}</span>
      <span>${item.externalClicks} external-link click${item.externalClicks === 1 ? "" : "s"}</span>
      ${item.legacyInteractions ? `<span>${item.legacyInteractions} external-link click${item.legacyInteractions === 1 ? "" : "s"} identified from earlier records</span>` : ""}
      ${item.sources.length ? `<span>Sources: ${item.sources.map(([source, count]) => `${escapeText(source)} ${count}`).join(" · ")}</span>` : ""}
      <small>${item.measurementSupported ? "Playback measurement supported" : "Playback measurement unavailable"}</small>
    </article>
  `).join("");

  const streamingRowsMarkup = (rows) => `
      <div class="manager-table-header streaming-activity-columns"><span>Date & Time</span><span>Visitor / Session</span><span>Original Source</span><span>Location</span><span>Artist / Song</span><span>Platform</span><span>Activity</span><span>Result / Listening</span></div>
      ${rows.slice().sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0)).map((event) => `
        <article class="manager-table-row streaming-activity-columns">
          <strong>${escapeText(formatDateTime(event.createdAt))}</strong>
          <span title="${escapeAttr(event.visitorId || "")}">${escapeText(String(event.visitorId || "Unknown").slice(0, 13))}<small>${escapeText(String(event.sessionId || "No session").slice(0, 13))}</small></span>
          <mark>${escapeText(event.source || "Direct")}</mark>
          <span>${escapeText(visitorLocationLabel(event))}</span>
          <span>${escapeText(event.artistName || "Platform")}<small>${escapeText(event.releaseTitle || "No song selected")}</small></span>
          <strong>${escapeText(streamingEventPlatformName(event))}</strong>
          <span>${escapeText(streamingActivityActionLabel(event))}</span>
          <span>${escapeText(streamingListeningLabel(event))}</span>
        </article>
      `).join("")}
  `;
  const groups = activityEvents.reduce((items, event) => {
    const key = visitorActivityDateKey(event.createdAt);
    if (!items.has(key)) items.set(key, []);
    items.get(key).push(event);
    return items;
  }, new Map());
  analyticsStreamingActivityTable.innerHTML = activityEvents.length
    ? `<div class="visitor-date-groups">${[...groups.entries()]
        .sort(([a], [b]) => b.localeCompare(a))
        .map(([key, dayEvents], index) => `
          <details class="visitor-date-group" ${index === 0 ? "open" : ""}>
            <summary>
              <strong>${escapeText(visitorActivityDateLabel(key))}</strong>
              <span class="visitor-date-count">${dayEvents.length} recorded platform action${dayEvents.length === 1 ? "" : "s"}</span>
              <button class="secondary-button visitor-date-download" type="button" data-download-activity-date="${escapeAttr(key)}" data-download-activity-kind="streaming">Download ${dayEvents.length} Action${dayEvents.length === 1 ? "" : "s"}</button>
            </summary>
            <div class="manager-table visitor-date-table">${streamingRowsMarkup(dayEvents)}</div>
            <div class="visitor-date-footer">
              <button class="secondary-button visitor-date-download" type="button" data-download-activity-date="${escapeAttr(key)}" data-download-activity-kind="streaming">Download ${dayEvents.length} Platform Action${dayEvents.length === 1 ? "" : "s"} for This Day</button>
            </div>
          </details>
        `).join("")}</div>`
    : emptyState("Streaming activity will appear after visitors use platform players or external links on a song's Listen page.");
}

/* ===================================================
   PLATFORM ANALYTICS

   Shows Store Manager summaries for visits, downloads,
   streaming platform clicks, and overall website activity.
=================================================== */
function renderAnalytics() {
  const selectedArtist = scopedAnalyticsArtist();
  const artists = scopedAnalyticsArtists();
  const releases = scopedAnalyticsReleases();
  const transactions = scopedAnalyticsTransactions();
  const financials = analyticsFinancials(releases, transactions);
  const visitTotals = artistVisitTotals(artists);
  const topArtist = artists.slice().sort((a, b) => artistRevenue(b.id) - artistRevenue(a.id))[0];
  const topRelease = releases.slice().sort((a, b) => releaseRevenue(b) - releaseRevenue(a) || Number(b.downloads || 0) - Number(a.downloads || 0))[0];
  const platformItems = platformClickItems(releases);
  const topCountry = releases.find((release) => release.country)?.country || "None";
  const downloads = releases.reduce((sum, release) => sum + Number(release.downloads || 0), 0);
  const scopedEvents = scopedVisitorEvents();
  const recordedExternalClicks = uniqueVisitorEvents(scopedEvents).filter(isExternalPlatformClickEvent);
  const platformActivityItems = streamingActivitySummaries(streamingActivityEvents(scopedEvents))
    .filter((item) => item.externalClicks > 0 || item.embedOpens > 0)
    .sort((a, b) => b.externalClicks - a.externalClicks || b.embedOpens - a.embedOpens || a.title.localeCompare(b.title));
  const releaseActivity = new Map(releases.map((release) => [release.id, releaseActivityTotals(release, scopedEvents)]));
  populateVisitorSourceFilter(scopedEvents);
  const sourceScopeEvents = filteredVisitorEvents(scopedEvents, { ignoreSource: true })
    .filter((event) => !STREAMING_ACTIVITY_EVENT_TYPES.has(event.eventType));
  const filteredEvents = filteredVisitorEvents(scopedEvents);
  const visitorEvents = filteredEvents;
  const visitEvents = visitorEvents.filter((event) => !STREAMING_ACTIVITY_EVENT_TYPES.has(event.eventType));
  const platformActivityEvents = streamingActivityEvents(filteredEvents);
  const sourceItems = visitorSourceItems(sourceScopeEvents);
  const sourceCategoryItems = visitorSourceItems(sourceScopeEvents, { includeEmpty: true });
  const today = new Date().toDateString();
  const todayVisits = scopedEvents.filter((event) =>
    !STREAMING_ACTIVITY_EVENT_TYPES.has(event.eventType) && new Date(event.createdAt || 0).toDateString() === today
  ).length;

  setText("#analyticsTotalArtists", String(selectedArtist ? 1 : (currentStore.artists || []).length));
  setText("#analyticsTotalSongs", String(releases.length));
  setText("#analyticsTotalDownloads", String(downloads));
  setText("#analyticsTotalRevenue", money(financials.gross));
  setText("#analyticsTopArtist", topArtist?.name || topArtist?.handle || "None");
  setText("#analyticsTopSong", topRelease?.title || "None");
  setText("#analyticsTopCountry", topCountry);
  setText("#analyticsTopPlatform", platformActivityItems[0]?.title || platformItems[0]?.title || "None");
  setText("#analyticsProfileViews", String(visitTotals.profileViews));
  setText("#analyticsArtistVisits", String(visitTotals.artistPageVisits));
  setText("#analyticsMusicVisits", String(visitTotals.musicPageVisits || releases.reduce((sum, release) => sum + Number(release.plays || 0), 0)));
  setText("#analyticsVideoVisits", String(visitTotals.videoPageVisits));
  setText("#analyticsDownloadVisits", String(visitTotals.downloadPageVisits));
  setText("#analyticsStreamingClicks", String(recordedExternalClicks.length));
  setText("#analyticsNetEarnings", money(financials.net));
  setText("#analyticsPlatformFees", money(financials.platformFees + financials.processingFees + financials.operationsFees));
  setText("#analyticsTrafficSources", sourceItems[0]?.title || selectedArtist?.trafficSources || "None");
  setText("#analyticsRecordedVisits", String(visitEvents.length));
  setText("#analyticsUniqueVisitors", String(new Set(visitEvents.map((event) => event.visitorId || event.ipAddress).filter(Boolean)).size));
  setText("#analyticsTodayVisits", String(todayVisits));

  renderList(
    "#analyticsTopReleaseList",
    releases
      .slice()
      .sort((a, b) => Number(b.downloads || 0) - Number(a.downloads || 0) || Number(b.streamingClicks || 0) - Number(a.streamingClicks || 0))
      .slice(0, 8)
      .map((release) => {
        const activity = releaseActivity.get(release.id) || {};
        return {
          title: release.title || "Untitled release",
          meta: `${release.artistName || "Artist"} | ${Number(release.downloads || 0)} downloads | ${activity.listeningPageVisits || 0} listening-page visits (${activity.todayListeningPageVisits || 0} today) | ${activity.todayExternalClicks || 0} external clicks today | ${activity.externalClicks || 0} recorded external clicks | ${money(releaseRevenue(release))}`,
        };
      }),
    "Release analytics will appear after artists upload audio."
  );
  renderList(
    "#analyticsRevenueBreakdown",
    [
      { title: "Gross sales", meta: money(financials.gross) },
      { title: "Artist net", meta: money(financials.net) },
      { title: "Processing fees", meta: money(financials.processingFees) },
      { title: "Service fees", meta: money(financials.platformFees) },
      { title: "Operations fees", meta: money(financials.operationsFees) },
    ],
    "Revenue data will appear after sales."
  );
  renderList(
    "#analyticsPlatformBreakdown",
    platformActivityItems.slice(0, 8).map((item) => {
      const activity = platformPerformanceActivity(scopedEvents, item.key);
      const sourceSummary = activity.todaySources.length
        ? ` | today's sources: ${activity.todaySources.map(([source, count]) => `${source} ${count}`).join(", ")}`
        : "";
      return {
        title: item.title,
        meta: `${item.externalClicks} recorded external-link clicks | ${activity.todayExternalClicks} today | ${item.embedOpens} embedded-player opens${sourceSummary}`,
      };
    }),
    "Streaming click analytics will appear after fans click platform links."
  );
  renderList(
    "#analyticsVisitBreakdown",
    [
      { title: "Profile views", meta: String(visitTotals.profileViews) },
      { title: "Artist home visits", meta: String(visitTotals.artistPageVisits) },
      { title: "Music / beats visits", meta: String(visitTotals.musicPageVisits) },
      { title: "Video visits", meta: String(visitTotals.videoPageVisits) },
      { title: "Download page visits", meta: String(visitTotals.downloadPageVisits) },
    ],
    "Visit analytics will appear after public page traffic."
  );
  renderList(
    "#analyticsRecentDownloads",
    releases
      .filter((release) => Number(release.downloads || 0) > 0)
      .slice()
      .sort((a, b) => new Date(b.updatedAt || b.createdAt || 0) - new Date(a.updatedAt || a.createdAt || 0))
      .slice(0, 8)
      .map((release) => ({
        title: release.title || "Untitled release",
        meta: `${release.artistName || "Artist"} | ${release.downloads} downloads | ${release.country || "United States"}`,
      })),
    "Download analytics will appear after purchases."
  );
  renderList(
    "#analyticsArtistSummary",
    artists
      .slice()
      .sort((a, b) => artistRevenue(b.id) - artistRevenue(a.id))
      .slice(0, 8)
      .map((artist) => ({
        title: artist.name || artist.handle || "Untitled artist",
        meta: `${artistReleases(artist.id).length} releases | ${artistDownloads(artist.id)} downloads | ${money(artistRevenue(artist.id))}`,
      })),
    "Artist analytics will appear after artists join."
  );
  renderVisitorSourceCards(sourceCategoryItems, sourceScopeEvents);
  renderListeningConversionSummary(filteredEvents);
  renderVisitorActivity(visitorEvents);
  renderStreamingPlatformActivity(platformActivityEvents);
}

/* ===================================================
   SUPPORT, REPORTS, AND EXPORTS

   Lists incoming contact requests and copyright reports.
=================================================== */
function renderContactRequests(table, tickets, emptyMessage) {
  if (!table) return;
  table.innerHTML = tickets.length ? `
    <div class="manager-report-grid">
      ${tickets.map((ticket) => `
        <article>
          <strong>${escapeText(ticket.subject || "Contact request")}</strong>
          <span>${escapeText(ticket.inquiryLabel || "Contact")} · ${formatDate(ticket.createdAt)}</span>
          <span>${ticket.reviewedAt ? "Reviewed" : "Needs review"} · ${ticket.status === "email_failed" ? "Email delivery failed" : ticket.status === "sent" ? "Email delivered" : "Email delivery unconfirmed"}</span>
          <details>
            <summary>View message</summary>
            <p>${escapeText(ticket.name)} · ${escapeText(ticket.email)}</p>
            <p>${escapeText(ticket.message).replace(/\r?\n/g, "<br>")}</p>
          </details>
          ${ticket.reviewedAt ? "" : `<div class="manager-row-actions"><button type="button" data-review-contact="${escapeAttr(ticket.id)}">Mark Reviewed</button></div>`}
        </article>
      `).join("")}
    </div>
  ` : emptyState(emptyMessage);
}

function renderSupportAndReports() {
  const tickets = currentStore.contactMessages || [];
  renderContactRequests(managerSupportTable, tickets.filter((ticket) => ticket.inquiryType !== "copyright"), "No support requests have been received.");
  renderContactRequests(managerReportTable, tickets.filter((ticket) => ticket.inquiryType === "copyright"), "No copyright or DMCA reports have been received.");
  renderList("#adminLoginHistory", [{ title: "Current session", meta: "Store Manager authenticated" }], "Admin login history will appear here.");
  renderList("#failedLoginAttempts", [], "Failed login attempts will appear here.");
  renderList("#artistLoginActivity", [], "Artist login activity will appear after artist accounts are added.");
  renderList("#ipLogs", [], "IP logs will appear here.");
  renderList(
    "#auditLogs",
    (currentStore.auditLogs || [])
      .slice()
      .sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0))
      .slice(0, 20)
      .map((entry) => ({
        title: entry.action || "Store Manager action",
        meta: `${formatDate(entry.createdAt)} | ${entry.storeManagerEmail || "Store Manager"} | ${entry.reason || "No reason recorded"}`,
      })),
    "Audit logs will appear after admin actions are recorded."
  );
}

/* ===================================================
   FULL STORE MANAGER RENDER

   Refreshes every Store Manager section after data is loaded
   or saved.
=================================================== */
function renderAll() {
  applyLogo();
  fillSiteForm();
  populateFilters();
  renderDashboard();
  renderArtists();
  renderSongs();
  renderVideos();
  renderDownloads();
  renderPayouts();
  renderAnalytics();
  renderSubscribers();
  renderSupportAndReports();
}

/* ===================================================
   STORE MANAGER ACTIONS AND FORM HANDLERS

   Handles admin save buttons, table actions, moderation
   actions, settings changes, and delete confirmations.
=================================================== */
async function saveAndRender(changes, saveOptions = {}) {
  currentStore = await saveAdminStore(changes, saveOptions);
  renderAll();
}

async function performManagerSave(button, status, success, changes, options) {
  button.disabled = true;
  message(status, "Saving changes…", "pending");
  try {
    await saveAndRender(changes, options);
    message(status, success);
  } catch (error) {
    message(status, error.message, "error");
  } finally {
    button.disabled = false;
  }
}

siteForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const saveLabel = event.submitter?.dataset.saveLabel || "Platform Settings";
  message(siteMessage, `Saving ${saveLabel}...`, "pending");
  const logo = await fileToDataUrl(siteForm.logo.files[0]);
  const favicon = await fileToDataUrl(siteForm.favicon.files[0]);
  currentStore.site = {
    ...(currentStore.site || {}),
    title: siteForm.title.value.trim(),
    tagline: siteForm.tagline.value.trim(),
    intro: siteForm.intro.value.trim(),
    primaryCta: siteForm.primaryCta.value.trim(),
    secondaryCta: siteForm.secondaryCta.value.trim(),
    footerTagline: siteForm.footerTagline.value.trim(),
    footerDescription: siteForm.footerDescription.value.trim(),
    copyrightText: siteForm.copyrightText.value.trim(),
    socials: {
      ...(currentStore.site?.socials || {}),
      x: normalizeLink(siteForm.socialX?.value || ""),
      facebook: normalizeLink(siteForm.socialFacebook?.value || ""),
      instagram: normalizeLink(siteForm.socialInstagram?.value || ""),
      youtube: normalizeLink(siteForm.socialYoutube?.value || ""),
      tiktok: normalizeLink(siteForm.socialTiktok?.value || ""),
      twitch: normalizeLink(siteForm.socialTwitch?.value || ""),
    },
    legalPages: {
      ...(currentStore.site?.legalPages || {}),
      privacy: siteForm.legalPrivacy?.value.trim() || "",
      terms: siteForm.legalTerms?.value.trim() || "",
      copyright: siteForm.legalCopyright?.value.trim() || "",
      dmca: siteForm.legalDmca?.value.trim() || "",
      contact: siteForm.legalContact?.value.trim() || "",
      artistAgreement: siteForm.legalArtistAgreement?.value.trim() || "",
      payoutPolicy: siteForm.legalPayoutPolicy?.value.trim() || "",
      noRefundPolicy: siteForm.legalNoRefundPolicy?.value.trim() || "",
      about: siteForm.legalAbout?.value.trim() || "",
    },
    commissionRate: Number(siteForm.commissionRate.value || 10),
    googleAnalytics: siteForm.googleAnalytics?.value.trim() || "",
    facebookPixel: siteForm.facebookPixel?.value.trim() || "",
    stripeSettings: siteForm.stripeSettings?.value.trim() || "",
    emailSettings: siteForm.emailSettings?.value.trim() || "",
  };
  if (logo) currentStore.site.logo = logo;
  if (favicon) currentStore.site.favicon = favicon;
  try {
    currentStore = await saveAdminStore({ site: currentStore.site });
  } catch (error) {
    message(siteMessage, error.message, "error");
    return;
  }
  applyLogo();
  fillSiteForm();
  siteForm.logo.value = "";
  siteForm.favicon.value = "";
  message(siteMessage, `${saveLabel} saved.`);
});

const stemDialog = document.querySelector("#managerStemDialog");
let stemDialogRequest = 0;

async function showStemTools(release) {
  const generation = ++stemDialogRequest;
  const status = stemDialog.querySelector("[role=status]");
  const actions = stemDialog.querySelector("[data-stem-actions]");
  const endpoint = (action, query = {}) =>
    "/api/beats/manager/" + action + "?" + new URLSearchParams({ release: release.id, ...query });
  const request = async (action, options, query) => {
    const response = await fetch(endpoint(action, query), options);
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(payload.error || "The stems request failed.");
    return payload;
  };
  const button = (label, run) => {
    const control = document.createElement("button");
    control.className = "secondary-button";
    control.type = "button";
    control.textContent = label;
    control.onclick = async () => {
      control.disabled = true;
      try { await run(); }
      catch (error) { message(status, error.message, "error"); }
      finally { control.disabled = false; }
    };
    actions.append(control);
  };
  const link = (label, action) => {
    const control = document.createElement("a");
    control.className = "secondary-button";
    control.textContent = label;
    control.href = endpoint(action);
    actions.append(control);
  };

  stemDialog.querySelector("h3").textContent = "Stems for " + release.title;
  if (!stemDialog.open) stemDialog.showModal();
  const refresh = async () => {
    const state = await request("stems");
    if (!stemDialog.open || generation !== stemDialogRequest) return;
    actions.replaceChildren();
    if (state.stems) {
      message(status, "Stems ZIP attached. It appears in the producer’s beat files and is included in eligible new purchases.");
      link("Download stems ZIP", "zip");
      return;
    }
    if (!state.wav || state.sold) {
      message(status, state.sold ? "This beat has already sold exclusively." : "This beat has no saved original WAV.", "error");
      return;
    }
    if (state.job === "running") {
      message(status, "Separating drums, bass, vocals, and other instruments…", "pending");
      window.setTimeout(() => {
        if (stemDialog.open && generation === stemDialogRequest) refresh().catch((error) => message(status, error.message, "error"));
      }, 4000);
      return;
    }
    message(status, state.job === "failed" ? "Generation failed. Try again or attach a ZIP."
      : state.available ? "Generate estimated stems from the saved WAV."
      : "Server separation is unavailable on this host. You can download the saved WAV and attach a stems ZIP.");
    if (state.available) button("Generate and attach ZIP", async () => {
      await request("stems", { method: "POST" });
      await refresh();
    });
    link("Download original WAV", "wav");
    const picker = document.createElement("input");
    picker.type = "file";
    picker.accept = ".zip";
    picker.setAttribute("aria-label", "Stems ZIP to attach");
    actions.append(picker);
    button("Attach stems ZIP", async () => {
      const file = picker.files[0];
      if (!file || file.size > state.limit) throw new Error("Choose a stems ZIP up to 500 MB.");
      const token = crypto.randomUUID();
      for (let offset = 0; offset < file.size; offset += state.chunkSize) {
        message(status, `Uploading stems ZIP… ${Math.floor(100 * offset / file.size)}%`, "pending");
        await request("attach", { method: "POST", body: file.slice(offset, offset + state.chunkSize) },
          { token, offset, total: file.size, name: file.name });
      }
      await refresh();
    });
  };
  actions.replaceChildren();
  message(status, "Checking saved beat files…", "pending");
  await refresh().catch((error) => {
    message(status, error.message, "error");
    if (error.message === "Store Manager login required.") {
      const signIn = document.createElement("a");
      signIn.className = "secondary-button";
      signIn.textContent = "Sign in to manage stems";
      signIn.href = "/store-manager-login?purpose=beat-stems";
      actions.append(signIn);
    }
  });
}

function openArtistMessage(artistId) {
  showManagerSection("managerSubscribers");
  if (subscriberArtistSelect) subscriberArtistSelect.value = artistId;
  if (subscriberMessageForm?.artistId) subscriberMessageForm.artistId.value = artistId;
  updateSubscriberReleaseOptions();
  updateSubscriberRecipientPreview();
  subscriberMessageForm.scrollIntoView({ behavior: "smooth", block: "start" });
  subscriberMessageForm.subject.focus({ preventScroll: true });
}

managerArtistTable?.addEventListener("click", async (event) => {
  const row = event.target.closest("[data-id]");
  if (!row) return;
  const artist = currentStore.artists.find((item) => item.id === row.dataset.id);
  if (!artist) return;

  if (event.target.closest("[data-edit-artist]")) {
    managerArtistForm.elements.namedItem("id").value = artist.id;
    managerArtistForm.name.value = artist.name || "";
    managerArtistForm.bio.value = artist.bio || "";
    managerArtistForm.status.value = artist.status || "approved";
    message(managerArtistMessage, "Editing " + (artist.name || "artist") + ".", "pending");
    managerArtistForm.scrollIntoView({ behavior: "smooth", block: "start" });
    managerArtistForm.elements.namedItem("name").focus({ preventScroll: true });
  }

  if (event.target.closest("[data-artist-analytics]")) {
    showArtistAnalytics(artist.id);
  }

  const statusButton = event.target.closest("[data-artist-status]");
  if (statusButton) {
    await performManagerSave(statusButton, managerArtistMessage, "Artist status updated.",
      { artists: [{ id: artist.id, status: statusButton.dataset.artistStatus }] });
  }

  const deleteButton = event.target.closest("[data-delete-artist]");
  if (deleteButton && window.confirm(`Delete ${artist.name || "this artist"} and their releases?`)) {
    const releaseIds = currentStore.releases
      .filter((release) => release.artistId === artist.id)
      .map((release) => release.id);
    currentStore.artists = currentStore.artists.filter((item) => item.id !== artist.id);
    currentStore.releases = currentStore.releases.filter((release) => release.artistId !== artist.id);
    await saveAndRender({ deletions: { artistIds: [artist.id], releaseIds } });
  }

  if (event.target.closest("[data-message-artist]")) {
    openArtistMessage(artist.id);
  }
});

managerArtistForm?.addEventListener("submit", async (event) => {
  event.preventDefault();
  const artist = currentStore.artists.find((item) => item.id === managerArtistForm.elements.namedItem("id").value);
  if (!artist) {
    message(managerArtistMessage, "Choose an artist to edit first.", "error");
    return;
  }
  const changes = { id: artist.id, name: managerArtistForm.name.value.trim(),
    bio: managerArtistForm.bio.value.trim(), status: managerArtistForm.status.value };
  try {
    await saveAndRender({ artists: [changes] });
    message(managerArtistMessage, "Artist saved.");
  } catch (error) {
    message(managerArtistMessage, error.message, "error");
  }
});

managerSongTable?.addEventListener("click", async (event) => {
  const row = event.target.closest("[data-id]");
  if (!row) return;
  const release = currentStore.releases.find((item) => item.id === row.dataset.id);
  if (!release) return;

  if (event.target.closest("[data-generate-stems]")) {
    await showStemTools(release);
    return;
  }

  if (event.target.closest("[data-edit-song]")) {
    managerSongForm.elements.namedItem("id").value = release.id;
    managerSongForm.title.value = release.title || "";
    managerSongForm.artistName.value = release.artistName || "";
    managerSongForm.genre.value = release.genre || "";
    const licensed = useLicensePricing(release);
    managerSongForm.price.disabled = licensed;
    managerSongForm.price.closest("label").hidden = licensed;
    managerSongForm.price.value = licensed ? "" : release.price || 0;
    setText("#managerBeatPriceNote", licensed ? `${beatPriceSummary(release)}. The producer manages prices in Beat Licenses & Files.` : "");
    managerSongForm.status.value = release.status || "pending";
    managerSongForm.songBio.value = release.songBio || "";
    STREAMING_LINKS.forEach(([, key]) => {
      const streamingInput = managerSongForm.elements[`streaming_${key}`];
      const embedInput = managerSongForm.elements[`embed_${key}`];
      if (streamingInput) streamingInput.value = release.streaming?.[key] || "";
      if (embedInput) embedInput.value = release.streamingEmbeds?.[key] || "";
    });
    managerSongForm.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  if (event.target.closest("[data-release-analytics]")) {
    showArtistAnalytics(release.artistId);
  }

  const statusButton = event.target.closest("[data-song-status]");
  if (statusButton) {
    await performManagerSave(statusButton, managerSongMessage, "Release status updated.",
      { releases: [{ id: release.id, status: statusButton.dataset.songStatus, updatedAt: new Date().toISOString() }] });
  }

  const deleteButton = event.target.closest("[data-delete-song]");
  if (deleteButton && window.confirm(`Delete ${release.title || "this release"}?`)) {
    await performManagerSave(deleteButton, managerSongMessage, "Release deleted.",
      {}, { deletions: { releaseIds: [release.id] } });
  }

  const featureButton = event.target.closest("[data-feature-song]");
  if (featureButton && currentStore.artists.some((artist) => artist.id === release.artistId)) {
    await performManagerSave(featureButton, managerSongMessage, "Featured release updated.",
      { artists: [{ id: release.artistId, featuredReleaseId: release.id, bannerReleaseId: "" }] });
  }
});

managerSongForm?.addEventListener("submit", async (event) => {
  event.preventDefault();
  const release = currentStore.releases.find((item) => item.id === managerSongForm.elements.namedItem("id").value);
  if (!release) {
    message(managerSongMessage, "Choose a release to edit first.", "error");
    return;
  }
  const changes = { id: release.id, streaming: {}, streamingEmbeds: {} };
  changes.title = managerSongForm.title.value.trim();
  changes.artistName = managerSongForm.artistName.value.trim();
  changes.genre = managerSongForm.genre.value.trim();
  if (!managerSongForm.price.disabled && !useLicensePricing(release)) changes.price = Number(managerSongForm.price.value || 0);
  changes.status = managerSongForm.status.value;
  changes.songBio = managerSongForm.songBio.value.trim();
  STREAMING_LINKS.forEach(([, key]) => {
    const streamingInput = managerSongForm.elements[`streaming_${key}`];
    const embedInput = managerSongForm.elements[`embed_${key}`];
    if (streamingInput) changes.streaming[key] = normalizeLink(streamingInput.value);
    if (embedInput) changes.streamingEmbeds[key] = normalizeLink(embedInput.value);
  });
  changes.updatedAt = new Date().toISOString();
  try {
    await saveAndRender({ releases: [changes] });
    message(managerSongMessage, "Release saved.");
  } catch (error) {
    message(managerSongMessage, error.message, "error");
  }
});

managerPayoutTable?.addEventListener("click", async (event) => {
  const row = event.target.closest("[data-id]");
  if (!row) return;
  const artist = currentStore.artists.find((item) => item.id === row.dataset.id);
  if (!artist) return;

  if (event.target.closest("[data-payout-view]")) {
    showArtistAnalytics(artist.id);
  }

  if (event.target.closest("[data-payout-export]")) {
    exportPayoutCsv([artist], `musicbusinessarena-payout-${artistSlug(artist)}.csv`);
    message(managerPayoutMessage, `Exported payout report for ${artist.name || artist.handle || "artist"}.`);
  }

  if (event.target.closest("[data-payout-paid]")) {
    const summary = payoutSummaryForArtist(artist);
    if (!summary.payableTransactions.length) {
      message(managerPayoutMessage, `No unpaid manual payout records for ${artist.name || artist.handle || "artist"}.`, "pending");
      return;
    }
    const totals = new Map();
    for (const transaction of summary.payableTransactions) {
      const currency = transaction.currency || "USD";
      totals.set(currency, (totals.get(currency) || 0) + transactionNet(transaction));
    }
    const balances = [...totals].map(([currency, amount]) => money(amount, currency)).join(", ");
    if (!window.confirm(`Record ${balances} as paid for ${artist.name || "this artist"}? Confirm that the transfer was already completed.`)) return;
    const button = event.target.closest("[data-payout-paid]");
    button.disabled = true;
    try {
      const { recorded } = await postManagerAction("record-manual-payout", {
        artistId: artist.id,
        transactionIds: summary.payableTransactions.map((transaction) => transaction.id),
      });
      currentStore = await loadAdminStore();
      renderDashboard();
      renderPayouts();
      renderSupportAndReports();
      message(managerPayoutMessage, `Marked ${recorded} payout record(s) paid for ${artist.name || artist.handle || "artist"}.`);
    } catch (error) {
      message(managerPayoutMessage, error.message, "error");
    } finally {
      button.disabled = false;
    }
  }
});

[managerSupportTable, managerReportTable].forEach((table) => {
  table?.addEventListener("click", async (event) => {
    const button = event.target.closest("[data-review-contact]");
    if (!button) return;
    const status = table.parentElement.querySelector("[role=status]");
    button.disabled = true;
    try {
      const id = button.dataset.reviewContact;
      const { reviewedAt } = await postManagerAction("review-contact", { id });
      const ticket = currentStore.contactMessages.find((item) => item.id === id);
      if (ticket) ticket.reviewedAt = reviewedAt;
      renderDashboard();
      renderSupportAndReports();
      message(status, "Request marked reviewed.");
    } catch (error) {
      message(status, error.message, "error");
      button.disabled = false;
    }
  });
});

document.querySelector("#managerSignOut")?.addEventListener("click", async () => {
  try {
    await postManagerAction("logout", {});
    window.location.assign("/store-manager-login");
  } catch (error) {
    message(document.querySelector("#managerLoadMessage"), error.message, "error");
  }
});

[subscriberSearchInput, subscriberArtistSelect, subscriberStatusFilter].forEach((control) => {
  control?.addEventListener("input", renderSubscribers);
  control?.addEventListener("change", renderSubscribers);
});

subscriberMessageForm?.artistId?.addEventListener("change", () => {
  updateSubscriberReleaseOptions();
  updateSubscriberRecipientPreview();
  updateSubscriberTemplates();
});

subscriberMessageForm?.releaseId?.addEventListener("change", () => {
  updateSubscriberReleasePreview();
  updateSubscriberTemplates();
});

subscriberMessageForm?.subjectTemplate?.addEventListener("change", applySubscriberSubjectTemplate);
subscriberMessageForm?.messageTemplate?.addEventListener("change", applySubscriberMessageTemplate);
saveSubscriberSubjectTemplateButton?.addEventListener("click", () => saveSubscriberTemplate("subjects"));
saveSubscriberMessageTemplateButton?.addEventListener("click", () => saveSubscriberTemplate("messages"));

subscriberTemplateList?.addEventListener("click", async (event) => {
  const deleteButton = event.target.closest("[data-delete-subscriber-template]");
  if (!deleteButton) return;
  await deleteSubscriberTemplate(deleteButton.dataset.templateType, deleteButton.dataset.deleteSubscriberTemplate);
});

managerSubscriberTable?.addEventListener("click", async (event) => {
  const messageButton = event.target.closest("[data-message-subscriber-artist]");
  if (messageButton) {
    openArtistMessage(messageButton.dataset.messageSubscriberArtist);
    return;
  }

  const copyButton = event.target.closest("[data-copy-subscriber]");
  if (copyButton) {
    await navigator.clipboard.writeText(copyButton.dataset.copySubscriber || "");
    copyButton.textContent = "Copied";
    window.setTimeout(() => {
      copyButton.textContent = "Copy Email";
    }, 1200);
  }
});

subscriberMessageForm?.addEventListener("submit", async (event) => {
  event.preventDefault();
  const artistId = subscriberMessageForm.artistId.value;
  const subject = subscriberMessageForm.subject.value.trim();
  const messageText = subscriberMessageForm.message.value.trim();
  const releaseId = subscriberMessageForm.releaseId.value;
  const linkTarget = subscriberMessageForm.linkTarget?.value || "release-auto";
  const customUrl = subscriberMessageForm.customUrl?.value.trim() || "";

  if (!artistId || !subject || !messageText) {
    message(subscriberMessageStatus, "Choose an artist, subject, and message before sending.", "error");
    return;
  }

  message(subscriberMessageStatus, "Sending subscriber update...", "pending");
  const button = event.submitter;
  if (button) button.disabled = true;

  try {
    const response = await fetch("/api/admin/subscriber-update", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ artistId, subject, message: messageText, releaseId, linkTarget, customUrl }),
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(payload.error || "Subscriber update could not be sent.");
    message(
      subscriberMessageStatus,
      `Sent to ${payload.sentCount || 0} subscriber${Number(payload.sentCount || 0) === 1 ? "" : "s"}.`,
    );
    subscriberMessageForm.subject.value = "";
    subscriberMessageForm.message.value = "";
    subscriberMessageForm.releaseId.value = "";
    currentStore = await loadAdminStore();
    renderAll();
    if (subscriberMessageForm.artistId) subscriberMessageForm.artistId.value = artistId;
    updateSubscriberReleaseOptions();
    updateSubscriberRecipientPreview();
  } catch (error) {
    message(subscriberMessageStatus, error.message || "Subscriber update could not be sent.", "error");
  } finally {
    if (button) button.disabled = false;
  }
});

[artistSearchInput, artistStatusFilter, artistSortSelect].forEach((control) => {
  control?.addEventListener("input", renderArtists);
  control?.addEventListener("change", renderArtists);
});

[songSearchInput, songArtistFilter, songStatusFilter, songGenreFilter].forEach((control) => {
  control?.addEventListener("input", renderSongs);
  control?.addEventListener("change", renderSongs);
});

[downloadSearchInput, downloadArtistFilter, downloadCountryFilter].forEach((control) => {
  control?.addEventListener("input", renderDownloads);
  control?.addEventListener("change", renderDownloads);
});

managerAnalyticsArtistSelect?.addEventListener("change", renderAnalytics);
[visitorRangeSelect, visitorDateInput, visitorSourceSelect].forEach((control) => control?.addEventListener("change", renderAnalytics));
visitorSearchInput?.addEventListener("input", renderAnalytics);
exportFilteredVisitorsCsvButton?.addEventListener("click", () => {
  exportVisitorCsv(filteredVisitorEvents(scopedVisitorEvents()), "filtered");
});
exportAllVisitorsCsvButton?.addEventListener("click", () => {
  exportVisitorCsv(attributedVisitorEvents(), "all");
});
document.querySelector("#managerAnalytics")?.addEventListener("click", (event) => {
  const downloadButton = event.target.closest("[data-download-activity-date]");
  if (!downloadButton) return;
  event.preventDefault();
  event.stopPropagation();
  const dateKey = downloadButton.dataset.downloadActivityDate || "";
  const kind = downloadButton.dataset.downloadActivityKind || "visitors";
  const filteredEvents = filteredVisitorEvents(scopedVisitorEvents());
  const dayEvents = filteredEvents.filter((item) => visitorActivityDateKey(item.createdAt) === dateKey);
  const dayClickJourneys = new Set(dayEvents.filter(isExternalPlatformClickEvent).map(listeningJourneyKey));
  const exportEvents = kind === "streaming"
    ? streamingActivityEvents(dayEvents)
    : kind === "platform-clicks"
      ? dayEvents.filter(isExternalPlatformClickEvent)
      : kind === "view-only"
        ? dayEvents.filter((item) => isListeningPageVisit(item) && !dayClickJourneys.has(listeningJourneyKey(item)))
        : dayEvents;
  exportVisitorCsv(exportEvents, `${kind}-${dateKey}`, {
    filename: `musicbusinessarena-${kind}-${dateKey}.csv`,
    message: `Downloaded ${exportEvents.length} ${kind === "streaming" || kind === "platform-clicks" ? "platform" : "website"} activit${exportEvents.length === 1 ? "y" : "ies"} for ${visitorActivityDateLabel(dateKey)}.`,
  });
});
function openVisitorSource(source) {
  if (!visitorSourceSelect) return;
  visitorSourceSelect.value = source;
  renderAnalytics();
  const activity = document.querySelector("#analyticsVisitorActivity");
  if (activity) {
    activity.open = true;
    activity.querySelector("summary")?.focus({ preventScroll: true });
    activity.scrollIntoView({ block: "start" });
  }
}

document.querySelector("#analyticsTrafficSourceBreakdown")?.addEventListener("click", (event) => {
  const sourceButton = event.target.closest("[data-visitor-source]");
  if (sourceButton) openVisitorSource(sourceButton.dataset.visitorSource || "");
});

const trafficSourcesLink = document.querySelector("#managerTrafficSourcesLink");
const visitorSourceLinks = [...document.querySelectorAll("[data-visitor-source-link]")];

function showManagerSectionFromHash() {
  const requested = window.location.hash.slice(1);
  const breakdown = requested === "trafficSourceBreakdown" && document.getElementById(requested);
  const sourceLink = visitorSourceLinks.find((link) => link.hash === window.location.hash);
  visitorSourceLinks.forEach((link) => link.classList.toggle("is-active", link === sourceLink));
  trafficSourcesLink?.classList.toggle("is-active", Boolean(breakdown));
  if (sourceLink) {
    showManagerSection("managerAnalytics");
    openVisitorSource(sourceLink.dataset.visitorSourceLink);
    return;
  }
  if (breakdown) {
    showManagerSection("managerAnalytics");
    breakdown.open = true;
    breakdown.scrollIntoView({ block: "start" });
    return;
  }
  showManagerSection(managerSections.some((section) => section.id === requested) ? requested : "managerDashboard");
}

window.addEventListener("hashchange", showManagerSectionFromHash);
[trafficSourcesLink, ...visitorSourceLinks].forEach((link) => {
  link?.addEventListener("click", () => {
    if (window.location.hash === link.hash) showManagerSectionFromHash();
  });
});
managerNavLinks.forEach((link) => {
  link.addEventListener("click", () => showManagerSection(link.dataset.managerSection));
});

document.querySelector("#exportDownloadsCsv")?.addEventListener("click", () => exportDownloads(filteredDownloads()));

const downloadDialog = document.querySelector("#managerDownloadDialog");
downloadDialog?.querySelector("button")?.addEventListener("click", () => downloadDialog.close());
managerDownloadTable?.addEventListener("click", (event) => {
  const view = event.target.closest("[data-download-view]");
  const exportButton = event.target.closest("[data-download-export]");
  if (!view && !exportButton) return;
  const record = filteredDownloads()[Number(view ? view.dataset.downloadView : exportButton.dataset.downloadExport)];
  if (!record) return;
  if (exportButton) {
    exportDownloads([record]);
    return;
  }
  downloadDialog.querySelector("h3").textContent = record.title || "Purchase details";
  const sale = record.sale;
  const displayMoney = (value) => value == null ? "Not recorded" : money(value, record.currency);
  const fields = [
    ["Artist", record.artist], ["License", sale?.license], ["Status", record.status], ["Date", formatDate(record.date)],
    ["Product subtotal", displayMoney(sale?.productSubtotal)],
    ["Stripe processing fee", displayMoney(sale?.paymentProcessingFee)], ["Tax", displayMoney(sale?.taxAmount)],
    ["Buyer total", displayMoney(record.total)], ["Artist or producer payout", displayMoney(sale?.artistPayout)],
  ];
  downloadDialog.querySelector("dl").innerHTML = fields.map(([label, value]) =>
    `<div><dt>${label}</dt><dd>${escapeText(value || "Not recorded")}</dd></div>`).join("");
  downloadDialog.showModal();
});

document.querySelector("#exportPayoutsCsv")?.addEventListener("click", () => {
  exportPayoutCsv(currentStore.artists || []);
  message(managerPayoutMessage, "Exported platform payout report.");
});

document.querySelector("#exportSubscribersCsv")?.addEventListener("click", () => {
  const rows = filteredSubscribers();
  const header = ["Email", "Artist", "Status", "Subscribed", "Source URL"];
  const lines = rows.map((subscriber) => [
    subscriber.email,
    subscriberArtistName(subscriber),
    subscriber.status || "active",
    subscriber.createdAt || subscriber.updatedAt || "",
    subscriber.sourceUrl || subscriber.lastSourceUrl || "",
  ].map((value) => `"${String(value || "").replace(/"/g, '""')}"`).join(","));
  const blob = new Blob([[header.join(","), ...lines].join("\n")], { type: "text/csv" });
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = "musicbusinessarena-subscribers.csv";
  link.click();
  URL.revokeObjectURL(link.href);
});

/* ===================================================
   STARTUP

   Loads the Store Manager dashboard after authentication.
=================================================== */
async function initStoreManager() {
  currentStore = await loadAdminStore();
  renderAll();
  showManagerSectionFromHash();
  void loadManagerBeatCatalog();
}

const managerRefresh = document.querySelector("#managerRefresh");
managerRefresh?.addEventListener("click", async () => {
  managerRefresh.disabled = true;
  const status = document.querySelector("#managerLoadMessage");
  message(status, "Refreshing records…", "pending");
  try {
    const latest = await loadAdminStore();
    currentStore.transactions = latest.transactions;
    currentStore.donations = latest.donations;
    currentStore.contactMessages = latest.contactMessages;
    currentStore.auditLogs = latest.auditLogs;
    populateFilters();
    renderDashboard();
    renderDownloads();
    renderPayouts();
    renderSupportAndReports();
    message(status, "Sales, payouts, and support records refreshed.");
  } catch (error) {
    message(status, error.message, "error");
  } finally {
    managerRefresh.disabled = false;
  }
});

window.addEventListener("pageshow", (event) => {
  if (event.persisted) window.location.reload();
});

initStoreManager().catch((error) => message(document.querySelector("#managerLoadMessage"), error.message, "error"));
