-- Site settings, applied on every "docker compose up".
-- All available rules: https://github.com/ianlucas/cs2-inventory-simulator/blob/main/docs/rules.md
\getenv public_url PUBLIC_URL
\getenv steam_key STEAM_API_KEY
\getenv viewer_key VIEWER_KEY
\set logo `base64 /pixelskins/brand/logo.svg | tr -d '\n'`
\set icon `base64 /pixelskins/brand/icon.svg | tr -d '\n'`

INSERT INTO "Rule" (name, type, value) VALUES
  ('appName', 'string', 'PixelSkins'),
  ('appFooterName', 'string', 'PixelSkins'),
  ('appSeoTitle', 'string', 'PixelSkins'),
  ('appSeoDescription', 'string', 'Pick your knives, gloves and skins for PixelLan servers, then type !ws in game.'),
  ('appLogoUrl', 'string', 'data:image/svg+xml;base64,' || :'logo'),
  ('appFaviconUrl', 'string', 'data:image/svg+xml;base64,' || :'icon'),
  ('appFaviconMimeType', 'string', 'image/svg+xml'),
  ('appCountry', 'string', 'br'),
  ('steamApiKey', 'string', :'steam_key'),
  ('steamCallbackUrl', 'string', rtrim(:'public_url', '/') || '/sign-in/steam/callback'),
  -- 3D view of items and the sticker editor, from 3d.cstrike.app. Free with a small watermark and 5,000 requests per hour
  -- for the whole site (then it falls back to 2D); a paid key from the author lifts both.
  ('viewerEnabled', 'boolean', 'true'),
  ('viewerKey', 'string', :'viewer_key'),
  -- Game servers can count StatTrak kills and sprays without an API key (rate limited per item).
  ('apiPublicStatTrakIncrement', 'boolean', 'true'),
  ('apiPublicSprayConsume', 'boolean', 'true')
ON CONFLICT (name) DO UPDATE SET type = EXCLUDED.type, value = EXCLUDED.value;
