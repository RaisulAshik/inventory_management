/* eslint-disable @typescript-eslint/require-await -- stubs of async methods */
import { sumQuantity } from '@common/utils/quantity.util';
import { OrdersService } from '@modules/sales/orders/orders.service';
import { ReturnsService } from '@modules/sales/returns/returns.service';
import { PurchaseReturnsService } from '@modules/purchasing/purchase-returns/purchase-returns.service';
import { AdjustmentsService } from './adjustments/adjustments.service';
import { TransfersService } from './transfers/transfers.service';

/**
 * MySQL returns decimal columns as text, so every quantity here is text too:
 * with plain numbers these tests would pass on the broken arithmetic.
 */
jest.mock('@common/utils/sequence.util', () => ({
  getNextSequence: async () => 'N-1',
}));

function setup(stock: any, storedStatus?: string) {
  const saved: Record<string, any[]> = {};
  const repo = (entity: any) => ({
    create: (o: any) => o,
    save: async (o: any) => {
      (saved[entity.name] ??= []).push({ ...o });
      return o;
    },
    findOne: async () =>
      entity.name === 'InventoryStock' ? stock : { status: storedStatus },
    find: async () => [],
  });
  const dataSource: any = { getRepository: repo };
  dataSource.transaction = async (f: any) => f(dataSource);
  const manager: any = {
    getDataSource: async () => dataSource,
    getRepository: async (e: any) => repo(e),
  };
  return { saved, manager };
}

describe('sumQuantity', () => {
  it('adds text as numbers and keeps 4 decimals', () => {
    expect(sumQuantity('10.0000', 5)).toBe(15);
    expect(sumQuantity('10.0000', '-3.0000')).toBe(7);
    expect(sumQuantity('0.1000', '0.2000')).toBe(0.3);
    expect(sumQuantity(null, undefined, 2)).toBe(2);
  });
});

describe('stock adjustments', () => {
  const approve = async (
    onHand: string | null,
    change: string,
    storedStatus = 'PENDING_APPROVAL',
  ) => {
    const { saved, manager } = setup(
      onHand === null ? null : { quantityOnHand: onHand },
      storedStatus,
    );
    const service = new AdjustmentsService(manager, {
      postInventoryAdjustment: jest.fn(),
    } as any);
    jest.spyOn(service, 'findById').mockResolvedValue({
      status: 'PENDING_APPROVAL',
      items: [{ productId: 'p1', adjustmentQuantity: change }],
    } as any);
    await service.approve('a1', 'u1');
    return saved;
  };

  it.each([
    ['10.0000', '5.0000', 15],
    ['10.0000', '-3.0000', 7],
    ['10.0000', '-10.0000', 0],
    [null, '5.0000', 5],
    ['-2.0000', '1.0000', -1], // already wrong: correcting upwards is allowed
  ])('%s changed by %s leaves %s', async (onHand, change, expected) => {
    const saved = await approve(onHand, change);
    expect(saved.InventoryStock[0].quantityOnHand).toBe(expected);
    expect(saved.StockMovement[0].quantity).toBe(Math.abs(Number(change)));
  });

  it('refuses to take off more than there is', async () => {
    await expect(approve('10.0000', '-11.0000')).rejects.toThrow(
      'only 10 in stock',
    );
  });

  it('is not applied again when someone else just approved it', async () => {
    await expect(approve('10.0000', '5.0000', 'APPROVED')).rejects.toThrow(
      'Only pending',
    );
  });

  it('works out the difference for lines sent when creating', async () => {
    const { saved, manager } = setup({ quantityOnHand: '10.0000' });
    const service = new AdjustmentsService(manager, {} as any);
    jest.spyOn(service, 'findById').mockResolvedValue({} as any);
    await service.create(
      {
        warehouseId: 'w1',
        items: [{ productId: 'p1', physicalQuantity: 7, unitCost: 2 }],
      } as any,
      'u1',
    );
    expect(saved.StockAdjustmentItem[0]).toMatchObject({
      systemQuantity: 10,
      adjustmentQuantity: -3,
      valueImpact: -6,
    });
  });
});

