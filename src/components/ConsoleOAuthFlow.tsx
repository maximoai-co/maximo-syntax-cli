import { c as _c } from "react-compiler-runtime";
import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  type AnalyticsMetadata_I_VERIFIED_THIS_IS_NOT_CODE_OR_FILEPATHS,
  logEvent,
} from "src/services/analytics/index.js";
import { installOAuthTokens } from "../cli/handlers/auth.js";
import { useTerminalSize } from "../hooks/useTerminalSize.js";
import { setClipboard } from "../ink/termio/osc.js";
import { useTerminalNotification } from "../ink/useTerminalNotification.js";
import { Box, Link, Text } from "../ink.js";
import { useKeybinding } from "../keybindings/useKeybinding.js";
import { getSSLErrorHint } from "../services/api/errorUtils.js";
import {
  configureCencoriProvider,
  configureMyTabulonProvider,
  configureOpenCodeProvider,
  configureOpenRouterProvider,
} from "../services/api/maximoModels.js";
import { sendNotification } from "../services/notifier.js";
import { OAuthService } from "../services/oauth/index.js";
import { MyTabulonOAuthService } from "../services/oauth/mytabulon.js";
import { getOauthAccountInfo, validateForceLoginOrg } from "../utils/auth.js";
import type { OpenCodePlan } from "../utils/config.js";
import { logError } from "../utils/log.js";
import { getSettings_DEPRECATED } from "../utils/settings/settings.js";
import { Select } from "./CustomSelect/select.js";
import { KeyboardShortcutHint } from "./design-system/KeyboardShortcutHint.js";
import { Spinner } from "./Spinner.js";
import TextInput from "./TextInput.js";
type Props = {
  onDone(): void;
  startingMessage?: string;
  mode?: "login" | "setup-token";
  forceLoginMethod?: "maximoai" | "console" | "mytabulon";
};
type OAuthStatus =
  | {
      state: "idle";
    } // Initial state, waiting to select login method
  | {
      state: "platform_setup";
    } // Show platform setup info (Bedrock/Vertex/Foundry)
  | {
      state: "maximoai_setup";
    } // Show Maximo AI API setup info
  | {
      state: "maximoai_api_key_input";
    } // Input Maximo AI API key
  | {
      state: "mytabulon_method";
    } // Choose browser login or API key
  | {
      state: "mytabulon_setup";
    } // Show MyTabulon Coding Plan API key setup
  | {
      state: "cencori_setup";
    } // Show Cencori API key setup
  | {
      state: "openrouter_setup";
    } // Show OpenRouter API key setup
  | {
      state: "opencode_method";
    } // Choose OpenCode Go or Zen
  | {
      state: "opencode_setup";
      plan: OpenCodePlan;
    } // Show OpenCode API key setup
  | {
      state: "mytabulon_waiting_for_login";
      url: string;
    }
  | {
      state: "ready_to_start";
    } // Flow started, waiting for browser to open
  | {
      state: "waiting_for_login";
      url: string;
    } // Browser opened, waiting for user to login
  | {
      state: "creating_api_key";
    } // Got access token, creating API key
  | {
      state: "about_to_retry";
      nextState: OAuthStatus;
    }
  | {
      state: "success";
      token?: string;
    }
  | {
      state: "error";
      message: string;
      toRetry?: OAuthStatus;
    };
