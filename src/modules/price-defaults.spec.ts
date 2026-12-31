/* eslint-disable @typescript-eslint/require-await -- stubs of async methods */
import { JwtService } from '@nestjs/jwt';
import { AuthService } from './auth/auth.service';
import { GrnService } from './purchasing/grn/grn.service';
import { PurchaseReturnsService } from './purchasing/purchase-returns/purchase-returns.service';
import { OrdersService } from './sales/orders/orders.service';
import { QuotationsService } from './quotations/quotations.service';
import { AdjustmentsService } from './warehouse/adjustments/adjustments.service';
import { StockService } from './warehouse/stock/stock.service';
import { TransfersService } from './warehouse/transfers/transfers.service';

/**
 * Users who may not see prices send none, so every document they can create
 * has to come out with the right price anyway.
 */
jest.mock('@common/utils/sequence.util', () => ({
  getNextSequence: async () => 'N-1',
}));

const PRODUCT = { id: 'p1', costPrice: '40', sellingPrice: '100', taxRate: 0 };

/** One in-memory repository per entity name; `rows` seeds what they return. */
function database(rows: Record<string, any> = {}) {
  const saved: Record<string, any[]> = {};
  const repo = (entity: any) => ({
    create: (o: any) => o,
    save: async (o: any) => {
      (saved[entity.name] ??= []).push(...[o].flat());
      return o;
    },
    find: async () => [rows[entity.name] ?? []].flat(),
    findOne: async () => [rows[entity.name] ?? null].flat()[0],
    delete: async () => undefined,
    update: async () => undefined,
    createQueryBuilder: () => {
      const qb: any = {
        getRawOne: async () => ({ total: 0 }),
        getMany: async () => [],
      };
      ['innerJoin', 'where', 'andWhere', 'select'].forEach(
        (m) => (qb[m] = () => qb),
      );
      return qb;
    },
  });
  const dataSource = { getRepository: repo, query: jest.fn() };
  const manager: any = {
    getTenantId: () => 't1',
    getDataSource: async () => dataSource,
    getRepository: async (e: any) => repo(e),
  };
  return { saved, manager, dataSource };
}

describe('quotations', () => {
  const line = { productId: 'p1', quantity: 2 };

  it('prices a new line from the selling price', async () => {
    const { saved, manager } = database({ Product: PRODUCT });
    const service = new QuotationsService(manager);
    await service.create({ items: [line] } as any, 'u1');
    expect(saved.Quotation[0]).toMatchObject({
      subtotal: 200,
      totalAmount: 200,
    });
    expect(saved.Quotation[0].items[0].unitPrice).toBe(100);
  });

  it.each([
    [false, 100],
    [true, 55],
  ])('import with prices allowed=%s uses %s', async (allowed, price) => {
    const { saved, manager } = database({
      Product: { ...PRODUCT, sku: 'A' },
      Quotation: { id: 'q1', status: 'DRAFT', items: [] },
    });
    const file: any = {
      mimetype: 'text/csv',
      originalname: 'items.csv',
      buffer: Buffer.from('sku,quantity,unit_price\nA,2,55\n'),
    };
    const service = new QuotationsService(manager);
    expect(await service.importItems('q1', file, 'u1', allowed)).toMatchObject({
      added: 1,
      failed: 0,
    });
    expect(saved.QuotationItem[0].unitPrice).toBe(price);
  });

  it('keeps the saved price of each line on update', async () => {
    const quotation = {
      id: 'q1',
      status: 'DRAFT',
      shippingAmount: 0,
      items: [
        { productId: 'p1', variantId: null, unitPrice: '80' },
        { productId: 'p1', variantId: null, unitPrice: '70' },
      ],
    };
    const { saved, manager } = database({
      Product: PRODUCT,
      Quotation: quotation,
    });
    await new QuotationsService(manager).update('q1', {
      items: [line, line, line],
    } as any);
    // two saved lines in order, then the selling price for the added one
    expect(saved.QuotationItem.map((i) => i.unitPrice)).toEqual([80, 70, 100]);
  });

  it('still uses a price that was sent', async () => {
    const { saved, manager } = database({ Product: PRODUCT });
    await new QuotationsService(manager).create(
      { items: [{ ...line, unitPrice: 0 }] } as any,
      'u1',
    );
    expect(saved.Quotation[0].items[0].unitPrice).toBe(0);
  });
});

describe('sales orders', () => {
  const create = async (item: Record<string, unknown>) => {
    const { saved, manager } = database({
      Product: PRODUCT,
      Customer: { id: 'c1', priceListId: 'pl', addresses: [] },
    });
    const priceLists: any = { getProductPrice: async () => 60 };
    const service = new OrdersService(
      manager,
      {} as any,
      priceLists,
      {} as any,
      {} as any,
    );
    jest.spyOn(service, 'findById').mockResolvedValue({} as any);
    await service.create({ customerId: 'c1', items: [item] } as any, 'u1');
    return {
      total: saved.SalesOrder[0].totalAmount,
      line: saved.SalesOrderItem[0].lineTotal,
    };
  };

  it('prices line and total alike when no price is sent', async () => {
    expect(await create({ productId: 'p1', quantityOrdered: 2 })).toEqual({
      total: 200,
      line: 200,
    });
  });

  it('still uses a price that was sent', async () => {
    const item = { productId: 'p1', quantityOrdered: 2, unitPrice: 75 };
    expect(await create(item)).toEqual({ total: 150, line: 150 });
  });

  it('prices an added line from the selling price', async () => {
    const { saved, manager } = database({ Product: PRODUCT });
    const service: any = Object.create(OrdersService.prototype);
    service.tenantConnectionManager = manager;
    service.getOrderRepository = async () => ({ save: async (o: any) => o });
    service.findById = async () => ({ status: 'PENDING', items: [] });
    await service.addItem('o1', { productId: 'p1', quantity: 3 });
    expect(saved.SalesOrderItem[0]).toMatchObject({
      unitPrice: 100,
      lineTotal: 300,
    });
  });
});

