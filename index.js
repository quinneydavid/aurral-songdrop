import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";

const AUDIO = /\.(flac|mp3|m4a|ogg|oga|opus|wav|aac|ape|wv|wma|aiff?)$/i;
// Aurral ends an event after 10 seconds and doesn't retry it.
const EVENT_BUDGET_MS = 8_000;
const MAX_NAME_BYTES = 200;

// Songs being copied now, so an event and a scheduled run never copy the same one twice.
const busy = new Set();

const inside = (folder, target) => {
  const relative = path.relative(folder, target);
  return relative !== "" && relative.split(path.sep)[0] !== ".." && !path.isAbsolute(relative);
};

async function dropFolder({ settings = {}, libraryFolder }) {
  const folder = String(settings.folder ?? "").trim();
  if (!path.isAbsolute(folder)) throw new Error("Enter the full path of your drop folder.");
  // Never created here: a missing folder usually means a share that isn't mounted.
  const stat = await fs.stat(folder).catch(() => null);
  if (!stat?.isDirectory()) throw new Error(`${folder} doesn't exist, or Aurral can't see it.`);
  const real = await fs.realpath(folder);
  const library = await fs.realpath(libraryFolder).catch(() => path.resolve(libraryFolder));
  if (real === library || inside(library, real))
    throw new Error("The drop folder can't be the Library folder or inside it.");
  return real;
}

// Weekly mixes and Aurral's working folders start with _ and are not kept, so they stay.
const isKept = (libraryFolder, file) =>
  inside(libraryFolder, file) &&
  !path.relative(libraryFolder, file).startsWith("_") &&
  AUDIO.test(file);

