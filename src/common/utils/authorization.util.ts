import { ConfigService } from '@nestjs/config';
import { JwtPayload } from '@common/interfaces';

/**
 * Lifts the maker-checker restriction: the holder may approve documents they
 * raised themselves.
 *
 * Reserved to the ADMIN role: provisioning grants it to ADMIN (the whole
 * catalogue, by CROSS JOIN), RolesService refuses to assign it to any other
 * role, and canSelfApprove() additionally requires the ADMIN role, so a stray
 * grant elsewhere has no effect.
 */
export const SELF_APPROVAL_PERMISSION = 'approvals.self';

/** The only tenant role that may hold SELF_APPROVAL_PERMISSION. */
export const SELF_APPROVAL_ROLE = 'ADMIN';

/**
 * Whether this is the account that runs the platform, the only one allowed to
 * manage companies, plans and subscriptions.
 *
 * Named by user id rather than email: anyone can register a company, and an
 * email can be changed or claimed. With no id configured, nobody qualifies.
 */
export function isPlatformAdmin(
  userId: string,
  config: Pick<ConfigService, 'get'>,
): boolean {
  const id = config.get<string>('PLATFORM_ADMIN_USER_ID');
  return !!id && id.toLowerCase() === userId.toLowerCase();
}

/**
 * Whether the caller holds a permission.
 *
 * Mirrors PermissionsGuard, including its admin bypass, so a check made here
 * agrees with the one made at the route. PermissionsGuard fills in the user's
 * permissions, so this only works on routes with @Permissions(). Guard checks protect the
 * endpoint; this is for business rules that vary by permission *inside* a
 * handler, which a guard cannot express.
 */
export function hasPermission(
  user: JwtPayload | undefined,
  code: string,
): boolean {
  if (!user) return false;
  if (user.isAdmin === true) return true;
  return (user.permissions ?? []).includes(code);
}

/**
 * Whether the caller may see cost and unit prices. Admins only.
 *
 * Never `type === 'admin'`: /admin/auth/login stamps that on every token it
 * issues, including ones for users who are not admins. `viewPrices` is how
 * /auth/login marks an admin, since its tokens carry no `isAdmin`.
 */
export function canViewPrices(user: JwtPayload | undefined): boolean {
  return user?.isAdmin === true || user?.viewPrices === true;
}

/**
 * Whether this caller may approve their own documents.
 *
 * Passed into the approval services, which default it to `false` — so a caller
 * that does not supply it gets the segregation-of-duties rule enforced.
 *
 * An admin (`isAdmin`) passes outright; a tenant user needs both the ADMIN role
 * and the permission.
 */
export function canSelfApprove(user: JwtPayload | undefined): boolean {
  if (!user) return false;
  if (user.isAdmin === true) return true;
  return (
    (user.roles ?? []).includes(SELF_APPROVAL_ROLE) &&
    hasPermission(user, SELF_APPROVAL_PERMISSION)
  );
}
