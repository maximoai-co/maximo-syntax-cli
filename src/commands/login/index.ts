import type { Command } from '../../commands.js'
import { hasApiKeyAuth } from '../../utils/auth.js'
import { isEnvTruthy } from '../../utils/envUtils.js'

export default () =>
  ({
    type: 'local-jsx',
    name: 'login',
    description: hasApiKeyAuth()
      ? 'Switch Maximo Syntax accounts'
      : 'Sign in to Maximo Syntax',
    isEnabled: () => !isEnvTruthy(process.env.DISABLE_LOGIN_COMMAND),
    load: () => import('./login.js'),
  }) satisfies Command
