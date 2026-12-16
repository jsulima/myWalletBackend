/**
 * Single source of truth for the JWT signing secret.
 *
 * Different fallbacks in the auth controller and the auth middleware make
 * every issued token invalid, so the secret is required in all environments.
 * A missing secret must be fixed via .env, not patched with a weak default.
 */
export function getJwtSecret(): string {
  const secret = process.env.JWT_SECRET;

  if (!secret) {
    throw new Error('JWT_SECRET is not set. Set it in .env before starting the API.');
  }

  return secret;
}
