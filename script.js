/* ===================================================
   ARTIST HOME PAGE SCRIPT

   CODE OWNER GUIDE

   Loads artist profile details, artist songs, search behavior, and public artist navigation.
   Used by: index.html.
   Does not control Stripe checkout, artist login, or Store Manager pages.
=================================================== */

/* ===================================================
   HOMEPAGE HELPERS

   Shared helpers for writing text, creating slugs, building
   clean public links, and applying site-wide content.

   Used by:
   - index.html
=================================================== */
function setText(selector, value) {
  document.querySelectorAll(selector).forEach((node) => {
    if (value) node.textContent = value;
  });
}

function applySiteContent(store) {
  const site = store.site || {};
  document.title = site.title || "MusicBusiness Arena";
  document.querySelectorAll("[data-logo]").forEach((img) => {
    img.src = site.logo || "Mba Logos/MusicBusiness Logo.png";
  });
  Object.entries(site).forEach(([key, value]) => setText(`[data-site="${key}"]`, value));
}

const SIMPLE_SOCIAL_ICONS = {
  instagram: "https://cdn.simpleicons.org/instagram/FFFFFF",
  facebook: "https://cdn.simpleicons.org/facebook/FFFFFF",
  x: "https://cdn.simpleicons.org/x/FFFFFF",
  youtube: "https://cdn.simpleicons.org/youtube/FFFFFF",
  tiktok: "https://cdn.simpleicons.org/tiktok/FFFFFF",
  spotify: "https://cdn.simpleicons.org/spotify/FFFFFF",
  audiomack: "https://cdn.simpleicons.org/audiomack/FFFFFF",
  soundcloud: "https://cdn.simpleicons.org/soundcloud/FFFFFF",
  threads: "https://cdn.simpleicons.org/threads/FFFFFF",
  linkedin: "https://cdn.simpleicons.org/linkedin/FFFFFF",
  snapchat: "https://cdn.simpleicons.org/snapchat/FFFFFF",
  whatsapp: "https://cdn.simpleicons.org/whatsapp/FFFFFF",
  telegram: "https://cdn.simpleicons.org/telegram/FFFFFF",
  email: "https://cdn.simpleicons.org/maildotru/FFFFFF",
  website: "https://cdn.simpleicons.org/linktree/FFFFFF",
};

function slugify(value) {
  return String(value || "artist")
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 80);
}

function artistSlug(artist) {
  return slugify(artist?.slug || artist?.handle || artist?.name || artist?.id);
}

function releaseSlug(release) {
  return slugify(release?.slug || release?.title || release?.id || "song");
}

function compareReleaseDisplayOrder(a, b) {
  const aHasOrder = a?.catalogOrder !== undefined && a?.catalogOrder !== null && Number.isFinite(Number(a.catalogOrder));
  const bHasOrder = b?.catalogOrder !== undefined && b?.catalogOrder !== null && Number.isFinite(Number(b.catalogOrder));
  if (aHasOrder && bHasOrder && Number(a.catalogOrder) !== Number(b.catalogOrder)) {
    return Number(a.catalogOrder) - Number(b.catalogOrder);
  }
  if (aHasOrder !== bHasOrder) return aHasOrder ? 1 : -1;
  const aTime = new Date(a?.createdAt || a?.releaseDate || 0).getTime();
  const bTime = new Date(b?.createdAt || b?.releaseDate || 0).getTime();
  return bTime - aTime;
}

function releasePublicUrl(type, release, artist) {
  const artistPart = artistSlug(artist);
  const releasePart = releaseSlug(release);
  return artistPart ? `/${type}/${artistPart}/${releasePart}` : `/${type}/${releasePart}`;
}

function isDownloadOnlyRelease(release) {
  return release?.downloadOnly === true || release?.releaseType === "Beat / Instrumental";
}

function artistFromPath(store) {
  const slug = window.location.pathname.split("/").filter(Boolean)[0];
  if (!slug || slug === "home") return null;
  return (store.artists || []).find((artist) => artistSlug(artist) === slug) || null;
}

function hasArtistSlugInPath() {
  const slug = window.location.pathname.split("/").filter(Boolean)[0];
  return Boolean(slug && slug !== "home");
}

