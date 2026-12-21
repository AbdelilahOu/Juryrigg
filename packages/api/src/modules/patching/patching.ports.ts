import { applyUnifiedDiffToFiles } from "./diff-apply";
import type { GitPatchAuthor, GitPatchCommitInfo } from "./patching.schemas";

export interface CreateShallowForkInput {
  readonly owner: string;
  readonly repo: string;
  readonly baseBranch: string;
  readonly ephemeralName: string;
}

export interface CreateShallowForkResult {
  readonly ephemeralName: string;
  readonly cloneUrl: string;
}

export interface MintWriteTokenInput {
  readonly ephemeralName: string;
  readonly ttlSeconds: number;
}

export interface MintWriteTokenResult {
  readonly token: string;
  readonly expiresAt?: string;
}

export interface DeleteEphemeralRepoInput {
  readonly ephemeralName: string;
}

/**
 * Injectable port for Cloudflare Artifacts write-phase workspace operations
 * (ADR-005 & ADR-007).
 */
export interface ArtifactsWorkspacePort {
  createShallowFork(input: CreateShallowForkInput): Promise<CreateShallowForkResult>;
  mintWriteToken(input: MintWriteTokenInput): Promise<MintWriteTokenResult>;
  deleteEphemeralRepo(input: DeleteEphemeralRepoInput): Promise<void>;
}

export interface ApplyCommitAndPushInput {
  readonly cloneUrl: string;
  readonly gitToken: string;
  readonly pushUrl?: string;
  readonly pushToken?: string;
  readonly pushUsername?: string;
  readonly baseBranch: string;
  readonly targetBranch: string;
  readonly unifiedDiff: string;
  readonly commitMessage: string;
  readonly author: GitPatchAuthor;
  readonly maxTreeBytes: number;
}

/**
 * Injectable port for applying a unified diff, creating a single squashed commit,
 * and pushing to the target branch (`isomorphic-git` by default per ADR-008).
 */
export interface GitPatchRuntime {
  applyCommitAndPush(input: ApplyCommitAndPushInput): Promise<GitPatchCommitInfo>;
}

export interface CreatePullRequestInput {
  readonly owner: string;
  readonly repo: string;
  readonly headBranch: string;
  readonly baseBranch: string;
  readonly title: string;
  readonly body: string;
}

export interface CommentOnPullRequestInput {
  readonly owner: string;
  readonly repo: string;
  readonly prNumber: number;
  readonly body: string;
}

export interface PullRequestRef {
  readonly prNumber: number;
  readonly prUrl: string;
}

/**
 * Injectable port for opening or commenting on GitHub pull requests.
 */
export interface GitHubPullRequestPort {
  createPullRequest(input: CreatePullRequestInput): Promise<PullRequestRef>;
  commentOnPullRequest(input: CommentOnPullRequestInput): Promise<PullRequestRef>;
}

// ---------------------------------------------------------------------------
// In-memory fakes for unit tests and offline local development (ADR-007)
// ---------------------------------------------------------------------------

export interface InMemoryArtifactsWorkspaceOptions {
  readonly cloneUrlBase?: string;
  readonly rawToken?: string;
  readonly failOnCreateFork?: Error;
  readonly failOnMintToken?: Error;
  readonly failOnDeleteRepo?: Error;
}

export interface InMemoryArtifactsWorkspace extends ArtifactsWorkspacePort {
  readonly forks: readonly CreateShallowForkInput[];
  readonly tokenMints: readonly MintWriteTokenInput[];
  readonly deletions: readonly DeleteEphemeralRepoInput[];
  readonly activeRepos: ReadonlySet<string>;
}

export function createInMemoryArtifactsWorkspace(
  options: InMemoryArtifactsWorkspaceOptions = {},
): InMemoryArtifactsWorkspace {
  const cloneUrlBase = options.cloneUrlBase ?? "https://artifacts.example.test/repos";
  const rawToken = options.rawToken ?? "art_write_secret_token?expires=1893456000";
  const forks: CreateShallowForkInput[] = [];
  const tokenMints: MintWriteTokenInput[] = [];
  const deletions: DeleteEphemeralRepoInput[] = [];
  const activeRepos = new Set<string>();

  return {
    forks,
    tokenMints,
    deletions,
    activeRepos,

    async createShallowFork(input: CreateShallowForkInput): Promise<CreateShallowForkResult> {
      forks.push({ ...input });
      if (options.failOnCreateFork) {
        throw options.failOnCreateFork;
      }
      activeRepos.add(input.ephemeralName);
      return {
        ephemeralName: input.ephemeralName,
        cloneUrl: `${cloneUrlBase}/${input.ephemeralName}.git`,
      };
    },

    async mintWriteToken(input: MintWriteTokenInput): Promise<MintWriteTokenResult> {
      tokenMints.push({ ...input });
      if (options.failOnMintToken) {
        throw options.failOnMintToken;
      }
      return {
        token: rawToken,
        expiresAt: new Date(Date.now() + input.ttlSeconds * 1000).toISOString(),
      };
    },

    async deleteEphemeralRepo(input: DeleteEphemeralRepoInput): Promise<void> {
      deletions.push({ ...input });
      if (options.failOnDeleteRepo) {
        throw options.failOnDeleteRepo;
      }
      activeRepos.delete(input.ephemeralName);
    },
  };
}

