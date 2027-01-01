export type Workflow = "maximo" | "maximo-review";

export interface Warning {
  title: string;
  message: string;
  instructions: string[];
}

export interface State {
  step: "check-gh" | "warnings" | "choose-repo" | "install-app" |
    "check-existing-workflow" | "select-workflows" | "check-existing-secret" |
    "api-key" | "oauth-flow" | "creating" | "success" | "error";
  selectedRepoName: string;
  currentRepo: string;
  useCurrentRepo: boolean;
  apiKeyOrOAuthToken: string;
  useExistingKey: boolean;
  currentWorkflowInstallStep: number;
  warnings: Warning[];
  secretExists: boolean;
  secretName: string;
  useExistingSecret: boolean;
  workflowExists: boolean;
  workflowAction?: "update" | "skip";
  selectedWorkflows: Workflow[];
  selectedApiKeyOption: "existing" | "new" | "oauth";
  afterWarnings?: "choose-repo" | "install-app";
  error?: string;
  errorReason?: string;
  errorInstructions?: string[];
}
