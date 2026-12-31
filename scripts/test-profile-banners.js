const assert = require("node:assert/strict");
const { test } = require("node:test");
const sharp = require("sharp");
const { cropRect, WIDTH, HEIGHT } = require("../profile-banner-crop");
const { validateBanner, saveProfileBanner } = require("../profile-banner-validation");
const fixture = (width, height) => sharp({ create: { width, height, channels: 3, background: "#514629" } });

test("crop positions stay inside portrait, square and landscape originals and always preserve 5:1", () => {
  for (const [width, height] of [[1920, 640], [640, 1920], [2000, 2000], [4000, 600], [600, 200]]) {
    for (const zoom of [1, 1.5, 3]) for (const x of [0, 50, 100]) for (const y of [0, 50, 100]) {
      const crop = cropRect(width, height, zoom, x, y);
      assert.ok(Math.abs(crop.width / crop.height - 5) < 1e-9);
      assert.ok(crop.x >= 0 && crop.y >= 0);
      assert.ok(crop.x + crop.width <= width + 1e-8);
      assert.ok(crop.y + crop.height <= height + 1e-8);
    }
  }
  assert.deepEqual(cropRect(WIDTH, HEIGHT), { x: 0, y: 0, width: WIDTH, height: HEIGHT });
  assert.throws(() => cropRect(0, 640));
  assert.throws(() => cropRect(1920, 640, 0.5));
});

test("new banners must have the exact pixel dimensions, not merely the same ratio", async () => {
  for (const [width, height] of [[1920, 640], [2048, 1152], [1920, 1080], [960, 192], [2172, 724], [384, 1920]]) {
    await assert.rejects(validateBanner(await fixture(width, height).png().toBuffer()),
      error => error.name === "BannerValidationError" && error.status === 400 && /1920 × 384/.test(error.message));
  }
});

test("PNG, JPG and WebP banners decode to canonical 1920 by 384 without resizing or distortion", async () => {
  for (const format of ["png", "jpeg", "webp"]) {
    const output = await validateBanner(await fixture(WIDTH, HEIGHT).toFormat(format).toBuffer());
    const image = await sharp(output).metadata();
    assert.equal(image.width, WIDTH);
    assert.equal(image.height, HEIGHT);
    assert.equal(image.format, "jpeg");
  }
});

test("EXIF rotation is respected before checking dimensions", async () => {
  const input = await fixture(HEIGHT, WIDTH).jpeg().withMetadata({ orientation: 6 }).toBuffer();
  const image = await sharp(await validateBanner(input)).metadata();
  assert.equal(image.width, WIDTH);
  assert.equal(image.height, HEIGHT);
});

test("malformed, empty and unsupported banner files are rejected with an upload message", async () => {
  for (const input of [Buffer.alloc(0), Buffer.from("not an image"),
    Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="1920" height="384"></svg>')]) {
    await assert.rejects(validateBanner(input), { name: "BannerValidationError" });
  }
  const truncated = (await fixture(WIDTH, HEIGHT).png().toBuffer()).subarray(0, 50);
  await assert.rejects(validateBanner(truncated), { name: "BannerValidationError" });
});

test("unchanged legacy banners and other profile edits do not rewrite existing artwork", async () => {
  const unreachable = () => { throw new Error("must not read or save an unchanged banner"); };
  assert.equal(await saveProfileBanner("uploads/images/old.png", "uploads/images/old.png", {
    loadLocal: unreachable, save: unreachable,
  }), "uploads/images/old.png");
  assert.equal(await saveProfileBanner("", "uploads/images/old.png", {}), "");
});

test("changed local paths and data URLs share the same validation before any file is saved", async () => {
  let saves = 0;
  const good = await fixture(WIDTH, HEIGHT).png().toBuffer();
  const bad = await fixture(500, 500).png().toBuffer();
  const save = async value => {
    const metadata = await sharp(Buffer.from(value.split(",")[1], "base64")).metadata();
    assert.equal(metadata.width, WIDTH);
    assert.equal(metadata.height, HEIGHT);
    saves++;
    return "uploads/images/validated-banner.jpg";
  };
  const options = { loadLocal: async () => bad, save };
  await assert.rejects(saveProfileBanner("uploads/images/square.png", "old", options), { status: 400 });
  await assert.rejects(saveProfileBanner("data:image/png;base64," + bad.toString("base64"), "old", options), { status: 400 });
  assert.equal(saves, 0);
  await saveProfileBanner("data:image/png;base64," + good.toString("base64"), "old", options);
  await saveProfileBanner("uploads/images/cropped.png", "old", { loadLocal: async () => good, save });
  assert.equal(saves, 2);
});

test("crop confirmation, cancel and a late-loading image cannot bypass the required preview", async () => {
  const { create } = require("../profile-banner-crop");
  class Control extends EventTarget { constructor(value = "") { super(); this.value = value; this.disabled = false; } }
  const controls = { zoom: new Control("1"), horizontal: new Control("50"), vertical: new Control("50") };
  const apply = new Control();
  const cancel = new Control();
  const resetButton = new Control();
  const note = { textContent: "" };
  const input = { value: "original-file" };
  const drawing = [];
  const canvas = { getContext: () => ({ fillRect() {}, clearRect() {}, drawImage(...args) { drawing.push(args); } }),
    toDataURL: (type) => `data:${type};base64,confirmed` };
  const dialog = new Control();
  dialog.open = false;
  dialog.showModal = () => { dialog.open = true; };
  dialog.close = () => { dialog.open = false; };
  dialog.querySelector = selector => selector === "canvas" ? canvas : selector === "[data-banner-apply]" ? apply :
    selector === "[data-banner-cancel]" ? cancel : selector === "[data-banner-reset]" ? resetButton :
    selector === "[data-banner-note]" ? note : controls[selector.match(/name="(.*?)"/)[1]];
  const originalImage = global.Image;
  const images = [];
  global.Image = class {
    constructor() { images.push(this); this.naturalWidth = 1000; this.naturalHeight = 1000; }
    set src(value) { this.url = value; }
  };
  const ready = [];
  let cancelled = 0;
  try {
    const cropper = create({ input, dialog, onReady: data => ready.push(data), onCancel: () => cancelled++ });
    const opening = cropper.open("/fixture-square.png");
    assert.throws(() => cropper.data(), /Confirm/);
    assert.equal(apply.disabled, true);
    images[0].onload();
    await opening;
    assert.equal(canvas.width, WIDTH);
    assert.equal(canvas.height, HEIGHT);
    assert.equal(apply.disabled, false);
    controls.vertical.value = "100";
    controls.vertical.dispatchEvent(new Event("input"));
    const [, x, y, width, height, dx, dy, dw, dh] = drawing.at(-1);
    assert.equal(x, 0);
    assert.ok(Math.abs(y + height - 1000) < 1e-8);
    assert.equal(width / height, 5);
    assert.deepEqual([dx, dy, dw, dh], [0, 0, WIDTH, HEIGHT]);
    apply.dispatchEvent(new Event("click"));
    assert.equal(dialog.open, false);
    assert.equal(cropper.data(), "data:image/jpeg;base64,confirmed");
    assert.equal(ready.length, 1);
    const late = cropper.open("/late.png");
    cancel.dispatchEvent(new Event("click"));
    images[1].onload();
    await late;
    assert.equal(cropper.data(), "");
    assert.equal(dialog.open, false);
    assert.equal(cancelled, 1);
    assert.equal(ready.length, 1);
  } finally { global.Image = originalImage; }
});