function setArtistNav(artist) {
  if (!artist) return;
  window.MBAPublicContext?.applyPublicArtistNavigation(artist);
}

/* ===================================================
   ARTIST HOME PROFILE

   Controls the artist biography card, social icons, artist
   photo, and video button on the artist home page.
=================================================== */
function renderHomeArtist(artist) {
  const name = artist?.name || "Independent Artist";
  const photo = artist?.photo || "Mba Logos/MusicBusiness Logo.png";
  const bio = String(artist?.bio || "").trim();
  const bannerNode = document.querySelector("#homeArtistBanner");
  const bannerFrame = document.querySelector("#homeArtistBannerFrame");
  const bannerBackdrop = document.querySelector("#homeArtistBannerBackdrop");
  const photoNode = document.querySelector("#homeArtistPhoto");
  const nameNode = document.querySelector("#homeArtistName");
  const bioNode = document.querySelector("#homeArtistBio");
  const bioToggle = document.querySelector("#homeBioToggle");
  const songsHeading = document.querySelector("#homeSongsHeading");
  const socialsNode = document.querySelector("#homeSocialLinks");
  const videoLink = document.querySelector("#homeVideoLink");

  const originalBanner = artist?.banner;
  const wideBanner = String(originalBanner || "").split("?")[0].endsWith("/1798219519874-crownbeats-banner.png")
    ? "/assets/banners/crownbeats-wide-v2.png" : "";
  const banner = wideBanner || originalBanner;
  bannerFrame?.classList.toggle("is-wide-banner", Boolean(wideBanner));
  if (bannerNode && bannerNode.getAttribute("src") !== (banner || null)) {
    bannerNode.hidden = !banner;
    if (bannerFrame) bannerFrame.hidden = !banner;
    if (banner) {
      bannerNode.onerror = () => {
        bannerNode.hidden = true;
        if (bannerFrame) bannerFrame.hidden = true;
      };
      bannerNode.src = banner;
      if (bannerBackdrop) bannerBackdrop.src = banner;
    } else {
      bannerNode.removeAttribute("src");
      bannerBackdrop?.removeAttribute("src");
    }
  }
  if (photoNode) {
    photoNode.src = photo;
    photoNode.alt = `${name} profile photo`;
  }
  if (nameNode) nameNode.textContent = name;
  if (songsHeading) songsHeading.textContent = `${artist?.publicCatalogLabel === "Beats" ? "Beats" : "Music"} by ${name}`;
  if (bioNode) {
    bioNode.closest(".feature-bio-block").hidden = !bio;
    bioNode.textContent = bio;
    bioNode.classList.remove("is-expanded");
  }
  if (bioToggle) {
    const canExpand = bio.length > 118;
    bioToggle.hidden = !canExpand;
    bioToggle.textContent = "More";
    bioToggle.onclick = () => {
      const expanded = bioNode?.classList.toggle("is-expanded");
      bioToggle.textContent = expanded ? "Less" : "More";
    };
  }
  if (videoLink) {
    const hasVideos = ["mainVideoUrl", "shortVideoUrl", "tiktokUrl", "moreVideosUrl", "moreShortsUrl"]
      .some((key) => artist?.videos?.[key]);
    videoLink.hidden = !hasVideos;
    if (hasVideos) videoLink.href = `/${artistSlug(artist)}/videos`;
  }

  if (!socialsNode) return;
  socialsNode.replaceChildren();
  SOCIAL_LINKS.forEach(([label, key]) => {
    const href = artist?.socials?.[key];
    if (!href) return;
    const link = document.createElement("a");
    link.href = href;
    link.target = "_blank";
    link.rel = "noreferrer";
    link.title = label;
    link.innerHTML = SIMPLE_SOCIAL_ICONS[key]
      ? `<img src="${SIMPLE_SOCIAL_ICONS[key]}" alt="${label}">`
      : `<span>${label}</span>`;
    socialsNode.append(link);
  });
}

