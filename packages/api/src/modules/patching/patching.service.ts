import { assertNonDefaultTargetBranch, normalizeArtifactsGitToken } from "./diff-apply";
import type {
  ArtifactsWorkspacePort,
  GitHubPullRequestPort,
  GitPatchRuntime,
} from "./patching.ports";
import {
  DEFAULT_PATCH_AUTHOR,
  executeApprovedPatchInputSchema,
  gitPatchCommitInfoSchema,
  patchExecutionResultSchema,
  type ExecuteApprovedPatchInput,
  type PatchExecutionResult,
} from "./patching.schemas";

export interface ExecuteApprovedPatchDeps {
  readonly artifacts: ArtifactsWorkspacePort;
  readonly gitRuntime: GitPatchRuntime;
  readonly github: GitHubPullRequestPort;
  readonly pushToken?: string;
}

export function buildGitHubPushUrl(owner: string, repo: string): string {
  return `https://github.com/${owner}/${repo}.git`;
}

function toShortSlug(raw: string, maxLen = 12): string {
  const sanitized = raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  const trimmed = sanitized.slice(0, maxLen).replace(/-+$/g, "");
  return trimmed.length > 0 ? trimmed : "incident";
}

export function buildPatchBranchName(incidentId: string): string {
  return `juryrigg/fix-${toShortSlug(incidentId, 16)}`;
}

export function buildEphemeralRepoName(owner: string, repo: string, incidentId: string): string {
  const ownerSlug = toShortSlug(owner, 16);
  const repoSlug = toShortSlug(repo, 20);
  const incidentSlug = toShortSlug(incidentId, 16);
  return `juryrigg-patch-${ownerSlug}-${repoSlug}-${incidentSlug}`;
}

function buildPullRequestBody(params: {
  incidentId: string;
  diagnosisSummary: string;
  commitSha: string;
  filesModified: readonly string[];
}): string {
  const fileList = params.filesModified.map((file) => `- \`${file}\``).join("\n");
  return [
    "## Juryrigg Approved Patch",
    "",
    `**Incident:** \`${params.incidentId}\``,
    `**Commit:** \`${params.commitSha}\``,
    "",
    "### Diagnosis",
    params.diagnosisSummary,
    "",
    "### Files modified",
    fileList,
  ].join("\n");
}

/**
 * Coordinates the post-approval patching workflow (ADR-005, ADR-006, ADR-008):
 * 1. Validates input and strictly enforces non-default target branch.
 * 2. Creates a zero-history shallow fork in Artifacts and mints ONE short-lived write token.
 * 3. Strips `?expires=` from the token, applies the unified diff as one squashed commit, and pushes.
 * 4. Opens a new PR or comments on an existing PR.
 * 5. ALWAYS deletes the ephemeral Artifacts repo in `finally`, including on error paths.
 */
export async function executeApprovedPatch(
  input: ExecuteApprovedPatchInput,
  deps: ExecuteApprovedPatchDeps,
): Promise<PatchExecutionResult> {
  const parsed = executeApprovedPatchInputSchema.parse(input);

  const targetBranch = parsed.existingPrBranch ?? buildPatchBranchName(parsed.incidentId);
  assertNonDefaultTargetBranch(targetBranch, parsed.defaultBranch);

  const ephemeralName = buildEphemeralRepoName(parsed.owner, parsed.repo, parsed.incidentId);
  const fork = await deps.artifacts.createShallowFork({
    owner: parsed.owner,
    repo: parsed.repo,
    baseBranch: parsed.baseBranch,
    ephemeralName,
  });

  let teardownCompleted = false;
  let teardownError: string | undefined;

  let commitInfo: ReturnType<typeof gitPatchCommitInfoSchema.parse>;
  let prRef: { readonly prNumber: number; readonly prUrl: string };

  try {
    const minted = await deps.artifacts.mintWriteToken({
      ephemeralName: fork.ephemeralName,
      ttlSeconds: parsed.writeTokenTtlSeconds,
    });
    const gitToken = normalizeArtifactsGitToken(minted.token);

    const shortId = toShortSlug(parsed.incidentId, 16);
    const commitTitle = parsed.commitTitle ?? `fix: resolve incident ${shortId}`;
    const commitMessage = `${commitTitle}\n\n${parsed.diagnosisSummary}\n\nIncident: ${parsed.incidentId}`;
    const author = parsed.author ?? DEFAULT_PATCH_AUTHOR;

    const pushUrl = buildGitHubPushUrl(parsed.owner, parsed.repo);
    const rawCommitInfo = await deps.gitRuntime.applyCommitAndPush({
      cloneUrl: fork.cloneUrl,
      gitToken,
      pushUrl,
      ...(deps.pushToken !== undefined
        ? { pushToken: deps.pushToken, pushUsername: "x-access-token" }
        : {}),
      baseBranch: parsed.baseBranch,
      targetBranch,
      unifiedDiff: parsed.unifiedDiff,
      commitMessage,
      author,
      maxTreeBytes: parsed.maxTreeBytes,
    });
    commitInfo = gitPatchCommitInfoSchema.parse(rawCommitInfo);

    const prBody = buildPullRequestBody({
      incidentId: parsed.incidentId,
      diagnosisSummary: parsed.diagnosisSummary,
      commitSha: commitInfo.commitSha,
      filesModified: commitInfo.filesModified,
    });

    if (parsed.existingPrNumber !== undefined) {
      prRef = await deps.github.commentOnPullRequest({
        owner: parsed.owner,
        repo: parsed.repo,
        prNumber: parsed.existingPrNumber,
        body: prBody,
      });
    } else {
      const prTitle = parsed.prTitle ?? commitTitle;
      prRef = await deps.github.createPullRequest({
        owner: parsed.owner,
        repo: parsed.repo,
        headBranch: targetBranch,
        baseBranch: parsed.baseBranch,
        title: prTitle,
        body: prBody,
      });
    }
  } finally {
    try {
      await deps.artifacts.deleteEphemeralRepo({ ephemeralName: fork.ephemeralName });
      teardownCompleted = true;
    } catch (error) {
      teardownCompleted = false;
      teardownError = error instanceof Error ? error.message : String(error);
    }
  }

  return patchExecutionResultSchema.parse({
    branchName: commitInfo.branchName,
    commitSha: commitInfo.commitSha,
    filesModified: commitInfo.filesModified,
    prNumber: prRef.prNumber,
    prUrl: prRef.prUrl,
    teardownCompleted,
    ...(teardownError !== undefined ? { teardownError } : {}),
  });
}
