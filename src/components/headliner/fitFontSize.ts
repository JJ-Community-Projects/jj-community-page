/**
 * Shrinks `el`'s font from its CSS size towards `min` px until `fits(el)`. If `min` doesn't fit
 * either, sets `data-unfit` and lets words break, so nothing is cut off.
 */
export const fitFontSize = (
  el: HTMLElement,
  fits: (el: HTMLElement) => boolean,
  min = 6,
) => {
  el.style.fontSize = ''
  el.style.overflowWrap = ''
  delete el.dataset.unfit
  if (fits(el)) return
  const max = parseFloat(getComputedStyle(el).fontSize)
  let lo = Math.min(min, max)
  let hi = max
  // ~0.1px precision
  for (let i = 0; i < 7; i++) {
    const mid = (lo + hi) / 2
    el.style.fontSize = `${mid}px`
    if (fits(el)) lo = mid
    else hi = mid
  }
  el.style.fontSize = `${lo}px`
  if (!fits(el)) {
    el.dataset.unfit = ''
    el.style.overflowWrap = 'anywhere'
  }
}

/** No word sticks out of `el`'s width. */
export const fitsWidth = (el: HTMLElement) =>
  el.scrollWidth <= el.clientWidth + 0.5

export const lineCount = (el: HTMLElement) => {
  const range = document.createRange()
  range.selectNodeContents(el)
  return new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size
}

/** Narrows wrapped text to its longest line (CSS keeps the full width). Call after fitting. */
export const shrinkToLines = (el: HTMLElement) => {
  const range = document.createRange()
  range.selectNodeContents(el)
  const rects = [...range.getClientRects()]
  if (!rects.length) return
  const left = Math.min(...rects.map((r) => r.left))
  const right = Math.max(...rects.map((r) => r.right))
  const style = getComputedStyle(el)
  const padding = parseFloat(style.paddingLeft) + parseFloat(style.paddingRight)
  // Rounded up so the lines don't re-wrap
  el.style.width = `${Math.ceil(right - left + padding)}px`
}

/**
 * Fits a tile title into `room` height: bottom right, at most half wide; if that needs more than 2 lines
 * or a smaller font, a full-width banner (`data-wide`) when it does better.
 */
export const fitTitle = (el: HTMLElement, room: number) => {
  const fits = (e: HTMLElement) => fitsWidth(e) && e.offsetHeight <= room
  const layout = (wide: boolean) => {
    if (wide) el.dataset.wide = ''
    else delete el.dataset.wide
    el.style.width = ''
    fitFontSize(el, fits)
    return {
      size: parseFloat(getComputedStyle(el).fontSize),
      lines: lineCount(el),
    }
  }
  el.style.fontSize = ''
  const base = parseFloat(getComputedStyle(el).fontSize)
  const half = layout(false)
  if (half.size < base - 0.01 || half.lines > 2) {
    const wide = layout(true)
    if (wide.size > half.size + 0.01 || wide.lines < half.lines) return
    layout(false)
  }
  shrinkToLines(el)
}
