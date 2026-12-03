/** Relative luminance (WCAG 2) of a #rgb or #rrggbb colour; null for anything else (CSS vars, names). */
function luminance(hex: string): number | null {
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return null;
  const h = m[1]!.length === 3 ? [...m[1]!].map((c) => c + c).join('') : m[1]!;
  const [r, g, b] = [0, 2, 4].map((i) => {
    const c = parseInt(h.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

/** White or near-black text, whichever reads better on a user-picked colour (avatars, chips, logos). */
export function inkOn(background: string | null | undefined): string {
  const l = background ? luminance(background) : null;
  if (l === null) return '#ffffff';
  // White wins when its contrast ratio beats dark ink's: (1.05)/(l+0.05) vs (l+0.05)/(0.0118+0.05).
  return 1.05 / (l + 0.05) >= (l + 0.05) / 0.0618 ? '#ffffff' : '#1b1b20';
}
