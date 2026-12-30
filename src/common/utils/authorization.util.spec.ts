import {
  canSelfApprove,
  canViewPrices,
  hasPermission,
  SELF_APPROVAL_PERMISSION,
  SELF_APPROVAL_ROLE,
} from './authorization.util';
import { PERMISSION_CODES } from '@common/constants/permissions';
import { JwtPayload } from '@common/interfaces';

const user = (over: Partial<JwtPayload> = {}): JwtPayload =>
  ({
    sub: 'u1',
    email: 'u@example.com',
    tenantId: 't1',
    roles: [],
    permissions: [],
    ...over,
  }) as JwtPayload;

describe('authorization util', () => {
  it('keeps the self-approval code in the shipped catalogue', () => {
    // If this fails the permission can never be granted: provisioning seeds
    // from PERMISSION_CODES, so a code missing here reaches no tenant.
    expect(PERMISSION_CODES.has(SELF_APPROVAL_PERMISSION)).toBe(true);
  });

  it('shows prices to admins only', () => {
    expect(canViewPrices(user({ isAdmin: true }))).toBe(true);
    expect(canViewPrices(user({ viewPrices: true }))).toBe(true);
    // Every /admin/auth/login token has this type, admin or not.
    expect(canViewPrices(user({ isAdmin: false, type: 'admin' }))).toBe(false);
    expect(canViewPrices(user({ roles: ['ADMIN'] }))).toBe(false);
    expect(canViewPrices(undefined)).toBe(false);
  });

  it('grants a permission the user holds', () => {
    expect(
      hasPermission(user({ permissions: ['roles.read'] }), 'roles.read'),
    ).toBe(true);
  });

  it('refuses a permission the user does not hold', () => {
    expect(
      hasPermission(user({ permissions: ['roles.read'] }), 'roles.create'),
    ).toBe(false);
  });

  it('lets an admin through, mirroring PermissionsGuard', () => {
    expect(hasPermission(user({ isAdmin: true }), 'anything.at.all')).toBe(
      true,
    );
  });

  it("does not take type 'admin' for an admin", () => {
    // Every /admin/auth/login token has this type, admin or not.
    const ordinary = user({ isAdmin: false, type: 'admin' });
    expect(hasPermission(ordinary, 'anything.at.all')).toBe(false);
    expect(canSelfApprove(ordinary)).toBe(false);
  });

  it('refuses an absent user rather than defaulting open', () => {
    expect(hasPermission(undefined, 'roles.read')).toBe(false);
    expect(canSelfApprove(undefined)).toBe(false);
  });

  it('allows self-approval only for an ADMIN holding the code', () => {
    expect(canSelfApprove(user())).toBe(false);
    expect(canSelfApprove(user({ roles: [SELF_APPROVAL_ROLE] }))).toBe(false);
    expect(
      canSelfApprove(
        user({
          roles: [SELF_APPROVAL_ROLE],
          permissions: [SELF_APPROVAL_PERMISSION],
        }),
      ),
    ).toBe(true);
  });

  it('ignores the code when held through a role other than ADMIN', () => {
    expect(
      canSelfApprove(
        user({ roles: ['MANAGER'], permissions: [SELF_APPROVAL_PERMISSION] }),
      ),
    ).toBe(false);
  });

  it('allows self-approval for a platform admin', () => {
    expect(canSelfApprove(user({ isAdmin: true }))).toBe(true);
  });
});
