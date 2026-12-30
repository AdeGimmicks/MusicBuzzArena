/* ===================================================
   PAID DOWNLOAD PAGE SCRIPT

   CODE OWNER GUIDE

   Controls 30-second preview playback, Stripe checkout start, download status, and one-time download button behavior.
   Used by: download.html.
   Does not control dashboard editing.
=================================================== */

(function () {
  /* ===================================================
     DOWNLOAD PAGE ELEMENTS AND URL STATE

     Collects the download page, checkout query values, and
     current preview audio player state.

     Used by:
     - download.html
  =================================================== */
  const page = document.getElementById("downloadPage");
  const params = new URLSearchParams(window.location.search);
  const queryReleaseId = params.get("release");
  const checkoutState = params.get("checkout");
  const checkoutSessionId = params.get("session_id");
  const supportState = params.get("support");
  const supportSessionId = params.get("support_session_id");
  const PREVIEW_LIMIT_SECONDS = 30;
  let previewAudio = null;
  let previewStopTimer = null;

  /* ===================================================
     DOWNLOAD PAGE HELPERS

     Formats safe text, money, release dates, preview times,
     clean links, and file names.
  =================================================== */
  function escapeHtml(value) {
    return String(value || "")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;")
      .replaceAll("'", "&#039;");
  }

  function money(amount, currency) {
    const code = String(currency || "usd").toUpperCase();
    const value = Number(amount || 0.99);
    return `${code} ${Number.isFinite(value) ? value.toFixed(2) : "0.99"}`;
  }

  function releaseDateLabel(release) {
    if (!release.releaseDate) return "Release date will appear here";
    const date = new Date(release.releaseDate);
    if (Number.isNaN(date.getTime())) return release.releaseDate;
    return date.toLocaleDateString(undefined, { month: "long", day: "numeric", year: "numeric" });
  }

  function formatTime(value) {
    const seconds = Math.max(0, Math.floor(Number(value) || 0));
    return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
  }

  function approvedReleases(store) {
    return (store.releases || []).filter((release) => release.status === "approved");
  }

  function slugify(value) {
    return String(value || "song")
      .toLowerCase()
      .replace(/[^a-z0-9._-]+/g, "-")
      .replace(/-+/g, "-")
      .replace(/^-|-$/g, "");
  }

  function artistSlug(artist) {
    return slugify(artist?.slug || artist?.handle || artist?.name || artist?.id || "artist");
  }

  function releaseSlug(release) {
    return slugify(release?.slug || release?.title || release?.id || "song");
  }

  function releasePublicUrl(type, release, artist) {
    const artistPart = artistSlug(artist);
    const releasePart = releaseSlug(release);
    return artistPart ? `/${type}/${artistPart}/${releasePart}` : `/${type}/${releasePart}`;
  }

  function releaseSlugFromPath() {
    const parts = window.location.pathname.split("/").filter(Boolean);
    if (parts[0] !== "download" && parts[0] !== "listen") return "";
    return parts.length >= 3 ? parts[2] : parts[1] || "";
  }

  function artistSlugFromPath() {
    const parts = window.location.pathname.split("/").filter(Boolean);
    if (parts[0] !== "download" && parts[0] !== "listen") return "";
    return parts.length >= 3 ? parts[1] : "";
  }

  /* ===================================================
     RELEASE LOOKUP

     Finds the song or release being purchased from the URL.
     Supports older query links and newer clean links.
  =================================================== */
  function selectedRelease(store) {
    const releases = approvedReleases(store);
    const pathReleaseSlug = releaseSlugFromPath();
    const pathArtistSlug = artistSlugFromPath();
    const pathArtist = pathArtistSlug
      ? (store.artists || []).find((artist) => artistSlug(artist) === pathArtistSlug)
      : null;
    return (
      releases.find((release) => release.id === queryReleaseId) ||
      releases.find((release) => {
        if (releaseSlug(release) !== pathReleaseSlug) return false;
        return pathArtist ? release.artistId === pathArtist.id : true;
      }) ||
      null
    );
  }

  function selectedArtist(store, release) {
    return (store.artists || []).find((artist) => artist.id === release?.artistId) || {};
  }

  function renderEmpty() {
    page.innerHTML = `
      <div class="download-empty">
        <p class="download-eyebrow">MusicBusiness Arena</p>
        <h1>No release selected</h1>
        <p>Approved songs will be available for paid download here.</p>
        <a class="pay-now-button" href="/home">Back to Home</a>
      </div>
    `;
  }

  function downloadStatusUrl(releaseId) {
    const query = new URLSearchParams({
      release: releaseId || "",
      session_id: checkoutSessionId || "",
    });
    return `/api/download-status?${query.toString()}`;
  }

  function claimDownloadUrl(releaseId) {
    const query = new URLSearchParams({
      release: releaseId || "",
      session_id: checkoutSessionId || "",
    });
    return `/api/claim-download?${query.toString()}`;
  }

  function filenameFromResponse(response, release) {
    const disposition = response.headers.get("Content-Disposition") || "";
    const match = disposition.match(/filename="([^"]+)"/);
    return match?.[1] || `${String(release.title || "song").replace(/[^a-z0-9._-]+/gi, "-")}.mp3`;
  }

  async function loadDownloadState(releaseId) {
    if (checkoutState !== "success" || !checkoutSessionId) return null;
    const response = await fetch(downloadStatusUrl(releaseId));
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || "Unable to verify this purchase.");
    return data;
  }

  async function loadSupportState() {
    if (supportState !== "success" || !supportSessionId) return null;
    const response = await fetch(`/api/support-status?session_id=${encodeURIComponent(supportSessionId)}`);
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || "Unable to verify this support payment.");
    return data;
  }

  function renderDownloadAction(release, isSuccess, downloadState, price) {
    if (!isSuccess && release.licensedBeat) {
      return `<button class="pay-now-button" id="chooseBeatLicense" type="button" aria-expanded="false" aria-controls="beatLicensePanel">Choose Beat License</button>`;
    }
    if (!isSuccess) {
      return `<button class="pay-now-button" id="payNowButton" type="button"><span class="download-button-icon" aria-hidden="true">&#8595;</span> Buy &amp; Download — ${escapeHtml(price)}</button>`;
    }
    if (!checkoutSessionId) return `<button class="download-file-button" type="button" disabled>Download unavailable</button>`;
    if (downloadState?.downloaded) return `<button class="download-file-button" type="button" disabled>Downloaded ✓</button>`;
    return `<button class="download-file-button" id="downloadFileButton" type="button"><span class="download-button-icon" aria-hidden="true">&#8595;</span> Download Song File</button>`;
  }

  function downloadStatusText(isSuccess, isCancelled, downloadState) {
    if (downloadState?.downloaded) return "Thank you, this song has already been downloaded for this purchase.";
    if (isSuccess && !checkoutSessionId) return "Unable to verify this purchase. Please use the Stripe success link.";
    if (isSuccess) return "Payment complete. Your song file is ready.";
    if (isCancelled) return "Payment was cancelled. You can try again.";
    return "Own the high-quality audio file on your device.";
  }

  function renderStreamingLinks(release) {
    const definitions = Array.isArray(window.STREAMING_LINKS)
      ? window.STREAMING_LINKS
      : typeof STREAMING_LINKS !== "undefined"
        ? STREAMING_LINKS
        : [];
    const links = definitions
      .filter(([, key]) => release.streaming?.[key])
      .map(([label, key, icon]) => `
        <a class="download-platform-link" href="${escapeHtml(release.streaming[key])}" target="_blank" rel="noopener noreferrer" data-release-id="${escapeHtml(release.id)}" data-platform-key="${escapeHtml(key)}" data-platform-name="${escapeHtml(label)}">
          <img src="${escapeHtml(icon)}" alt="" />
          <span>${escapeHtml(label)}</span>
        </a>
      `)
      .join("");

    if (!links) return "";
    return `
      <section class="download-streaming-panel" aria-labelledby="streamingHeading">
        <div class="download-section-heading">
          <span class="download-section-icon" aria-hidden="true">&#9835;</span>
          <div>
            <h2 id="streamingHeading">Listen on Streaming Platforms</h2>
            <p>Also available on major streaming platforms.</p>
          </div>
        </div>
        <div class="download-platform-grid">${links}</div>
      </section>
    `;
  }

  /* ===================================================
     PAID DOWNLOAD SCREEN

     Renders artwork, title, price, preview player, Pay Now,
     streaming links, and post-payment download state.
  =================================================== */
  function renderPage(release, artist, downloadState = null) {
    const artistName = artist.name || release.artistName || "Independent Artist";
    const artwork = release.cover || artist.photo || "Mba Logos/MusicBusiness Logo.png";
    const isSuccess = checkoutState === "success";
    const isCancelled = checkoutState === "cancelled";
    const pricing = isSuccess ? downloadState?.pricing : release.purchasePricing;
    const price = pricing ? window.MBABeatStore.priceLabel(pricing, pricing.totalAmountDue ?? pricing.advertisedTotal) : "";
    const isBeat = release.releaseType === "Beat / Instrumental";
    const headlinePrice = isBeat && !isSuccess ? "" : price;
    const supportMessage = supportState === "cancelled"
      ? "Support payment was cancelled. You can choose another amount whenever you are ready."
      : supportState === "success" && supportSessionId
        ? "Verifying your support payment…"
        : "Your support goes directly toward the artist's work.";

    page.innerHTML = `
      <div class="download-storefront">
        <article class="download-card${release.licensedBeat ? " download-beat-card" : ""}">
          <div class="download-artwork-wrap">
          <img class="download-artwork" src="${escapeHtml(artwork)}" alt="${escapeHtml(release.title)} artwork" />
          </div>
          <div class="download-info">
            <p class="download-eyebrow">Paid Download</p>
            <div class="download-title-row">
              <div>
                <h1>${escapeHtml(release.title || "Untitled Song")}</h1>
                <p class="download-subtitle">${escapeHtml(artistName)} · ${escapeHtml(releaseDateLabel(release))}</p>
              </div>
              ${headlinePrice ? `<p class="download-price">${escapeHtml(headlinePrice)}</p>` : ""}
            </div>
            ${renderPreview(release)}
            <div class="download-notice">
              <span aria-hidden="true">i</span>
              <p>${release.licensedBeat
                ? "Choose a license to download the full beat in the included formats."
                : "This preview stops after 30 seconds. Buy and download the song to hear it in full, or listen on a streaming platform below."}</p>
            </div>
            <div id="downloadPriceBreakdown"></div>
            <div class="download-actions">
              ${renderDownloadAction(release, isSuccess, downloadState, price)}
              <button class="download-secondary-link" id="supportScrollButton" type="button"><span aria-hidden="true">&#9829;</span> Support ${escapeHtml(artistName)}</button>
            </div>
            ${release.licensedBeat && !isSuccess ? '<section class="beat-license-panel" id="beatLicensePanel" aria-label="Beat licenses" hidden></section>' : ""}
            <p class="download-status ${isSuccess ? "is-success" : isCancelled ? "is-error" : ""}" id="downloadStatus">
              ${release.licensedBeat && !isSuccess ? "" : downloadStatusText(isSuccess, isCancelled, downloadState)}
            </p>
          </div>
        </article>

        <div class="download-lower-grid ${release.streaming && Object.values(release.streaming).some(Boolean) ? "" : "is-single"}">
          <section class="download-support-panel" id="supportArtist" aria-labelledby="supportHeading">
            <div class="download-section-heading">
              <span class="download-support-heart" aria-hidden="true">&#9829;</span>
              <div>
                <h2 id="supportHeading">Support ${escapeHtml(artistName)}</h2>
                <p>Enjoying this song? Support the artist with any amount you wish.</p>
              </div>
            </div>
            <form class="download-support-form" id="supportForm">
              <div class="download-support-presets" aria-label="Choose a support amount">
                <button type="button" data-support-amount="1">$1</button>
                <button type="button" data-support-amount="5">$5</button>
                <button type="button" data-support-amount="10">$10</button>
                <button type="button" data-support-amount="25">$25</button>
              </div>
              <p class="download-support-custom-label">Or enter a custom amount</p>
              <div class="download-support-checkout-row">
                <label class="download-support-amount">
                  <span aria-hidden="true">$</span>
                  <span class="sr-only">Custom support amount in US dollars</span>
                  <input id="supportAmount" name="amount" type="number" inputmode="decimal" min="1" step="0.01" value="5.00" aria-label="Custom support amount in US dollars" required />
                </label>
                <button class="download-support-button" id="supportButton" type="submit">Support Now</button>
              </div>
            </form>
            <p class="download-support-status ${supportState === "cancelled" ? "is-error" : ""}" id="supportStatus">${escapeHtml(supportMessage)}</p>
          </section>
          ${renderStreamingLinks(release)}
        </div>
      </div>
    `;

    if (pricing && (!release.licensedBeat || isSuccess)) {
      window.MBABeatStore.renderPriceBreakdown(page.querySelector("#downloadPriceBreakdown"), pricing,
        isBeat ? "Beat price" : "Product subtotal");
    }
    setupPreview(release);
    setupBeatLicenses(release);
    setupCheckout(release);
    setupPaidDownload(release);
    setupSupport(release);
    setupSupportScroll();
    setupStreamingTracking(release, artist);
  }

  function setupBeatLicenses(release) {
    const button = page.querySelector("#chooseBeatLicense");
    if (!button) return;
    const panel = page.querySelector("#beatLicensePanel");
    const store = window.MBABeatStore;
    const loadOptions = () => store.loadRelease(release.id);
    function setExpanded(expanded) {
      panel.hidden = !expanded;
      button.setAttribute("aria-expanded", String(expanded));
      button.textContent = expanded ? "Hide Licenses" : "Choose Beat License";
    }

    button.addEventListener("click", async () => {
      setExpanded(panel.hidden);
      if (panel.hidden) return;

      const status = document.createElement("p");
      status.setAttribute("role", "status");
      status.textContent = "Getting license options…";
      panel.replaceChildren(status);

      try {
        const config = await loadOptions();
        if (panel.hidden || panel.firstChild !== status) return;
        if (!(config?.licenseOptions || config?.offers)?.length) {
          status.textContent = config?.sold ? "The exclusive license has been sold." : "No licenses are currently available.";
          return;
        }

        panel.replaceChildren();
        store.renderLicenseForm(panel, release, config, "pay-now-button", () => {
          setExpanded(false);
          button.focus();
        });
      } catch {
        status.textContent = "License options could not be loaded. Close and reopen to try again.";
      }
    });
  }

  /* ===================================================
     30-SECOND PREVIEW PLAYER

     Allows repeatable 30-second previews, clamps playback to the
     configured preview window, and prevents seeking past the limit.
  =================================================== */
  function renderPreview(release) {
    if (!release.audioUrl) {
      return `<div class="preview-panel"><p>No preview audio is available for this release yet.</p></div>`;
    }

    return `
      <div class="preview-panel">
        <div class="preview-heading">
          <p id="beatPreviewHeading">${release.licensedBeat && release.allowComplimentaryFullListen ? "One free full listen, then short previews" : "Listen to a <strong>30-second preview</strong>"}</p>
          <span id="beatPreviewReplay">${release.licensedBeat && release.allowComplimentaryFullListen ? "One full play per browser" : "Replay anytime"}</span>
        </div>
        <div class="preview-controls">
          <button class="preview-play-button" id="previewButton" type="button" aria-label="Play song"><span aria-hidden="true">&#9654;</span></button>
          <span class="preview-time" id="previewCurrent">0:00</span>
          <div class="preview-track" id="previewTrack" role="progressbar" aria-label="Song progress" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0"><span id="previewFill"></span></div>
          <span class="preview-time" id="previewDuration">0:00</span>
          <label class="preview-volume">
            <span aria-hidden="true">&#9835;</span>
            <span class="sr-only">Volume</span>
            <input id="previewVolume" type="range" min="0" max="1" value="0.8" step="0.05" />
          </label>
        </div>
      </div>
    `;
  }

  function setupPreview(release) {
    const button = document.getElementById("previewButton");
    const track = document.getElementById("previewTrack");
    const fill = document.getElementById("previewFill");
    const currentLabel = document.getElementById("previewCurrent");
    const durationLabel = document.getElementById("previewDuration");
    const volume = document.getElementById("previewVolume");
    if (!button || !track || !fill || !currentLabel || !durationLabel || !release.audioUrl) return;

    if (previewAudio) {
      previewAudio.pause();
      previewAudio = null;
    }

    if (previewStopTimer) {
      window.clearTimeout(previewStopTimer);
      previewStopTimer = null;
    }
    const recordPlayback = (audio) => audio.addEventListener("playing", () => {
      const beat = release.releaseType === "Beat / Instrumental";
      window.MBA?.trackVisitorEvent({ eventType: beat ? "beat_preview" : "music_preview",
        activity: beat ? "Played beat preview" : "Played music preview",
        artistId: release.artistId, artistName: release.artistName, releaseId: release.id, releaseTitle: release.title });
    }, { once: true });
    if (release.licensedBeat) {
      const audio = new Audio();
      recordPlayback(audio);
      previewAudio = audio;
      audio.preload = "metadata";
      audio.playsInline = true;
      audio.volume = Number(volume?.value || 0.8);
      const playback = window.MBABeatStore.playback(release, audio);
      const update = () => {
        const duration = Number.isFinite(audio.duration) ? audio.duration : 0;
        const percent = duration ? Math.min(100, (audio.currentTime / duration) * 100) : 0;
        fill.style.width = `${percent}%`;
        track.setAttribute("aria-valuenow", String(Math.round(percent)));
        currentLabel.textContent = formatTime(audio.currentTime);
        durationLabel.textContent = formatTime(duration);
      };
      for (const event of ["timeupdate", "loadedmetadata", "emptied"]) audio.addEventListener(event, update);
      const setPlaying = (playing) => {
        button.firstElementChild.textContent = playing ? "❚❚" : "▶";
        button.setAttribute("aria-label", playing ? "Pause beat" : "Play beat");
      };
      audio.addEventListener("play", () => setPlaying(true));
      audio.addEventListener("pause", () => setPlaying(false));
      const setPreviewLabel = () => {
        document.getElementById("beatPreviewHeading").textContent = "Listen to the short preview";
        document.getElementById("beatPreviewReplay").textContent = "Replay anytime";
      };
      audio.addEventListener("ended", () => {
        setPlaying(false);
        setPreviewLabel();
      });
      volume?.addEventListener("input", () => { audio.volume = Number(volume.value); });
      button.onclick = async () => {
        if (!audio.paused) { audio.pause(); return; }
        button.disabled = true;
        try {
          await playback.play();
          if (!playback.full && release.allowComplimentaryFullListen) setPreviewLabel();
        } catch {
          const status = document.getElementById("downloadStatus");
          if (status) status.textContent = "Playback could not start. Click Play to try again.";
        } finally {
          button.disabled = false;
        }
      };
      setPlaying(false);
      return;
    }

    previewAudio = new Audio(release.audioUrl);
    recordPlayback(previewAudio);
    previewAudio.preload = "metadata";
    previewAudio.playsInline = true;
    previewAudio.setAttribute("playsinline", "");
    previewAudio.volume = Number(volume?.value || 0.8);
    previewAudio.playbackRate = 1;
    let previewStart = Math.max(0, Number(release.previewStart) || 0);
    let previewEnd = previewStart + PREVIEW_LIMIT_SECONDS;
    let previewDuration = PREVIEW_LIMIT_SECONDS;
    let previewFinished = false;
    button.disabled = true;

    const setButtonState = (playing) => {
      button.innerHTML = playing ? `<span aria-hidden="true">&#10074;&#10074;</span>` : `<span aria-hidden="true">&#9654;</span>`;
      button.setAttribute("aria-label", playing ? "Pause song" : "Play song");
    };
    const clearStopTimer = () => {
      if (!previewStopTimer) return;
      window.clearTimeout(previewStopTimer);
      previewStopTimer = null;
    };
    const finishPreview = () => {
      clearStopTimer();
      previewFinished = true;
      previewAudio.pause();
      if (previewAudio.currentTime > previewEnd || previewAudio.currentTime < previewStart) {
        previewAudio.currentTime = previewEnd;
      }
      setButtonState(false);
      updateProgress();
      const status = document.getElementById("downloadStatus");
      if (status && !status.classList.contains("is-success")) {
        status.textContent = "30-second preview finished. Replay it, buy the download, or use a streaming platform for the full song.";
        status.className = "download-status";
      }
    };
    const scheduleStop = () => {
      clearStopTimer();
      const remaining = Math.max(0, previewEnd - previewAudio.currentTime);
      previewStopTimer = window.setTimeout(finishPreview, remaining * 1000 + 25);
    };
    const updateProgress = () => {
      const elapsed = Math.max(0, Math.min(previewDuration, (previewAudio.currentTime || previewStart) - previewStart));
      const progress = previewDuration ? Math.min(100, (elapsed / previewDuration) * 100) : 0;
      fill.style.width = `${progress}%`;
      track.setAttribute("aria-valuenow", String(Math.round(progress)));
      currentLabel.textContent = formatTime(elapsed);
      durationLabel.textContent = formatTime(previewDuration);
    };

    button.addEventListener("click", async () => {
      if (previewAudio.paused) {
        if (previewFinished || previewAudio.currentTime < previewStart || previewAudio.currentTime >= previewEnd) {
          previewAudio.currentTime = previewStart;
          previewFinished = false;
          updateProgress();
        }
        try {
          await previewAudio.play();
          scheduleStop();
          setButtonState(true);
        } catch {
          const status = document.getElementById("downloadStatus");
          if (status) {
            status.textContent = "The song could not start. Please try again.";
            status.className = "download-status is-error";
          }
        }
      } else {
        clearStopTimer();
        previewAudio.pause();
        setButtonState(false);
      }
    });

    volume?.addEventListener("input", () => {
      previewAudio.volume = Number(volume.value);
    });
    previewAudio.addEventListener("timeupdate", () => {
      if (previewAudio.currentTime >= previewEnd) {
        finishPreview();
        return;
      }
      updateProgress();
    });
    previewAudio.addEventListener("loadedmetadata", () => {
      const fullDuration = Number.isFinite(previewAudio.duration) ? previewAudio.duration : 0;
      if (fullDuration && previewStart >= fullDuration) previewStart = 0;
      previewEnd = fullDuration ? Math.min(fullDuration, previewStart + PREVIEW_LIMIT_SECONDS) : previewStart + PREVIEW_LIMIT_SECONDS;
      previewDuration = Math.max(0, previewEnd - previewStart) || PREVIEW_LIMIT_SECONDS;
      previewAudio.currentTime = previewStart;
      button.disabled = false;
      updateProgress();
    });
    previewAudio.addEventListener("seeking", () => {
      if (previewAudio.currentTime < previewStart || previewAudio.currentTime > previewEnd) {
        previewAudio.currentTime = previewFinished ? previewEnd : previewStart;
      }
    });
    previewAudio.addEventListener("ratechange", () => {
      if (previewAudio.playbackRate !== 1) previewAudio.playbackRate = 1;
    });
    previewAudio.addEventListener("play", scheduleStop);
    previewAudio.addEventListener("ended", () => {
      finishPreview();
    });
    previewAudio.addEventListener("error", () => {
      clearStopTimer();
      button.disabled = true;
      const status = document.getElementById("downloadStatus");
      if (status) {
        status.textContent = "The preview is unavailable right now. You can still buy the download or use a streaming platform.";
        status.className = "download-status is-error";
      }
    });
    previewAudio.addEventListener("pause", () => {
      clearStopTimer();
      setButtonState(false);
    });
  }

  /* ===================================================
     STRIPE CHECKOUT START

     Starts Stripe checkout when a fan clicks Pay Now.
     The backend handles payment rules and Stripe Connect payout
     calculations.
  =================================================== */
  function setupCheckout(release) {
    const button = document.getElementById("payNowButton");
    const status = document.getElementById("downloadStatus");
    if (!button) return;
    if (!release.purchasePricing) {
      button.disabled = true;
      status.textContent = "Pricing is unavailable. Refresh to try again.";
      return;
    }

    const checkoutAttempt = crypto.randomUUID();
    button.addEventListener("click", async () => {
      button.disabled = true;
      button.textContent = "Opening Checkout...";
      status.textContent = "Connecting to secure checkout.";
      status.className = "download-status";

      try {
        const response = await fetch("/api/create-checkout-session", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            releaseId: release.id,
            type: "download",
            pricing: release.purchasePricing,
            checkoutAttempt,
          }),
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok || !data.url) {
          throw new Error(data.error || "Unable to start checkout.");
        }
        window.location.href = data.url;
      } catch (error) {
        status.textContent = error.message || "Unable to start checkout.";
        status.className = "download-status is-error";
        button.disabled = false;
        button.innerHTML = `<span class="download-button-icon" aria-hidden="true">&#8595;</span> Buy &amp; Download — ${escapeHtml(window.MBABeatStore.priceLabel(release.purchasePricing))}`;
      }
    });
  }

  function setupSupport(release) {
    const form = document.getElementById("supportForm");
    const amountInput = document.getElementById("supportAmount");
    const button = document.getElementById("supportButton");
    const status = document.getElementById("supportStatus");
    if (!form || !amountInput || !button || !status) return;

    const presetButtons = [...form.querySelectorAll("[data-support-amount]")];
    const startSupportCheckout = async (amount, trigger) => {
      if (!Number.isFinite(amount) || amount < 1) {
        status.textContent = "Enter at least USD 1.00 to continue.";
        status.className = "download-support-status is-error";
        amountInput.focus();
        return;
      }

      const originalText = trigger.textContent;
      button.disabled = true;
      presetButtons.forEach((item) => { item.disabled = true; });
      trigger.textContent = "Opening...";
      status.textContent = "Connecting to secure Stripe Checkout.";
      status.className = "download-support-status";

      try {
        const response = await fetch("/api/create-checkout-session", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            releaseId: release.id,
            type: "support",
            amount,
            currency: release.currency || "usd",
          }),
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok || !data.url) throw new Error(data.error || "Unable to start support checkout.");
        window.location.href = data.url;
      } catch (error) {
        status.textContent = error.message || "Unable to start support checkout.";
        status.className = "download-support-status is-error";
        button.disabled = false;
        presetButtons.forEach((item) => { item.disabled = false; });
        trigger.textContent = originalText;
      }
    };

    presetButtons.forEach((preset) => {
      preset.addEventListener("click", () => {
        startSupportCheckout(Number(preset.dataset.supportAmount), preset);
      });
    });

    form.addEventListener("submit", (event) => {
      event.preventDefault();
      startSupportCheckout(Number(amountInput.value), button);
    });
  }

  function setupSupportScroll() {
    const button = document.getElementById("supportScrollButton");
    const panel = document.getElementById("supportArtist");
    if (!button || !panel) return;
    button.addEventListener("click", () => panel.scrollIntoView({ behavior: "smooth", block: "center" }));
  }

  function setupStreamingTracking(release, artist) {
    document.querySelectorAll(".download-platform-link").forEach((link) => {
      link.addEventListener("click", (event) => {
        const platformKey = link.dataset.platformKey || "";
        const platformName = link.dataset.platformName || "Streaming platform";
        if (!event.mbaTrafficRedirect) window.MBA.trackVisitorEvent({
          eventType: "platform_external_click",
          activity: `Clicked ${platformName} external link - opened website/app`,
          pageType: "download_page",
          artistId: artist?.id,
          artistName: artist?.name,
          releaseId: release.id,
          releaseTitle: release.title,
          platformKey,
          platformName,
          playbackMeasurement: "not_applicable",
        });
        fetch("/api/streaming-click", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ releaseId: release.id, platformKey }),
          keepalive: true,
        }).catch(() => {});
      });
    });
  }

  function markDownloaded(message = "Thank you, this song has already been downloaded for this purchase.") {
    const button = document.getElementById("downloadFileButton");
    const status = document.getElementById("downloadStatus");
    if (button) {
      button.textContent = "Downloaded ✓";
      button.disabled = true;
      button.removeAttribute("id");
    }
    if (status) {
      status.textContent = message;
      status.className = "download-status is-success";
    }
  }

  /* ===================================================
     ONE-TIME DOWNLOAD CLAIM

     Allows a paid buyer to download the song once, then marks
     that specific Stripe checkout session as downloaded.
  =================================================== */
  function setupPaidDownload(release) {
    const button = document.getElementById("downloadFileButton");
    const status = document.getElementById("downloadStatus");
    if (!button) return;

    button.addEventListener("click", async () => {
      button.disabled = true;
      button.textContent = "Preparing download...";
      if (status) {
        status.textContent = "Preparing your one-time download.";
        status.className = "download-status";
      }

      try {
        const response = await fetch(claimDownloadUrl(release.id));
        if (response.status === 409) {
          const data = await response.json().catch(() => ({}));
          markDownloaded(data.error || "Thank you, this song has already been downloaded for this purchase.");
          return;
        }

        if (!response.ok) {
          const data = await response.json().catch(() => ({}));
          throw new Error(data.error || "Unable to download this song.");
        }

        const blob = await response.blob();
        const fileLink = document.createElement("a");
        const objectUrl = URL.createObjectURL(blob);
        fileLink.href = objectUrl;
        fileLink.download = filenameFromResponse(response, release);
        document.body.appendChild(fileLink);
        fileLink.click();
        fileLink.remove();
        URL.revokeObjectURL(objectUrl);
        markDownloaded();
        await window.MBA.loadStore({ force: true });
      } catch (error) {
        button.disabled = false;
        button.textContent = "Download Song File";
        if (status) {
          status.textContent = error.message || "Unable to download this song.";
          status.className = "download-status is-error";
        }
      }
    });
  }

