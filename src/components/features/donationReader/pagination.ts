// Donation list pagination. Pure, no Solid.

/** A page number, or an ellipsis before/after the current page's window. */
export type PageItem = number | 'gapBefore' | 'gapAfter'

/** At least one (an empty list is one empty page). */
export const pageCount = (total: number, pageSize: number) =>
  Math.max(1, Math.ceil(Math.max(0, total) / pageSize))

export const clampPage = (page: number, pages: number) =>
  Math.min(Math.max(1, Math.floor(page)), Math.max(1, pages))

/**
 * First, last and current ±1, with gaps (`1 … 4 5 6 … 15`). A gap never hides a single page:
 * `1 2 3 4 … 15`, not `1 … 3 4 … 15`.
 */
export function pageWindow(current: number, pages: number): PageItem[] {
  if (pages <= 1) return [1]
  const page = clampPage(current, pages)
  const shown = new Set([1, pages, page - 1, page, page + 1])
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

/** "51–100 of 734"; empty when the page shows none. */
export function rangeText(page: number, pageSize: number, total: number): string {
  if (total <= 0) return ''
  const first = (page - 1) * pageSize + 1
  if (first > total) return ''
  const last = Math.min(page * pageSize, total)
  return `${count.format(first)}–${count.format(last)} of ${count.format(total)}`
}
