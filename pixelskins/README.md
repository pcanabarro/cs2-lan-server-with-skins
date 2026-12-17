# PixelSkins

The skins site for PixelLan servers: [Inventory Simulator](https://github.com/ianlucas/cs2-inventory-simulator)
by Ian Lucas (MIT), self-hosted with our name, logo and look. It is not a fork: Docker builds a pinned upstream release plus

- `theme/theme.css`: colors, font and layout, appended to the upstream stylesheet;
- `patches/`: small source changes (weapon categories, the Skin Change button, the logo as "show everything", and default items
  hidden by default once there is something in the inventory);
- `rules.sql` and `brand/`: name, logo and site settings, written to the database.

## Run it locally

1. Copy `.env.example` to `.env` and fill in both secrets and the Steam API key.
2. In this folder: `docker compose up -d --build`
3. Open <http://localhost:3100>. Signing in only works on this PC, because cookies need HTTPS on any other address.

After changing `theme/` or `patches/`: `docker compose up -d --build`.
After changing `.env`, `rules.sql` or `brand/`: `docker compose up -d --force-recreate`.
To stop: `docker compose down`. Adding `-v` also deletes every inventory.

## Use it on the CS2 server

The PixelSkins plugin (`plugin/PixelSkins`, installed by PixelLan Host) reads the site from `invsim_url` in
`cfg/PixelSkins/config.cfg`. On a server that already has the file, change `game/csgo/cfg/PixelSkins/config.cfg` instead:
the app never overwrites it.

## Update

Change `UPSTREAM_VERSION` in `.env`, then `docker compose up -d --build`. The build stops if a patch no longer fits; check
the look too, because the theme depends on upstream class names. Back up first:
`docker compose exec -T db pg_dump -U pixelskins pixelskins > backup.sql`