/* ===================================================
   DOWNLOAD PAGE STARTUP

   Loads saved website data, checks payment/download status,
   and displays the correct download page state.
=================================================== */
  function recordDownloadVisit(artist, release) {
    if (artist.id) {
      void window.MBA.incrementAnalytics("artist", artist.id, "downloadPageVisits").catch(() => {});
    }
    void window.MBA.trackVisitorEvent({
      eventType: "page_view",
      activity: "Viewed download page",
      pageType: "download_page",
      artistId: artist.id,
      artistName: artist.name,
      releaseId: release.id,
      releaseTitle: release.title,
    });
  }

  async function updateSupportStatus(artist, release) {
    const status = document.getElementById("supportStatus");
    if (!status || supportState !== "success" || !supportSessionId) return;
    try {
      const payment = await loadSupportState();
      const name = artist.name || release.artistName || "Independent Artist";
      status.textContent = `Thank you for supporting ${name} with ${money(payment.amount, payment.currency)}.`;
      status.className = "download-support-status is-success";
    } catch (error) {
      status.textContent = error.message || "Unable to verify this support payment.";
      status.className = "download-support-status is-error";
    }
  }

  async function init() {
    try {
      const embedded = document.getElementById("downloadReleaseData");
      const store = embedded ? null : await window.MBA.loadStore({ force: true });
      const data = embedded ? JSON.parse(embedded.textContent) : null;
      const release = data ? data.release : selectedRelease(store);
      if (!release) {
        renderEmpty();
        return;
      }
      const artist = data ? data.artist : selectedArtist(store, release);
      if (artist.id) window.MBAPublicContext?.applyPublicArtistNavigation(artist);

      if (checkoutState === "success" && checkoutSessionId) {
        recordDownloadVisit(artist, release);
        const downloadState = await loadDownloadState(release.id);
        renderPage(release, artist, downloadState);
      } else {
        renderPage(release, artist);
        recordDownloadVisit(artist, release);
      }
      void updateSupportStatus(artist, release);
    } catch (error) {
      page.innerHTML = `
        <div class="download-empty">
          <p class="download-eyebrow">Download</p>
          <h1>Unable to load this release</h1>
          <p>${escapeHtml(error.message || "Please try again.")}</p>
        </div>
      `;
    }
  }

  init();
})();
