import { Box, Text } from "../../ink.js";

interface SuccessStepProps {
  secretExists: boolean;
  useExistingSecret: boolean;
  secretName: string;
  skipWorkflow?: boolean;
}

export function SuccessStep({ secretExists, useExistingSecret, secretName, skipWorkflow }: SuccessStepProps) {
  return (
    <Box flexDirection="column">
      <Text bold>Maximo Syntax for GitHub Actions</Text>
      <Text color="success">
        {secretExists && useExistingSecret ? "Using" : "Saved"} repository secret {secretName}
      </Text>
      <Text>{skipWorkflow
        ? "Your workflow files are unchanged. Check that they reference this secret."
        : "Review the workflow changes in your browser and open the pull request to finish setup."}</Text>
      <Text dimColor>Press any key to close.</Text>
    </Box>
  );
}
