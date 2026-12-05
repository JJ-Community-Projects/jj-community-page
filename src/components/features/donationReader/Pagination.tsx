import { type Component, For } from 'solid-js'
import { FaSolidChevronLeft, FaSolidChevronRight } from 'solid-icons/fa'
import { Button, IconButton } from '../../ui/Button'
import { pageWindow } from './pagination.ts'

type PaginationProps = {
  page: number
  pageCount: number
  onPage: (page: number) => void
  ref?: (el: HTMLElement) => void
}

/**
 * Prev / Next with the page numbers between them (`1 … 4 5 6 … 15`); on narrow screens just
 * "Page 5 of 15". The ends are aria-disabled, not disabled, so focus stays on them. The range
 * ("51–100 of 734") and the page size sit below it, outside the landmark (the reader's list
 * footer): they stay when everything fits on one page.
 */
export const Pagination: Component<PaginationProps> = (props) => {
  const atFirst = () => props.page <= 1
  const atLast = () => props.page >= props.pageCount
  return (
    <nav ref={props.ref} aria-label="Pagination" class="flex justify-center">
      <div class="flex items-center gap-1">
        <Button
          size="sm"
          variant="ghost"
          aria-label="Previous page"
          aria-disabled={atFirst() || undefined}
          onClick={() => !atFirst() && props.onPage(props.page - 1)}
        >
          <FaSolidChevronLeft class="size-3" aria-hidden="true" />
          Prev
        </Button>
        <ul class="hidden items-center gap-1 sm:flex">
          <For each={pageWindow(props.page, props.pageCount)}>
            {(item) =>
              typeof item === 'number' ? (
                <li>
                  <IconButton
                    size="sm"
                    variant={item === props.page ? 'secondary' : 'ghost'}
                    class="tabular-nums"
                    aria-label={`Page ${item}`}
                    aria-current={item === props.page ? 'page' : undefined}
                    onClick={() => props.onPage(item)}
                  >
                    {item}
                  </IconButton>
                </li>
              ) : (
                <li aria-hidden="true" class="text-fg-muted w-6 text-center text-xs">
                  …
                </li>
              )
            }
          </For>
        </ul>
        <span class="text-fg-muted px-2 text-xs tabular-nums sm:hidden">
          Page {props.page} of {props.pageCount}
        </span>
        <Button
          size="sm"
          variant="ghost"
          aria-label="Next page"
          aria-disabled={atLast() || undefined}
          onClick={() => !atLast() && props.onPage(props.page + 1)}
        >
          Next
          <FaSolidChevronRight class="size-3" aria-hidden="true" />
        </Button>
      </div>
    </nav>
  )
}
