/** Parse origins, never compare URL text prefixes (userinfo can spoof those prefixes). */
export function isPanelNavigation(candidate: string, panelUrl: string): boolean {
  try {
    const target = new URL(candidate); const panel = new URL(panelUrl);
    return !target.username && !target.password && target.origin === panel.origin && /^https?:$/.test(target.protocol);
  } catch { return false; }
}
