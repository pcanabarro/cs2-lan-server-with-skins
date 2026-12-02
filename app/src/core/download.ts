import fs from 'node:fs/promises';
import path from 'node:path';
import AdmZip from 'adm-zip';

export async function downloadFile(url: string, dest: string, fetchImpl: typeof fetch = fetch): Promise<void> {
  const res = await fetchImpl(url, { redirect: 'follow' });
  if (!res.ok) throw new Error(`Download failed (HTTP ${res.status}): ${url}`);
  const data = Buffer.from(await res.arrayBuffer());
  await fs.mkdir(path.dirname(dest), { recursive: true });
  await fs.writeFile(dest, data);
}

/** Extract a zip over destDir, overwriting existing files (same as Expand-Archive -Force). */
export function extractZip(zipFile: string, destDir: string): void {
  new AdmZip(zipFile).extractAllTo(destDir, true);
}
