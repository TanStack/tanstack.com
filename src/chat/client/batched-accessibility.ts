import { Accessibility } from '@dnd-kit/dom'
import { signal } from '@dnd-kit/state'

/**
 * dnd-kit rescans every draggable each time one of them registers, changes or
 * unregisters, so a list of rows costs the square of its length. This rescans
 * once, after all changes made in the same task.
 */
export class BatchedAccessibility extends Accessibility {
  protected registerEffect(scan: () => void) {
    const batch = signal(0)
    let due = true
    return super.registerEffect(() => {
      // While a scan is pending, this is the only subscription, so further
      // changes cost nothing.
      const current = batch.value
      if (due) {
        due = false
        scan()
      } else {
        due = true
        queueMicrotask(() => (batch.value = current + 1))
      }
    })
  }
}
