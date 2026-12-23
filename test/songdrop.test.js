import assert from "node:assert/strict";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import plugin from "../index.js";

let root;
let input;
const drops = () => fs.readdir(path.join(root, "drop"));

async function song(relative, body = "audio") {
  const file = path.join(root, "library", relative);
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, body);
  return file;
}
const finished = (file, artist = "Justice", title = "Genesis") =>
  plugin.events["download.finished"]({ ...input, track: { artist, title, path: file } });

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), "songdrop-"));
  for (const name of ["library", "drop", "data"]) await fs.mkdir(path.join(root, name));
  input = {
    settings: { folder: path.join(root, "drop") },
    libraryFolder: path.join(root, "library"),
    dataFolder: path.join(root, "data"),
  };
});
afterEach(() => fs.rm(root, { recursive: true, force: true }));

test("drops a finished song and leaves Aurral's copy alone", async () => {
  const file = await song("Justice/Cross/01 - Genesis.FLAC");
  await finished(file);
  assert.deepEqual(await drops(), ["Justice - Genesis.flac"]);
  assert.equal(await fs.readFile(file, "utf8"), "audio");
  assert.deepEqual(await fs.readdir(path.join(root, "data/waiting")), []);
});

test("leaves weekly mixes and files outside the Library alone", async () => {
  await finished(await song("_flows/Monday/01 - Genesis.flac"));
  await finished(path.join(root, "elsewhere.flac"));
  assert.deepEqual(await drops(), []);
});

test("never replaces a song that is already waiting in the drop folder", async () => {
  await finished(await song("a/1.flac", "first"));
  await finished(await song("b/1.flac", "second"));
  assert.deepEqual((await drops()).sort(), ["Justice - Genesis (2).flac", "Justice - Genesis.flac"]);
  assert.equal(await fs.readFile(path.join(root, "drop/Justice - Genesis.flac"), "utf8"), "first");
});

test("keeps a song while the drop folder is missing and drops it on a later run", async () => {
  await fs.rmdir(path.join(root, "drop"));
  await finished(await song("a/1.flac"));
  await fs.mkdir(path.join(root, "drop"));
  await plugin.scheduled(input);
  await plugin.scheduled(input);
  assert.deepEqual(await drops(), ["Justice - Genesis.flac"]);
});

test("names can't leave the drop folder or get too long", async () => {
  await finished(await song("a/1.flac"), "../AC/DC", "é".repeat(400));
  const [name] = await drops();
  assert.ok(name.startsWith("__AC_DC - é") && Buffer.byteLength(name) < 255);
});

test("the Test button refuses the Library folder", async () => {
  await assert.rejects(
    plugin.test({ ...input, settings: { folder: path.join(root, "library") } }),
    /can't be the Library folder/,
  );
  assert.match((await plugin.test(input)).message, /A song would go to .*Justice - Genesis\.flac$/);
  assert.deepEqual(await drops(), []);
});

test("files a song in the artist's existing folder and never beside one you have", async () => {
  input.settings.layout = "{artist}/Singles/{artist} - {title}";
  await fs.mkdir(path.join(root, "drop/L’Impératrice"));
  await finished(await song("a/1.flac"), "L'Impératrice", "Agitations");
  await finished(await song("a/2.mp3"), "L'Impératrice", "agitations");
  assert.deepEqual(await drops(), ["L’Impératrice"]);
  assert.deepEqual(await fs.readdir(path.join(root, "drop/L’Impératrice/Singles")), [
    "L'Impératrice - Agitations.flac",
  ]);
});

test("asks Plex to scan the song's folder, and retries only that when Plex was down", async () => {
  const asked = [];
  let up = false;
  const plex = http.createServer((request, response) => {
    if (!up) response.statusCode = 503;
    asked.push([request.headers["x-plex-token"], decodeURIComponent(request.url)]);
    const Location = [{ path: "/data/music" }];
    const Directory = [{ key: "4", type: "artist", title: "Music", Location }];
    response.end(JSON.stringify({ MediaContainer: { Directory } }));
  });
  await new Promise((resolve) => plex.listen(0, "127.0.0.1", resolve));
  try {
    Object.assign(input.settings, {
      layout: "{artist}/{title}",
      plexUrl: `http://127.0.0.1:${plex.address().port}/`,
      plexToken: "secret",
      plexFolder: "/data/music",
    });
    await finished(await song("a/1.flac"));
    up = true;
    await plugin.scheduled(input);
    await plugin.scheduled(input);
    assert.deepEqual(asked.at(-1), ["secret", "/library/sections/4/refresh?path=/data/music/Justice"]);
    assert.equal(asked.length, 3);
    assert.deepEqual(await fs.readdir(path.join(root, "drop/Justice")), ["Genesis.flac"]);
  } finally {
    plex.close();
  }
});
