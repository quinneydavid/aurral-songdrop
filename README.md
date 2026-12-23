# SongDrop for Aurral

Request a song in [Aurral](https://github.com/lklynet/aurral), and it lands in your own music library.

SongDrop is an Aurral plugin. When Aurral finishes downloading a song, SongDrop copies it into a folder you choose, under a name you choose. It can also ask Plex to scan the song, so it shows up there right away.

## How it works

1. A song is requested, in Aurral or through its API.
2. Aurral downloads and checks it, then files it in its own Library folder.
3. SongDrop copies it into your folder, for example as `Justice/Singles/Justice - Genesis.flac`.
4. If you entered a Plex address, SongDrop asks Plex to scan that one folder.

The copy has a hidden name until it is complete, so nothing picks up half a song. If your folder or Plex can't be reached, SongDrop keeps the song on a list and tries again every 15 minutes.

## Request a song through the API

This call is part of Aurral. SongDrop handles what happens after it.

```sh
curl -X POST https://aurral.example.com/api/library/downloads/track \
  -H "X-Api-Key: $AURRAL_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"artistName": "Justice", "trackName": "Genesis"}'
```

Aurral answers `202` when the song is queued and `200` when it already has it. In that case nothing is downloaded, so SongDrop doesn't run. Use the menu item below for those songs.

## Install

Needs Aurral 3.2.0 or newer.

1. Mount your music library, or the folder your importer watches, in the Aurral container, writable by Aurral. It can't be the Library folder or inside it.
2. In **Settings > Plugins**, paste `https://github.com/quinneydavid/aurral-songdrop` under **Install from a link** and select **Check**.
3. Open **SongDrop**, fill in the settings, and select **Test**. It shows where a song would go.
4. Turn the plugin on.

## Settings

| Setting | What it does |
| --- | --- |
| **Your folder** | The full path of your music library or your importer's folder, as Aurral sees it. |
| **Folders and file name** | How songs are filed, for example `{artist}/Singles/{artist} - {title}`. Fields: `{artist}`, `{title}`, `{album}`. Empty puts every song straight into your folder as `Artist - Title`. |
| **Plex address** | Optional, for example `http://plex:32400`. Aurral must be able to reach it. |
| **Plex token** | Needed with a Plex address. See [Plex's guide](https://support.plex.tv/articles/204059436-finding-an-authentication-token-x-plex-token/). |
| **Your folder as Plex sees it** | Only needed when Plex uses a different path for the same folder. |

## Use it with beets

Leave **Folders and file name** and the Plex settings empty, and let beets import the folder:

```sh
beet import -q -s /path/to/folder
```

`-s` imports single songs instead of albums. Set `import.move: yes` in your beets config, so imported songs leave the folder.

## What it copies

- Everything Aurral files in its Library folder: requested songs, albums, and playlist songs.
- Not the songs of flows, because Aurral replaces those.
- Not music that was there before you turned the plugin on. To send one of those, open the song's menu in Aurral and choose **Drop into my library** (admins only).

## Good to know

- Aurral keeps its own copy, so each song takes its space twice. SongDrop never deletes anything outside its own temporary files.
- It never replaces a file. With a pattern set, a song that is already there under the same name is skipped. Without one, the second copy becomes `Artist - Title (2)`.
- It uses an artist or album folder you already have when only capitals or the kind of apostrophe differ.
- It doesn't change tags. Use an importer if you want them corrected.
- The songs of an album are filed one by one with the same pattern. Use `{album}` in it if you request whole albums.
- It connects only to the Plex address you enter, and doesn't use Aurral's admin access.
- Aurral's official [Organizer](https://github.com/lklynet/aurral-plugins/tree/main/organizer) plugin moves downloads into a folder with full album naming, on a 15-minute schedule. Use that if you want downloads moved instead of copied.

## Development

There is nothing to build and there are no dependencies. Run the tests with `node --test`.

## License

MIT
