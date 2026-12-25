(() => {
  const category = document.body.dataset.musicHubCategory || "discover";
  let beatCatalog = null;
  let expandedBeatId = "";
  let genre = new URLSearchParams(location.search).get("genre") || "";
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
    if (!artistSlug || !releaseSlug) {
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
      image.src = new URL(url, location.origin).href;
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
      title, byline);
    const price = window.MBABeatStore.catalogPrice(release);
    if (price) card.append(element("p", price, "beat-price"));
    card.append(link(release.downloadOnly ? "View Download" : "Listen", target, "market-button"));
    return card;
  }

  function beatRow({ release, artist }, index) {
    const row = element("article", "", "market-beat");
    const target = releaseUrl(release, artist, "download");
    const details = element("div");
    let config = beatCatalog?.get(release.id);
    const hasPicker = !config?.sold && Boolean((config?.licenseOptions || config?.offers)?.length);
    const title = element("h3", hasPicker ? release.title : "");
    if (!hasPicker) title.append(link(release.title, target));
    const tempo = Number(config?.bpm || release.bpm);
    details.append(title, element("p", [release.genre, tempo > 0 ? tempo + " BPM" : "", config?.key, artist.name].filter(Boolean).join(" · ")));
    const actions = element("div", "", "market-beat-actions");
    const allowFullListen = config?.allowComplimentaryFullListen ?? release.allowComplimentaryFullListen === true;
    if (config?.preview || allowFullListen) {
      const preview = element("button", allowFullListen ? "Listen" : "Preview", "market-button outline");
      preview.type = "button";
      preview.onclick = () => window.MBABeatStore.preview({ ...release, allowComplimentaryFullListen: allowFullListen }, preview);
      actions.append(preview);
    } else if (release.audioUrl && !config) {
      const preview = link("", target + "#previewButton", "market-preview");
      preview.setAttribute("aria-label", "Open preview for " + release.title);
      preview.append(icon("play"));
      actions.append(preview);
    }
    let picker;
    if (config?.sold) actions.append(element("span", "Exclusive sold"));
    else if (hasPicker) {
      const price = element("p", "", "beat-price");
      const updatePrice = () => {
        const label = window.MBABeatStore.catalogPrice(release, config);
        price.textContent = label;
        price.hidden = !label;
      };
      updatePrice();
      details.append(price);
      const buy = element("button", "Buy Beat", "market-button primary");
      buy.type = "button";
      picker = element("section", "", "market-license-panel");
      picker.id = "beat-licenses-" + index;
      picker.setAttribute("aria-label", release.title + " licenses");
      buy.setAttribute("aria-controls", picker.id);
      picker.hidden = release.id !== expandedBeatId;
      const collapse = () => {
        if (expandedBeatId === release.id) expandedBeatId = "";
        picker.hidden = true;
        buy.textContent = "Buy Beat";
        buy.setAttribute("aria-expanded", "false");
      };
      const show = async () => {
        expandedBeatId = release.id;
        picker.hidden = false;
        buy.textContent = "Hide Licenses";
        buy.setAttribute("aria-expanded", "true");
        const loading = element("p", "Getting current licenses…");
        loading.setAttribute("role", "status");
        picker.replaceChildren(loading);
        try {
          const latest = await window.MBABeatStore.loadRelease(release.id);
          if (picker.hidden || !picker.isConnected || picker.firstChild !== loading) return;
          config = latest;
          if (latest) beatCatalog?.set(release.id, latest);
          else beatCatalog?.delete(release.id);
          updatePrice();
          if (!(config?.licenseOptions || config?.offers)?.length) {
            loading.textContent = config?.sold ? "The exclusive license has been sold." : "No licenses are currently available.";
            return;
          }
          picker.replaceChildren();
          window.MBABeatStore.renderLicenseForm(picker, release, config, "market-button primary", () => {
            collapse();
            buy.focus();
          });
        } catch {
          loading.textContent = "Prices could not be refreshed. Close and reopen to try again.";
        }
      };
      if (picker.hidden) collapse();
      else show();
      buy.onclick = () => {
        if (!picker.hidden) return collapse();
        const previous = row.closest("[data-items]").querySelector('.market-beat-actions button[aria-expanded="true"]');
        previous?.click();
        show();
      };
      actions.append(buy);
      row.classList.add("market-beat-toggle");
      row.addEventListener("click", (event) => {
        if (picker.contains(event.target) || event.target.closest("button, a")) return;
        buy.click();
      });
    } else if (config) actions.append(element("span", "No licenses available"));
    else {
      const price = window.MBABeatStore.catalogPrice(release);
      if (price) details.append(element("p", price, "beat-price"));
      actions.append(link("View Beat", target, "market-button outline"));
    }
    const producerHome = link("Visit Producer Homepage", profileUrl(artist), "market-producer-home");
    if (artist.name) producerHome.setAttribute("aria-label", `Visit Producer Homepage for ${artist.name}`);
    details.append(producerHome);
    row.append(artwork(release.cover || artist.photo, "beat", ["#72501d", "#483568", "#2b564b"][index % 3],
      hasPicker ? null : profileUrl(artist), hasPicker ? "" : `View ${artist.name || "producer"} profile`), details, actions);
    if (picker) row.append(picker);
    return row;
  }

  function profileCard({ artist }, _, category) {
    const producer = category === "producers";
    const card = link("", profileUrl(artist), "market-profile");
    card.append(artwork(artist.photo, producer ? "producer" : "artist", producer ? "#473c2b" : ""), element("span", artist.name));
    return card;
  }

  function applyArtistCatalogOrder(listings) {
    const artists = new Map();
    for (const listing of listings) {
      const id = listing.artist.id;
      if (!artists.has(id)) artists.set(id, []);
      artists.get(id).push(listing);
    }
    for (const queue of artists.values()) {
      // Use the saved order within each creator's slots in the marketplace.
      queue.sort((a, b) => (a.release.catalogOrder ?? Infinity) - (b.release.catalogOrder ?? Infinity));
      queue.reverse();
    }
    return listings.map(({ artist }) => artists.get(artist.id).pop());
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
    listings.beats = applyArtistCatalogOrder(listings.beats);
    listings.music = applyArtistCatalogOrder(listings.music);
    return listings;
  }

  function onePerProducer(items) {
    const displayedArtists = new Set();
    return items.filter(({ artist }) => {
      const key = artist.id || profileUrl(artist);
      if (displayedArtists.has(key)) return false;
      displayedArtists.add(key);
      return true;
    });
  }

  function readQuery() {
    const params = new URLSearchParams(location.search);
    return {
      category,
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
    if (query) params.set("q", query);
    if (category === "beats" && genre) params.set("genre", genre);
    const pathname = category === "discover" ? "/" : "/marketplace/" + category;
    return pathname + (params.size ? "?" + params : "");
  }

  function render() {
    if (!listings) return;
    window.MBABeatStore?.stopPreview?.();
    const { category, query } = state;
    const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
    let matches = 0;
    for (const section of sections) {
      const key = section.dataset.section;
      section.hidden = category !== "discover" && category !== key;
      if (section.hidden) continue;
      const items = listings[key].filter((item) => {
        if (category === "beats" && genre && item.release.genre !== genre) return false;
        const text = [...item.keywords, beatCatalog?.get(item.release?.id)?.key].join(" ").toLowerCase();
        return terms.every((term) => text.includes(term));
      });
      const preview = category === "discover" && !query;
      const displayed = preview && key === "beats" ? onePerProducer(items) : items;
      matches += displayed.length;
      const limit = category === "discover" ? previewLimit[key] : visibleCount;
      const host = section.querySelector("[data-items]");
      host.replaceChildren(...displayed.slice(0, limit).map((item, index) => renderCard[key](item, index, key)));
      if (!displayed.length && (!preview || key === "music" || key === "artists")) host.append(element("p", query ? "No matching " + key + "." : empty[key], "market-empty"));
      const all = section.querySelector("[data-category]");
      if (all) all.hidden = category !== "discover" || items.length <= limit;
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
    navigate(state.category, search.value, state.category === "discover");
  });
  search.addEventListener("input", () => {
    state.query = search.value.trim().slice(0, 120);
    visibleCount = 24;
    render();
  });
  window.addEventListener("popstate", () => {
    state = readQuery();
    genre = new URLSearchParams(location.search).get("genre") || "";
    if (genreSelect) genreSelect.value = genre;
    search.value = state.query;
    visibleCount = 24;
    render();
  });

  let genreSelect;
  function setupGenreFilter() {
    const label = element("label", "Genre", "beat-genre");
    genreSelect = element("select");
    genreSelect.append(new Option("All Genres", ""));
    const genres = [...new Set(listings.beats.map(({ release }) => release.genre).filter(Boolean))].sort();
    for (const name of genres) genreSelect.append(new Option(name, name));
    if (!genres.includes(genre)) genre = "";
    genreSelect.value = genre;
    genreSelect.onchange = () => {
      genre = genreSelect.value;
      navigate(category, search.value, false);
    };
    label.append(genreSelect);
    document.querySelector(".market-search").after(label);
  }

  async function init() {
    try {
      const embedded = window.MBA.readInitialCatalog();
      listings = publicListings(embedded || await window.MBA.loadStore());
      if (category === "beats") setupGenreFilter();
      render();
      if ((category === "beats" || category === "discover") && listings.beats.length) {
        window.MBABeatStore.load().then((data) => {
          beatCatalog = data;
          const direct = category === "beats" && new URLSearchParams(location.search).get("beat");
          const listing = direct && listings.beats.find(({ release }) => release.id === direct);
          if (listing) {
            state.query = search.value = listing.release.title;
            const config = data.get(direct);
            if ((config?.licenseOptions || config?.offers)?.length) expandedBeatId = direct;
          }
          render();
        }).catch(() => {});
      }
      if (location.hash === "#market-results") results.scrollIntoView({ block: "start" });
      void window.MBA.trackVisitorEvent({ eventType: "page_view", activity: "Viewed MBA Music Hub", pageType: "marketplace" });
    } catch {
      for (const section of sections) section.hidden = true;
      status.className = "market-empty";
      status.textContent = "Music Hub listings are unavailable right now. Please refresh to try again.";
    }
  }

  void init();
})();
