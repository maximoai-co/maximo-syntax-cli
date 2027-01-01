/** Optional browser extension transport. The public build has no bundled tools. */
declare module "@ant/claude-for-chrome-mcp" {
  import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";

  export const BROWSER_TOOLS: readonly { name: string }[];
  export type Logger = Record<"silly" | "debug" | "info" | "warn" | "error",
    (message: string, ...args: unknown[]) => void>;
  export type PermissionMode = "ask" | "skip_all_permission_checks" | "follow_a_plan";
  export interface MaximoForChromeContext {
    serverName: string;
    logger: Logger;
    socketPath: string;
    getSocketPaths(): string[];
    clientTypeId: string;
    initialPermissionMode?: PermissionMode;
    onAuthenticationError(): void;
    onToolCallDisconnected(): string;
    onExtensionPaired(deviceId: string, name: string): void;
    getPersistedDeviceId(): string | undefined;
    bridgeConfig?: {
      url: string;
      getUserId(): Promise<string | undefined>;
      getOAuthToken(): Promise<string>;
      devUserId?: string;
    };
    trackEvent(eventName: string, metadata?: Record<string, unknown>): void;
  }

  export function createMaximoForChromeMcpServer(context: MaximoForChromeContext): {
    connect(transport: Transport): Promise<void>;
    close(): Promise<void>;
  };
}
