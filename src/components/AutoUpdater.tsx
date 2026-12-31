import * as React from "react";
import { useEffect, useRef, useState } from "react";
import { useInterval } from "usehooks-ts";
import { useUpdateNotification } from "../hooks/useUpdateNotification.js";
import { Box, Text } from "../ink.js";
import {
  type AutoUpdaterResult,
  checkAndInstallUpdate,
  getCurrentRealVersion,
} from "../utils/autoUpdater.js";
import { localInstallationExists } from "../utils/localInstaller.js";
type Props = {
  isUpdating: boolean;
  onChangeIsUpdating: (isUpdating: boolean) => void;
  onAutoUpdaterResult: (autoUpdaterResult: AutoUpdaterResult) => void;
  autoUpdaterResult: AutoUpdaterResult | null;
  showSuccessMessage: boolean;
  verbose: boolean;
};
export function AutoUpdater({
  isUpdating,
  onChangeIsUpdating,
  onAutoUpdaterResult,
  autoUpdaterResult,
  showSuccessMessage,
  verbose,
}: Props): React.ReactNode {
  const [versions, setVersions] = useState<{
    global?: string | null;
    latest?: string | null;
  }>({});
  const [hasLocalInstall, setHasLocalInstall] = useState(false);
  const updateSemver = useUpdateNotification(autoUpdaterResult?.version);
  useEffect(() => {
    void localInstallationExists().then(setHasLocalInstall);
  }, []);

  // Track latest isUpdating value in a ref so the memoized checkForUpdates
  // callback always sees the current value. Without this, the 30-minute
  // interval fires with a stale closure where isUpdating is false, allowing
  // a concurrent installGlobalPackage() to run while one is already in
  // progress.
  const isUpdatingRef = useRef(isUpdating);
  isUpdatingRef.current = isUpdating;
  const checkForUpdates = React.useCallback(async () => {
    if (isUpdatingRef.current) {
      return;
    }
    onChangeIsUpdating(true);
    try {
      // Delegates the full guard chain + install dispatch to the shared
      // non-React engine (also used by the eager startup check). It uses the
      // real package version for comparisons and records a cooldown so the
      // startup check and this 30-min interval don't double-install.
      const result = await checkAndInstallUpdate();
      if (!result) {
        return;
      }
      const currentVersion = getCurrentRealVersion();
      setVersions({
        global: currentVersion,
        latest: result.version,
      });
      if (result.status !== "success") {
        onAutoUpdaterResult(result);
      } else if (result.version && result.version !== currentVersion) {
        // Only surface the "updated" toast when an install actually happened.
        onAutoUpdaterResult(result);
      }
    } finally {
      onChangeIsUpdating(false);
    }
    // isUpdating intentionally omitted from deps; we read isUpdatingRef
    // instead so the guard is always current without changing callback
    // identity (which would re-trigger the initial-check useEffect below).
    // eslint-disable-next-line react-hooks/exhaustive-deps
    // biome-ignore lint/correctness/useExhaustiveDependencies: isUpdating read via ref
  }, [onAutoUpdaterResult]);

  // Initial check
  useEffect(() => {
    void checkForUpdates();
  }, [checkForUpdates]);

  // Check every 30 minutes
  useInterval(checkForUpdates, 30 * 60 * 1000);
  if (!autoUpdaterResult?.version && (!versions.global || !versions.latest)) {
    return null;
  }
  if (!autoUpdaterResult?.version && !isUpdating) {
    return null;
  }
  return (
    <Box flexDirection="row" gap={1}>
      {verbose && (
        <Text dimColor wrap="truncate">
          globalVersion: {versions.global} &middot; latestVersion:{" "}
          {versions.latest}
        </Text>
      )}
      {isUpdating ? (
        <>
          <Box>
            <Text color="text" dimColor wrap="truncate">
              Auto-updating…
            </Text>
          </Box>
        </>
      ) : (
        autoUpdaterResult?.status === "success" &&
        showSuccessMessage &&
        updateSemver && (
          <Text color="success" wrap="truncate">
            ✓ Update installed · Restart to apply
          </Text>
        )
      )}
      {autoUpdaterResult?.status === "update_available" &&
        autoUpdaterResult.version && (
          <Text dimColor wrap="truncate">
            Update available: v{autoUpdaterResult.version} &middot; Run{" "}
            <Text bold>maximo update</Text>
          </Text>
        )}
      {(autoUpdaterResult?.status === "install_failed" ||
        autoUpdaterResult?.status === "no_permissions") && (
        <Text color="error" wrap="truncate">
          ✗ Auto-update failed &middot; Try <Text bold>maximo doctor</Text> or{" "}
          <Text bold>
            {hasLocalInstall
              ? `cd ~/.maximo/local && npm update ${MACRO.PACKAGE_URL}`
              : `npm i -g ${MACRO.PACKAGE_URL}`}
          </Text>
        </Text>
      )}
    </Box>
  );
}