describe('purchasing', () => {
  const source = {
    id: 's1',
    status: 'SENT',
    items: [
      {
        id: 'l1',
        productId: 'p1',
        unitPrice: '40',
        quantityOrdered: 5,
        quantityAccepted: 5,
        quantityReceived: 0,
      },
    ],
  };

  it('prices a return from its GRN, in the lines and the totals', async () => {
    const { saved, manager } = database({ GoodsReceivedNote: source });
    const service = new PurchaseReturnsService(manager, {} as any);
    jest.spyOn(service, 'findById').mockResolvedValue({} as any);
    await service.create(
      { grnId: 's1', items: [{ productId: 'p1', quantity: 3 }] } as any,
      'u1',
    );
    expect(saved.PurchaseReturn[0]).toMatchObject({
      subtotal: 120,
      totalAmount: 120,
    });
    expect(saved.PurchaseReturnItem[0]).toMatchObject({
      unitPrice: 40,
      lineTotal: 120,
    });
  });

  it('prices a GRN from its order, in the lines and the totals', async () => {
    const { saved, manager } = database();
    const service: any = Object.create(GrnService.prototype);
    service.tenantConnectionManager = manager;
    service.purchaseOrdersService = { findById: async () => source };
    service.findById = async () => ({});
    await service.create(
      {
        purchaseOrderId: 's1',
        items: [{ productId: 'p1', receivedQuantity: 3 }],
      },
      'u1',
    );
    expect(saved.GoodsReceivedNote[0]).toMatchObject({
      subtotal: 120,
      totalValue: 120,
    });
    expect(saved.GrnItem[0]).toMatchObject({ unitPrice: 40, lineValue: 120 });
  });
});

describe('stock documents', () => {
  it('costs an adjustment line from the product', async () => {
    const { saved, manager } = database({
      Product: PRODUCT,
      InventoryStock: { quantityOnHand: 10 },
    });
    const service = new AdjustmentsService(manager, {} as any);
    jest
      .spyOn(service, 'findById')
      .mockResolvedValue({ status: 'DRAFT', warehouseId: 'w' } as any);
    await service.addItem('a1', { productId: 'p1', physicalQuantity: 7 });
    expect(saved.StockAdjustmentItem[0]).toMatchObject({
      unitCost: 40,
      valueImpact: -120,
    });
  });

  it('costs a transfer line from the product', async () => {
    const { saved, manager } = database({ Product: PRODUCT });
    const service = new TransfersService(manager);
    jest
      .spyOn(service, 'findById')
      .mockResolvedValue({ status: 'DRAFT' } as any);
    await service.addItem('t1', { productId: 'p1', quantityRequested: 1 });
    await service.create(
      {
        fromWarehouseId: 'a',
        toWarehouseId: 'b',
        items: [{ productId: 'p1' }],
      } as any,
      'u1',
    );
    expect(saved.WarehouseTransferItem.map((i) => i.unitCost)).toEqual([
      40, 40,
    ]);
  });

  it('leaves price columns out of the exports unless asked for', async () => {
    const { manager, dataSource } = database();
    const service: any = Object.create(StockService.prototype);
    service.tenantConnectionManager = manager;
    dataSource.query.mockResolvedValue([
      { SKU: 'A', 'Unit Cost': 4, 'Unit Sell Price': 9, 'Total Value': 8 },
    ]);
    expect(await service.exportStockData({})).toEqual([{ SKU: 'A' }]);
    expect(
      Object.keys((await service.exportStockData({}, true))[0]),
    ).toHaveLength(4);

    dataSource.query.mockResolvedValue([
      { SKU: 'A', 'Unit Cost': 4, 'Total Cost': 8 },
    ]);
    expect(await service.exportMovementsData({})).toEqual([{ SKU: 'A' }]);
    expect(await service.exportMovementsData({}, true)).toHaveLength(1);
  });
});

describe('/auth/login tokens', () => {
  const tokenFor = (isAdmin: boolean) => {
    const jwt = new JwtService({ secret: 'test' });
    const service: any = Object.create(AuthService.prototype);
    Object.assign(service, {
      jwtService: jwt,
      configService: { get: (_k: string, d = '1d') => d },
      tenantConnectionManager: { getTenantId: () => 't1' },
    });
    const user = { id: 'u', email: 'u@example.com', isAdmin };
    return jwt.decode(service.generateTokens(user, [], []).accessToken);
  };

  it('marks an admin for prices without the wider isAdmin bypass', () => {
    expect(tokenFor(true)).toMatchObject({ viewPrices: true });
    expect(tokenFor(true)).not.toHaveProperty('isAdmin');
    expect(tokenFor(false)).not.toHaveProperty('viewPrices');
  });
});
