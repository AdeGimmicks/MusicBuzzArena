(() => {
  const categories = ["music", "beats", "artists", "producers"];
  const sections = [...document.querySelectorAll("[data-section]")];
  const results = document.getElementById("market-results");
  const search = document.getElementById("market-search");
  const status = document.getElementById("market-status");
  const accents = ["#166c9e", "#874321", "#483023", "#503168"];
  const icons = {
    record: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="2"/><path d="M7 12a5 5 0 0 1 5-5m5 5a5 5 0 0 1-5 5"/>',
    beat: '<path d="M3 10v4m4-7v10m5-14v18m5-14v10m4-7v4"/>',
    artist: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 10v1a7 7 0 0 0 14 0v-1m-7 8v3m-3 0h6"/>',
    producer: '<path d="M4 14v-2a8 8 0 0 1 16 0v2"/><rect x="4" y="12" width="4" height="7" rx="2"/><rect x="16" y="12" width="4" height="7" rx="2"/>',
    play: '<circle cx="12" cy="12" r="10"/><path d="m10 8 6 4-6 4z"/>',
  };
  const empty = {
    music: "No published music yet.",
    beats: "No published beats yet.",
    artists: "No public artist profiles yet.",
    producers: "Producers appear here after publishing a beat.",
  };

  function element(tag, text, className) {
    const item = document.createElement(tag);
    if (text) item.textContent = text;
    if (className) item.className = className;
    return item;
  }

  function link(text, href, className) {
    const item = element("a", text, className);
    item.href = href;
    return item;
  }

  function icon(name) {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("fill", "none");
    svg.setAttribute("stroke", "currentColor");
    svg.setAttribute("stroke-width", "1.7");
    svg.setAttribute("stroke-linecap", "round");
    svg.setAttribute("stroke-linejoin", "round");
    svg.setAttribute("class", "market-icon");
    svg.setAttribute("aria-hidden", "true");
    svg.innerHTML = icons[name];
    return svg;
  }

  function slug(value) {
    return String(value || "").toLowerCase().replace(/[^a-z0-9._-]+/g, "-").replace(/-+/g, "-").replace(/^-|-$/g, "").slice(0, 80);
  }

  function profileUrl(artist) {
    return "/" + slug(artist.slug || artist.handle || artist.name || artist.id);
  }

  function releaseUrl(release, artist, type) {
    const releaseSlug = slug(release.slug || release.title || release.id);
    const artistSlug = profileUrl(artist).slice(1);
    if (!artistSlug || !releaseSlug || artistSlug.includes(".") || releaseSlug.includes(".")) {
      const params = new URLSearchParams({ release: release.id });
      return "/" + type + "?" + params;
    }
    return "/" + type + "/" + artistSlug + "/" + releaseSlug;
  }

  function artwork(url, symbol, color, target, label) {
    const box = target ? link("", target, "market-art") : element("div", "", "market-art");
    if (label) box.setAttribute("aria-label", label);
    if (color) box.style.setProperty("--art", color);
    box.append(icon(symbol));
    if (url) {
      const image = element("img");
      image.alt = "";
      image.loading = "lazy";
      image.decoding = "async";
      image.addEventListener("error", () => image.remove(), { once: true });
      image.src = url;
      box.append(image);
    }
    return box;
  }

  function musicCard({ release, artist }, index) {
    const card = element("article", "", "market-card");
    const target = releaseUrl(release, artist, release.downloadOnly ? "download" : "listen");
    const title = element("h3");
    const byline = element("p");
    title.append(link(release.title, target));
    byline.append(link(artist.name || "Independent Artist", profileUrl(artist)));
    card.append(artwork(release.cover || artist.photo, "record", accents[index % accents.length],
      profileUrl(artist), `View ${artist.name || "artist"} profile`),
      title, byline, link(release.downloadOnly ? "View Download" : "Listen", target, "market-button"));
    return card;
  }

  function beatRow({ release, artist }, index) {
    const row = element("article", "", "market-beat");
    const target = releaseUrl(release, artist, "download");
    const details = element("div");
    const title = element("h3");
    title.append(link(release.title, target));
    const tempo = Number(release.bpm);
    details.append(title, element("p", [release.genre, tempo > 0 ? tempo + " BPM" : "", artist.name].filter(Boolean).join(" · ")));
    const actions = element("div", "", "market-beat-actions");
    if (release.audioUrl) {
      const preview = link("", target + "#previewButton", "market-preview");
      preview.setAttribute("aria-label", "Open preview for " + release.title);
      preview.append(icon("play"));
      actions.append(preview);
    }
    actions.append(link("Buy Beat", target, "market-button primary"));
    row.append(artwork(release.cover || artist.photo, "beat", ["#72501d", "#483568", "#2b564b"][index % 3],
      profileUrl(artist), `View ${artist.name || "producer"} profile`), details, actions);
    return row;
  }

  function profileCard({ artist }, _, category) {
    const producer = category === "producers";
    const card = link("", profileUrl(artist), "market-profile");
    card.append(artwork(artist.photo, producer ? "producer" : "artist", producer ? "#473c2b" : ""), element("span", artist.name));
    return card;
  }

  function publicListings(store) {
    const artists = (store.artists || []).filter((artist) => (artist.status || "approved") === "approved");
    const byId = new Map(artists.map((artist) => [artist.id, artist]));
    const releases = (store.releases || []).filter((release) => release.status === "approved" && byId.has(release.artistId))
      .slice().sort((a, b) => (Date.parse(b.createdAt || b.releaseDate) || 0) - (Date.parse(a.createdAt || a.releaseDate) || 0));
    const listings = { music: [], beats: [], artists: [], producers: [] };
    const producerIds = new Set();
    for (const release of releases) {
      const artist = byId.get(release.artistId);
      const beat = release.releaseType === "Beat / Instrumental";
      if (beat) producerIds.add(artist.id);
      listings[beat ? "beats" : "music"].push({
        release, artist, keywords: [release.title, release.genre, release.secondaryGenre, release.bpm, artist.name, artist.handle],
      });
    }
    for (const artist of artists) {
      const listing = { artist, keywords: [artist.name, artist.handle, artist.bio] };
      listings.artists.push(listing);
      if (producerIds.has(artist.id)) listings.producers.push(listing);
    }
    return listings;
  }

  function discoveryItems(items, category) {
    const displayedArtists = new Set();
    const excludeFocuzman = category === "music" || category === "artists";
    return items.filter(({ artist }) => {
      if (excludeFocuzman && (artist.id === "artist-focuzman" || profileUrl(artist) === "/focuzman")) return false;
      const key = artist.id || profileUrl(artist);
      if (displayedArtists.has(key)) return false;
      displayedArtists.add(key);
      return true;
    });
  }

  function readQuery() {
    const params = new URLSearchParams(location.search);
    const category = params.get("category");
    return {
      category: categories.includes(category) ? category : "discover",
      query: (params.get("q") || "").trim().slice(0, 120),
    };
  }

  const renderCard = { music: musicCard, beats: beatRow, artists: profileCard, producers: profileCard };
  const previewLimit = { music: 4, beats: 3, artists: 4, producers: 4 };
  let listings;
  let visibleCount = 24;
  let state = readQuery();
  search.value = state.query;

  function categoryHref(category, query) {
    const params = new URLSearchParams();
    if (category !== "discover") params.set("category", category);
    if (query) params.set("q", query);
    return "/" + (params.size ? "?" + params : "") + (params.size ? "#market-results" : "");
  }

  function render() {
    if (!listings) return;
    const { category, query } = state;
    const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
    let matches = 0;
    for (const section of sections) {
      const key = section.dataset.section;
      section.hidden = category !== "discover" && category !== key;
      if (section.hidden) continue;
      const items = listings[key].filter((item) => {
        const text = item.keywords.join(" ").toLowerCase();
        return terms.every((term) => text.includes(term));
      });
      const preview = category === "discover" && !query;
      const displayed = preview ? discoveryItems(items, key) : items;
      matches += displayed.length;
      const limit = category === "discover" ? previewLimit[key] : visibleCount;
      const host = section.querySelector("[data-items]");
      host.replaceChildren(...displayed.slice(0, limit).map((item, index) => renderCard[key](item, index, key)));
      if (!displayed.length && !preview) host.append(element("p", query ? "No matching " + key + "." : empty[key], "market-empty"));
      const all = section.querySelector("[data-category]");
      all.hidden = category !== "discover" || items.length <= limit;
      section.querySelector("[data-more]")?.remove();
      if (category === key && items.length > limit) {
        const button = element("button", "Show more", "market-button outline");
        button.type = "button";
        button.dataset.more = "";
        button.addEventListener("click", () => {
          visibleCount += 24;
          render();
          host.children[limit]?.querySelector("a")?.focus();
          if (key === "artists" || key === "producers") host.children[limit]?.focus();
        });
        section.append(button);
      }
    }
    for (const item of document.querySelectorAll("[data-category]")) {
      const key = item.dataset.category;
      item.href = categoryHref(key, key === "discover" ? "" : query);
      if (item.closest(".market-nav")) {
        if (key === category) item.setAttribute("aria-current", "page");
        else item.removeAttribute("aria-current");
      }
    }
    status.textContent = query ? `${matches} ${matches === 1 ? "result" : "results"} for ${query}` : "";
  }

  function navigate(category, query, moveToResults) {
    state = { category, query: query.trim().slice(0, 120) };
    search.value = state.query;
    visibleCount = 24;
    const url = categoryHref(category, state.query);
    if (location.pathname + location.search + location.hash !== url) history.pushState(null, "", url);
    render();
    if (moveToResults) {
      results.focus({ preventScroll: true });
      results.scrollIntoView({ block: "start" });
    }
  }

  document.querySelector(".market-search").addEventListener("submit", (event) => {
    event.preventDefault();
    navigate(state.category, search.value, true);
  });
  search.addEventListener("input", () => {
    state.query = search.value.trim().slice(0, 120);
    visibleCount = 24;
    render();
  });
  document.addEventListener("click", (event) => {
    const item = event.target.closest("a[data-category]");
    if (!item || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    const category = item.dataset.category;
    navigate(category, category === "discover" ? "" : search.value, category !== "discover");
    if (category === "discover") window.scrollTo(0, 0);
  });
  window.addEventListener("popstate", () => {
    state = readQuery();
    search.value = state.query;
    visibleCount = 24;
    render();
  });

  async function init() {
    try {
      const embedded = window.MBA.readInitialCatalog();
      listings = publicListings(embedded || await window.MBA.loadStore());
      render();
      if (location.hash === "#market-results") results.scrollIntoView({ block: "start" });
      void window.MBA.trackVisitorEvent({ eventType: "page_view", activity: "Viewed MBA Marketplace", pageType: "marketplace" });
    } catch {
      for (const section of sections) section.hidden = true;
      status.className = "market-empty";
      status.textContent = "Marketplace listings are unavailable right now. Please refresh to try again.";
    }
  }

  void init();
})();
