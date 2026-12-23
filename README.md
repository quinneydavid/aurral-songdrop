# SongDrop for Aurral

Request a song in [Aurral](https://github.com/lklynet/aurral), and it lands in your own music library.

SongDrop is an Aurral plugin. When Aurral finishes downloading a song, SongDrop copies it into a folder you choose. If beets or another importer watches that folder, it can file the song in your library right away, with your own names and tags.

## How it works

1. A song is requested, in Aurral or through its API.
2. Aurral downloads and checks it, then files it in its own Library folder.
3. SongDrop copies it into your drop folder as `Artist - Title.flac`, with whatever extension the file has.
4. Your importer takes it from there.

The copy has a hidden name until it is complete, so an importer never picks up half a song. If the drop folder can't be reached, SongDrop keeps the song on a list and tries again every 15 minutes.

## Request a song through the API

This call is part of Aurral. SongDrop handles what happens after it.

```sh
curl -X POST https://aurral.example.com/api/library/downloads/track \
  -H "X-Api-Key: $AURRAL_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"artistName": "Justice", "trackName": "Genesis"}'
```

Aurral answers `202` when the song is queued and `200` when it already has it. In that case nothing is downloaded, so SongDrop doesn't run. Use the menu item below for songs Aurral already has.

## Install

Needs Aurral 3.2.0 or newer.

1. Make a drop folder and mount it in the Aurral container, writable by Aurral. It can't be the Library folder or inside it.
2. In **Settings > Plugins**, paste `https://github.com/quinneydavid/aurral-songdrop` under **Install from a link** and select **Check**.
3. Open **SongDrop**, enter the drop folder's path as Aurral sees it, and select **Test**.
4. Turn the plugin on.

## Import with beets

```sh
beet import -q -s /path/to/drop
```

`-s` imports single songs instead of albums. Set `import.move: yes` in your beets config, so imported songs leave the drop folder.

## What it copies

- Everything Aurral files in its Library folder: requested songs, albums, and playlist songs.
- Not the songs of flows, because Aurral replaces those.
- Not music that was there before you turned the plugin on. To send one of those, open the song's menu in Aurral and choose **Drop into my library** (admins only).

## Good to know

- Aurral keeps its own copy, so each song takes its space twice. SongDrop never deletes anything outside its own temporary files.
- It never replaces a file in the drop folder. A second song with the same name becomes `Artist - Title (2)`.
- It connects to nothing and doesn't use Aurral's admin access.
- Aurral's official [Organizer](https://github.com/lklynet/aurral-plugins/tree/main/organizer) plugin moves downloads into a folder under names you set, on a 15-minute schedule. Use that if you don't run an importer.

## Development

There is nothing to build and there are no dependencies. Run the tests with `node --test`.

## License

MIT
