import { StreamableFile } from '@nestjs/common';
import {
  dropPrices,
  isPriceField,
  sortsByPrice,
  withoutPrices,
} from './price-visibility.util';

describe('price visibility util', () => {
  it.each([
    'costPrice',
    'cost_price',
    'Unit Cost',
    'unitPrice',
    'line_total',
    'sellingPrice',
    'mrp',
    'minimum_price',
    'wholesalePrice',
    'variant_selling_price',
    'variant_mrp',
    'Unit Sell Price',
  ])('treats %s as a price', (key) => expect(isPriceField(key)).toBe(true));

  it.each(['totalAmount', 'costCenterId', 'priceListId'])(
    'leaves %s alone',
    (key) => expect(isPriceField(key)).toBe(false),
  );

  it.each([
    'costPrice',
    'product.costPrice',
    'product.sellingPrice:ASC',
    'unitPrice:DESC',
    ['unit_price'],
  ])('spots sorting by %s', (sort) => expect(sortsByPrice(sort)).toBe(true));

  it.each([undefined, '', 'createdAt', 'product.productName:ASC'])(
    'allows sorting by %s',
    (sort) => expect(sortsByPrice(sort)).toBe(false),
  );

  it('removes prices at any depth without touching the original', () => {
    class Line {
      unitPrice = 5;
      quantity = 2;
      product = { sku: 'A', costPrice: 4, sellingPrice: 9 };
    }
    const source = { totalAmount: 10, items: [new Line()] };

    expect(withoutPrices(source)).toEqual({
      totalAmount: 10,
      items: [{ quantity: 2, product: { sku: 'A' } }],
    });
    expect(source.items[0].unitPrice).toBe(5);
  });

  it('keeps dates, buffers, files and empty values as they are', () => {
    const date = new Date();
    const buffer = Buffer.from('x');
    const file = new StreamableFile(buffer);
    const out = withoutPrices({ date, buffer, file, a: null, b: 0 }) as any;
    expect(out).toEqual({ date, buffer, file, a: null, b: 0 });
    expect(out.date).toBe(date);
    expect(out.file).toBe(file);
  });

  it('survives an object that refers to itself', () => {
    const order: any = { unitPrice: 1, id: 'o' };
    order.items = [{ order }];
    const out = withoutPrices(order) as any;
    expect(out.items[0].order).toBe(out);
    expect(out).not.toHaveProperty('unitPrice');
  });

  it('drops prices from a body in place, with extra names on request', () => {
    const body = { price: 1, items: [{ unit_price: 2, price: 3, qty: 1 }] };
    dropPrices(body);
    expect(body).toEqual({ price: 1, items: [{ price: 3, qty: 1 }] });
    dropPrices(body, ['price']);
    expect(body).toEqual({ items: [{ qty: 1 }] });
  });
});
