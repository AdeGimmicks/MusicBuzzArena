(() => {
  let catalog;
  let player;
  const endpoint = (route, params) => "/api/beats/" + route + (params ? "?" + new URLSearchParams(params) : "");
  const currency = (cents) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(cents / 100);
  const formats = { mp3: "MP3", wav: "WAV", stems: "Stems (ZIP)", pdf: "License agreement (PDF)" };

  const zeroDecimal = new Set("bif clp djf gnf jpy kmf krw mga pyg rwf ugx vnd vuv xaf xof xpf".split(" "));

  function priceLabel(pricing, minor = pricing.advertisedTotal, currencyDisplay = "code") {
    const { currency } = pricing;
    return new Intl.NumberFormat("en-US", { style: "currency", currency, currencyDisplay })
      .format(minor / (zeroDecimal.has(currency) ? 1 : 100));
  }

  function beatPriceLabel(pricing, from = false) {
    const base = priceLabel(pricing, pricing.productSubtotal, "symbol");
    const total = priceLabel(pricing, pricing.advertisedTotal, "symbol");
    return `${from ? "Beat price from" : "Beat price"} ${base} · ${total} total before tax`;
  }

  function catalogPrice(release, config) {
    if (config) {
      if (config.sold) return "Exclusive sold";
      const offer = config.offers.filter((item) => !item.waiting)
        .sort((a, b) => a.pricing.advertisedTotal - b.pricing.advertisedTotal)[0];
      return offer ? beatPriceLabel(offer.pricing, true) : "";
    }
    const pricing = release.purchasePricing;
    if (!pricing) return "";
    return release.releaseType === "Beat / Instrumental" ? beatPriceLabel(pricing) : priceLabel(pricing);
  }

  function setCatalogPrice(element, label) {
    if (!element) return;
    element.hidden = !label;
    element.textContent = label;
  }

  async function fillCatalogPrices(container, releases, catalogRequest) {
    const byId = new Map(releases.map((release) => [release.id, release]));
    const apply = (catalog) => {
      for (const element of container.querySelectorAll("[data-catalog-price]")) {
        const release = byId.get(element.dataset.catalogPrice);
        if (!release) continue;
        if (release.releaseType === "Beat / Instrumental" && !catalog) continue;
        setCatalogPrice(element, catalogPrice(release, catalog?.get(release.id)));
      }
    };
    apply(null);
    if (catalogRequest) await catalogRequest.then(apply).catch(() => {});
  }

  function renderPriceBreakdown(container, pricing, subtotalLabel = "Product subtotal") {
    container.replaceChildren();
    if (!pricing) return;
    const list = node("dl", "", container);
    list.className = "purchase-price-breakdown";
    const row = (label, value) => {
      const line = node("div", "", list);
      node("dt", label, line);
      node("dd", typeof value === "number" ? priceLabel(pricing, value) : value, line);
    };
    if (pricing.productSubtotal != null) {
      row(subtotalLabel, pricing.productSubtotal);
      row("Payment Processing Fee (included in advertised price)", pricing.paymentProcessingFee);
      row("Applicable taxes", pricing.taxAmount ?? "Calculated at checkout");
    }
    row("Total Amount Due", pricing.totalAmountDue ?? priceLabel(pricing) + " before applicable taxes");
  }

  async function request(route, params, body) {
    const response = await fetch(endpoint(route, params), body === undefined ? { cache: "no-store" } : {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Beat licensing is unavailable.");
    return data;
  }

  function node(tag, text, parent) {
    const item = document.createElement(tag);
    if (text) item.textContent = text;
    if (parent) parent.append(item);
    return item;
  }

  function modal(title) {
    const dialog = node("dialog", "", document.body);
    dialog.className = "beat-dialog";
    const close = node("button", "Close", dialog);
    close.className = "market-button outline";
    close.type = "button";
    close.onclick = () => dialog.close();
    const heading = node("h2", title, dialog);
    heading.id = "beat-dialog-heading";
    dialog.setAttribute("aria-labelledby", heading.id);
    dialog.addEventListener("close", () => dialog.remove(), { once: true });
    return dialog;
  }

  function renderLicenseForm(container, release, config, buttonClass, collapse) {
    const hide = node("button", "Hide Licenses", container);
    hide.className = "beat-license-collapse";
    hide.type = "button";
    hide.onclick = collapse;
    const form = node("form", "", container);
    const list = node("fieldset", "", form);
    node("legend", "Select your license", list);
    const options = node("div", "", list);
    options.className = "beat-license-options";
    const checkout = node("div", "", form);
    checkout.className = "beat-license-checkout";
    let current;
    const price = node("div", "", checkout);
    price.setAttribute("aria-live", "polite");
    const terms = node("details", "", checkout);
    node("summary", "Full license terms", terms);
    const fullTerms = node("p", "", terms);
    for (const offer of config.licenseOptions || config.offers) {
      const selectable = !offer.waiting && !offer.unavailable;
      const card = node("label", "", options);
      card.className = "beat-license-option";
      const input = node("input", "", card);
      Object.assign(input, { type: "radio", name: "license", value: offer.key, required: true, disabled: !selectable });
      const details = node("span", "", card);
      node("strong", offer.name, details);
      const included = offer.kinds.map((kind) => formats[kind]).join(" + ");
      node("span", included, details);
      if (offer.waiting) node("small", "Available after earlier checkout links expire.", details);
      if (offer.unavailable) node("small", offer.unavailable, details);
      const prices = node("span", "", card);
      prices.className = "beat-license-price-labels";
      node("strong", priceLabel(offer.pricing, offer.pricing.productSubtotal, "symbol") + " beat price", prices);
      if (selectable) node("span", priceLabel(offer.pricing, offer.pricing.advertisedTotal, "symbol") + " total before tax", prices);
      input.onchange = () => {
        current = offer;
        renderPriceBreakdown(price, offer.pricing, "Beat license price");
        accepted.checked = false;
        terms.open = true;
        fullTerms.textContent = offer.terms;
      };
      if (selectable && !list.querySelector("input:checked")) input.checked = true;
    }
    const name = node("label", "Name on license", checkout);
    const buyer = node("input", "", name);
    Object.assign(buyer, { required: true, maxLength: 120, autocomplete: "name" });
    const consent = node("label", "", checkout);
    consent.className = "beat-accept";
    const accepted = node("input", "", consent);
    Object.assign(accepted, { type: "checkbox", required: true });
    consent.append(" I accept the selected license terms.");
    list.querySelector("input:checked")?.onchange();
    if (!current) terms.hidden = true;
    node("p", "The producer retains ownership of the instrumental. The buyer may use the files within the selected license terms and may not resell or redistribute the instrumental or source files on their own.", terms);
    const message = node("p", "", checkout);
    message.setAttribute("role", "status");
    const submit = node("button", "Proceed to Checkout", checkout);
    submit.className = buttonClass;
    submit.disabled = !current;
    form.onsubmit = async (event) => {
      event.preventDefault();
      if (!current) return;
      submit.disabled = true;
      message.textContent = "Opening secure checkout…";
      try {
        const result = await request("checkout", null, { releaseId: release.id, license: current.key,
          revision: config.revision, buyer: buyer.value, accepted: accepted.checked, pricing: current.pricing });
        location.assign(result.url);
      } catch (error) {
        message.textContent = error.message;
        submit.disabled = false;
      }
    };
  }

  async function receipt() {
    const query = new URLSearchParams(location.search);
    const purchase = query.get("purchase");
    const cancelled = query.get("cancelled");
    if (!purchase && !cancelled) return;
    const params = { order: purchase || cancelled, access: location.hash.slice(1), session_id: query.get("session_id") || "" };
    if (cancelled) {
      await request("cancel", params, {});
      history.replaceState(null, "", "/marketplace/beats");
      return;
    }

    const dialog = modal("Your beat purchase");
    const status = node("p", "Verifying payment…", dialog);
    status.setAttribute("role", "status");
    dialog.showModal();
    try {
      const result = await request("receipt", params);
      status.textContent = result.title + " · " + result.license;
      renderPriceBreakdown(node("div", "", dialog), result.pricing, "Beat license price");
      for (const kind of ["pdf", ...result.kinds]) {
        const link = node("a", "Download " + formats[kind], dialog);
        link.className = "market-button outline";
        link.referrerPolicy = "no-referrer";
        link.href = endpoint("file", { order: params.order, access: params.access, kind });
      }
      node("p", "Keep this page link to access your purchase again.", dialog);
    } catch (error) { status.textContent = error.message; }
  }

  function browserId() {
    try {
      const key = "mba:beat-listener";
      let id = localStorage.getItem(key);
      if (!id) {
        id = crypto.randomUUID();
        localStorage.setItem(key, id);
      }
      return id;
    } catch {
      return "";
    }
  }

  function playback(release, audio) {
    const previewUrl = endpoint("preview", { release: release.id });
    let firstPlay = true;
    let fullUrl = "";
    audio.src = previewUrl;

    function usePreview() {
      if (!fullUrl) return;
      URL.revokeObjectURL(fullUrl);
      fullUrl = "";
      audio.src = previewUrl;
    }
    let position = 0;
    audio.addEventListener("timeupdate", () => {
      if (fullUrl && !audio.seeking) position = audio.currentTime;
    });
    audio.addEventListener("seeking", () => {
      if (fullUrl && Math.abs(audio.currentTime - position) > 0.75) audio.currentTime = position;
    });
    audio.addEventListener("ended", usePreview);

    return {
      get full() { return Boolean(fullUrl); },
      get label() { return fullUrl || (firstPlay && release.allowComplimentaryFullListen === true) ? "Listen" : "Preview"; },
      async play() {
        if (firstPlay && release.allowComplimentaryFullListen === true) {
          firstPlay = false;
          const browser = browserId();
          if (browser) {
            try {
              const claim = await request("full-listen", { release: release.id }, { browser });
              if (claim.available) {
                const response = await fetch(endpoint("full-listen", { release: release.id, browser, token: claim.token }), { cache: "no-store" });
                if (response.ok && response.headers.get("Content-Type")?.startsWith("audio/")) {
                  fullUrl = URL.createObjectURL(await response.blob());
                  audio.src = fullUrl;
                }
              }
            } catch {
              // A failed complimentary listen falls back to the short preview.
            }
          }
        }
        try {
          await audio.play();
        } catch (error) {
          if (!fullUrl || error.name === "NotAllowedError") throw error;
          usePreview();
          await audio.play();
        }
      },
      dispose() {
        audio.pause();
        usePreview();
      },
    };
  }

  window.MBABeatStore = {
    load({ refresh = false } = {}) {
      if (refresh) catalog = undefined;
      if (!catalog) {
        const pending = request("catalog").then((data) =>
          new Map(data.beats.map((beat) => [beat.releaseId, beat])));
        catalog = pending;
        pending.catch(() => { if (catalog === pending) catalog = undefined; });
      }
      return catalog;
    },
    async loadRelease(releaseId) {
      const { beats } = await request("catalog", { release: releaseId });
      return beats[0];
    },
    currency, renderLicenseForm, playback, priceLabel, renderPriceBreakdown, catalogPrice, fillCatalogPrices,
    stopPreview() {
      const active = player;
      if (!active) return;
      active.audio.pause();
      // An outstanding full-listen request can still start audio after this call.
      if (active.starting) {
        active.audio.addEventListener("play", () => active.audio.pause(), { once: true });
      }
      active.playback.dispose();
    },
    async preview(release, button) {
      if (player?.starting) return;
      if (player?.button === button && !player.audio.paused) { player.audio.pause(); return; }
      if (player?.button !== button) {
        player?.playback.dispose();
        const audio = new Audio();
        const listener = playback(release, audio);
        player = { audio, button, playback: listener };
        audio.addEventListener("play", () => { button.textContent = "Pause"; });
        audio.addEventListener("pause", () => { button.textContent = listener.label; });
        audio.addEventListener("ended", () => { button.textContent = "Preview"; });
      }
      player.starting = true;
      button.disabled = true;
      try {
        await player.playback.play();
      } catch (error) {
        button.textContent = error.name === "NotAllowedError" ? player.playback.label : "Preview unavailable";
      } finally {
        player.starting = false;
        button.disabled = false;
      }
    },
  };

  if (document.body.dataset.musicHubCategory === "beats") void receipt().catch(() => {});
})();
