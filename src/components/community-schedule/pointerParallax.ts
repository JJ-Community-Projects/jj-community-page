import { onCleanup } from 'solid-js'

type PointerHandler = (
  event: PointerEvent & { currentTarget: HTMLElement },
) => void

/**
 * Mouse parallax: writes the pointer position over the element as `--px` / `--py` (-1 … 1) once a
 * frame, 0 on leave. Mouse only, off with reduced motion.
 */
export const createPointerParallax = () => {
  let frame = 0
  const write = (el: HTMLElement, x: number, y: number) => {
    cancelAnimationFrame(frame)
    frame = requestAnimationFrame(() => {
      el.style.setProperty('--px', x.toFixed(3))
      el.style.setProperty('--py', y.toFixed(3))
    })
  }
  // Never set during server rendering
  onCleanup(() => frame && cancelAnimationFrame(frame))

  const onPointerMove: PointerHandler = (event) => {
    if (event.pointerType !== 'mouse') return
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const rect = event.currentTarget.getBoundingClientRect()
    write(
      event.currentTarget,
      ((event.clientX - rect.left) / rect.width) * 2 - 1,
      ((event.clientY - rect.top) / rect.height) * 2 - 1,
    )
  }
  const onPointerLeave: PointerHandler = (event) =>
    write(event.currentTarget, 0, 0)

  return { onPointerMove, onPointerLeave }
}
