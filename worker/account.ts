/**
 * POST /api/account/delete { email }: deletes the caller's account. The address must be typed back
 * as confirmation. prepare_account_deletion() runs as the user first: it refuses while they are the
 * only owner of a workspace with other people in it (or one that is still being billed), retires
 * workspaces only they are in, and takes them off tasks. Then the auth user is deleted with the
 * service role, which removes their profile and memberships; what they wrote stays, authorless.
 */
import { authenticate } from './auth';
import { ApiFailure, readJson, type Env } from './http';
import { deleteAuthUser, rpcAsUserReadable } from './service';

export type DeleteAccountResult = { deleted: true; workspacesDeleted: number };

export async function deleteAccount(request: Request, env: Env): Promise<DeleteAccountResult> {
  const user = await authenticate(request, env);
  const body = (await readJson(request)) as { email?: unknown } | null;
  const typed = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : '';
  if (!user.email) throw new ApiFailure(400, 'bad_request', 'This account has no email address. Contact support to delete it.');
  if (typed !== user.email.toLowerCase()) throw new ApiFailure(400, 'bad_request', 'Type your email address exactly to confirm.');
  // Checked before anything changes, so a half-configured server never leaves a half-deleted account.
  if (!env.SUPABASE_SERVICE_ROLE_KEY) throw new ApiFailure(503, 'server', 'Deleting accounts is not set up on this server yet. Contact support.');

  const prepared = await rpcAsUserReadable<{ workspaces_deleted?: number } | null>(env, user, 'prepare_account_deletion', {});
  await deleteAuthUser(env, user.id);
  return { deleted: true, workspacesDeleted: prepared?.workspaces_deleted ?? 0 };
}
