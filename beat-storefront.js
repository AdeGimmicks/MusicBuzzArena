(() => {
  let catalog;
  let player;
  const endpoint = (route, params) => "/api/beats/" + route + (params ? "?" + new URLSearchParams(params) : "");
  const currency = (cents) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(cents / 100);
  const formats = { mp3: "MP3", wav: "WAV", stems: "Stems (ZIP)", pdf: "License agreement (PDF)" };

  const tierDescriptions = {
    "Non-exclusive use in one original song, up to 50,000 streams.": "Up to 50,000 streams",
    "Non-exclusive use in one original song, up to 250,000 streams.": "Up to 250,000 streams",
    "Non-exclusive use in one original song, with unlimited streams.": "Unlimited streams",
  };

  async function request(route, params, body) {
    const response = await fetch(endpoint(route, params), body === undefined ? {} : {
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
    const price = node("strong", "", checkout);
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
      const included = offer.kinds.map((kind) => kind === "stems" ? "STEMS" : formats[kind]);
      const includesAvailableStems = offer.key === "unlimited" || offer.key === "exclusive";
      if (offer.key === "exclusive" && offer.unavailable) included.push("All available files");
      if (includesAvailableStems && !offer.kinds.includes("stems")) included.push("STEMS (when available)");
      node("span", included.join(" + "), details);
      node("span", Object.hasOwn(tierDescriptions, offer.terms) ? tierDescriptions[offer.terms] : offer.terms, details);
      if (offer.waiting) node("small", "Available after earlier checkout links expire.", details);
      if (offer.unavailable) node("small", offer.unavailable, details);
      node("strong", currency(offer.cents), card);
      input.onchange = () => {
        current = offer;
        price.textContent = "Total " + currency(offer.cents);
        terms.open = false;
        fullTerms.textContent = offer.terms;
      };
      if (!current && selectable) { input.checked = true; input.onchange(); }
    }
    const name = node("label", "Name on license", checkout);
    const buyer = node("input", "", name);
    Object.assign(buyer, { required: true, maxLength: 120, autocomplete: "name" });
    const consent = node("label", "", checkout);
    consent.className = "beat-accept";
    const accepted = node("input", "", consent);
    Object.assign(accepted, { type: "checkbox", required: true });
    consent.append(" I accept the selected license terms.");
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
          revision: config.revision, buyer: buyer.value, accepted: accepted.checked });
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
      for (const kind of ["pdf", ...result.kinds]) {
        const link = node("a", "Download " + formats[kind], dialog);
        link.className = "market-button outline";
        link.referrerPolicy = "no-referrer";
        link.href = endpoint("file", { order: params.order, access: params.access, kind });
      }
      node("p", "Keep this page link to access your purchase again.", dialog);
    } catch (error) { status.textContent = error.message; }
  }

  window.MBABeatStore = {
    load() {
      catalog ??= request("catalog")
        .then((data) => new Map(data.beats.map((beat) => [beat.releaseId, beat])))
        .catch((error) => {
          catalog = undefined;
          throw error;
        });
      return catalog;
    },
    currency, renderLicenseForm,
    preview(release, button) {
      if (player?.button === button && !player.audio.paused) { player.audio.pause(); return; }
      player?.audio.pause();
      const audio = new Audio(endpoint("preview", { release: release.id }));
      player = { audio, button };
      audio.addEventListener("play", () => { button.textContent = "Pause"; });
      audio.addEventListener("pause", () => { button.textContent = "Preview"; });
      audio.addEventListener("ended", () => { button.textContent = "Preview"; });
      audio.play().catch(() => { button.textContent = "Preview unavailable"; });
    },
  };

  if (document.body.dataset.musicHubCategory === "beats") void receipt().catch(() => {});
})();
