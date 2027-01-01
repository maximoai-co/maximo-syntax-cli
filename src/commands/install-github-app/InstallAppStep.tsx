import { Box, Text } from "../../ink.js";
import { useKeybinding } from "../../keybindings/useKeybinding.js";

export function InstallAppStep({ repoUrl, onSubmit }: {
  repoUrl: string;
  onSubmit: () => void;
}) {
  useKeybinding("confirm:yes", onSubmit, { context: "Confirmation" });
  return (
    <Box flexDirection="column" borderStyle="round" paddingX={1}>
      <Text bold>Maximo Syntax for {repoUrl}</Text>
      <Text>GitHub Actions can send issue text and pull request diffs to Maximo AI.</Text>
      <Text>Choose the workflows and repository secret on the next screens.</Text>
      <Text color="permission">Press Enter to continue or Ctrl+C to cancel.</Text>
    </Box>
  );
}
