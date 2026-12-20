/**
 * theme.ts — the pikeMethods visual system. CANONICAL.
 *
 * Source of truth: the approved Claude-Design handoff
 * (pikeMethods Design.dc.html, section 1a), reviewed and ratified by the
 * lead designer 2026-07-20. Every screen styles FROM these tokens; a hex
 * literal in a screen file is a design defect.
 *
 * The palette IS the product philosophy: seven tokens, ONE accent ("chalk"),
 * and no red/amber/green anywhere — so a safety halt is typographically
 * incapable of looking like failure, and finishing a plan is incapable of
 * looking like a reward. Chalk marks exactly one thing: where you are now.
 */
export const theme = {
  color: {
    ink0: '#111410',   // app background (charcoal ink)
    ink1: '#20251E',   // one raised surface
    line: '#3D4339',   // borders, dividers, disabled fill
    textHi: '#F4F3EB', // paper primary text
    textMid: '#BEC4B9',// secondary text
    textLow: '#8F968A',// supporting metadata, placeholders (>= 4.5:1 on ink0 & ink1)
    chalk: '#F3CE56',  // warm yellow — primary action fill and current position
    onChalk: '#171911',// ink on warm yellow
    pressed: '#DFBC46',// primary button pressed fill
  },
  font: {
    // Archivo variable TTF ships as an app asset, packaged hash-pinned by the
    // packageArchivoFont gradle task into assets/fonts/Archivo.ttf (R8 §2.5).
    family: 'Archivo',
    metric:  { fontSize: 64, lineHeight: 68, fontWeight: '700' as const },
    display: { fontSize: 40, lineHeight: 46, fontWeight: '800' as const },
    title:   { fontSize: 32, lineHeight: 38, fontWeight: '700' as const },
    cue:     { fontSize: 20, lineHeight: 28, fontWeight: '600' as const },
    body:    { fontSize: 16, lineHeight: 24, fontWeight: '400' as const },
    label:   { fontSize: 14, lineHeight: 20, fontWeight: '600' as const },
    eyebrow: { fontSize: 11, lineHeight: 14, fontWeight: '700' as const,
               letterSpacing: 1.6, textTransform: 'uppercase' as const },
  },
  /** 4 · 8 · 12 · 16 · 24 · 32 · 48 — nothing between. */
  space: [0, 4, 8, 12, 16, 24, 32, 48] as const,
  radius: { chip: 2, control: 6, sheet: 10 },
  touch: { min: 56, log: 72, destructiveGap: 16 },
  motion: {
    state: { duration: 160 }, // opacity/transform only; 0 under reduced-motion
    sheet: { duration: 200 },
  },
} as const;

export type Theme = typeof theme;
