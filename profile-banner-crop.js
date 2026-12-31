(function (root) {
  const WIDTH = 1920;
  const HEIGHT = 384;
  function cropRect(width, height, zoom = 1, horizontal = 50, vertical = 50) {
    if (![width, height, zoom, horizontal, vertical].every(Number.isFinite) || width <= 0 || height <= 0 || zoom < 1 || zoom > 3) {
      throw new Error("Invalid banner crop.");
    }
    const cropWidth = Math.min(width, height * (WIDTH / HEIGHT)) / zoom;
    const cropHeight = cropWidth / (WIDTH / HEIGHT);
    return {
      x: (width - cropWidth) * Math.max(0, Math.min(100, horizontal)) / 100,
      y: (height - cropHeight) * Math.max(0, Math.min(100, vertical)) / 100,
      width: cropWidth, height: cropHeight,
    };
  }

  function create({ input, dialog, onReady, onCancel }) {
    const canvas = dialog.querySelector("canvas");
    const context = canvas.getContext("2d");
    const controls = Object.fromEntries(["zoom", "horizontal", "vertical"].map(name => [name, dialog.querySelector(`[name="${name}"]`)]));
    const apply = dialog.querySelector("[data-banner-apply]");
    const note = dialog.querySelector("[data-banner-note]");
    let image = null;
    let temporaryUrl = "";
    let prepared = "";
    let pending = false;
    let status = "";
    let generation = 0;
    canvas.width = WIDTH;
    canvas.height = HEIGHT;

    function release() {
      if (temporaryUrl) URL.revokeObjectURL(temporaryUrl);
      temporaryUrl = "";
      image = null;
    }
    function draw() {
      if (!image) return;
      const rect = cropRect(image.naturalWidth, image.naturalHeight, Number(controls.zoom.value),
        Number(controls.horizontal.value), Number(controls.vertical.value));
      context.fillStyle = "#101116";
      context.fillRect(0, 0, WIDTH, HEIGHT);
      context.imageSmoothingEnabled = true;
      context.imageSmoothingQuality = "high";
      context.drawImage(image, rect.x, rect.y, rect.width, rect.height, 0, 0, WIDTH, HEIGHT);
    }
    function reset() {
      generation++;
      pending = false;
      prepared = "";
      status = "";
      input.value = "";
      if (dialog.open) dialog.close();
      release();
    }
    function cancel() {
      reset();
      onCancel();
    }
    async function open(fileOrUrl) {
      reset();
      if (!fileOrUrl) { onCancel(); return; }
      const current = generation;
      pending = true;
      status = "Crop or replace this image before saving your profile.";
      note.textContent = "Loading image…";
      apply.disabled = true;
      controls.zoom.value = "1";
      controls.horizontal.value = controls.vertical.value = "50";
      context.clearRect(0, 0, WIDTH, HEIGHT);
      dialog.showModal();
      try {
        if (typeof fileOrUrl !== "string" && (!/^image\/(jpeg|png|webp)$/.test(fileOrUrl.type) || fileOrUrl.size > 20 * 1024 * 1024)) {
          throw new Error("Choose a JPG, PNG, or WebP image up to 20 MB.");
        }
        const url = typeof fileOrUrl === "string" ? fileOrUrl : (temporaryUrl = URL.createObjectURL(fileOrUrl));
        const loaded = new Image();
        loaded.crossOrigin = "anonymous";
        await new Promise((resolve, reject) => {
          loaded.onload = resolve;
          loaded.onerror = () => reject(new Error("This image could not be opened. Choose another banner."));
          loaded.src = url;
        });
        if (generation !== current) return;
        if (!loaded.naturalWidth || !loaded.naturalHeight || loaded.naturalWidth * loaded.naturalHeight > 40000000) {
          throw new Error("Choose an image up to 40 megapixels.");
        }
        image = loaded;
        const exact = image.naturalWidth === WIDTH && image.naturalHeight === HEIGHT;
        note.textContent = `Your image: ${image.naturalWidth} × ${image.naturalHeight} pixels. ` +
          (exact ? "It matches the required size. Confirm the preview below." :
            "Adjust this 5:1 crop or cancel and upload a banner designed at 1920 × 384 pixels.");
        if (image.naturalWidth < WIDTH || image.naturalHeight < HEIGHT) {
          note.textContent += " This image is smaller than the required size and may look soft. A design made at 1920 × 384 gives the best result.";
        }
        draw();
        apply.disabled = false;
      } catch (error) {
        if (generation !== current) return;
        note.textContent = status = error.message;
        release();
      }
    }
    Object.values(controls).forEach(control => control.addEventListener("input", draw));
    dialog.querySelector("[data-banner-reset]").addEventListener("click", () => {
      controls.zoom.value = "1";
      controls.horizontal.value = controls.vertical.value = "50";
      draw();
    });
    dialog.querySelector("[data-banner-cancel]").addEventListener("click", cancel);
    dialog.addEventListener("cancel", event => { event.preventDefault(); cancel(); });
    apply.addEventListener("click", () => {
      if (!image || apply.disabled) return;
      try {
        prepared = canvas.toDataURL("image/jpeg", 0.94);
        pending = false;
        status = "1920 × 384 banner ready. Save Profile to publish it.";
        dialog.close();
        release();
        onReady(prepared);
      } catch {
        note.textContent = "This image cannot be cropped. Cancel and choose a local JPG, PNG, or WebP file.";
      }
    });
    return {
      open, reset, status: () => status,
      data: () => {
        if (pending) throw new Error("Confirm the 1920 × 384 banner crop or cancel it before saving.");
        return prepared;
      },
    };
  }
  if (typeof module !== "undefined" && module.exports) module.exports = { WIDTH, HEIGHT, cropRect, create };
  else root.MBAProfileBannerCrop = { WIDTH, HEIGHT, cropRect, create };
})(typeof window === "undefined" ? globalThis : window);
