import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { canViewPrices } from '@common/utils/authorization.util';
import { TenantRequest } from '@common/interfaces';

/**
 * For routes that only make sense with a price in the request. Without it a
 * non-admin's price would be dropped and they would get a confusing
 * "price must be a number" instead of a refusal.
 */
@Injectable()
export class PriceAdminGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const { user } = context.switchToHttp().getRequest<TenantRequest>();
    if (!canViewPrices(user)) {
      throw new ForbiddenException('Only an admin can set prices');
    }
    return true;
  }
}
