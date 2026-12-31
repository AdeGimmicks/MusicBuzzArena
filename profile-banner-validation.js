const sharp = require("sharp");
const WIDTH = 1920;
const HEIGHT = 384;
const MAX_BYTES = 20 * 1024 * 1024;

function invalid(message) {
  return Object.assign(new Error(message), { name: "BannerValidationError", status: 400 });
}

async function validateBanner(buffer) {
  if (!Buffer.isBuffer(buffer) || !buffer.length || buffer.length > MAX_BYTES) {
    throw invalid("Choose a banner image up to 20 MB, then crop it to 1920 × 384 pixels (5:1).");
  }
  try {
    const image = sharp(buffer, { limitInputPixels: 40000000, failOn: "error" });
    const metadata = await image.metadata();
    if (!["jpeg", "png", "webp"].includes(metadata.format) || metadata.pages > 1) {
      throw invalid("Use a JPG, PNG, or WebP banner and confirm its 1920 × 384 crop before saving.");
    }
    const rotated = metadata.orientation >= 5 && metadata.orientation <= 8;
    const width = rotated ? metadata.height : metadata.width;
    const height = rotated ? metadata.width : metadata.height;
    if (width !== WIDTH || height !== HEIGHT) {
      throw invalid(`Banner must be 1920 × 384 pixels (5:1). Your image is ${width} × ${height}. Crop or replace it before saving.`);
    }
    const { data, info } = await image.rotate().flatten({ background: "#101116" }).jpeg({ quality: 94 })
      .toBuffer({ resolveWithObject: true });
    if (info.width !== WIDTH || info.height !== HEIGHT) throw invalid("Confirm a 1920 × 384 banner crop before saving.");
    return data;
  } catch (error) {
    if (error.name === "BannerValidationError") throw error;
    throw invalid("The banner image could not be read. Upload a JPG, PNG, or WebP and confirm the 1920 × 384 crop.");
  }
}

async function saveProfileBanner(value, previous, { loadLocal, save }) {
  // Unchanged legacy files remain available; the shared display frame handles their proportions.
  if (value === previous) return value;
  if (!value) return "";
  if (typeof value !== "string") throw invalid("Select a banner image and confirm its crop before saving.");
  let buffer;
  if (value.startsWith("data:")) {
    const match = /^data:image\/(?:jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/.exec(value);
    if (!match || value.length > MAX_BYTES * 1.4) throw invalid("Use a JPG, PNG, or WebP banner up to 20 MB.");
    buffer = Buffer.from(match[1], "base64");
  } else {
    try { buffer = await loadLocal(value); }
    catch { throw invalid("Upload the banner file and confirm its 1920 × 384 crop before saving."); }
  }
  const jpeg = await validateBanner(buffer);
  return save(`data:image/jpeg;base64,${jpeg.toString("base64")}`);
}

module.exports = { WIDTH, HEIGHT, validateBanner, saveProfileBanner };
