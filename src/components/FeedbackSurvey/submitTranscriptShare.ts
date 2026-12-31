import type { Message } from '../../types/message.js'

type TranscriptShareResult = {
  success: boolean
  transcriptId?: string
}

export type TranscriptShareTrigger =
  | 'bad_feedback_survey'
  | 'good_feedback_survey'
  | 'frustration'
  | 'memory_survey'

/**
 * X1: transcripts were posted to an Anthropic endpoint. Maximo Syntax has no
 * transcript-sharing service, so nothing is sent and the share reports that
 * it didn't happen.
 */
export async function submitTranscriptShare(
  _messages: Message[],
  _trigger: TranscriptShareTrigger,
  _appearanceId: string,
): Promise<TranscriptShareResult> {
  return { success: false }
}
