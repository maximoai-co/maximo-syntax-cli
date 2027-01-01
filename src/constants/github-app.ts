import { version } from "../../package.json";

export const GITHUB_ACTION_SETUP_DOCS_URL =
  "https://github.com/maximoai-co/maximo-syntax-cli#github-actions";
export const PR_TITLE = "Set up Maximo Syntax for GitHub Actions";
export const PR_BODY = `This change runs [Maximo Syntax](https://maximoai.co/syntax) in GitHub Actions.

Review the triggers and repository permissions before merging. The selected workflows send issue text or the pull request diff to Maximo AI and post the response as a comment. They run without a checkout or local tools, using a repository secret for authentication.

[Setup and configuration](${GITHUB_ACTION_SETUP_DOCS_URL})`;

export function parseGitHubRepository(value: string): string | null {
  const repo = value.trim()
    .replace(/^(?:https?:\/\/github\.com\/|git@github\.com:)/i, "")
    .replace(/\/$/, "")
    .replace(/\.git$/i, "");
  return /^[a-z0-9-]+\/(?!\.{1,2}$)[a-z0-9_.-]+$/i.test(repo) ? repo : null;
}

export function validateSecretName(name: string): void {
  if (!/^[A-Z_][A-Z0-9_]*$/i.test(name) || /^GITHUB_/i.test(name)) {
    throw new Error("Choose a valid GitHub Actions secret name.");
  }
}

const mentions = `  issue_comment:
    types: [created]
  pull_request_review_comment:
    types: [created]
  issues:
    types: [opened, assigned]
  pull_request_review:
    types: [submitted]`;

const review = `  pull_request:
    types: [opened, synchronize, ready_for_review, reopened]`;

// Pass event text through files, never interpolate it into a shell program.
// Keep the GitHub token out of the model step and the model key out of gh.
export function syntaxWorkflow(isReview: boolean, secretName: string): string {
  validateSecretName(secretName);
  const condition = isReview
    ? "!github.event.pull_request.draft && github.event.pull_request.head.repo.full_name == github.repository"
    : `contains(github.event.comment.body || github.event.review.body || github.event.issue.body, '@maximo') ||
      (github.event_name == 'issues' && contains(github.event.issue.title, '@maximo'))`;
  return `name: Maximo Syntax${isReview ? " Review" : ""}

on:
${isReview ? review : mentions}

permissions:
  contents: read
  issues: write
  pull-requests: write

jobs:
  syntax:
    if: |
      ${condition}
    runs-on: ubuntu-latest
    timeout-minutes: 10
    env:
      NUMBER: \${{ github.event.issue.number || github.event.pull_request.number }}
    steps:
      - name: Prepare request
        env:
          GH_TOKEN: \${{ github.token }}
        run: |
          set -euo pipefail
          permission=$(gh api "repos/$GITHUB_REPOSITORY/collaborators/$GITHUB_ACTOR/permission" --jq .permission)
          case "$permission" in admin|write|maintain) ;; *) exit 0 ;; esac
          ${isReview
            ? 'echo "Review this diff for bugs. Cite the relevant file and line." > request.txt'
            : 'jq -r \'[.issue.title, .pull_request.title, .issue.body, .review.body, .comment.body] | map(select(. != null)) | join("\\n")\' "$GITHUB_EVENT_PATH" > request.txt'}
          if jq -e '.pull_request or .issue.pull_request' "$GITHUB_EVENT_PATH" >/dev/null; then
            gh pr diff "$NUMBER" --repo "$GITHUB_REPOSITORY" >> request.txt
          fi
          echo "SYNTAX_READY=true" >> "$GITHUB_ENV"
      - uses: actions/setup-node@v4
        if: env.SYNTAX_READY == 'true'
        with:
          node-version: 22
      - name: Install Maximo Syntax
        if: env.SYNTAX_READY == 'true'
        run: npm install -g @maximoai/maximo-syntax-cli@${version}
      - name: Ask Maximo Syntax
        if: env.SYNTAX_READY == 'true'
        env:
          MAXIMO_SYNTAX_SUBPROCESS_ENV_SCRUB: "1"
          MAXIMO_SYNTAX_USE_OPENAI: "1"
          OPENAI_API_KEY: \${{ secrets.${secretName} }}
          OPENAI_BASE_URL: https://api.maximoai.co/v1
          OPENAI_MODEL: \${{ vars.MAXIMO_MODEL || 'maximo-atlas-1.6' }}
        run: |
          test -n "$OPENAI_API_KEY"
          maximo --bare --tools "" --max-turns 1 --no-session-persistence -p < request.txt > reply.md
      - name: Post response
        if: env.SYNTAX_READY == 'true'
        env:
          GH_TOKEN: \${{ github.token }}
        run: gh issue comment "$NUMBER" --repo "$GITHUB_REPOSITORY" --body-file reply.md
`;
}
