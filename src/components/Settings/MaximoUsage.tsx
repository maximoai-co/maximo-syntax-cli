import * as React from 'react'
import { useEffect, useState } from 'react'
import { formatCost } from 'src/cost-tracker.js'
import { Box, Text } from '../../ink.js'
import { useKeybinding } from '../../keybindings/useKeybinding.js'
import {
  type MaximoUsage,
  setCreditsSwitch,
  spendBankedReset,
} from '../../services/api/usage.js'
import { formatResetText } from '../../utils/format.js'
import { logError } from '../../utils/log.js'
import { ConfigurableShortcutHint } from '../ConfigurableShortcutHint.js'
import { Byline } from '../design-system/Byline.js'
import { LimitBar } from './Usage.js'

const CONFIRM_MS = 8_000

/** The server's own sentence when it has one. */
function reason(error: unknown): string {
  const message = (error as { response?: { data?: { error?: { message?: unknown } } } })?.response?.data?.error?.message
  return typeof message === 'string' ? message : "That didn't work. Please try again."
}

/** What the credits line says. */
export function creditsText({ plan, credits }: Pick<MaximoUsage, 'plan' | 'credits'>): string {
  const balance = formatCost(credits.balance, 2)
  if (credits.payAsYouGo) return `You pay as you go. ${balance} in API credits left.`
  if (credits.balance <= 0 && credits.enabled) return 'Your API credits are used up. At a limit, requests wait until it starts again.'
  if (credits.balance <= 0) return plan === 'free' ? '' : 'No API credits. At a limit, requests wait until it starts again.'
  return credits.enabled
    ? `${balance} in API credits. They take over at a limit.`
    : `${balance} in API credits. They stay untouched at a limit.`
}

export function resetsText({ resets }: Pick<MaximoUsage, 'resets'>): string {
  const first = resets[0]
  if (!first) return ''
  const expires = formatResetText(first.expires_at, true, false)
  return resets.length === 1
    ? `1 banked reset. It expires ${expires}.`
    : `${resets.length} banked resets. The first expires ${expires}.`
}

/** A Maximo account's limits, its banked resets and the API credits switch. */
export function MaximoUsageView({ usage: loaded, maxWidth }: { usage: MaximoUsage; maxWidth: number }): React.ReactNode {
  const [usage, setUsage] = useState(loaded)
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<{ text: string; failed?: boolean } | null>(null)
  const { credits, resets } = usage
  const canSwitch = credits.balance > 0

  useEffect(() => {
    if (!confirming) return
    const timer = setTimeout(() => setConfirming(false), CONFIRM_MS)
    return () => clearTimeout(timer)
  }, [confirming])

  const change = (work: () => Promise<MaximoUsage | null>, done: (next: MaximoUsage) => string) => {
    setBusy(true)
    setNote(null)
    work()
      .then(next => {
        if (!next) return
        setUsage(next)
        setNote({ text: done(next) })
      })
      .catch(error => {
        logError(error as Error)
        setNote({ text: reason(error), failed: true })
      })
      .finally(() => setBusy(false))
  }

  useKeybinding('usage:useReset', () => {
    if (!confirming) {
      setNote(null)
      setConfirming(true)
      return
    }
    setConfirming(false)
    change(() => spendBankedReset(resets[0]!.id), () => 'Done. Both limits are full again, and a new week starts now.')
  }, { context: 'Settings', isActive: usage.canReset && !busy })

  useKeybinding('usage:toggleCredits', () => {
    change(() => setCreditsSwitch(!credits.enabled), next =>
      next.credits.enabled
        ? next.credits.payAsYouGo ? 'You now pay with API credits.' : 'API credits now take over at a limit.'
        : next.plan === 'free' ? 'You now use the Free limits, with the Atlas models.' : 'Requests now wait at a limit.')
  }, { context: 'Settings', isActive: canSwitch && !busy })

  const limits = [
    { title: usage.dayPass ? 'Day pass' : '5-hour limit', limit: usage.five_hour },
    ...(usage.dayPass ? [] : [{ title: 'Weekly limit', limit: usage.seven_day }]),
  ]
  const credit = creditsText(usage)
  const atlasOnly = usage.plan === 'free' && !credits.payAsYouGo
  const resetLine = credits.payAsYouGo ? '' : resetsText(usage)

  return (
    <Box flexDirection="column" gap={1} width="100%">
      <Text bold>{credits.payAsYouGo ? 'API credits' : `${usage.planName}${usage.dayPass ? ' day pass' : ' plan'}`}</Text>
      {limits.map(({ title, limit }) => limit && <LimitBar key={title} title={title} limit={limit} maxWidth={maxWidth} />)}
      {(resetLine || credit || atlasOnly) && (
        <Box flexDirection="column">
          {resetLine && <Text>{resetLine}</Text>}
          {credit && <Text dimColor>{credit}</Text>}
          {atlasOnly && <Text dimColor>Free covers the Atlas models. /upgrade opens the rest.</Text>}
        </Box>
      )}
      {confirming && <Text color="warning">Both limits go back to full and a new week starts now. You can&apos;t undo this. Press u again to use the reset.</Text>}
      {note && <Text color={note.failed ? 'error' : 'success'}>{note.text}</Text>}
      <Text dimColor>
        <Byline>
          {usage.canReset && <ConfigurableShortcutHint action="usage:useReset" context="Settings" fallback="u" description="use a reset" />}
          {canSwitch && <ConfigurableShortcutHint action="usage:toggleCredits" context="Settings" fallback="c" description={credits.enabled ? 'turn credits off' : 'turn credits on'} />}
          <ConfigurableShortcutHint action="confirm:no" context="Settings" fallback="Esc" description="close" />
        </Byline>
      </Text>
    </Box>
  )
}
