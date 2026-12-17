# PixelSkins plugin

CounterStrikeSharp plugin that gives players the skins they picked on the PixelSkins site (`pixelskins/`).
It is [Inventory Simulator](https://github.com/ianlucas/cs2-css-inventory-simulator) **3.8.4** by Ian Lucas (MIT, `License.txt`)
with a few changes. PixelLan Host ships it and copies it to the server at every start (`app/src/core/skinsPlugin.ts`).

Files keep their upstream names and the settings keep the `invsim_` prefix, so a new upstream release is easy to merge.

What we changed (marked `PixelSkins` in the code):

- name (`PixelSkins.dll`), default site and `{Authority}` in `invsim_ws_url_print_format` (shows the port);
- chat: green messages in `lang/en.json`, a hint for players who join, one line for `!ws` instead of two;
- StatTrak and sprays count without an API key on any site.

## After a CS2 update

If skins stop working, upstream usually publishes new signatures: compare its `gamedata/` and `source/` with the release named
above, bring the changes here, raise `Version` in `PixelSkins.csproj`, update this file and release the app.

Build (SDK .NET 10): `dotnet publish -c Release -o bin/publish`
