import fs from 'node:fs/promises';
import path from 'node:path';
import { downloadFile, extractArchive } from './download.js';
import { runStreaming } from './exec.js';
import type { ServerPaths } from './paths.js';
import { parseOverview, type RadarCalibration } from './live/radar.js';

/**
 * Radar images and calibration, taken from the CS2 server installed on this PC (never shipped in the repo):
 * Source2Viewer-CLI (ValveResourceFormat, MIT) reads pak01_dir.vpk once per CS2 version and converts the
 * radar textures to PNG. Result in <server>/lan-host/radar/:
 *   index.json            { patchVersion, maps: [...] }
 *   <map>.json            calibration + one image per level
 *   <map>_<level>.png
 */

/**
 * Pinned like the plugins (downloaded only with a matching SHA-256).
 * [VERIFY] Release 20.1 and these hashes were read from the GitHub release page, not downloaded and checked here.
 */
export const RADAR_TOOL = {
  version: '20.1',
  win32: { asset: 'cli-windows-x64.zip', exe: 'Source2Viewer-CLI.exe', sha256: '67aaf8a67a85ca60fd09ff343e62103a4cdf3a2d177fc656231d7d734c5b3aa3' },
  linux: { asset: 'cli-linux-x64.zip', exe: 'Source2Viewer-CLI', sha256: '29d25a6d6b62377fc5386c3e5145b0a2180a401a50041afe9494b3f503deaef5' },
} as const;

/** Paths inside the VPK. [ASSUMPTION] Same layout as CS:GO/CS2 client: overviews + panorama overhead maps. */
export const RADAR_VPK_FILTER = 'resource/overviews/,panorama/images/overheadmaps/';

export interface RadarMapAssets extends Omit<RadarCalibration, 'levels'> {
  map: string;
  levels: { name: string; altitudeMin: number; altitudeMax: number; image: string | null }[];
}

export interface RadarIndex {
  patchVersion: string | null;
  extractedAt: string;
  maps: string[];
}

const MAP_NAME = /^[a-z0-9_]{1,64}$/;
/** JSON has no Infinity: open-ended levels are stored as ±1e9. */
const FAR = 1e9;

export const radarCacheDir = (paths: ServerPaths) => path.join(paths.serverDir, 'lan-host', 'radar');

export async function readRadarIndex(paths: ServerPaths): Promise<RadarIndex | null> {
  try {
    const value = JSON.parse(await fs.readFile(path.join(radarCacheDir(paths), 'index.json'), 'utf8')) as RadarIndex;
    return Array.isArray(value.maps) ? value : null;
  } catch {
    return null;
  }
}

/** Calibration + image names of one map, or null when it was not extracted. */
export async function readRadarMap(paths: ServerPaths, map: string): Promise<RadarMapAssets | null> {
  if (!MAP_NAME.test(map)) return null;
  try {
    return JSON.parse(await fs.readFile(path.join(radarCacheDir(paths), `${map}.json`), 'utf8')) as RadarMapAssets;
  } catch {
    return null;
  }
}

/** Absolute path of a level image, only for names this module wrote (<map>_<level>.png). */
export function radarImagePath(paths: ServerPaths, file: string): string | null {
  if (!/^[a-z0-9_]{1,64}_[a-z0-9_]{1,32}\.png$/.test(file)) return null;
  return path.join(radarCacheDir(paths), file);
}

/**
 * Picks the radar image of each level among the decompiled overhead map PNGs.
 * Names seen: de_nuke_radar_psd.png, de_nuke_lower_radar_psd.png, de_dust2_radar.png. Spectator/variant
 * images (…_radar_spectate…) are ignored.
 */
export function pickLevelImages(map: string, files: string[]): Map<string, string> {
  const out = new Map<string, { file: string; rank: number }>();
  const escaped = map.replace(/[^a-z0-9_]/g, '');
  const re = new RegExp(`^${escaped}(?:_([a-z0-9]+))?_radar(_psd|_tga)?\\.png$`);
  for (const file of files) {
    const m = re.exec(file.toLowerCase());
    if (!m) continue;
    const level = m[1] ?? 'default';
    const rank = m[2] === '_psd' ? 0 : m[2] === '_tga' ? 1 : 2;
    const prev = out.get(level);
    if (!prev || rank < prev.rank) out.set(level, { file, rank });
  }
  return new Map([...out].map(([k, v]) => [k, v.file]));
}

