/**
 * Canonical curated fallback video URL allowlist shared by Library and
 * Session screens. Enforces the exact reviewed YouTube watch URL invariant
 * checked by `packages/core-db/test/verify_library.py`, so restored database
 * rows containing arbitrary schemes or hosts cannot reach `Linking.openURL`
 * while valid curated video links remain available regardless of
 * `movement_media.status`.
 */
const CANONICAL_FALLBACK_VIDEO_URL = /^https:\/\/www\.youtube\.com\/watch\?v=[A-Za-z0-9_-]{11}$/;

export function resolveSafeFallbackVideoUrl(rawUrl: string | null | undefined): string | null {
  if (typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  return CANONICAL_FALLBACK_VIDEO_URL.test(trimmed) ? trimmed : null;
}
