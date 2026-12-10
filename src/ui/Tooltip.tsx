import * as React from 'react'
import { Tooltip as BaseTooltip } from '@base-ui/react/tooltip'
import { twMerge } from 'tailwind-merge'

interface TooltipProps {
  children: React.ReactElement
  content: React.ReactNode
  side?: 'top' | 'right' | 'bottom' | 'left'
  align?: 'start' | 'center' | 'end'
  delayDuration?: number
  className?: string
}

function useIsTouchDevice() {
  const [isTouchDevice, setIsTouchDevice] = React.useState(false)

  React.useEffect(() => {
    setIsTouchDevice(
      window.matchMedia('(hover: none)').matches ||
        navigator.maxTouchPoints > 0,
    )
  }, [])

  return isTouchDevice
}

export function Tooltip({
  children,
  content,
  side = 'top',
  align = 'center',
  delayDuration = 200,
  className,
}: TooltipProps) {
  const isTouchDevice = useIsTouchDevice()

  if (!content || isTouchDevice) {
    return <>{children}</>
  }

  return (
    <BaseTooltip.Root>
      <BaseTooltip.Trigger delay={delayDuration} render={children} />
      <BaseTooltip.Portal>
        <BaseTooltip.Positioner
          side={side}
          align={align}
          sideOffset={5}
          className="z-[var(--z-above-overlay)]"
        >
          <BaseTooltip.Popup
            data-ds-pop=""
            className={twMerge(
              'rounded-lg px-3 py-2 text-xs',
              'bg-background-inverse text-text-inverse',
              'shadow-lg',
              'origin-(--transform-origin)',
              className,
            )}
          >
            {content}
            <BaseTooltip.Arrow className="fill-background-inverse" />
          </BaseTooltip.Popup>
        </BaseTooltip.Positioner>
      </BaseTooltip.Portal>
    </BaseTooltip.Root>
  )
}
