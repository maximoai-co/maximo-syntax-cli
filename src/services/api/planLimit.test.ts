import { expect, test } from 'bun:test'
import { planLimitFromBody, planLimitFromError } from './planLimit.js'
import { isRetryableApiFailure } from './withRetry.js'
import { getAssistantMessageFromError } from './errors.js'
import { APIError } from './messagesSdk.js'

const sentence = "You've reached this week's limit. It starts again on Friday at 09:00."
const body = { error: { type: 'plan_limit_reached', code: 'weekly_limit', message: sentence, resets_at: '2027-01-08T09:00:00.000Z' } }

test('reads the limit from the body, and nothing from other refusals', () => {
  expect(planLimitFromBody(body)).toEqual({ code: 'weekly_limit', message: sentence, resetsAt: '2027-01-08T09:00:00.000Z' })
  expect(planLimitFromBody({ error: { type: 'rate_limit_error', message: 'Slow down' } })).toBeUndefined()
  expect(planLimitFromBody('busy')).toBeUndefined()
})

test('a plan limit is not tried again and is shown in the words of the server', () => {
  const display = `OpenAI-compatible API error 429: ${JSON.stringify(body)}`
  const error = new APIError(429, { ...body.error, detail: sentence, message: display }, display, new Headers())
  expect(planLimitFromError(error)?.message).toBe(sentence)
  expect(isRetryableApiFailure(error)).toBe(false)
  const shown = getAssistantMessageFromError(error, 'maximo-atlas-1.7')
  expect(JSON.stringify(shown.message.content)).toContain(sentence.slice(0, 20))
  expect(JSON.stringify(shown.message.content)).not.toContain('429')
  expect(shown.error).toBe('rate_limit')
})