const clean = (text) => {
  let name = text.replace(/[\u0000-\u001f/\\:*?"<>|]/g, "_").trim().replace(/^\.+/, "_");
  while (Buffer.byteLength(name) > MAX_NAME_BYTES) name = [...name].slice(0, -1).join("");
  return name.trim();
};

// The folders and the name a song gets, without its extension.
function placeFor({ artist, title, album, path: file }, layout) {
  const original = clean(path.basename(file, path.extname(file)));
  if (!artist || !title) return [original];
  const values = { artist, title, album: album ?? "" };
  const parts = (layout || "{artist} - {title}")
    .split("/")
    .map((part) => clean(part.replace(/\{(artist|title|album)\}/g, (_, field) => values[field])))
    .filter(Boolean);
  return parts.length ? parts : [original];
}

const sameName = (name) => name.normalize("NFKC").replace(/[‘’]/g, "'").toLowerCase();

// Uses the folder you already have when only capitals or the kind of apostrophe differ.
async function openFolder(parent, name) {
  const target = path.join(parent, name);
  if (await fs.stat(target).catch(() => null)) return target;
  const entries = await fs.readdir(parent, { withFileTypes: true });
  const match = entries.find((entry) => entry.isDirectory() && sameName(entry.name) === sameName(name));
  if (match) return path.join(parent, match.name);
  await fs.mkdir(target, { recursive: true });
  return target;
}

// Returns the new file, or null when your library already has the song under that name.
async function copySong(track, root, layout) {
  const parts = placeFor(track, layout);
  const name = parts.pop();
  let folder = root;
  for (const part of parts) folder = await openFolder(folder, part);
  if (layout) {
    const names = await fs.readdir(folder);
    const taken = (file) => AUDIO.test(file) && sameName(file.replace(AUDIO, "")) === sameName(name);
    if (names.some(taken)) return null;
  }
  const extension = path.extname(track.path).toLowerCase();
  // A hidden name until the copy is complete, so nothing ever picks up half a song.
  const part = path.join(folder, `.songdrop-${randomUUID()}.part`);
  try {
    await fs.copyFile(track.path, part);
    for (let copy = 1; ; copy += 1) {
      const target = path.join(folder, `${name}${copy > 1 ? ` (${copy})` : ""}${extension}`);
      if (await fs.lstat(target).catch(() => null)) continue;
      await fs.rename(part, target);
      return target;
    }
  } finally {
    await fs.rm(part, { force: true });
  }
}

const layoutOf = ({ settings = {} }) => String(settings.layout ?? "").trim();

async function askPlex(settings, address) {
  const base = String(settings.plexUrl).trim().replace(/\/+$/, "");
  let answer;
  try {
    answer = await fetch(`${base}${address}`, {
      headers: { "X-Plex-Token": String(settings.plexToken ?? "").trim(), Accept: "application/json" },
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    throw new Error("Plex can't be reached. Check its address.");
  }
  if (answer.status === 401) throw new Error("Plex refused the token.");
  if (!answer.ok) throw new Error(`Plex answered ${answer.status}.`);
  return answer;
}

// The Plex music library that holds your folder, or null when no Plex address is set.
async function plexLibrary({ settings = {} }, folder) {
  if (!String(settings.plexUrl ?? "").trim()) return null;
  const root = path.posix.normalize(String(settings.plexFolder ?? "").trim() || folder);
  const answer = await (await askPlex(settings, "/library/sections")).json();
  const library = (answer.MediaContainer?.Directory ?? []).find(
    (section) =>
      section.type === "artist" &&
      (section.Location ?? []).some(({ path: at }) => at === root || inside(at, root)),
  );
  if (!library) throw new Error(`No Plex music library contains ${root}.`);
  return { key: library.key, title: library.title, root };
}

async function scanInPlex(input, folder, file) {
  const library = await plexLibrary(input, folder);
  if (!library) return;
  const at = path.posix.join(library.root, path.relative(folder, path.dirname(file)));
  await askPlex(
    input.settings,
    `/library/sections/${library.key}/refresh?path=${encodeURIComponent(at)}`,
  );
  console.log(`Asked Plex to scan ${at}`);
}

// Each song waits as a small file in the plugin's data folder until its copy is done.
const waitingFolder = (dataFolder) => path.join(dataFolder, "waiting");

async function writeNote(note, content) {
  await fs.writeFile(`${note}.new`, JSON.stringify(content));
  await fs.rename(`${note}.new`, note);
}

async function remember(dataFolder, track) {
  const folder = waitingFolder(dataFolder);
  await fs.mkdir(folder, { recursive: true });
  const note = path.join(folder, `${randomUUID()}.json`);
  const { artist, title, album, path: file } = track;
  await writeNote(note, { artist, title, album, path: file });
  return note;
}

async function dropWaiting(note, input) {
  if (busy.has(note)) return;
  busy.add(note);
  try {
    const track = JSON.parse(await fs.readFile(note, "utf8"));
    const folder = await dropFolder(input);
    let { dropped } = track;
    if (!dropped) {
      if (await fs.stat(track.path).catch(() => null)) {
        dropped = await copySong(track, folder, layoutOf(input));
        console.log(dropped ? `Dropped ${dropped}` : `${track.path} is already in your folder.`);
      } else {
        console.warn(`${track.path} is gone, so it wasn't dropped.`);
      }
      // Noted, so when only Plex fails the next try doesn't copy the song again.
      if (dropped) await writeNote(note, { ...track, dropped });
    }
    if (dropped) await scanInPlex(input, folder, dropped);
    await fs.rm(note);
  } finally {
    busy.delete(note);
  }
}

export default {
  async test(input) {
    const folder = await dropFolder(input);
    const probe = path.join(folder, `.songdrop-${randomUUID()}.part`);
    try {
      await fs.writeFile(probe, "");
    } catch {
      throw new Error(`Aurral can't write to ${folder}. Check its permissions.`);
    } finally {
      await fs.rm(probe, { force: true });
    }
    const example = { artist: "Justice", title: "Genesis", album: "Cross", path: "Genesis.flac" };
    const file = `${path.join(folder, ...placeFor(example, layoutOf(input)))}.flac`;
    const library = await plexLibrary(input, folder);
    return {
      message: `A song would go to ${file}${library ? `, and Plex would scan it into ${library.title}` : ""}`,
    };
  },

  events: {
    async "download.finished"(input) {
      const { track, dataFolder, libraryFolder } = input;
      if (!track?.path || !isKept(libraryFolder, track.path)) return;
      const note = await remember(dataFolder, track);
      const drop = dropWaiting(note, input).catch((error) =>
        console.warn(`${track.path} will be tried again: ${error.message}`),
      );
      // A big file on a slow disk goes on copying after the event has ended.
      let timer;
      const budget = new Promise((resolve) => (timer = setTimeout(resolve, EVENT_BUDGET_MS)));
      await Promise.race([drop, budget]);
      clearTimeout(timer);
    },
  },

  // Tries again what didn't work, for example because the drop folder wasn't mounted.
  async scheduled(input) {
    const folder = waitingFolder(input.dataFolder);
    const notes = (await fs.readdir(folder).catch(() => [])).filter((name) => name.endsWith(".json"));
    for (const name of notes) {
      await dropWaiting(path.join(folder, name), input).catch((error) =>
        console.warn(`A waiting song will be tried again: ${error.message}`),
      );
    }
  },

  actions: {
    async drop(input) {
      const folder = await dropFolder(input);
      const songs = input.tracks.filter((track) => track.path);
      if (!songs.length) throw new Error("There is no file to drop yet.");
      let count = 0;
      for (const song of songs) {
        const file = await copySong(song, folder, layoutOf(input));
        if (!file) continue;
        count += 1;
        await scanInPlex(input, folder, file);
      }
      if (!count) return { message: "Your library already has it" };
      return { message: `Dropped ${count} ${count === 1 ? "song" : "songs"}` };
    },
  },
};
