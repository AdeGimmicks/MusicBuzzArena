const assert = require("node:assert/strict");
const { test } = require("node:test");
const { execFileSync } = require("node:child_process");
const { mkdtempSync, rmSync, writeFileSync } = require("node:fs");
const { tmpdir } = require("node:os");
const path = require("node:path");
const { matchFiles, inferGenre, makeStemZip, audioDigests, processBeatQueue } = require("../bulk-beat-upload");

function file(name, relativePath = "", data = name) {
  const result = new File([data], name);
  Object.defineProperty(result, "webkitRelativePath", { value: relativePath });
  return result;
}

test("a small batch groups original audio, artwork, and stems without mixing distinct track numbers", () => {
  const result = matchFiles([
    file("Afrobeat 17.2.mp3", "Beats/MP3/Afrobeat 17.2.mp3"),
    file("Afrobeat 17.2 - Master.WAV", "Beats/WAV/Afrobeat 17.2 - Master.WAV"),
    file("Afrobeat 17.2 - Cover.jpg", "Beats/Artwork/Afrobeat 17.2 - Cover.jpg"),
    file("Afrobeat 17.2 Preview.mp3"),
    file("Vocals.wav", "Beats/Afrobeat 17.2/Stems/Vocals.wav"),
    file("Keys.wav", "Beats/Afrobeat 17.2/Stems/Keys.wav"),
    file("Afrobeat 1.72.mp3"),
    file("Original.mp3", "Beats/Melodic Trap 9.1/Original.mp3"),
    file("Cover.png", "Beats/Melodic Trap 9.1/Cover.png"),
    file("Melodic Trap 9.1 Trackouts.zip"),
    file("Unmatched.jpg"),
    file("Notes.txt"),
  ]);
  assert.equal(result.beats.length, 3);
  assert.deepEqual(Object.keys(result.beats[0].files), ["mp3", "wav", "cover", "preview", "stems"]);
  assert.equal(result.beats[0].files.stems.tracks.length, 2);
  assert.equal(result.beats[1].title, "Afrobeat 1.72");
  assert.equal(result.beats[2].files.stems.name, "Melodic Trap 9.1 Trackouts.zip");
  assert.equal(result.unmatched[0].value.name, "Unmatched.jpg");
  assert.equal(result.ignored, 1);
  assert.deepEqual(inferGenre("Melodic Trap 9.1"), ["Trap Beats", "Melodic Trap Beats"]);
});

