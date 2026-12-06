(() => {
  const script = document.currentScript;
  let page = script.dataset.page;
  let choice = script.dataset.choice;
  let tracking = false;
  let busy = false;
  let lastInteraction = 0;
  let fastInteractions = 0;
  let visibleSince = 0;
  let visibleTotal = 0;
  let verificationWidget;
  let verificationContainer;
  let linkObserver;
  let linkTimer;
  let heartbeat;
  let linkGeneration = 0;
  const signal = { moves: 0, touches: 0, scrolls: 0, links: 0, navigation: 0, rapid: false, webdriver: navigator.webdriver === true };
  const directLinks = new Map();
  const selector = "a[data-platform-key][data-release-id][href]";

  function post(route, data = {}, keepalive = false) {
    return fetch(`/api/traffic/${route}`, {
      method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...data, page }), keepalive,
    }).then(async (response) => {
      if (!response.ok) throw new Error("Traffic verification unavailable");
      return response.json();
    });
  }

  const panel = document.createElement("dialog");
  panel.id = "mba-traffic-consent";
  panel.setAttribute("aria-label", "Optional traffic verification");
  panel.innerHTML = `
    <form>
      <h2>Optional traffic verification</h2>
      <p>Help us measure advertising traffic and detect automation. With permission, we use visitor cookies, IP-based network information, interaction counts and Cloudflare Turnstile when configured.</p>
      <p><a href="/privacy.html">Privacy policy</a></p>
      <p role="status"></p>
      <div>
        <button type="button" data-choice="no">Decline</button>
        <button type="button" data-choice="yes">Allow monitoring</button>
        <button type="button" data-close>Close</button>
      </div>
    </form>`;
  const settings = document.createElement("button");
  settings.type = "button";
  settings.className = "mba-traffic-settings";
  settings.textContent = "Traffic privacy choices";
  const status = panel.querySelector("[role=status]");
  settings.addEventListener("click", () => {
    status.textContent = choice === "yes" ? "Monitoring is allowed." : "Monitoring is off.";
    panel.showModal();
  });
  panel.querySelector("[data-close]").addEventListener("click", () => panel.close());
  const style = document.createElement("link");
  style.rel = "stylesheet";
  style.href = "/traffic.css";
  document.head.append(style);
  document.body.append(panel);
  (document.querySelector("footer") || document.body).append(settings);
  if (choice === "ask" && !navigator.globalPrivacyControl) {
    const notice = document.createElement("aside");
    notice.className = "mba-traffic-notice";
    notice.setAttribute("aria-label", "Optional traffic verification");
    const description = document.createElement("span");
    description.textContent = "Help MusicBusiness Arena measure genuine traffic.";
    const dismiss = document.createElement("button");
    dismiss.type = "button";
    dismiss.textContent = "Decline";
    dismiss.addEventListener("click", () => choose("no"));
    const options = document.createElement("button");
    options.type = "button";
    options.textContent = "Privacy choices";
    options.addEventListener("click", () => settings.click());
    notice.append(description, dismiss, options);
    document.body.append(notice);
  }

  function visibleTime() {
    return Math.floor((visibleTotal + (visibleSince ? performance.now() - visibleSince : 0)) / 1000);
  }

  function summarize() {
    if (tracking) post("behavior", { ...signal, activeSeconds: visibleTime() }, true).catch(() => {});
  }

  function interaction(key, event) {
    if (!tracking || !event.isTrusted) return;
    signal[key]++;
    if (key !== "links" && key !== "touches") return;
    const now = performance.now();
    if (key === "links" && signal.firstLinkSeconds === undefined) signal.firstLinkSeconds = Math.floor(now / 1000);
    if (lastInteraction && now - lastInteraction < 140) fastInteractions++;
    else fastInteractions = 0;
    if (fastInteractions >= 5) signal.rapid = true;
    lastInteraction = now;
  }

  let lastMove = 0;
  document.addEventListener("pointermove", (event) => {
    if (performance.now() - lastMove < 250) return;
    lastMove = performance.now();
    interaction("moves", event);
  }, { passive: true });
  document.addEventListener("touchstart", (event) => interaction("touches", event), { passive: true });
  let lastScroll = 0;
  document.addEventListener("scroll", (event) => {
    if (performance.now() - lastScroll < 250) return;
    lastScroll = performance.now();
    interaction("scrolls", event);
  }, { passive: true, capture: true });
  document.addEventListener("click", (event) => {
    const anchor = event.target.closest?.("a[href]");
    if (!anchor) return;
    interaction("links", event);
    if (event.isTrusted && tracking && anchor.origin === location.origin && !anchor.pathname.startsWith("/traffic-out/")) signal.navigation++;
  }, true);
  document.addEventListener("visibilitychange", () => {
    if (!tracking) return;
    if (document.hidden) {
      if (visibleSince) visibleTotal += performance.now() - visibleSince;
      visibleSince = 0;
      summarize();
    } else visibleSince = performance.now();
  });
  window.addEventListener("pagehide", summarize);

  // The original app's click handlers keep their original analytics. Only the navigation URL is replaced.
  async function mint() {
    for (const anchor of directLinks.keys()) if (!anchor.isConnected) directLinks.delete(anchor);
    const generation = linkGeneration;
    const anchors = [...document.querySelectorAll(selector)].filter((anchor) => !directLinks.has(anchor)).slice(0, 60);
    if (!tracking || !anchors.length) return;
    const links = anchors.map((anchor) => ({ releaseId: anchor.dataset.releaseId, platform: anchor.dataset.platformKey, url: anchor.href }));
    try {
      const result = await post("links", { links });
      if (!tracking || generation !== linkGeneration) return;
      result.links.forEach((route, index) => {
        const anchor = anchors[index];
        if (anchor.isConnected && !directLinks.has(anchor) && anchor.href === links[index].url && route?.startsWith("/traffic-out/")) {
          directLinks.set(anchor, { url: anchor.getAttribute("href"), expires: Date.now() + 115 * 60000 });
          anchor.href = route;
        }
      });
    } catch {}
  }

  function restoreLinks() {
    for (const [anchor, original] of directLinks) anchor.setAttribute("href", original.url);
    directLinks.clear();
  }

  function restoreExpired(event) {
    const anchor = event.target.closest?.(selector);
    const original = directLinks.get(anchor);
    if (original && Date.now() >= original.expires) {
      anchor.setAttribute("href", original.url);
      directLinks.delete(anchor);
    }
  }
  for (const event of ["pointerdown", "click", "auxclick", "contextmenu"]) document.addEventListener(event, restoreExpired, true);

  function recordActivation(event) {
    if (!tracking || !event.isTrusted || event.defaultPrevented || ![0, 1].includes(event.button)) return;
    const anchor = event.target.closest?.(selector);
    if (!directLinks.has(anchor) || !anchor.pathname.startsWith("/traffic-out/") || !crypto.randomUUID) return;
    const original = anchor.href;
    const url = new URL(original);
    url.search = "";
    const activation = crypto.randomUUID();
    url.searchParams.set("activation", activation);
    anchor.href = url.href;
    post("click", { activation, token: url.pathname.slice("/traffic-out/".length) }, true).catch(() => {});
    setTimeout(() => {
      if (anchor.href === url.href) {
        url.search = "";
        anchor.href = url.href;
      }
    }, 0);
  }
  document.addEventListener("click", recordActivation);
  document.addEventListener("auxclick", recordActivation);

  function loadTurnstile(config) {
    if (!config.sitekey) return;
    const container = document.createElement("div");
    verificationContainer = container;
    container.className = "mba-traffic-turnstile";
    document.body.append(container);
    const library = document.createElement("script");
    library.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
    library.defer = true;
    library.addEventListener("load", () => {
      if (!tracking || !container.isConnected || !window.turnstile) return;
      window.turnstile.ready(() => {
        if (!tracking || !container.isConnected) return;
        verificationWidget = window.turnstile.render(container, {
          sitekey: config.sitekey, action: config.action, cData: config.sessionId, retry: "never",
          callback: (token) => { if (tracking && container.isConnected) post("verify", { token }).catch(() => {}); },
        });
      });
    }, { once: true });
    document.head.append(library);
  }

  async function start(consent) {
    if (navigator.globalPrivacyControl) return;
    const config = await post("start", { consent });
    page = config.page;
    if (tracking) return;
    tracking = true;
    visibleSince = document.hidden ? 0 : performance.now();
    loadTurnstile(config);
    summarize();
    heartbeat = setInterval(summarize, 10000);
    void mint();
    linkObserver = new MutationObserver((changes) => {
      if (!changes.some((change) => [...change.addedNodes].some((node) => node.nodeType === 1 &&
        (node.matches(selector) || node.querySelector(selector))))) return;
      clearTimeout(linkTimer);
      linkTimer = setTimeout(mint, 90);
    });
    linkObserver.observe(document.body, { childList: true, subtree: true });
  }

  function stop() {
    tracking = false;
    linkGeneration++;
    linkObserver?.disconnect();
    clearInterval(heartbeat);
    clearTimeout(linkTimer);
    restoreLinks();
    if (verificationWidget !== undefined) window.turnstile?.remove(verificationWidget);
    verificationWidget = undefined;
    verificationContainer?.remove();
    verificationContainer = undefined;
    visibleSince = 0;
    visibleTotal = 0;
  }

  async function choose(next) {
    if (busy) return;
    busy = true;
    try {
      if (next === "yes") {
        if (navigator.globalPrivacyControl) {
          status.textContent = "Your browser’s Global Privacy Control keeps monitoring off.";
          return;
        }
        await start(true);
      } else {
        stop();
        await post("opt-out");
      }
      choice = next;
      document.querySelector(".mba-traffic-notice")?.remove();
      panel.close();
    } catch {
      status.textContent = "Your choice could not be saved. Please try again.";
      if (!panel.open) panel.showModal();
    } finally {
      busy = false;
    }
  }

  panel.querySelectorAll("[data-choice]").forEach((button) => {
    button.addEventListener("click", () => choose(button.dataset.choice));
  });
  if (choice === "yes") {
    busy = true;
    start(false).catch(() => {}).finally(() => { busy = false; });
  }
})();
