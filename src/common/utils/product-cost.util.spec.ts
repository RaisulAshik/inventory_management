import { withProductCosts } from './product-cost.util';

const source = () => {
  const find = jest.fn().mockResolvedValue([{ id: 'p1', costPrice: '12.5' }]);
  return { find, ds: { getRepository: () => ({ find }) } as any };
};

describe('withProductCosts', () => {
  it('fills in only the missing costs, keeping an explicit 0', async () => {
    const { ds } = source();
    const lines = [
      { productId: 'p1' },
      { productId: 'p1', unitCost: 0 },
      { productId: 'p1', unitCost: 3 },
      { productId: 'gone' },
    ];
    const out = await withProductCosts<{
      productId: string;
      unitCost?: number;
    }>(lines, ds);
    expect(out.map((l) => l.unitCost)).toEqual([12.5, 0, 3, undefined]);
  });

  it('does not query when every line has a cost', async () => {
    const { ds, find } = source();
    await withProductCosts([{ productId: 'p1', unitCost: 1 }], ds);
    expect(find).not.toHaveBeenCalled();
  });
});
