import { StreamableFile } from '@nestjs/common';

/**
 * Fields that carry a cost, unit or selling price, or give one away.
 *
 * Line totals and value impacts are here because dividing them by the
 * quantity on the same row returns the unit price.
 *
 * Compared without case or underscores, so `unitPrice`, `unit_price` and a
 * raw SQL alias all match. Document totals are deliberately absent: everyone
 * may see those.
 */
const PRICE_FIELDS: readonly string[] = [
  'costPrice',
  'sellingPrice',
  'mrp',
  'minimumPrice',
  'wholesalePrice',
  'unitPrice',
  'originalPrice',
  'unitCost',
  'totalCost',
  'costPerUnit',
  'lastPurchasePrice',
  'resolvedUnitPrice',
  'variantCostPrice',
  'variantSellingPrice',
  'variantMrp',
  'unitSellPrice',
  'lineTotal',
  'lineValue',
  'valueImpact',
  'totalValueImpact',
];

const normalise = (key: string) => key.replace(/[_\s]/g, '').toLowerCase();

const PRICE_KEYS: ReadonlySet<string> = new Set(PRICE_FIELDS.map(normalise));

/** Whether a field name carries a restricted price. */
export function isPriceField(key: string, extra: readonly string[] = []) {
  const name = normalise(key);
  return PRICE_KEYS.has(name) || extra.some((e) => normalise(e) === name);
}

/**
 * Whether a `sortBy` value orders by a restricted price. Sorting reveals the
 * ranking of values the caller is not shown. Accepts `field`, `alias.field`
 * and `field:DESC`.
 */
export function sortsByPrice(sort: unknown, extra: readonly string[] = []) {
  const values = Array.isArray(sort) ? sort : [sort];
  return values.some(
    (value) =>
      typeof value === 'string' &&
      isPriceField(
        value.split(':')[0].split('.').pop()?.replace(/\W/g, '') ?? '',
        extra,
      ),
  );
}

/**
 * Copy of `value` without its price fields, at any depth.
 *
 * Copies rather than deletes: handlers may return an entity that is cached or
 * still in use. Reads own enumerable properties, which is what JSON.stringify
 * would have sent.
 */
export function withoutPrices(
  value: unknown,
  extra: readonly string[] = [],
  seen = new Map<object, unknown>(),
): unknown {
  if (value === null || typeof value !== 'object') return value;
  if (
    value instanceof Date ||
    value instanceof StreamableFile ||
    ArrayBuffer.isView(value)
  ) {
    return value;
  }

  const known = seen.get(value);
  if (known) return known;

  if (Array.isArray(value)) {
    const copy: unknown[] = [];
    seen.set(value, copy);
    for (const entry of value) copy.push(withoutPrices(entry, extra, seen));
    return copy;
  }

  const { toJSON } = value as { toJSON?: () => unknown };
  if (typeof toJSON === 'function') {
    return withoutPrices(toJSON.call(value), extra, seen);
  }

  const copy: Record<string, unknown> = {};
  seen.set(value, copy);
  for (const [key, entry] of Object.entries(value)) {
    if (!isPriceField(key, extra)) {
      copy[key] = withoutPrices(entry, extra, seen);
    }
  }
  return copy;
}

/** Remove price fields from a parsed request body, in place. */
export function dropPrices(value: unknown, extra: readonly string[] = []) {
  if (Array.isArray(value)) {
    value.forEach((entry) => dropPrices(entry, extra));
  } else if (value !== null && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    for (const key of Object.keys(record)) {
      if (isPriceField(key, extra)) delete record[key];
      else dropPrices(record[key], extra);
    }
  }
}
