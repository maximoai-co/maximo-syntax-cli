import { writeFileSync } from 'fs'
import { useEffect } from 'react'
import { isEnvTruthy } from '../utils/envUtils.js'

export function useAfterFirstRender(): void {
  useEffect(() => {
    // Used by bench/startup.mjs to measure time to first render.
    if (isEnvTruthy(process.env.MAXIMO_SYNTAX_EXIT_AFTER_FIRST_RENDER)) {
      const ms = Math.round(process.uptime() * 1000)
      const reportFile = process.env.MAXIMO_SYNTAX_FIRST_RENDER_REPORT
      if (reportFile) {
        try {
          writeFileSync(
            reportFile,
            JSON.stringify({
              firstRenderMs: ms,
              maxRssKb: process.resourceUsage().maxRSS,
            }),
          )
        } catch {
          // Best effort: the stderr line below still reports the time.
        }
      }
      process.stderr.write(`\nStartup time: ${ms}ms\n`)
      // eslint-disable-next-line custom-rules/no-process-exit
      process.exit(0)
    }
  }, [])
}
