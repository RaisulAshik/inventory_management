import {
  CallHandler,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  NestInterceptor,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Observable } from 'rxjs';
import { map } from 'rxjs/operators';
import {
  PRICE_VISIBILITY_KEY,
  PriceVisibilityOptions,
} from '@common/decorators/price-visibility.decorator';
import { TenantRequest } from '@common/interfaces';
import { canViewPrices } from '@common/utils/authorization.util';
import {
  dropPrices,
  sortsByPrice,
  withoutPrices,
} from '@common/utils/price-visibility.util';

/**
 * Keeps cost, unit and selling prices away from everyone but the admin.
 *
 * Responses lose their price fields. Requests lose them too: a caller who
 * cannot see a price can only send back a blank or a stale one, so the
 * services fall back to the stored or product price instead.
 *
 * Handlers that write to `res` themselves (file exports) never reach the
 * response half and have to leave the columns out on their own.
 */
@Injectable()
export class PriceVisibilityInterceptor implements NestInterceptor {
  constructor(private readonly reflector: Reflector) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const request = context.switchToHttp().getRequest<TenantRequest>();
    const options =
      this.reflector.getAllAndOverride<PriceVisibilityOptions | undefined>(
        PRICE_VISIBILITY_KEY,
        [context.getHandler(), context.getClass()],
      ) ?? {};

    if (options.ignore || canViewPrices(request.user)) return next.handle();

    const extra = options.extraFields ?? [];
    const { sortBy, sortField } = request.query ?? {};
    if (sortsByPrice(sortBy, extra) || sortsByPrice(sortField, extra)) {
      throw new ForbiddenException('Only an admin can sort by price');
    }

    // Narrowing a price range until a product drops out reveals its price.
    if (
      request.query?.minPrice !== undefined ||
      request.query?.maxPrice !== undefined
    ) {
      throw new ForbiddenException('Only an admin can filter by price');
    }

    if (!options.keepInput) dropPrices(request.body, extra);

    return next.handle().pipe(map((data) => withoutPrices(data, extra)));
  }
}
