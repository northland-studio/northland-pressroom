import { createHash, randomBytes } from 'node:crypto'

export interface PkcePair {
  verifier: string
  challenge: string
  method: 'S256'
}

/** 公共客户端强制 PKCE（S256） */
export function generatePkce(): PkcePair {
  const verifier = randomBytes(32).toString('base64url')
  return {
    verifier,
    challenge: createHash('sha256').update(verifier).digest('base64url'),
    method: 'S256'
  }
}

/** state 用于防 CSRF，回调时必须全等比对 */
export function generateState(): string {
  return randomBytes(16).toString('hex')
}
