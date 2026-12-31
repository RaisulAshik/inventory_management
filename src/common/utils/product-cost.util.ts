import { DataSource, In } from 'typeorm';
import { Product } from '@entities/tenant';

/**
 * Fill in the product's cost on lines that came without one.
 *
 * Users who may not see costs cannot send them, and a stock document without
 * a cost would post to the ledger as worth nothing. An explicit 0 is kept.
 */
export async function withProductCosts<
  T extends { productId?: string; unitCost?: number },
>(lines: T[], dataSource: Pick<DataSource, 'getRepository'>): Promise<T[]> {
  const missing = lines.filter((l) => l.unitCost == null && l.productId);
  if (missing.length === 0) return lines;

  const products = await dataSource.getRepository(Product).find({
    where: { id: In([...new Set(missing.map((l) => l.productId))]) },
    select: ['id', 'costPrice'],
  });
  const costs = new Map(products.map((p) => [p.id, Number(p.costPrice ?? 0)]));

  return lines.map((line) => ({
    ...line,
    unitCost: line.unitCost ?? costs.get(line.productId ?? ''),
  }));
}

/**
 * Fill in the product's selling price on lines that came without one, for
 * users who may not see prices. An explicit 0 is kept.
 */
export async function withSellingPrices<
  T extends { productId: string; unitPrice?: number },
>(lines: T[], dataSource: Pick<DataSource, 'getRepository'>): Promise<T[]> {
  const missing = lines.filter((l) => l.unitPrice == null);
  if (missing.length === 0) return lines;

  const products = await dataSource.getRepository(Product).find({
    where: { id: In([...new Set(missing.map((l) => l.productId))]) },
    select: ['id', 'sellingPrice'],
  });
  const prices = new Map(
    products.map((p) => [p.id, Number(p.sellingPrice ?? 0)]),
  );

  return lines.map((line) => ({
    ...line,
    unitPrice: line.unitPrice ?? prices.get(line.productId),
  }));
}
