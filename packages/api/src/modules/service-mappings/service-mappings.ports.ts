export interface GitHubRepositorySummary {
  id: number;
  name: string;
  fullName: string;
  owner: string;
  defaultBranch: string;
  private: boolean;
  description: string | null;
  htmlUrl: string;
  language: string | null;
  pushedAt: string | null;
}

export interface ListGitHubRepositoriesOptions {
  query?: string;
  limit?: number;
}

export interface GitHubRepositoriesPort {
  isConfigured(): boolean;
  listAccessibleRepositories(
    options?: ListGitHubRepositoriesOptions,
  ): Promise<GitHubRepositorySummary[]>;
}
