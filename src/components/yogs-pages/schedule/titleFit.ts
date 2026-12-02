import { BEBAS_ADVANCE, BEBAS_KERN } from './bebasMetrics.ts'

// Poster-style tile titles from `titleLines`: all lines as wide as the block, sizes as fractions of
// the tile width (turned into CSS by fittedBlockWidth).

export const TITLE_TRACKING = 0.02
export const TITLE_LEADING = 0.95
export const SUBTITLE_SIZE = 0.095
export const SUBTITLE_TRACKING = 0.05
export const SUBTITLE_LEADING = 1.05
export const SUBTITLE_GAP = 0.15

const MAX_BLOCK = 0.88
const MAX_LINE_SIZE = 0.5
const BLOCK_MARGIN_Y = 0.02
/** Biggest line / smallest line */
const MAX_RATIO = 1.5
const FALLBACK_ADVANCE = 0.4

/** In --yogs-rem; `top` is the VOD icon row, kept free on every tile */
export const RESERVE_REM = { avatars: 1.5, live: 1.25, top: 0.75 }
export const CHIP_GAP_REM = 0.125
export const AVATARS_MIN_SIZE = 3

export const countdownRem = (size: number) =>
  size >= 3 ? { font: 0.6875, line: 0.9375 } : { font: 0.5625, line: 0.6875 }

export interface TitleFit {
  /** font size = block / em */
  lines: { text: string; em: number }[]
  subtitleLines: string[]
  maxBlock: number
  heightPerBlock: number
  subtitleHeight: number
}

export function lineEm(text: string, tracking: number): number {
  let em = 0
  for (let i = 0; i < text.length; i++) {
    em += (BEBAS_ADVANCE[text[i]] ?? FALLBACK_ADVANCE) + tracking
    if (i > 0) em += BEBAS_KERN[text[i - 1] + text[i]] ?? 0
  }
  return em
}

function wrap(text: string, width: number, tracking: number): string[] {
  const lines: string[] = []
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const last = lines.at(-1)
    if (last !== undefined && lineEm(`${last} ${word}`, tracking) <= width) {
      lines[lines.length - 1] = `${last} ${word}`
    } else lines.push(word)
  }
  return lines
}

export function fitTitle(titleLines: string[], subtitle?: string): TitleFit {
  const texts = titleLines.map((line) => line.toUpperCase())
  const widths = texts.map((text) => lineEm(text, TITLE_TRACKING))
  const floor = Math.max(...widths) / MAX_RATIO
  const lines = texts.map((text, i) => ({ text, em: Math.max(widths[i], floor) }))

  const subtitleLines = subtitle ? wrap(subtitle.toUpperCase(), 1 / SUBTITLE_SIZE, SUBTITLE_TRACKING) : []

  return {
    lines,
    subtitleLines,
    maxBlock: Math.min(MAX_BLOCK, ...lines.map((l) => MAX_LINE_SIZE * l.em)),
    heightPerBlock: lines.reduce((sum, l) => sum + TITLE_LEADING / l.em, 0),
    subtitleHeight: subtitleLines.length
      ? SUBTITLE_SIZE * (subtitleLines.length * SUBTITLE_LEADING + SUBTITLE_GAP)
      : 0,
  }
}

/** Height of the tile's other parts; --yogs-avatars is 0 when avatars are hidden */
export function reserveCss(parts: { size: number; avatars: boolean; countdown: boolean; live: boolean }) {
  const rem =
    RESERVE_REM.top +
    (parts.countdown ? countdownRem(parts.size).line + CHIP_GAP_REM : 0) +
    (parts.live ? RESERVE_REM.live : 0)
  const avatars = parts.avatars ? ` + ${RESERVE_REM.avatars} * var(--yogs-avatars, 1)` : ''
  return `calc(var(--yogs-rem) * (${rem}${avatars}))`
}

/** Block width: as wide as allowed, or narrower to fit the height (needs `container-type: size`) */
export function fittedBlockWidth(fit: TitleFit, reserve: string) {
  const fixed = `${((2 * BLOCK_MARGIN_Y + fit.subtitleHeight) * 100).toFixed(3)}cqi`
  return `min(${(fit.maxBlock * 100).toFixed(3)}cqi, (100cqh - ${fixed} - ${reserve}) / ${fit.heightPerBlock.toFixed(4)})`
}