/* ===================================================
   ARTIST HOME SONG CARDS

   Builds the round release cards and Listen buttons shown
   under the artist biography.
=================================================== */
function releaseCard(release, artist) {
  const card = document.createElement("article");
  card.className = "release-card";
  const isBeat = isDownloadOnlyRelease(release);
  const actionUrl = releasePublicUrl(isBeat ? "download" : "listen", release, artist);
  const actionLabel = isBeat ? "Download" : "Listen";
  card.dataset.href = actionUrl;
  card.tabIndex = 0;
  card.setAttribute("role", "link");
  card.setAttribute("aria-label", `Open ${actionLabel} page for ${release.title || "Untitled release"}`);
  card.innerHTML = `
    <div class="release-cover-frame">
      <img class="release-cover" src="${release.cover || "Mba Logos/MusicBusiness Logo.png"}" alt="${release.title} cover" loading="lazy" decoding="async" />
    </div>
    <div class="release-body">
      <p class="release-meta">${release.releaseType || "Single"} | ${release.genre || "Music"}</p>
      <h3>${release.title || "Untitled release"}</h3>
      <span>${artist?.name || release.artistName || "Independent Artist"}</span>
      <p data-catalog-price hidden></p>
      <div class="mini-actions">
        ${isBeat ? `<button type="button" class="listen-action" data-home-beat-player>${release.allowComplimentaryFullListen === true ? "Listen" : "Preview"}</button>` : ""}
        <a class="listen-action" href="${actionUrl}">${actionLabel}</a>
      </div>
    </div>
  `;
  card.querySelector("[data-catalog-price]").dataset.catalogPrice = release.id;
  const preview = card.querySelector("[data-home-beat-player]");
  preview?.addEventListener("click", () => window.MBABeatStore.preview(release, preview));
  card.querySelector("a.listen-action")?.addEventListener("click", () => {
    window.MBA.trackVisitorEvent({
      eventType: isDownloadOnlyRelease(release) ? "download_click" : "listen_click",
      activity: isDownloadOnlyRelease(release) ? "Clicked Download" : "Clicked Listen",
      pageType: "artist_home",
      artistId: artist?.id,
      artistName: artist?.name,
      releaseId: release.id,
      releaseTitle: release.title,
    });
  });
  card.addEventListener("click", (event) => {
    if (event.target.closest("a, button")) return;
    window.location.href = actionUrl;
  });
  card.addEventListener("keydown", (event) => {
    if (event.target !== card || (event.key !== "Enter" && event.key !== " ")) return;
    event.preventDefault();
    window.location.href = actionUrl;
  });
  return card;
}

function artistCard(artist, releases) {
  const card = document.createElement("article");
  card.className = "platform-artist-card";
  const slug = artistSlug(artist);
  const artistReleases = releases.filter((release) => release.artistId === artist.id);
  card.innerHTML = `
    <a href="/${slug}" aria-label="Open ${artist.name || "artist"} profile">
      <img src="${artist.photo || artistReleases[0]?.cover || "Mba Logos/MusicBusiness Logo.png"}" alt="${artist.name || "Artist"} photo">
      <strong>${artist.name || "Independent Artist"}</strong>
      <span>${artistReleases.length} ${artistReleases.length === 1 ? "release" : "releases"}</span>
    </a>
  `;
  return card;
}

const homePageSize = 20;
let homePage = 0;
let homeReleases = [];
let homeStore;

function renderHomeCatalog() {
  if (!homeStore) return;
  const query = document.querySelector("#homeSearch").value.trim().toLowerCase();
  const artistById = new Map(homeStore.artists.map((artist) => [artist.id, artist]));
  const filtered = homeReleases.filter((release) => [
    release.title, artistById.get(release.artistId)?.name || release.artistName,
    release.genre, release.secondaryGenre, release.releaseType,
  ].filter(Boolean).join(" ").toLowerCase().includes(query));
  const lastPage = Math.max(0, Math.ceil(filtered.length / homePageSize) - 1);
  homePage = Math.min(homePage, lastPage);
  const start = homePage * homePageSize;
  const page = filtered.slice(start, start + homePageSize);
  const pagination = document.querySelector("#homeCatalogPagination");
  pagination.hidden = lastPage === 0;
  document.querySelector("#homeCatalogPrevious").disabled = homePage === 0;
  document.querySelector("#homeCatalogNext").disabled = homePage === lastPage;
  document.querySelector("#homeCatalogRange").textContent = `${start + 1}–${start + page.length} of ${filtered.length}`;
  const grid = document.querySelector("#latestSongsGrid");
  renderShelf(grid, page, artistById,
    query ? "No releases matched your search." : "No releases yet.");
  window.MBABeatStore?.fillCatalogPrices(grid, page);
}

