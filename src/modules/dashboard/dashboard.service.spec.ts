import { DashboardService, DashboardViewer } from './dashboard.service';

/**
 * The overview is one response carrying revenue, purchasing, stock, customer
 * and receivables figures together, so it cannot be gated as a whole. Each
 * section is dropped for a viewer who may not read it — and, just as
 * important, its query never runs, so the figures are not fetched and then
 * discarded.
 */
describe('DashboardService.getOverviewStats', () => {
  let queries: string[];
  let service: DashboardService;

  /** Enough of a result for every query the method issues. */
  const rowFor = () => [
    {
      totalOrders: 3,
      totalRevenue: '1000.00',
      avgOrderValue: '333.33',
      orderCount: 1,
      totalAmount: '10.00',
      totalPOs: 2,
      totalPurchases: '500.00',
      count: 7,
      totalOverdue: '250.00',
    },
  ];

  beforeEach(() => {
    queries = [];
    const dataSource = {
      query: jest.fn((sql: string) => {
        queries.push(sql);
        return Promise.resolve(rowFor());
      }),
    };
    service = new DashboardService({
      getDataSource: jest.fn().mockResolvedValue(dataSource),
    } as any);
  });

  const viewer = (permissions: string[], isAdmin = false): DashboardViewer => ({
    isAdmin,
    permissions: new Set(permissions),
  });

  /** Whether any query issued touched the given table. */
  const queried = (table: string) => queries.some((q) => q.includes(table));

  it('gives the admin every section', async () => {
    const result = await service.getOverviewStats(viewer([], true));

    expect(result.sales).toBeDefined();
    expect(result.purchases).toBeDefined();
    expect(result.customers).toBeDefined();
    expect(result.inventory).toEqual({ totalProducts: 7, lowStockCount: 7 });
    expect(result.overduePayments).toBeDefined();
    expect(result.pendingOrders).toBe(7);
    expect(result.visibleSections).toHaveLength(6);
  });

  it('gives a sales role revenue and customers, and nothing else', async () => {
    const result = await service.getOverviewStats(
      viewer(['orders.read', 'customers.read']),
    );

    expect(result.sales).toEqual({
      todayOrders: 1,
      todayRevenue: 10,
      monthOrders: 3,
      monthRevenue: 1000,
      avgOrderValue: 333.33,
    });
    expect(result.customers).toEqual({ totalCustomers: 7 });

    expect(result.purchases).toBeUndefined();
    expect(result.overduePayments).toBeUndefined();
    expect(result.inventory).toBeUndefined();
    expect(result.visibleSections).toEqual(['sales', 'customers']);
  });

  it('does not even query the tables behind a hidden section', async () => {
    await service.getOverviewStats(viewer(['stock.read']));

    expect(queried('inventory_stock')).toBe(true);
    expect(queried('sales_orders')).toBe(false);
    expect(queried('purchase_orders')).toBe(false);
    expect(queried('customer_dues')).toBe(false);
    expect(queried('FROM customers')).toBe(false);
  });

  it('omits a section rather than reporting it as zero', async () => {
    const result = await service.getOverviewStats(viewer(['stock.read']));

    // A zero would read as "no sales this month", which is a different claim.
    expect('sales' in result).toBe(false);
    expect('pendingOrders' in result).toBe(false);
    expect(result.inventory).toEqual({ lowStockCount: 7 });
  });

  it('splits the inventory section by its two permissions', async () => {
    const products = await service.getOverviewStats(viewer(['products.read']));
    expect(products.inventory).toEqual({ totalProducts: 7 });

    const stock = await service.getOverviewStats(viewer(['stock.read']));
    expect(stock.inventory).toEqual({ lowStockCount: 7 });
  });

  it('returns nothing but the section list to a viewer with no permissions', async () => {
    const result = await service.getOverviewStats(viewer([]));

    expect(result).toEqual({ visibleSections: [] });
    expect(queries).toHaveLength(0);
  });

  it('ties pendingOrders to the sales permission, not the dashboard', async () => {
    const withSales = await service.getOverviewStats(viewer(['orders.read']));
    expect(withSales.pendingOrders).toBe(7);

    const withoutSales = await service.getOverviewStats(viewer(['products.read']));
    expect(withoutSales.pendingOrders).toBeUndefined();
  });
});