export interface InMemoryGitPatchRuntimeOptions {
  readonly initialFiles?: Readonly<Record<string, string>>;
  readonly commitSha?: string;
  readonly failOnPush?: Error;
}

export interface InMemoryPushedCommit {
  readonly branchName: string;
  readonly commitSha: string;
  readonly commitMessage: string;
  readonly filesModified: readonly string[];
  readonly files: Readonly<Record<string, string>>;
}

export interface InMemoryGitPatchRuntime extends GitPatchRuntime {
  readonly calls: readonly ApplyCommitAndPushInput[];
  readonly pushedCommits: readonly InMemoryPushedCommit[];
  getFiles(): Readonly<Record<string, string>>;
}

export function createInMemoryGitPatchRuntime(
  options: InMemoryGitPatchRuntimeOptions = {},
): InMemoryGitPatchRuntime {
  let currentFiles: Record<string, string> = { ...options.initialFiles };
  const calls: ApplyCommitAndPushInput[] = [];
  const pushedCommits: InMemoryPushedCommit[] = [];
  const commitSha = options.commitSha ?? "abcdef1234567890abcdef1234567890abcdef12";

  return {
    calls,
    pushedCommits,

    getFiles(): Readonly<Record<string, string>> {
      return { ...currentFiles };
    },

    async applyCommitAndPush(input: ApplyCommitAndPushInput): Promise<GitPatchCommitInfo> {
      calls.push({ ...input, author: { ...input.author } });

      const applied = applyUnifiedDiffToFiles(currentFiles, input.unifiedDiff, {
        maxTreeBytes: input.maxTreeBytes,
      });

      if (options.failOnPush) {
        throw options.failOnPush;
      }

      currentFiles = applied.files;
      pushedCommits.push({
        branchName: input.targetBranch,
        commitSha,
        commitMessage: input.commitMessage,
        filesModified: [...applied.filesModified],
        files: { ...applied.files },
      });

      return {
        branchName: input.targetBranch,
        commitSha,
        filesModified: applied.filesModified,
      };
    },
  };
}

export interface InMemoryGitHubPrPortOptions {
  readonly nextPrNumber?: number;
  readonly failOnCreatePr?: Error;
  readonly failOnComment?: Error;
}

export interface InMemoryGitHubPrPort extends GitHubPullRequestPort {
  readonly createdPrs: readonly (CreatePullRequestInput & PullRequestRef)[];
  readonly comments: readonly (CommentOnPullRequestInput & PullRequestRef)[];
}

export function createInMemoryGitHubPrPort(
  options: InMemoryGitHubPrPortOptions = {},
): InMemoryGitHubPrPort {
  let nextPrNumber = options.nextPrNumber ?? 101;
  const createdPrs: (CreatePullRequestInput & PullRequestRef)[] = [];
  const comments: (CommentOnPullRequestInput & PullRequestRef)[] = [];

  return {
    createdPrs,
    comments,

    async createPullRequest(input: CreatePullRequestInput): Promise<PullRequestRef> {
      if (options.failOnCreatePr) {
        throw options.failOnCreatePr;
      }
      const prNumber = nextPrNumber;
      nextPrNumber += 1;
      const prUrl = `https://github.com/${input.owner}/${input.repo}/pull/${prNumber}`;
      const record = { ...input, prNumber, prUrl };
      createdPrs.push(record);
      return { prNumber, prUrl };
    },

    async commentOnPullRequest(input: CommentOnPullRequestInput): Promise<PullRequestRef> {
      if (options.failOnComment) {
        throw options.failOnComment;
      }
      const prUrl = `https://github.com/${input.owner}/${input.repo}/pull/${input.prNumber}`;
      const record = { ...input, prUrl };
      comments.push(record);
      return { prNumber: input.prNumber, prUrl };
    },
  };
}