function changeHomePage(offset) {
  homePage += offset;
  renderHomeCatalog();
  document.querySelector("#homeSongsHeading").focus();
}

function emptyShelf(text) {
  const empty = document.createElement("p");
  empty.className = "empty-state";
  empty.textContent = text;
  return empty;
}

function renderShelf(container, releases, artistById, emptyText) {
  if (!container) return;
  container.setAttribute("aria-busy", "false");
  window.MBABeatStore?.stopPreview();
  container.replaceChildren();

  if (!releases.length) {
    container.append(emptyShelf(emptyText));
    return;
  }

  releases.forEach((release) => {
    const artist = artistById.get(release.artistId);
    container.append(releaseCard(release, artist));
  });
}

function currentStoreSnapshot(store) {
  const page = window.location.pathname || "/home";
  const releaseKey = (store.releases || [])
    .map((release) => JSON.stringify([release.id, release.title, release.genre, release.secondaryGenre,
      release.status, release.cover, release.audioUrl, release.allowComplimentaryFullListen,
      release.catalogOrder, release.createdAt, release.releaseDate, release.releaseType, release.downloadOnly, release.slug, release.purchasePricing]))
    .join("|");
  const artistKey = JSON.stringify((store.artists || []).map(({ id, status, slug, handle, name, photo, banner, bio, socials, videos }) =>
    [id, status, slug, handle, name, photo, banner, bio, socials, videos]));
  return `${page}::${releaseKey}::${artistKey}`;
}

function renderedSnapshot(store) {
  try {
    return currentStoreSnapshot(store);
  } catch {
    return JSON.stringify(store);
  }
}

let lastHomeSnapshot = "";

/* ===================================================
   HOMEPAGE RENDER LOOP

   Loads saved website data, finds the current artist, renders
   the artist home page, and refreshes when data changes.
=================================================== */
async function renderHome(force = false, initial = false) {
  const store = (initial && window.MBA.readInitialCatalog()) || await window.MBA.loadStore({ force });
  const snapshot = renderedSnapshot(store);
  if (snapshot === lastHomeSnapshot) return;
  lastHomeSnapshot = snapshot;

  applySiteContent(store);

  const approvedArtistList = store.artists.filter((artist) => (artist.status || "approved") === "approved");
  const approvedArtists = new Set(approvedArtistList.map((artist) => artist.id));
  const approved = window.MBA
    .approvedReleases(store)
    .filter((release) => approvedArtists.has(release.artistId));

  const pathArtist = artistFromPath(store);
  const pageArtist = pathArtist || null;
  const artistHome = document.querySelector("#artistHome");

  if (artistHome) artistHome.hidden = false;
  if (pageArtist) {
    pageArtist.publicCatalogLabel = window.MBAPublicContext?.catalogLabelForArtist(pageArtist, approved) || "Music";
  }
  setArtistNav(pageArtist);
  if (pageArtist) {
    window.MBA.trackVisitorEvent({
      eventType: "page_view",
      activity: "Viewed artist profile",
      pageType: "artist_home",
      artistId: pageArtist.id,
      artistName: pageArtist.name,
    });
  }
    const brand = document.querySelector(".brand");

  if (brand && pageArtist) {
    brand.href = `/${artistSlug(pageArtist)}`;
  }
  renderHomeArtist(pageArtist);

  homeStore = store;
  homeReleases = approved
    .filter((release) => release.artistId === pageArtist?.id)
    .sort(compareReleaseDisplayOrder);
  renderHomeCatalog();
}

renderHome(true, true);

window.addEventListener("mba:store-saved", () => renderHome(true));
document.querySelector("#homeSearch")?.addEventListener("input", () => {
  homePage = 0;
  renderHomeCatalog();
});
document.querySelector("#homeCatalogPrevious").addEventListener("click", () => changeHomePage(-1));
document.querySelector("#homeCatalogNext").addEventListener("click", () => changeHomePage(1));
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) renderHome(true);
});
window.addEventListener("focus", () => renderHome(true));
