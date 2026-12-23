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

function fileName({ artist, title, path: file }) {
  const extension = path.extname(file).toLowerCase();
  const stem = artist && title ? `${artist} - ${title}` : path.basename(file, path.extname(file));
  let name = stem.replace(/[\u0000-\u001f/\\:*?"<>|]/g, "_").replace(/^\.+/, "_").trim();
  while (Buffer.byteLength(name) > MAX_NAME_BYTES) name = [...name].slice(0, -1).join("");
  return { name: name.trim(), extension };
}

async function copySong(track, folder) {
  const { name, extension } = fileName(track);
  // A hidden name until the copy is complete, so an importer never picks up half a song.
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

// Each song waits as a small file in the plugin's data folder until its copy is done.
const waitingFolder = (dataFolder) => path.join(dataFolder, "waiting");

async function remember(dataFolder, track) {
  const folder = waitingFolder(dataFolder);
  await fs.mkdir(folder, { recursive: true });
  const note = path.join(folder, `${randomUUID()}.json`);
  const { artist, title, path: file } = track;
  await fs.writeFile(`${note}.new`, JSON.stringify({ artist, title, path: file }));
  await fs.rename(`${note}.new`, note);
  return note;
}

async function dropWaiting(note, input) {
  if (busy.has(note)) return;
  busy.add(note);
  try {
    const track = JSON.parse(await fs.readFile(note, "utf8"));
    const folder = await dropFolder(input);
    if (await fs.stat(track.path).catch(() => null)) {
      console.log(`Dropped ${await copySong(track, folder)}`);
    } else {
      console.warn(`${track.path} is gone, so it wasn't dropped.`);
    }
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
    return { message: `Songs will be dropped into ${folder}` };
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
      for (const song of songs) await copySong(song, folder);
      return { message: `Dropped ${songs.length} ${songs.length === 1 ? "song" : "songs"}` };
    },
  },
};
