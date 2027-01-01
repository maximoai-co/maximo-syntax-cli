
function loadVerifyContent(): { skillMd: string; skillFiles: Record<string, string> } {
  try {
    /* eslint-disable @typescript-eslint/no-require-imports */
    const { SKILL_FILES, SKILL_MD } = require('./verifyContent.js') as {
      SKILL_FILES: Record<string, string>
      SKILL_MD: string
    }
    /* eslint-enable @typescript-eslint/no-require-imports */
    return { skillMd: SKILL_MD, skillFiles: SKILL_FILES }
  } catch {
    return {
      skillMd:
        '# Verify\n\nVerify a code change does what it should by running the app.',
      skillFiles: {},
    }
  }
}

export function registerVerifySkill(): void {
  return
}