test("loose stems become an intact ZIP and preserve files with identical names", async () => {
  const zip = await makeStemZip({ name: "stems.zip", tracks: [file("bass.wav", "", "first"), file("bass.wav", "", "second")] }, 5000);
  const dir = mkdtempSync(path.join(tmpdir(), "mba-beat-zip-"));
  try {
    const target = path.join(dir, zip.name);
    writeFileSync(target, new Uint8Array(await zip.arrayBuffer()));
    assert.equal(execFileSync("unzip", ["-p", target, "bass.wav"], { encoding: "utf8" }), "first");
    assert.equal(execFileSync("unzip", ["-p", target, "_bass.wav"], { encoding: "utf8" }), "second");
    await assert.rejects(() => makeStemZip({ name: "oversize.zip", tracks: [file("bass.wav")] }, 5));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("MP3s with different ID3 tags still match by identical audio in the batch", async () => {
  const tagged = (tag) => file("beat.mp3", "", new Uint8Array([73, 68, 51, 4, 0, 0, 0, 0, 0, 1, tag, 255, 251, 1, 2]));
  const a = await audioDigests(tagged(4));
  const b = await audioDigests(tagged(5));
  assert.notEqual(a[0], b[0]);
  assert.equal(a[1], b[1]);
});

test("dedicated pickers keep full WAVs separate from loose stem folders and retain names for later matching", () => {
  const wav = file("Night Drive.wav");
  const art = file("Cover.jpg", "Artwork/Night Drive/Cover.jpg");
  const stems = [
    file("Bass.wav", "Night Drive/Bass.wav"),
    file("Keys.flac", "Night Drive/Keys.flac"),
  ];
  const originals = matchFiles([...stems, wav, art], "wav");
  assert.equal(originals.beats.length, 2); // In the WAV picker, WAV files are treated as originals.
  assert.equal(originals.ignored, 2);
  assert.equal(matchFiles([wav, art], "wav").beats[0].files.wav, wav);

  const artwork = matchFiles([art], "cover");
  assert.deepEqual(artwork.unmatched, [{ title: "Night Drive", kind: "cover", value: art, path: art.webkitRelativePath }]);
  const packages = matchFiles([...stems, art], "stems");
  assert.equal(packages.beats.length, 0);
  assert.equal(packages.ignored, 1);
  assert.equal(packages.unmatched[0].title, "Night Drive");
  assert.deepEqual(packages.unmatched[0].value.tracks, stems);
});

test("mixed folder selection matches source formats across subfolders and surfaces unmatched files", () => {
  const result = matchFiles([
    file("Night Drive.mp3", "Batch/MP3/Night Drive.mp3"),
    file("Night Drive.WAV", "Batch/Masters/2026/Night Drive.WAV"),
    file("Night Drive - Stems.zip", "Batch/Stems/Night Drive - Stems.zip"),
    file("Night Drive.png", "Batch/Covers/Night Drive.png"),
    file("Night Drive.jpg", "Batch/Alternate Covers/Night Drive.jpg"),
    file("Kick.wav", "Batch/Night Drive/Stems/Kick.wav"),
    file("Blue Hour.wav", "Batch/Masters/Blue Hour.wav"),
    file("Orphan.webp", "Batch/Covers/Orphan.webp"),
    file("Notes.txt", "Batch/Notes.txt"),
  ], "", { zipStemsOnly: true });

  assert.equal(result.beats.length, 2);
  assert.deepEqual(Object.keys(result.beats[0].files), ["mp3", "wav", "stems", "cover"]);
  assert.deepEqual(Object.keys(result.beats[1].files), ["wav"]);
  assert.deepEqual(result.unmatched.map((entry) => entry.path), [
    "Batch/Alternate Covers/Night Drive.jpg",
    "Batch/Covers/Orphan.webp",
  ]);
  assert.equal(result.ignored, 2);
});

test("bulk queue runs two beats at a time and advances without waiting for the slower beat", async () => {
  const started = [];
  const complete = new Map();
  const enqueue = processBeatQueue(Array.from({ length: 50 }, (_, index) => index), (index) => {
    started.push(index);
    if (index > 1) return Promise.resolve();
    return new Promise((resolve) => complete.set(index, resolve));
  });

  assert.deepEqual(started, [0, 1]);
  complete.get(1)();
  await new Promise(setImmediate);
  assert.deepEqual(started, Array.from({ length: 50 }, (_, index) => index));

  let finished = false;
  void enqueue.then(() => { finished = true; });
  await new Promise(setImmediate);
  assert.equal(finished, false);
  complete.get(0)();
  await enqueue;
  assert.equal(finished, true);
});


test("catalog shuffle spreads numbered versions and genres without dropping releases", () => {
  const { shuffleCatalog } = require("../bulk-beat-upload");
  const releases = [
    { id: 1, title: "Afro Trap Crownbeat 5.1", genre: "Trap Beats" },
    { id: 2, title: "Afro Trap Crownbeat 5.2", genre: "Trap Beats" },
    { id: 3, title: "Afro Trap Crownbeat 5.3", genre: "Trap Beats" },
    { id: 4, title: "Afropop Mix 4 3.2", genre: "Pop Beats" },
    { id: 5, title: "Afropop Mix 3.1", genre: "Pop Beats" },
    { id: 6, title: "Dancehall 19.1", genre: "Dancehall Beats" },
  ];
  const shuffled = shuffleCatalog(releases, () => 0);
  assert.deepEqual(shuffled.map(({ id }) => id).sort(), releases.map(({ id }) => id));
  assert.ok(shuffled.every((item, index) => !index || item.genre !== shuffled[index - 1].genre));
  assert.deepEqual(releases.map(({ id }) => id), [1, 2, 3, 4, 5, 6]);
});