const PASTE_HERE_MSG = "Paste code here if prompted > ";
export function ConsoleOAuthFlow({
  onDone,
  startingMessage,
  mode = "login",
  forceLoginMethod: forceLoginMethodProp,
}: Props): React.ReactNode {
  const settings = getSettings_DEPRECATED() || {};
  const forceLoginMethod = forceLoginMethodProp ?? settings.forceLoginMethod;
  const orgUUID = settings.forceLoginOrgUUID;
  const forcedMethodMessage =
    forceLoginMethod === "maximoai"
      ? "Login method pre-selected: Maximo AI account with subscription"
      : forceLoginMethod === "console"
      ? "Login method pre-selected: Maximo AI API Usage Billing"
      : forceLoginMethod === "mytabulon"
      ? "Login method pre-selected: MyTabulon Coding Plan"
      : null;
  const terminal = useTerminalNotification();
  const [oauthStatus, setOAuthStatus] = useState<OAuthStatus>(() => {
    if (mode === "setup-token") {
      return {
        state: "ready_to_start",
      };
    }
    if (forceLoginMethod === "maximoai" || forceLoginMethod === "console") {
      return {
        state: "ready_to_start",
      };
    }
    if (forceLoginMethod === "mytabulon") {
      return {
        state: "mytabulon_method",
      };
    }
    return {
      state: "idle",
    };
  });
  const [pastedCode, setPastedCode] = useState("");
  const [cursorOffset, setCursorOffset] = useState(0);
  const [oauthService] = useState(() => new OAuthService());
  const [myTabulonOAuthService] = useState(
    () => new MyTabulonOAuthService()
  );
  const [loginWithMaximoAi, setLoginWithMaximoAi] = useState(() => {
    // Use Maximo AI auth for setup-token mode to support user:inference scope
    return mode === "setup-token" || forceLoginMethod === "maximoai";
  });
  // Maximo AI API key input state
  const [maximoApiKey, setMaximoApiKey] = useState("");
  const [maximoApiKeyCursor, setMaximoApiKeyCursor] = useState(0);
  const [openCodePlan, setOpenCodePlan] = useState<OpenCodePlan>("zen");
  // After a few seconds we suggest the user to copy/paste url if the
  // browser did not open automatically. In this flow we expect the user to
  // copy the code from the browser and paste it in the terminal
  const [showPastePrompt, setShowPastePrompt] = useState(false);
  const [urlCopied, setUrlCopied] = useState(false);
  const textInputColumns =
    useTerminalSize().columns - PASTE_HERE_MSG.length - 1;

  // Log forced login method on mount
  useEffect(() => {
    if (forceLoginMethod === "maximoai") {
      logEvent("maximo_oauth_maximoai_forced", {});
    } else if (forceLoginMethod === "console") {
      logEvent("maximo_oauth_console_forced", {});
    } else if (forceLoginMethod === "mytabulon") {
      logEvent("maximo_oauth_mytabulon_forced", {});
    }
  }, [forceLoginMethod]);

  // Retry logic
  useEffect(() => {
    if (oauthStatus.state === "about_to_retry") {
      const timer = setTimeout(setOAuthStatus, 1000, oauthStatus.nextState);
      return () => clearTimeout(timer);
    }
  }, [oauthStatus]);

  // Handle Enter to continue on success state
  useKeybinding(
    "confirm:yes",
    () => {
      logEvent("maximo_oauth_success", {
        loginWithMaximoAi,
      });
      onDone();
    },
    {
      context: "Confirmation",
      isActive: oauthStatus.state === "success" && mode !== "setup-token",
    }
  );

  // Handle Enter to continue from platform setup
  useKeybinding(
    "confirm:yes",
    () => {
      setOAuthStatus({
        state: "idle",
      });
    },
    {
      context: "Confirmation",
      isActive: oauthStatus.state === "platform_setup",
    }
  );

  // Handle Enter to retry on error state
  useKeybinding(
    "confirm:yes",
    () => {
      if (oauthStatus.state === "error" && oauthStatus.toRetry) {
        setPastedCode("");
        setOAuthStatus({
          state: "about_to_retry",
          nextState: oauthStatus.toRetry,
        });
      }
    },
    {
      context: "Confirmation",
      isActive: oauthStatus.state === "error" && !!oauthStatus.toRetry,
    }
  );
  // Handle Escape to go back from maximoai_setup
  useKeybinding(
    "escape",
    () => {
      setMaximoApiKey("");
      setOAuthStatus({ state: "idle" });
    },
    {
      context: "Navigation",
      isActive:
        oauthStatus.state === "maximoai_setup" ||
        oauthStatus.state === "mytabulon_method" ||
        oauthStatus.state === "mytabulon_setup" ||
        oauthStatus.state === "cencori_setup" ||
        oauthStatus.state === "openrouter_setup" ||
        oauthStatus.state === "opencode_method" ||
        oauthStatus.state === "opencode_setup",
    }
  );
  useEffect(() => {
    if (
      pastedCode === "c" &&
      (oauthStatus.state === "waiting_for_login" ||
        oauthStatus.state === "mytabulon_waiting_for_login") &&
      (showPastePrompt ||
        oauthStatus.state === "mytabulon_waiting_for_login") &&
      !urlCopied
    ) {
      void setClipboard(oauthStatus.url).then((raw) => {
        if (raw) process.stdout.write(raw);
        setUrlCopied(true);
        setTimeout(setUrlCopied, 2000, false);
      });
      setPastedCode("");
    }
  }, [pastedCode, oauthStatus, showPastePrompt, urlCopied]);
  const startMyTabulonOAuth = useCallback(async () => {
    try {
      logEvent("maximo_oauth_mytabulon_browser_start", {});
      const apiKey = await myTabulonOAuthService.startOAuthFlow(
        async (url) => {
          setOAuthStatus({
            state: "mytabulon_waiting_for_login",
            url,
          });
        }
      );
      await configureMyTabulonProvider(apiKey);
      logEvent("maximo_oauth_mytabulon_browser_success", {});
      setOAuthStatus({ state: "success" });
      void sendNotification(
        {
          message: "MyTabulon Coding Plan login successful",
          notificationType: "auth_success",
        },
        terminal
      );
    } catch (error) {
      logError(error);
      setOAuthStatus({
        state: "error",
        message: (error as Error).message,
        toRetry: { state: "mytabulon_method" },
      });
    }
  }, [myTabulonOAuthService, terminal]);
  async function handleSubmitCode(value: string, url: string) {
    try {
      // Expecting format "authorizationCode#state" from the authorization callback URL
      const [authorizationCode, state] = value.split("#");
      if (!authorizationCode || !state) {
        setOAuthStatus({
          state: "error",
          message: "Invalid code. Please make sure the full code was copied",
          toRetry: {
            state: "waiting_for_login",
            url,
          },
        });
        return;
      }

      // Track which path the user is taking (manual code entry)
      logEvent("maximo_oauth_manual_entry", {});
      oauthService.handleManualAuthCodeInput({
        authorizationCode,
        state,
      });
    } catch (err: unknown) {
      logError(err);
      setOAuthStatus({
        state: "error",
        message: (err as Error).message,
        toRetry: {
          state: "waiting_for_login",
          url,
        },
      });
    }
  }
  const startOAuth = useCallback(async () => {
    try {
      logEvent("maximo_oauth_flow_start", {
        loginWithMaximoAi,
      });
      const result = await oauthService
        .startOAuthFlow(
          async (url_0) => {
            setOAuthStatus({
              state: "waiting_for_login",
              url: url_0,
            });
            setTimeout(setShowPastePrompt, 3000, true);
          },
          {
            loginWithMaximoAi,
            inferenceOnly: mode === "setup-token",
            expiresIn: mode === "setup-token" ? 365 * 24 * 60 * 60 : undefined,
            // 1 year for setup-token
            orgUUID,
          }
        )
        .catch((err_1) => {
          const isTokenExchangeError = err_1.message.includes(
            "Token exchange failed"
          );
          // Enterprise TLS proxies (Zscaler et al.) intercept the token
          // exchange POST and cause cryptic SSL errors. Surface an
          // actionable hint so the user isn't stuck in a login loop.
          const sslHint_0 = getSSLErrorHint(err_1);
          setOAuthStatus({
            state: "error",
            message:
              sslHint_0 ??
              (isTokenExchangeError
                ? "Failed to exchange authorization code for access token. Please try again."
                : err_1.message),
            toRetry:
              mode === "setup-token"
                ? {
                    state: "ready_to_start",
                  }
                : {
                    state: "idle",
                  },
          });
          logEvent("maximo_oauth_token_exchange_error", {
            error: err_1.message,
            ssl_error: sslHint_0 !== null,
          });
          throw err_1;
        });
      if (mode === "setup-token") {
        // For setup-token mode, return the OAuth access token directly (it can be used as an API key)
        // Don't save to keychain - the token is displayed for manual use with MAXIMO_SYNTAX_OAUTH_TOKEN
        setOAuthStatus({
          state: "success",
          token: result.accessToken,
        });
      } else {
        await installOAuthTokens(result);
        const orgResult = await validateForceLoginOrg();
        if (!orgResult.valid) {
          throw new Error(orgResult.message);
        }
        setOAuthStatus({
          state: "success",
        });
        void sendNotification(
          {
            message: "Maximo Syntax CLI login successful",
            notificationType: "auth_success",
          },
          terminal
        );
      }
    } catch (err_0) {
      const errorMessage = (err_0 as Error).message;
      const sslHint = getSSLErrorHint(err_0);
      setOAuthStatus({
        state: "error",
        message: sslHint ?? errorMessage,
        toRetry: {
          state: mode === "setup-token" ? "ready_to_start" : "idle",
        },
      });
      logEvent("maximo_oauth_error", {
        error:
          errorMessage as AnalyticsMetadata_I_VERIFIED_THIS_IS_NOT_CODE_OR_FILEPATHS,
        ssl_error: sslHint !== null,
      });
    }
  }, [oauthService, setShowPastePrompt, loginWithMaximoAi, mode, orgUUID]);
  const pendingOAuthStartRef = useRef(false);
  useEffect(() => {
    if (
      oauthStatus.state === "ready_to_start" &&
      !pendingOAuthStartRef.current
    ) {
      pendingOAuthStartRef.current = true;
      process.nextTick(
        (
          startOAuth_0: () => Promise<void>,
          pendingOAuthStartRef_0: React.MutableRefObject<boolean>
        ) => {
          void startOAuth_0();
          pendingOAuthStartRef_0.current = false;
        },
        startOAuth,
        pendingOAuthStartRef
      );
    }
  }, [oauthStatus.state, startOAuth]);

  // Auto-exit for setup-token mode
  useEffect(() => {
    if (mode === "setup-token" && oauthStatus.state === "success") {
      // Delay to ensure static content is fully rendered before exiting
      const timer_0 = setTimeout(
        (loginWithMaximoAi_0, onDone_0) => {
          logEvent("maximo_oauth_success", {
            loginWithMaximoAi: loginWithMaximoAi_0,
          });
          // Don't clear terminal so the token remains visible
          onDone_0();
        },
        500,
        loginWithMaximoAi,
        onDone
      );
      return () => clearTimeout(timer_0);
    }
  }, [mode, oauthStatus, loginWithMaximoAi, onDone]);

  // Cleanup OAuth service when component unmounts
  useEffect(() => {
    return () => {
      oauthService.cleanup();
      myTabulonOAuthService.cleanup();
    };
  }, [myTabulonOAuthService, oauthService]);
  return (
    <Box flexDirection="column" gap={1}>
      {(oauthStatus.state === "waiting_for_login" ||
        oauthStatus.state === "mytabulon_waiting_for_login") &&
        (oauthStatus.state === "mytabulon_waiting_for_login" ||
          showPastePrompt) && (
        <Box flexDirection="column" key="urlToCopy" gap={1} paddingBottom={1}>
          <Box paddingX={1}>
            <Text dimColor>
              Browser didn&apos;t open? Use the url below to sign in{" "}
            </Text>
            {urlCopied ? (
              <Text color="success">(Copied!)</Text>
            ) : (
              <Text dimColor>
                <KeyboardShortcutHint shortcut="c" action="copy" parens />
              </Text>
            )}
          </Box>
          <Link url={oauthStatus.url}>
            <Text dimColor>{oauthStatus.url}</Text>
          </Link>
        </Box>
      )}
      {mode === "setup-token" &&
        oauthStatus.state === "success" &&
        oauthStatus.token && (
          <Box key="tokenOutput" flexDirection="column" gap={1} paddingTop={1}>
            <Text color="success">
              ✓ Long-lived authentication token created successfully!
            </Text>
            <Box flexDirection="column" gap={1}>
              <Text>Your OAuth token (valid for 1 year):</Text>
              <Text color="warning">{oauthStatus.token}</Text>
              <Text dimColor>
                Store this token securely. You won&apos;t be able to see it
                again.
              </Text>
              <Text dimColor>
                Use this token by setting: export
                MAXIMO_SYNTAX_OAUTH_TOKEN=&lt;token&gt;
              </Text>
            </Box>
          </Box>
        )}
      <Box paddingLeft={1} flexDirection="column" gap={1}>
        <OAuthStatusMessage
          oauthStatus={oauthStatus}
          mode={mode}
          startingMessage={startingMessage}
          forcedMethodMessage={forcedMethodMessage}
          showPastePrompt={showPastePrompt}
          pastedCode={pastedCode}
          setPastedCode={setPastedCode}
          cursorOffset={cursorOffset}
          setCursorOffset={setCursorOffset}
          textInputColumns={textInputColumns}
          handleSubmitCode={handleSubmitCode}
          setOAuthStatus={setOAuthStatus}
          setLoginWithMaximoAi={setLoginWithMaximoAi}
          maximoApiKey={maximoApiKey}
          setMaximoApiKey={setMaximoApiKey}
          maximoApiKeyCursor={maximoApiKeyCursor}
          setMaximoApiKeyCursor={setMaximoApiKeyCursor}
          startMyTabulonOAuth={startMyTabulonOAuth}
          openCodePlan={openCodePlan}
          setOpenCodePlan={setOpenCodePlan}
          onDone={onDone}
        />
      </Box>
    </Box>
  );
}
type OAuthStatusMessageProps = {
  oauthStatus: OAuthStatus;
  mode: "login" | "setup-token";
  startingMessage: string | undefined;
  forcedMethodMessage: string | null;
  showPastePrompt: boolean;
  pastedCode: string;
  setPastedCode: (value: string) => void;
  cursorOffset: number;
  setCursorOffset: (offset: number) => void;
  textInputColumns: number;
  handleSubmitCode: (value: string, url: string) => void;
  setOAuthStatus: (status: OAuthStatus) => void;
  setLoginWithMaximoAi: (value: boolean) => void;
  maximoApiKey: string;
  setMaximoApiKey: (value: string) => void;
  maximoApiKeyCursor: number;
  setMaximoApiKeyCursor: (offset: number) => void;
  startMyTabulonOAuth: () => Promise<void>;
  openCodePlan: OpenCodePlan;
  setOpenCodePlan: (plan: OpenCodePlan) => void;
  onDone: () => void;
};
function OAuthStatusMessage(t0: OAuthStatusMessageProps) {
  const $ = _c(66);
  const {
    oauthStatus,
    mode,
    startingMessage,
    forcedMethodMessage,
    showPastePrompt,
    pastedCode,
    setPastedCode,
    cursorOffset,
    setCursorOffset,
    textInputColumns,
    handleSubmitCode,
    setOAuthStatus,
    setLoginWithMaximoAi,
    maximoApiKey,
    setMaximoApiKey,
    maximoApiKeyCursor,
    setMaximoApiKeyCursor,
    startMyTabulonOAuth,
    openCodePlan,
    setOpenCodePlan,
    onDone,
  } = t0;
  switch (oauthStatus.state) {
    case "idle": {
      const t1 = startingMessage
        ? startingMessage
        : "Maximo Syntax CLI can be used with your Maximo AI subscription or billed based on API usage through your MAXIMO AI API Platform account.";
      let t2;
      if ($[0] !== t1) {
        t2 = <Text bold={true}>{t1}</Text>;
        $[0] = t1;
        $[1] = t2;
      } else {
        t2 = $[1];
      }
      let t3;
      if ($[2] === Symbol.for("react.memo_cache_sentinel")) {
        t3 = <Text>Select login method:</Text>;
        $[2] = t3;
      } else {
        t3 = $[2];
      }
      let t_maximo;
      if ($[3] === Symbol.for("react.memo_cache_sentinel")) {
        t_maximo = {
          label: (
            <Text>
              Maximo AI · <Text dimColor={true}>API usage based billing</Text>
              {"\n"}
            </Text>
          ),
          value: "maximoai_api",
        };
        $[3] = t_maximo;
      } else {
        t_maximo = $[3];
      }
      let t4;
      if ($[4] === Symbol.for("react.memo_cache_sentinel")) {
        t4 = {
          label: (
            <Text>
              Maximo AI account with subscription ·{" "}
              <Text dimColor={true}>Plus, Prime and Pro</Text>
              {false && (
                <Text>
                  {"\n"}
                  <Text color="warning">[ANT-ONLY]</Text>{" "}
                  <Text dimColor={true}>
                    Please use this option unless you need to login to a special
                    org for accessing sensitive data (e.g. customer data, HIPI
                    data) with the Console option
                  </Text>
                </Text>
              )}
              {"\n"}
            </Text>
          ),
          value: "maximoai",
        };
        $[4] = t4;
      } else {
        t4 = $[4];
      }
      let t5;
      if ($[5] === Symbol.for("react.memo_cache_sentinel")) {
        t5 = {
          label: (
            <Text>
              MyTabulon Coding Plan ·{" "}
              <Text dimColor={true}>API key from platform.mytabulon.com</Text>
              {"\n"}
            </Text>
          ),
          value: "mytabulon",
        };
        $[5] = t5;
      } else {
        t5 = $[5];
      }
      let t_cencori;
      if ($[51] === Symbol.for("react.memo_cache_sentinel")) {
        t_cencori = {
          label: (
            <Text>
              Cencori ·{" "}
              <Text dimColor={true}>API key from api.cencori.com</Text>
              {"\n"}
            </Text>
          ),
          value: "cencori",
        };
        $[51] = t_cencori;
      } else {
        t_cencori = $[51];
      }
      const t_openrouter = {
        label: (
          <Text>
            OpenRouter · <Text dimColor={true}>API key and model routing</Text>
            {"\n"}
          </Text>
        ),
        value: "openrouter",
      };
      const t_opencode = {
        label: (
          <Text>
            OpenCode · <Text dimColor={true}>Go or Zen coding models</Text>
            {"\n"}
          </Text>
        ),
        value: "opencode",
      };
      let t6;
      if ($[6] === Symbol.for("react.memo_cache_sentinel")) {
        t6 = [
          t4,
          t_maximo,
          t5,
          t_cencori,
          t_openrouter,
          t_opencode,
          {
            label: (
              <Text>
                3rd-party platform ·{" "}
                <Text dimColor={true}>
                  OpenAI, Gemini, Bedrock, Ollama, and more
                </Text>
                {"\n"}
              </Text>
            ),
            value: "platform",
          },
        ];
        $[6] = t6;
      } else {
        t6 = $[6];
      }
      let t7;
      if ($[7] !== setLoginWithMaximoAi || $[8] !== setOAuthStatus) {
        t7 = (
          <Box>
            <Select
              options={t6}
              onChange={(value_0: string) => {
                if (value_0 === "maximoai_api") {
                  logEvent("maximo_oauth_maximoai_selected", {});
                  setOAuthStatus({
                    state: "maximoai_setup",
                  });
                } else if (value_0 === "mytabulon") {
                  logEvent("maximo_oauth_mytabulon_selected", {});
                  setOAuthStatus({
                    state: "mytabulon_method",
                  });
                } else if (value_0 === "platform") {
                  logEvent("maximo_oauth_platform_selected", {});
                  setOAuthStatus({
                    state: "platform_setup",
                  });
                } else if (value_0 === "cencori") {
                  logEvent("maximo_oauth_cencori_selected", {});
                  setOAuthStatus({
                    state: "cencori_setup",
                  });
                } else if (value_0 === "openrouter") {
                  logEvent("maximo_oauth_openrouter_selected", {});
                  setOAuthStatus({
                    state: "openrouter_setup",
                  });
                } else if (value_0 === "opencode") {
                  logEvent("maximo_oauth_opencode_selected", {});
                  setOAuthStatus({
                    state: "opencode_method",
                  });
                } else {
                  setOAuthStatus({
                    state: "ready_to_start",
                  });
                  if (value_0 === "maximoai") {
                    logEvent("maximo_oauth_maximoai_selected", {});
                    setLoginWithMaximoAi(true);
                  } else {
                    logEvent("maximo_oauth_console_selected", {});
                    setLoginWithMaximoAi(false);
                  }
                }
              }}
            />
          </Box>
        );
        $[6] = setLoginWithMaximoAi;
        $[7] = setOAuthStatus;
        $[8] = t7;
      } else {
        t7 = $[8];
      }
      let t8;
      if ($[9] !== t2 || $[10] !== t7) {
        t8 = (
          <Box flexDirection="column" gap={1} marginTop={1}>
            {t2}
            {t3}
            {t7}
          </Box>
        );
        $[9] = t2;
        $[10] = t7;
        $[11] = t8;
      } else {
        t8 = $[11];
      }
      return t8;
    }
    case "maximoai_setup": {
      let t1;
      if ($[12] === Symbol.for("react.memo_cache_sentinel")) {
        t1 = <Text bold={true}>Connect with Maximo AI API Key</Text>;
        $[12] = t1;
      } else {
        t1 = $[12];
      }
      let t2;
      if ($[13] === Symbol.for("react.memo_cache_sentinel")) {
        t2 = (
          <Text>
            Maximo AI is OpenAI-compatible. Enter your API key below to connect.
            {"\n"}
            Your key will be saved securely and used for all API calls.
          </Text>
        );
        $[13] = t2;
      } else {
        t2 = $[13];
      }
      let t3;
      if (
        $[14] !== maximoApiKey ||
        $[15] !== maximoApiKeyCursor ||
        $[16] !== setMaximoApiKey ||
        $[17] !== setMaximoApiKeyCursor ||
        $[18] !== textInputColumns
      ) {
        t3 = (
          <Box flexDirection="column">
            <Text>{"Enter your Maximo AI API key:"}</Text>
            <TextInput
              value={maximoApiKey}
              onChange={setMaximoApiKey}
              onPaste={setMaximoApiKey}
              onSubmit={(value: string) => {
                // Save the API key and proceed
                // Validate that it looks like a valid API key (non-empty, reasonable length)
                if (value && value.trim().length >= 32) {
                  // Set environment variables for OpenAI-compatible API
                  const apiKey = value.trim();
                  process.env.MAXIMO_SYNTAX_USE_OPENAI = "1";
                  process.env.OPENAI_API_KEY = apiKey;
                  process.env.OPENAI_BASE_URL = "https://api.maximoai.co/v1";
                  process.env.OPENAI_MODEL = "maximo-pandora-3.9-nano";
                  // Save to global config
                  const { saveGlobalConfig } = require("../utils/config.js");
                  saveGlobalConfig((current: any) => ({
                    ...current,
                    maximoApiKey: apiKey,
                    openAIBaseUrl: "https://api.maximoai.co/v1",
                    openAIProvider: "maximoai",
                    mytabulonDefaultModel: undefined,
                    mytabulonAccount: undefined,
                    openCodePlan: undefined,
                  }));
                  logEvent("maximo_oauth_maximoai_api_key_saved", {});
                  // Also need to refresh the provider settings so it takes effect immediately
                  setOAuthStatus({ state: "success" });
                  // Notify the parent that login is successful so it can trigger API provider refresh
                  if (typeof onDone === "function") {
                    onDone();
                  }
                } else {
                  setOAuthStatus({
                    state: "error",
                    message:
                      "Invalid API key format. Maximo AI API keys should be at least 32 characters.",
                    toRetry: { state: "maximoai_setup" },
                  });
                }
              }}
              cursorOffset={maximoApiKeyCursor}
              onChangeCursorOffset={setMaximoApiKeyCursor}
              columns={textInputColumns}
              mask="*"
              placeholder="Enter your Maximo AI API key..."
            />
          </Box>
        );
        $[14] = maximoApiKey;
        $[15] = maximoApiKeyCursor;
        $[16] = setMaximoApiKey;
        $[17] = setMaximoApiKeyCursor;
        $[18] = textInputColumns;
        $[19] = t3;
      } else {
        t3 = $[19];
      }
      let t4;
      if ($[20] === Symbol.for("react.memo_cache_sentinel")) {
        t4 = (
          <Box flexDirection="column" marginTop={1}>
            <Text dimColor>
              Get your API key from: https://maximoai.co/platform
            </Text>
            <Box marginTop={1}>
              <Text dimColor>
                Press <Text bold>Escape</Text> to go back.
              </Text>
            </Box>
          </Box>
        );
        $[20] = t4;
      } else {
        t4 = $[20];
      }
      let t5;
      if ($[21] !== t1 || $[22] !== t2 || $[23] !== t3 || $[24] !== t4) {
        t5 = (
          <Box flexDirection="column" gap={1} marginTop={1}>
            {t1}
            {t2}
            {t3}
            {t4}
          </Box>
        );
        $[21] = t1;
        $[22] = t2;
        $[23] = t3;
        $[24] = t4;
        $[25] = t5;
      } else {
        t5 = $[25];
      }
      return t5;
    }
    case "mytabulon_method": {
      return (
        <Box flexDirection="column" gap={1} marginTop={1}>
          <Text bold>Connect with MyTabulon Coding Plan</Text>
          <Text>
            Sign in securely in your browser, or use an existing Coding Plan
            API key.
          </Text>
          <Select
            options={[
              {
                label: (
                  <Text>
                    Continue in browser ·{" "}
                    <Text dimColor>Recommended, no key copying</Text>
                    {"\n"}
                  </Text>
                ),
                value: "browser",
              },
              {
                label: (
                  <Text>
                    Enter API key ·{" "}
                    <Text dimColor>Use an existing mtb_live_ key</Text>
                    {"\n"}
                  </Text>
                ),
                value: "api_key",
              },
            ]}
            onChange={(value: string) => {
              if (value === "browser") {
                void startMyTabulonOAuth();
              } else {
                setOAuthStatus({ state: "mytabulon_setup" });
              }
            }}
          />
          <Text dimColor>
            Press <Text bold>Escape</Text> to go back.
          </Text>
        </Box>
      );
    }
    case "mytabulon_setup": {
      let t1;
      if ($[12] === Symbol.for("react.memo_cache_sentinel")) {
        t1 = <Text bold={true}>Connect with MyTabulon Coding Plan</Text>;
        $[12] = t1;
      } else {
        t1 = $[12];
      }
      let t2;
      if ($[13] === Symbol.for("react.memo_cache_sentinel")) {
        t2 = (
          <Text>
            MyTabulon Coding Plan is OpenAI-compatible. Enter your API key below
            to connect.{"\n"}
            Your key will be saved securely and used for all API calls.
          </Text>
        );
        $[13] = t2;
      } else {
        t2 = $[13];
      }
      let t3;
      if (
        $[14] !== maximoApiKey ||
        $[15] !== maximoApiKeyCursor ||
        $[16] !== setMaximoApiKey ||
        $[17] !== setMaximoApiKeyCursor ||
        $[18] !== textInputColumns
      ) {
        t3 = (
          <Box flexDirection="column">
            <Text>{"Enter your MyTabulon Coding Plan API key:"}</Text>
            <TextInput
              value={maximoApiKey}
              onChange={setMaximoApiKey}
              onPaste={setMaximoApiKey}
              onSubmit={(value: string) => {
                if (!value.trim()) {
                  setOAuthStatus({
                    state: "error",
                    message: "Enter your MyTabulon Coding Plan API key.",
                    toRetry: { state: "mytabulon_setup" },
                  });
                  return;
                }
                void configureMyTabulonProvider(value)
                  .then(() => {
                    logEvent("maximo_oauth_mytabulon_api_key_saved", {});
                    setOAuthStatus({ state: "success" });
                  })
                  .catch((error) => {
                    logError(error);
                    setOAuthStatus({
                      state: "error",
                      message: (error as Error).message,
                      toRetry: { state: "mytabulon_setup" },
                    });
                  });
              }}
              cursorOffset={maximoApiKeyCursor}
              onChangeCursorOffset={setMaximoApiKeyCursor}
              columns={textInputColumns}
              mask="*"
              placeholder="Enter your MyTabulon API key..."
            />
          </Box>
        );
        $[14] = maximoApiKey;
        $[15] = maximoApiKeyCursor;
        $[16] = setMaximoApiKey;
        $[17] = setMaximoApiKeyCursor;
        $[18] = textInputColumns;
        $[19] = t3;
      } else {
        t3 = $[19];
      }
      let t4;
      if ($[20] === Symbol.for("react.memo_cache_sentinel")) {
        t4 = (
          <Box flexDirection="column" marginTop={1}>
            <Text dimColor>
              Get your API key from:
              https://platform.mytabulon.com/dashboard/keys
            </Text>
            <Box marginTop={1}>
              <Text dimColor>
                Press <Text bold>Escape</Text> to go back.
              </Text>
            </Box>
          </Box>
        );
        $[20] = t4;
      } else {
        t4 = $[20];
      }
      let t5;
      if ($[21] !== t1 || $[22] !== t2 || $[23] !== t3 || $[24] !== t4) {
        t5 = (
          <Box flexDirection="column" gap={1} marginTop={1}>
            {t1}
            {t2}
            {t3}
            {t4}
          </Box>
        );
        $[21] = t1;
        $[22] = t2;
        $[23] = t3;
        $[24] = t4;
        $[25] = t5;
      } else {
        t5 = $[25];
      }
      return t5;
    }
    case "cencori_setup": {
      let t1;
      if ($[52] === Symbol.for("react.memo_cache_sentinel")) {
        t1 = <Text bold={true}>Connect with Cencori</Text>;
        $[52] = t1;
      } else {
        t1 = $[52];
      }
      let t2;
      if ($[53] === Symbol.for("react.memo_cache_sentinel")) {
        t2 = (
          <Text>
            Cencori is OpenAI-compatible. Enter your API key below to connect.{"\n"}
            Your key will be saved securely and used for all API calls.
          </Text>
        );
        $[53] = t2;
      } else {
        t2 = $[53];
      }
      let t3;
      if (
        $[54] !== maximoApiKey ||
        $[55] !== maximoApiKeyCursor ||
        $[56] !== setMaximoApiKey ||
        $[57] !== setMaximoApiKeyCursor ||
        $[58] !== textInputColumns
      ) {
        t3 = (
          <Box flexDirection="column">
            <Text>{"Enter your Cencori API key:"}</Text>
            <TextInput
              value={maximoApiKey}
              onChange={setMaximoApiKey}
              onPaste={setMaximoApiKey}
              onSubmit={(value: string) => {
                void configureCencoriProvider(value)
                  .then((result) => {
                    logEvent("maximo_oauth_cencori_api_key_saved", {});
                    if (result.warning) {
                      // Connected, but model list couldn't be read. We're
                      // logged in — just surface a one-line note so the user
                      // knows they can pick a model when starting a session.
                      logError(new Error(result.warning));
                      console.log(`\n${result.warning}\n`);
                    }
                    setOAuthStatus({ state: "success" });
                    if (typeof onDone === "function") {
                      onDone();
                    }
                  })
                  .catch((error) => {
                    logError(error);
                    setOAuthStatus({
                      state: "error",
                      message: (error as Error).message,
                      toRetry: { state: "cencori_setup" },
                    });
                  });
              }}
              cursorOffset={maximoApiKeyCursor}
              onChangeCursorOffset={setMaximoApiKeyCursor}
              columns={textInputColumns}
              mask="*"
              placeholder="Enter your Cencori API key..."
            />
          </Box>
        );
        $[54] = maximoApiKey;
        $[55] = maximoApiKeyCursor;
        $[56] = setMaximoApiKey;
        $[57] = setMaximoApiKeyCursor;
        $[58] = textInputColumns;
        $[59] = t3;
      } else {
        t3 = $[59];
      }
      let t4;
      if ($[60] === Symbol.for("react.memo_cache_sentinel")) {
        t4 = (
          <Box flexDirection="column" marginTop={1}>
            <Text dimColor>
              Get your API key from: https://api.cencori.com/dashboard/keys
            </Text>
            <Box marginTop={1}>
              <Text dimColor>
                Press <Text bold>Escape</Text> to go back.
              </Text>
            </Box>
          </Box>
        );
        $[60] = t4;
      } else {
        t4 = $[60];
      }
      let t5;
      if ($[61] !== t1 || $[62] !== t2 || $[63] !== t3 || $[64] !== t4) {
        t5 = (
          <Box flexDirection="column" gap={1} marginTop={1}>
            {t1}
            {t2}
            {t3}
            {t4}
          </Box>
        );
        $[61] = t1;
        $[62] = t2;
        $[63] = t3;
        $[64] = t4;
        $[65] = t5;
      } else {
        t5 = $[65];
      }
      return t5;
    }
    case "openrouter_setup": {
      return (
        <Box flexDirection="column" gap={1} marginTop={1}>
          <Text bold>Connect with OpenRouter</Text>
          <Text>
            OpenRouter provides an OpenAI-compatible Chat Completions API with
            access to many models. Enter your API key to load its model list.
          </Text>
          <Box flexDirection="column">
            <Text>Enter your OpenRouter API key:</Text>
            <TextInput
              value={maximoApiKey}
              onChange={setMaximoApiKey}
              onPaste={setMaximoApiKey}
              onSubmit={(value: string) => {
                void configureOpenRouterProvider(value)
                  .then((result) => {
                    logEvent("maximo_oauth_openrouter_api_key_saved", {});
                    if (result.warning) console.log(`\n${result.warning}\n`);
                    setOAuthStatus({ state: "success" });
                    onDone();
                  })
                  .catch((error) => {
                    logError(error);
                    setOAuthStatus({
                      state: "error",
                      message: (error as Error).message,
                      toRetry: { state: "openrouter_setup" },
                    });
                  });
              }}
              cursorOffset={maximoApiKeyCursor}
              onChangeCursorOffset={setMaximoApiKeyCursor}
              columns={textInputColumns}
              mask="*"
              placeholder="Enter your OpenRouter API key..."
            />
          </Box>
          <Text dimColor>
            Get your API key from: https://openrouter.ai/settings/keys
          </Text>
          <Text dimColor>
            Press <Text bold>Escape</Text> to go back.
          </Text>
        </Box>
      );
    }
    case "opencode_method": {
      return (
        <Box flexDirection="column" gap={1} marginTop={1}>
          <Text bold>Connect with OpenCode</Text>
          <Text>
            Choose an OpenCode subscription. Both options use the official
            OpenAI-compatible Chat Completions endpoint and load their models.
          </Text>
          <Select
            options={[
              {
                label: (
                  <Text>
                    OpenCode Zen · <Text dimColor>Curated, pay-as-you-go models</Text>
                    {"\n"}
                  </Text>
                ),
                value: "zen",
              },
              {
                label: (
                  <Text>
                    OpenCode Go · <Text dimColor>Low-cost coding subscription</Text>
                    {"\n"}
                  </Text>
                ),
                value: "go",
              },
            ]}
            onChange={(value: string) => {
              const plan = value === "go" ? "go" : "zen";
              setOpenCodePlan(plan);
              setOAuthStatus({ state: "opencode_setup", plan });
            }}
          />
          <Text dimColor>
            Press <Text bold>Escape</Text> to go back.
          </Text>
        </Box>
      );
    }
    case "opencode_setup": {
      const planLabel = oauthStatus.plan === "go" ? "Go" : "Zen";
      return (
        <Box flexDirection="column" gap={1} marginTop={1}>
          <Text bold>Connect with OpenCode {planLabel}</Text>
          <Text>
            Enter your OpenCode API key. Maximo Syntax will fetch the models
            available through the OpenAI-compatible Chat Completions endpoint.
          </Text>
          <Box flexDirection="column">
            <Text>Enter your OpenCode {planLabel} API key:</Text>
            <TextInput
              value={maximoApiKey}
              onChange={setMaximoApiKey}
              onPaste={setMaximoApiKey}
              onSubmit={(value: string) => {
                void configureOpenCodeProvider(value, oauthStatus.plan)
                  .then((result) => {
                    logEvent("maximo_oauth_opencode_api_key_saved", {});
                    if (result.warning) console.log(`\n${result.warning}\n`);
                    setOAuthStatus({ state: "success" });
                    onDone();
                  })
                  .catch((error) => {
                    logError(error);
                    setOAuthStatus({
                      state: "error",
                      message: (error as Error).message,
                      toRetry: { state: "opencode_setup", plan: oauthStatus.plan },
                    });
                  });
              }}
              cursorOffset={maximoApiKeyCursor}
              onChangeCursorOffset={setMaximoApiKeyCursor}
              columns={textInputColumns}
              mask="*"
              placeholder={`Enter your OpenCode ${planLabel} API key...`}
            />
          </Box>
          <Text dimColor>
            Get your key from: https://opencode.ai/auth
          </Text>
          <Text dimColor>
            Press <Text bold>Escape</Text> to go back.
          </Text>
        </Box>
      );
    }
    case "platform_setup": {
      let t1;
      if ($[12] === Symbol.for("react.memo_cache_sentinel")) {
        t1 = <Text bold={true}>Using 3rd-party platforms</Text>;
        $[12] = t1;
      } else {
        t1 = $[12];
      }
      let t2;
      let t3;
      if ($[13] === Symbol.for("react.memo_cache_sentinel")) {
        t2 = (
          <Text>
            Maximo Syntax supports OpenAI-compatible providers (GPT-4o,
            DeepSeek, Ollama, Groq), Google Gemini, Amazon Bedrock, Microsoft
            Foundry, and Vertex AI. Set the required environment variables, then
            restart Maximo Syntax.
          </Text>
        );
        t3 = (
          <Text>
            If you are part of an enterprise organization, contact your
            administrator for setup instructions.
          </Text>
        );
        $[13] = t2;
        $[14] = t3;
      } else {
        t2 = $[13];
        t3 = $[14];
      }
      let t4;
      if ($[15] === Symbol.for("react.memo_cache_sentinel")) {
        t4 = <Text bold={true}>Documentation:</Text>;
        $[15] = t4;
      } else {
        t4 = $[15];
      }
      let t5;
      if ($[16] === Symbol.for("react.memo_cache_sentinel")) {
        t5 = (
          <Text>
            · Amazon Bedrock:{" "}
            <Link url="https://code.maximo.com/docs/en/amazon-bedrock">
              https://code.maximo.com/docs/en/amazon-bedrock
            </Link>
          </Text>
        );
        $[16] = t5;
      } else {
        t5 = $[16];
      }
      let t6;
      if ($[17] === Symbol.for("react.memo_cache_sentinel")) {
        t6 = (
          <Text>
            · Microsoft Foundry:{" "}
            <Link url="https://code.maximo.com/docs/en/microsoft-foundry">
              https://code.maximo.com/docs/en/microsoft-foundry
            </Link>
          </Text>
        );
        $[17] = t6;
      } else {
        t6 = $[17];
      }
      let t7;
      if ($[18] === Symbol.for("react.memo_cache_sentinel")) {
        t7 = (
          <Box flexDirection="column" marginTop={1}>
            {t4}
            <Text>
              · OpenAI / any OpenAI-compatible provider (GPT-4o, DeepSeek,
              Ollama, Groq):{"\n"}
              {"  "}MAXIMO_SYNTAX_USE_OPENAI=1 OPENAI_API_KEY=sk-...
              OPENAI_MODEL=gpt-4o
            </Text>
            <Text>
              · Google Gemini (free key at https://aistudio.google.com/apikey):
              {"\n"}
              {"  "}MAXIMO_SYNTAX_USE_GEMINI=1 GEMINI_API_KEY=your-key
            </Text>
            {t5}
            {t6}
            <Text>
              · Vertex AI:{" "}
              <Link url="https://code.maximo.com/docs/en/google-vertex-ai">
                https://code.maximo.com/docs/en/google-vertex-ai
              </Link>
            </Text>
          </Box>
        );
        $[18] = t7;
      } else {
        t7 = $[18];
      }
      let t8;
      if ($[19] === Symbol.for("react.memo_cache_sentinel")) {
        t8 = (
          <Box flexDirection="column" gap={1} marginTop={1}>
            {t1}
            <Box flexDirection="column" gap={1}>
              {t2}
              {t3}
              {t7}
              <Box marginTop={1}>
                <Text dimColor={true}>
                  Press <Text bold={true}>Enter</Text> to go back to login
                  options.
                </Text>
              </Box>
            </Box>
          </Box>
        );
        $[19] = t8;
      } else {
        t8 = $[19];
      }
      return t8;
    }
    case "waiting_for_login": {
      let t1;
      if ($[20] !== forcedMethodMessage) {
        t1 = forcedMethodMessage && (
          <Box>
            <Text dimColor={true}>{forcedMethodMessage}</Text>
          </Box>
        );
        $[20] = forcedMethodMessage;
        $[21] = t1;
      } else {
        t1 = $[21];
      }
      let t2;
      if ($[22] !== showPastePrompt) {
        t2 = !showPastePrompt && (
          <Box>
            <Spinner />
            <Text>Opening browser to sign in…</Text>
          </Box>
        );
        $[22] = showPastePrompt;
        $[23] = t2;
      } else {
        t2 = $[23];
      }
      let t3;
      if (
        $[24] !== cursorOffset ||
        $[25] !== handleSubmitCode ||
        $[26] !== oauthStatus.url ||
        $[27] !== pastedCode ||
        $[28] !== setCursorOffset ||
        $[29] !== setPastedCode ||
        $[30] !== showPastePrompt ||
        $[31] !== textInputColumns
      ) {
        t3 = showPastePrompt && (
          <Box>
            <Text>{PASTE_HERE_MSG}</Text>
            <TextInput
              value={pastedCode}
              onChange={setPastedCode}
              onSubmit={(value) => handleSubmitCode(value, oauthStatus.url)}
              cursorOffset={cursorOffset}
              onChangeCursorOffset={setCursorOffset}
              columns={textInputColumns}
              mask="*"
            />
          </Box>
        );
        $[24] = cursorOffset;
        $[25] = handleSubmitCode;
        $[26] = oauthStatus.url;
        $[27] = pastedCode;
        $[28] = setCursorOffset;
        $[29] = setPastedCode;
        $[30] = showPastePrompt;
        $[31] = textInputColumns;
        $[32] = t3;
      } else {
        t3 = $[32];
      }
      let t4;
      if ($[33] !== t1 || $[34] !== t2 || $[35] !== t3) {
        t4 = (
          <Box flexDirection="column" gap={1}>
            {t1}
            {t2}
            {t3}
          </Box>
        );
        $[33] = t1;
        $[34] = t2;
        $[35] = t3;
        $[36] = t4;
      } else {
        t4 = $[36];
      }
      return t4;
    }
    case "mytabulon_waiting_for_login": {
      return (
        <Box>
          <Spinner />
          <Text>
            Waiting for approval in your browser. This request grants only the{" "}
            <Text bold>ai.coding</Text> scope…
          </Text>
        </Box>
      );
    }
    case "creating_api_key": {
      let t1;
      if ($[37] === Symbol.for("react.memo_cache_sentinel")) {
        t1 = (
          <Box flexDirection="column" gap={1}>
            <Box>
              <Spinner />
              <Text>Creating API key for Maximo Syntax CLI…</Text>
            </Box>
          </Box>
        );
        $[37] = t1;
      } else {
        t1 = $[37];
      }
      return t1;
    }
    case "about_to_retry": {
      let t1;
      if ($[38] === Symbol.for("react.memo_cache_sentinel")) {
        t1 = (
          <Box flexDirection="column" gap={1}>
            <Text color="permission">Retrying…</Text>
          </Box>
        );
        $[38] = t1;
      } else {
        t1 = $[38];
      }
      return t1;
    }
    case "success": {
      let t1;
      if ($[39] !== mode || $[40] !== oauthStatus.token) {
        t1 =
          mode === "setup-token" && oauthStatus.token ? null : (
            <>
              {getOauthAccountInfo()?.emailAddress ? (
                <Text dimColor={true}>
                  Logged in as{" "}
                  <Text>{getOauthAccountInfo()?.emailAddress}</Text>
                </Text>
              ) : null}
              <Text color="success">
                Login successful. Press <Text bold={true}>Enter</Text> to
                continue…
              </Text>
            </>
          );
        $[39] = mode;
        $[40] = oauthStatus.token;
        $[41] = t1;
      } else {
        t1 = $[41];
      }
      let t2;
      if ($[42] !== t1) {
        t2 = <Box flexDirection="column">{t1}</Box>;
        $[42] = t1;
        $[43] = t2;
      } else {
        t2 = $[43];
      }
      return t2;
    }
    case "error": {
      let t1;
      if ($[44] !== oauthStatus.message) {
        t1 = <Text color="error">OAuth error: {oauthStatus.message}</Text>;
        $[44] = oauthStatus.message;
        $[45] = t1;
      } else {
        t1 = $[45];
      }
      let t2;
      if ($[46] !== oauthStatus.toRetry) {
        t2 = oauthStatus.toRetry && (
          <Box marginTop={1}>
            <Text color="permission">
              Press <Text bold={true}>Enter</Text> to retry.
            </Text>
          </Box>
        );
        $[46] = oauthStatus.toRetry;
        $[47] = t2;
      } else {
        t2 = $[47];
      }
      let t3;
      if ($[48] !== t1 || $[49] !== t2) {
        t3 = (
          <Box flexDirection="column" gap={1}>
            {t1}
            {t2}
          </Box>
        );
        $[48] = t1;
        $[49] = t2;
        $[50] = t3;
      } else {
        t3 = $[50];
      }
      return t3;
    }
    default: {
      return null;
    }
  }
}
