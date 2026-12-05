/** xuanjian.top 站点契约（与 docs/xuanjian-integration.md 对应） */

export interface SiteUser {
  id: number
  username: string
  nickname: string
  avatar?: string
  level?: number
  title?: string
  contribution?: number
  isMember?: boolean
  gameId?: string
}

export interface MemberStatus {
  isMember: boolean
  reason?: string
  gameId?: string
  nickname?: string
  level?: number
}

export interface TokenSet {
  accessToken: string
  refreshToken?: string
  expiresIn: number
  scope: string
  tokenType: string
  obtainedAt: number
}

export interface SubmissionAuthor {
  id: number
  username: string
  nickname: string
  avatar?: string
}

export interface SubmissionFile {
  kind: 'image' | 'attachment'
  url: string
  name: string
  mimeType: string
  size: number
  width?: number
  height?: number
}

export interface Submission {
  id: number
  title: string
  summary: string
  content: string
  tags: string
  status: string
  sourceUrl?: string
  author: SubmissionAuthor
  files: SubmissionFile[]
  createdAt: string
  updatedAt: string
}

export interface SubmissionQuery {
  q?: string
  status?: string
  from?: string
  to?: string
  page?: number
  limit?: number
  sort?: 'latest' | 'oldest'
}

export interface SubmissionPage {
  items: Submission[]
  page: number
  limit: number
  total: number
}

export interface RagResult {
  title: string
  content: string
  sourceUrl: string
  score: number
  headingPath: string[]
  sourceId: string
}

export interface UploadTicket {
  uploadToken: string
  key: string
  url: string
  domain: string
  uploadUrl: string
  kind: string
  maxSizeMB: number
}

export interface PublishInput {
  title: string
  content: string
  tags?: string
  images: string[]
}

export interface PublishResult {
  postId: number
}

export interface AuthorizeUrlInput {
  clientId: string
  redirectUri: string
  scopes: string[]
  state: string
  codeChallenge: string
  codeChallengeMethod?: 'S256'
}