describe('warehouse transfers', () => {
  const item = (over: any = {}) => ({
    id: 'i1',
    productId: 'p1',
    quantityRequested: '5.0000',
    quantityShipped: '5.0000',
    quantityReceived: '0.0000',
    quantityDamaged: '0.0000',
    ...over,
  });
  const service = (
    stock: any,
    status: string,
    items: any[],
    storedStatus = status,
  ) => {
    const { saved, manager } = setup(stock, storedStatus);
    const transfers = new TransfersService(manager);
    jest
      .spyOn(transfers, 'findById')
      .mockResolvedValue({ status, items } as any);
    return { saved, transfers };
  };
  const destination = () => ({
    quantityOnHand: '10.0000',
    quantityIncoming: '0.0000',
  });

  it('takes shipped units off the source', async () => {
    const { saved, transfers } = service(
      {
        quantityOnHand: '10.0000',
        quantityReserved: '2.0000',
        quantityOutgoing: '0.0000',
      },
      'APPROVED',
      [item()],
    );
    await transfers.ship('t1', 'u1');
    expect(saved.InventoryStock[0]).toMatchObject({
      quantityOnHand: 5,
      quantityOutgoing: 0,
    });
  });

  it.each([
    [{ quantityOnHand: '10.0000', quantityReserved: '6.0000' }],
    [null],
  ])('does not ship what is not there: %j', async (stock) => {
    const { saved, transfers } = service(stock, 'APPROVED', [item()]);
    await expect(transfers.ship('t1', 'u1')).rejects.toThrow('Insufficient');
    expect(saved).toEqual({});
  });

  it('adds received units and completes the transfer', async () => {
    const { saved, transfers } = service(destination(), 'IN_TRANSIT', [item()]);
    await transfers.receive('t1', 'u1', [
      { itemId: 'i1', quantityReceived: 5 },
    ]);
    expect(saved.InventoryStock[0]).toMatchObject({
      quantityOnHand: 15,
      quantityIncoming: 0,
    });
    expect(saved.WarehouseTransferItem[0].quantityReceived).toBe(5);
    expect(saved.WarehouseTransfer[0].status).toBe('RECEIVED');
  });

  it('does not ship or receive twice', async () => {
    const shipping = service({}, 'APPROVED', [item()], 'IN_TRANSIT');
    await expect(shipping.transfers.ship('t1', 'u1')).rejects.toThrow(
      'Only approved',
    );
    const receiving = service({}, 'IN_TRANSIT', [item()], 'RECEIVED');
    await expect(
      receiving.transfers.receive('t1', 'u1', [
        { itemId: 'i1', quantityReceived: 5 },
      ]),
    ).rejects.toThrow('Only in-transit');
    expect([shipping.saved, receiving.saved]).toEqual([{}, {}]);
  });

  it('keeps damaged units out of stock', async () => {
    const { saved, transfers } = service(destination(), 'IN_TRANSIT', [item()]);
    await transfers.receive('t1', 'u1', [
      { itemId: 'i1', quantityReceived: 5, quantityDamaged: 1 },
    ]);
    expect(saved.InventoryStock[0].quantityOnHand).toBe(14);
    expect(saved.WarehouseTransferItem[0].quantityDamaged).toBe(1);
  });

  it.each([
    ['part of a line', [item()], 3],
    ['a line left out', [item(), item({ id: 'i2' })], 5],
  ])('stays partially received with %s', async (_n, items, received) => {
    const { saved, transfers } = service(destination(), 'IN_TRANSIT', items);
    await transfers.receive('t1', 'u1', [
      { itemId: 'i1', quantityReceived: received },
    ]);
    expect(saved.WarehouseTransfer[0].status).toBe('PARTIALLY_RECEIVED');
  });

  it.each([
    [6, 0, 'only 5 shipped'],
    [2, 3, 'Damaged quantity'],
  ])('refuses %s received, %s damaged', async (got, damaged, message) => {
    const { transfers } = service(destination(), 'IN_TRANSIT', [item()]);
    await expect(
      transfers.receive('t1', 'u1', [
        { itemId: 'i1', quantityReceived: got, quantityDamaged: damaged },
      ]),
    ).rejects.toThrow(message);
  });
});

describe('a second click on other stock steps', () => {
  it.each([
    [OrdersService, 'ship', 'PROCESSING', 'SHIPPED'],
    [ReturnsService, 'receive', 'APPROVED', 'RECEIVED'],
    [PurchaseReturnsService, 'ship', 'APPROVED', 'SHIPPED'],
  ])('%p.%s moves no stock', async (type: any, step, seen, stored) => {
    const { saved, manager } = setup({ quantityOnHand: '10.0000' }, stored);
    const service = Object.create(type.prototype);
    service.tenantConnectionManager = manager;
    service.findById = async () => ({
      status: seen,
      items: [{ productId: 'p1', product: { isStockable: true }, quantity: 1 }],
    });
    await expect(service[step]('x', 'u1', {})).rejects.toThrow(
      /Only|not ready/,
    );
    expect(saved).toEqual({});
  });
});
