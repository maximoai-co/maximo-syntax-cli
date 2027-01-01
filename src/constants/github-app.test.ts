import { expect, test } from "bun:test";
import { parse } from "yaml";
import { version } from "../../package.json";
import { parseGitHubRepository, syntaxWorkflow } from "./github-app.js";

for (const review of [true, false]) {
  test(`Syntax ${review ? "review" : "mention"} workflow uses the selected secret only for inference`, () => {
    const source = syntaxWorkflow(review, "TEAM_MAXIMO_KEY");
    const workflow = parse(source);
    const job = workflow.jobs.syntax;
    expect(workflow.on[review ? "pull_request" : "issue_comment"]).toBeDefined();
    expect(job.if).toContain(review ? "head.repo.full_name == github.repository" : "@maximo");
    expect(source).not.toContain("actions/checkout");
    expect(source).not.toContain("pull_request_target");
    expect(source).toContain(`npm install -g @maximoai/maximo-syntax-cli@${version}`);
    expect(source.match(/secrets\./g)).toHaveLength(1);
    const [prepare, , , ask, post] = job.steps;
    expect(prepare.run).toContain("/permission");
    expect(prepare.run).not.toContain("${{");
    expect(ask.env.OPENAI_API_KEY).toBe("${{ secrets.TEAM_MAXIMO_KEY }}");
    expect(ask.env.GH_TOKEN).toBeUndefined();
    expect(ask.run).toContain('maximo --bare --tools ""');
    expect(post.run).toContain("--body-file reply.md");
    for (const step of job.steps.slice(1)) {
      expect(step.if).toBe("env.SYNTAX_READY == 'true'");
    }
  });
}

test("rejects invalid or reserved GitHub secret names before writing a workflow", () => {
  for (const name of ["", "1KEY", "github_token", "TEAM-KEY", "KEY }}\nrun: echo x"]) {
    expect(() => syntaxWorkflow(false, name)).toThrow("secret name");
  }
});

test("setup accepts repository names and GitHub remotes only", () => {
  for (const prefix of ["", "https://github.com/", "git@github.com:"]) {
    expect(parseGitHubRepository(prefix + "org/my-repo.git")).toBe("org/my-repo");
  }
  for (const input of ["", "org", "org/..", "org/foo?ref=x", "https://example.org/org/repo"]) {
    expect(parseGitHubRepository(input)).toBeNull();
  }
});