/** Builds <map>.json + copies the images from the CLI output folder. Returns the maps written. */
export async function buildRadarCache(extracted: string, cacheDir: string): Promise<string[]> {
  const overviewDir = path.join(extracted, 'resource', 'overviews');
  const imageDir = path.join(extracted, 'panorama', 'images', 'overheadmaps');
  const overviews = (await fs.readdir(overviewDir).catch(() => [] as string[])).filter((f) => /\.txt$/i.test(f));
  const images = await fs.readdir(imageDir).catch(() => [] as string[]);
  await fs.mkdir(cacheDir, { recursive: true });
  const maps: string[] = [];
  for (const file of overviews) {
    const map = file.slice(0, -4).toLowerCase();
    if (!MAP_NAME.test(map)) continue;
    const cal = parseOverview(await fs.readFile(path.join(overviewDir, file), 'utf8').catch(() => ''));
    if (!cal) continue;
    const picked = pickLevelImages(map, images);
    if (!picked.has('default')) continue; // no radar image: not a playable map overview
    const levels: RadarMapAssets['levels'] = [];
    for (const level of cal.levels) {
      const src = picked.get(level.name);
      const image = src ? `${map}_${level.name}.png` : null;
      if (src && image) await fs.copyFile(path.join(imageDir, src), path.join(cacheDir, image));
      levels.push({ name: level.name, altitudeMin: Math.max(-FAR, level.altitudeMin), altitudeMax: Math.min(FAR, level.altitudeMax), image });
    }
    const assets: RadarMapAssets = { map, posX: cal.posX, posY: cal.posY, scale: cal.scale, levels };
    await fs.writeFile(path.join(cacheDir, `${map}.json`), JSON.stringify(assets, null, 2), 'utf8');
    maps.push(map);
  }
  return maps;
}

/** Downloads the CLI for this OS (once per version) and returns its executable. */
export async function ensureRadarTool(paths: ServerPaths, log: (m: string) => void, platform: 'win32' | 'linux' = process.platform === 'linux' ? 'linux' : 'win32'): Promise<string> {
  const tool = RADAR_TOOL[platform];
  const dir = path.join(paths.toolsDir, `source2viewer-${RADAR_TOOL.version}`);
  const exe = path.join(dir, tool.exe);
  if (await fs.access(exe).then(() => true, () => false)) return exe;
  log(`Downloading Source2Viewer-CLI ${RADAR_TOOL.version} (radar images)...`);
  const zip = path.join(paths.tempDir, `source2viewer-${RADAR_TOOL.version}-${tool.asset}`);
  await downloadFile(`https://github.com/ValveResourceFormat/ValveResourceFormat/releases/download/${RADAR_TOOL.version}/${tool.asset}`, zip, fetch, { sha256: tool.sha256, maxBytes: 256 * 1024 * 1024 });
  await fs.mkdir(dir, { recursive: true });
  extractArchive(zip, dir);
  await fs.rm(zip, { force: true });
  if (platform === 'linux') await fs.chmod(exe, 0o755);
  return exe;
}

let running: Promise<RadarIndex | null> | null = null;

/**
 * Makes sure the radar cache matches the installed CS2 version. Cheap when it already does.
 * Never throws: the radar falls back to a plain grid when there are no images.
 */
export function ensureRadarAssets(paths: ServerPaths, patchVersion: string | null, log: (m: string) => void): Promise<RadarIndex | null> {
  running ??= (async () => {
    const current = await readRadarIndex(paths);
    if (current && current.maps.length && current.patchVersion === patchVersion) return current;
    const out = path.join(paths.tempDir, 'radar-extract');
    try {
      const exe = await ensureRadarTool(paths, log);
      await fs.rm(out, { recursive: true, force: true });
      await fs.mkdir(out, { recursive: true });
      log('Extracting radar images from the CS2 server files...');
      const code = await runStreaming(exe, ['-i', path.join(paths.csgoDir, 'pak01_dir.vpk'), '-o', out + path.sep, '-d', '-f', RADAR_VPK_FILTER], undefined, () => undefined);
      if (code !== 0) throw new Error(`Source2Viewer-CLI exited with code ${code}`);
      const cacheDir = radarCacheDir(paths);
      const maps = await buildRadarCache(out, cacheDir);
      if (!maps.length) throw new Error('no radar overviews found in pak01_dir.vpk');
      const index: RadarIndex = { patchVersion, extractedAt: new Date().toISOString(), maps };
      await fs.writeFile(path.join(cacheDir, 'index.json'), JSON.stringify(index, null, 2), 'utf8');
      log(`Radar images ready for ${maps.length} maps.`);
      return index;
    } catch (err) {
      log(`Radar images: ${(err as Error).message}. The radar shows a plain grid instead.`);
      return current;
    } finally {
      await fs.rm(out, { recursive: true, force: true }).catch(() => undefined);
    }
  })().finally(() => { running = null; });
  return running;
}
