import { createHash } from 'node:crypto';

export function fingerprint(
  method: string,
  url: string,
  body: unknown
): string {
  return createHash('sha256')
    .update(`${method} ${url} ${JSON.stringify(body)}`)
    .digest('base64url');
}
