import { toString as qrToString } from "qrcode";
import { useEffect, useState } from "react";
import { Pane } from "../../components/design-system/Pane.js";
import { MAXIMO_AI_BASE_URL } from "../../constants/product.js";
import type { KeyboardEvent } from "../../ink/events/keyboard-event.js";
import { Box, Text } from "../../ink.js";
import { useKeybinding } from "../../keybindings/useKeybinding.js";
import type { LocalJSXCommandOnDone } from "../../types/command.js";

function MobileQRCode({ onDone }: { onDone: () => void }) {
  const [code, setCode] = useState("");
  useEffect(() => {
    let active = true;
    // The printed URL remains usable if QR rendering fails.
    qrToString(MAXIMO_AI_BASE_URL, { type: "utf8", errorCorrectionLevel: "L" })
      .then(value => { if (active) setCode(value.trimEnd()); })
      .catch(() => {});
    return () => { active = false; };
  }, []);
  useKeybinding("confirm:no", onDone, { context: "Confirmation" });
  function close(event: KeyboardEvent) {
    if (event.key === "q" || (event.ctrl && event.key === "c")) {
      event.preventDefault();
      onDone();
    }
  }
  return (
    <Pane>
      <Box flexDirection="column" tabIndex={0} autoFocus onKeyDown={close}>
        <Text bold>Open Maximo AI on your phone</Text>
        {code && <Text>{code}</Text>}
        <Text>{MAXIMO_AI_BASE_URL}</Text>
        <Text dimColor>Esc to close</Text>
      </Box>
    </Pane>
  );
}

export async function call(onDone: LocalJSXCommandOnDone) {
  return <MobileQRCode onDone={onDone} />;
}
