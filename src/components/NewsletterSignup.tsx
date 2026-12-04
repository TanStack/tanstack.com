import * as React from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { CheckIcon, SignInIcon, EnvelopeIcon } from '@phosphor-icons/react'
import { twMerge } from 'tailwind-merge'
import { useToast } from '~/components/ToastProvider'
import { useLoginModal } from '~/contexts/LoginModalContext'
import { currentUserQueryOptions, useCurrentUser } from '~/hooks/useCurrentUser'
import { Button } from '~/ui'
import { Button as DsButton } from '~/components/ds/ui'
import { addUserSignupSource } from '~/utils/users.functions'

type NewsletterSignupProps = {
  className?: string
  buttonClassName?: string
  noteClassName?: string
  successClassName?: string
  showNote?: boolean
  /** Overrides the button label in both the logged-in and logged-out states. */
  label?: string
  showIcon?: boolean
  /** `ds` renders the design-system Button; `legacy` keeps the docs-era one. */
  appearance?: 'legacy' | 'ds'
}

export function NewsletterSignup({
  className,
  buttonClassName,
  noteClassName,
  successClassName,
  showNote = true,
  label,
  showIcon = true,
  appearance = 'legacy',
}: NewsletterSignupProps) {
  const user = useCurrentUser()
  const queryClient = useQueryClient()
  const { notify } = useToast()
  const { openLoginModal } = useLoginModal()
  const isSubscribed = user?.signupSources.includes('newsletter') ?? false

  const { mutate, isPending } = useMutation({
    mutationFn: () => addUserSignupSource({ data: { source: 'newsletter' } }),
    onSuccess: () => queryClient.invalidateQueries(currentUserQueryOptions),
  })

  const handleSubscribe = React.useCallback(() => {
    if (isPending || isSubscribed) {
      return
    }

    const subscribe = () =>
      mutate(undefined, {
        onSuccess: (result) => {
          notify(
            <div>
              <div className="font-medium">
                {result.alreadyTagged
                  ? 'Already subscribed'
                  : "You're subscribed"}
              </div>
              <div className="text-gray-500 dark:text-gray-400 text-xs">
                We'll use your TanStack login email.
              </div>
            </div>,
          )
        },
        onError: () => {
          notify(
            <div>
              <div className="font-medium">Subscription failed</div>
              <div className="text-gray-500 dark:text-gray-400 text-xs">
                Please try again in a moment
              </div>
            </div>,
          )
        },
      })

    if (!user) {
      openLoginModal({
        onSuccess: subscribe,
      })
      return
    }

    subscribe()
  }, [isPending, isSubscribed, mutate, notify, openLoginModal, user])

  if (isSubscribed) {
    return (
      <p
        className={twMerge(
          'inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700 dark:text-emerald-400',
          successClassName,
        )}
      >
        <CheckIcon className="h-3.5 w-3.5" />
        You're subscribed
      </p>
    )
  }

  const ButtonComponent = appearance === 'ds' ? DsButton : Button

  return (
    <div className={twMerge('grid gap-2', className)}>
      <ButtonComponent
        type="button"
        onClick={handleSubscribe}
        disabled={isPending}
        className={twMerge('w-full', buttonClassName)}
      >
        {!showIcon ? null : user ? (
          <EnvelopeIcon className="h-4 w-4" />
        ) : (
          <SignInIcon className="h-4 w-4" />
        )}
        {isPending
          ? 'Subscribing...'
          : (label ??
            (user ? 'Subscribe with my login' : 'Log in to subscribe'))}
      </ButtonComponent>
      {showNote ? (
        <p
          className={twMerge(
            'text-xs text-gray-500 dark:text-gray-400',
            noteClassName,
          )}
        >
          We'll use your TanStack login email.
        </p>
      ) : null}
    </div>
  )
}
