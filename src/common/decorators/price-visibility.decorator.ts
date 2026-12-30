import { SetMetadata } from '@nestjs/common';

export interface PriceVisibilityOptions {
  /** More field names to treat as prices on these routes, e.g. `price`. */
  extraFields?: string[];
  /** Accept prices from non-admins: the DTO needs them and has no default. */
  keepInput?: boolean;
  /** Not product pricing at all, e.g. our own subscription billing. */
  ignore?: boolean;
}

export const PRICE_VISIBILITY_KEY = 'priceVisibility';

/** Adjusts PriceVisibilityInterceptor for one controller or handler. */
export const PriceVisibility = (options: PriceVisibilityOptions) =>
  SetMetadata(PRICE_VISIBILITY_KEY, options);
