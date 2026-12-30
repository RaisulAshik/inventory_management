// src/common/guards/permissions.guard.ts
import {
  Injectable,
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import { isControlPlanePermission } from '@common/constants/permissions';
import { PERMISSIONS_KEY } from '@common/decorators/permissions.decorator';
import { IS_PUBLIC_KEY } from '@common/decorators/public.decorator';
import { JwtPayload } from '@common/interfaces';
import { isPlatformAdmin } from '@common/utils/authorization.util';
import { TenantConnectionManager } from '@database/tenant-connection.manager';

@Injectable() // singleton: TenantConnectionManager is request-scoped, so use its statics
export class PermissionsGuard implements CanActivate {
  private readonly logger = new Logger(PermissionsGuard.name);

  constructor(
    private readonly reflector: Reflector,
    private readonly configService: ConfigService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    // Check if route is public
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);

    if (isPublic) {
      return true;
    }

    // Get required permissions for this route
    const requiredPermissions = this.reflector.getAllAndOverride<string[]>(
      PERMISSIONS_KEY,
      [context.getHandler(), context.getClass()],
    );

    // If no permissions required, allow access
    if (!requiredPermissions || requiredPermissions.length === 0) {
      return true;
    }

    const request = context.switchToHttp().getRequest();

    if (!request.user) {
      throw new ForbiddenException('Access denied: Authentication required');
    }

    const user = request.user as JwtPayload;

    // /master routes manage every company, so a company's own admin has no
    // business there: they belong to the one account named in the config.
    if (requiredPermissions.some(isControlPlanePermission)) {
      if (isPlatformAdmin(user.sub, this.configService)) return true;
      throw new ForbiddenException('Access denied: Platform admin only');
    }

    // Only `isAdmin` bypasses. `type: 'admin'` must not: /admin/auth/login
    // stamps it on every token it issues, whoever is logging in.
    if (user.isAdmin === true) {
      return true;
    }

    // Everyone else is checked against what they hold now, not what their
    // token says: /admin/auth/login tokens list no permissions at all, and a
    // list in a token would outlive a change to the user's roles.
    const { roles, permissions } = await this.loadGrants(
      user.sub,
      request.tenantDatabase,
    );

    // Handlers read these through hasPermission() and canSelfApprove().
    request.user = { ...user, roles, permissions };

    if (permissions.length === 0) {
      throw new ForbiddenException('Access denied: No permissions assigned');
    }

    // The user needs ALL the listed permissions
    const missingPermissions = requiredPermissions.filter(
      (p) => !permissions.includes(p),
    );

    if (missingPermissions.length > 0) {
      throw new ForbiddenException(
        `Access denied: Missing permissions: ${missingPermissions.join(', ')}`,
      );
    }

    return true;
  }

  /** The user's roles and permissions in the tenant this request is for. */
  private async loadGrants(
    userId: string,
    tenantDatabase: string | undefined,
  ): Promise<{ roles: string[]; permissions: string[] }> {
    if (!tenantDatabase) return { roles: [], permissions: [] };

    let rows: Array<{ roleCode: string; permissionCode: string | null }>;
    try {
      const dataSource = await TenantConnectionManager.connect(
        tenantDatabase,
        this.configService,
      );
      rows = await dataSource.query(
        `SELECT r.role_code AS roleCode, p.permission_code AS permissionCode
           FROM user_roles ur
           JOIN roles r ON r.id = ur.role_id
           LEFT JOIN role_permissions rp ON rp.role_id = r.id
           LEFT JOIN permissions p ON p.id = rp.permission_id
          WHERE ur.user_id = ?`,
        [userId],
      );
    } catch (err) {
      // Refuse rather than admit: unlike the session check, nothing else
      // stands between the caller and the route.
      this.logger.error(
        `Permission lookup failed, refusing request: ${(err as Error).message}`,
      );
      throw new ServiceUnavailableException(
        'Could not check your permissions. Please try again.',
      );
    }

    return {
      roles: [...new Set(rows.map((r) => r.roleCode))],
      permissions: [...new Set(rows.flatMap((r) => r.permissionCode ?? []))],
    };
  }
}
