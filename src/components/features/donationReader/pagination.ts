// Numbered pages of the donation list: how many, which page buttons to show, the range text.
// Pure, no Solid.

/** A page number, or a gap (an ellipsis) before or after the pages around the current one. */
export type PageItem = number | 'gapBefore' | 'gapAfter'

/** Pages needed for `total` rows; at least one (an empty list is one empty page). */
export const pageCount = (total: number, pageSize: number) =>
  Math.max(1, Math.ceil(Math.max(0, total) / pageSize))

/** `page` within 1..pageCount. */
export const clampPage = (page: number, pages: number) =>
  Math.min(Math.max(1, Math.floor(page)), Math.max(1, pages))

/**
 * The page buttons: the first, the last and the current one with its neighbours, with a gap where
 * pages are left out (`1 … 4 5 6 … 15`). A gap would hide a single page: that page is shown
 * instead (`1 2 3 4 … 15`, not `1 … 3 4 … 15`).
 */
export function pageWindow(current: number, pages: number): PageItem[] {
  if (pages <= 1) return [1]
  const page = clampPage(current, pages)
  const shown = new Set([1, pages, page - 1, page, page + 1])
  // A gap of one page shows the page
  if (shown.has(3)) shown.add(2)
  if (shown.has(pages - 2)) shown.add(pages - 1)
  const numbers = [...shown].filter((n) => n >= 1 && n <= pages).sort((a, b) => a - b)
  const out: PageItem[] = []
  numbers.forEach((n, i) => {
    if (i > 0 && n - numbers[i - 1] > 1) out.push(n <= page ? 'gapBefore' : 'gapAfter')
    out.push(n)
  })
  return out
}

const count = new Intl.NumberFormat('en-GB')

/** "51–100 of 734": the rows the page shows out of all; empty when the page shows none. */
export function rangeText(page: number, pageSize: number, total: number): string {
  if (total <= 0) return ''
  const first = (page - 1) * pageSize + 1
  if (first > total) return ''
  const last = Math.min(page * pageSize, total)
  return `${count.format(first)}–${count.format(last)} of ${count.format(total)}`
}
