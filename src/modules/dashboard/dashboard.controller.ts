import { Controller, Get, Query } from '@nestjs/common';
import {
  ApiTags,
  ApiOperation,
  ApiResponse,
  ApiBearerAuth,
  ApiQuery,
} from '@nestjs/swagger';
import { DashboardService, DashboardViewer } from './dashboard.service';
import { Permissions } from '@common/decorators/permissions.decorator';
import { PriceVisibility } from '@common/decorators/price-visibility.decorator';
import { CurrentUser } from '@common/decorators/current-user.decorator';
import { JwtPayload } from '@common/interfaces';

/**
 * Dashboard endpoints, each gated on the data it exposes.
 *
 * `dashboard.view` alone is not enough. It says "this user has a dashboard",
 * not "this user may read revenue, receivables and stock valuation" — and
 * every role that reaches the dashboard at all holds it, so gating on it
 * alone showed a warehouse clerk the month's turnover.
 *
 * So every endpoint requires `dashboard.view` AND the permission governing
 * the screens its figures come from: the same code that gates the Sales menu
 * gates the sales numbers. PermissionsGuard requires all the codes listed, so
 * the pair reads as an AND. The tenant admin bypasses both and sees
 * everything, which is the intended behaviour for the account that owns the
 * tenant.
 *
 * The overview is the exception: it is one response composed of several
 * subjects, so it stays on `dashboard.view` and the service drops the
 * sections the caller may not see. See DashboardService.getOverviewStats.
 */
@ApiTags('Dashboard')
@ApiBearerAuth()
@Permissions('dashboard.view')
@Controller('dashboard')
export class DashboardController {
  constructor(private readonly dashboardService: DashboardService) {}

  /**
   * What this caller may see.
   *
   * Permissions are read from the tenant database rather than the token:
   * admin/auth/login issues tokens with no permissions array, so a token-only
   * check would make every tenant user look unpermissioned.
   */
  private async viewerFor(user: JwtPayload): Promise<DashboardViewer> {
    const isAdmin = user.isAdmin === true;
    if (isAdmin) {
      return { isAdmin, permissions: new Set<string>() };
    }
    const permissions = await this.dashboardService.getEffectivePermissions(
      user.sub,
    );
    return { isAdmin, permissions: new Set(permissions) };
  }

  @Get('overview')
  @ApiOperation({
    summary: 'Get dashboard overview statistics',
    description:
      'Carries only the sections the caller is permitted to see; the ' +
      '`visibleSections` field lists them.',
  })
  @ApiResponse({ status: 200, description: 'Overview statistics retrieved' })
  async getOverviewStats(@CurrentUser() user: JwtPayload) {
    return this.dashboardService.getOverviewStats(await this.viewerFor(user));
  }

  @Get('sales-trend')
  @Permissions('dashboard.view', 'orders.read')
  @ApiOperation({ summary: 'Get sales trend data' })
  @ApiQuery({
    name: 'period',
    enum: ['daily', 'weekly', 'monthly'],
    required: false,
  })
  @ApiQuery({ name: 'days', type: 'number', required: false })
  async getSalesTrend(
    @Query('period') period: 'daily' | 'weekly' | 'monthly' = 'daily',
    @Query('days') days: number = 30,
  ) {
    return this.dashboardService.getSalesTrend(period, days);
  }

  // Revenue is a sales figure, hence orders.read. Divided by the quantity sold
  // next to it, it gives the selling price, so only an admin gets it.
  @Get('top-products')
  @PriceVisibility({ extraFields: ['revenue'] })
  @Permissions('dashboard.view', 'orders.read')
  @ApiOperation({ summary: 'Get top selling products' })
  @ApiQuery({ name: 'limit', type: 'number', required: false })
  async getTopSellingProducts(@Query('limit') limit: number = 10) {
    return this.dashboardService.getTopSellingProducts(limit);
  }

  @Get('top-customers')
  @Permissions('dashboard.view', 'customers.read')
  @ApiOperation({ summary: 'Get top customers' })
  @ApiQuery({ name: 'limit', type: 'number', required: false })
  async getTopCustomers(@Query('limit') limit: number = 10) {
    return this.dashboardService.getTopCustomers(limit);
  }

  @Get('low-stock')
  @Permissions('dashboard.view', 'stock.read')
  @ApiOperation({ summary: 'Get low stock products' })
  @ApiQuery({ name: 'limit', type: 'number', required: false })
  async getLowStockProducts(@Query('limit') limit: number = 20) {
    return this.dashboardService.getLowStockProducts(limit);
  }

  @Get('recent-orders')
  @Permissions('dashboard.view', 'orders.read')
  @ApiOperation({ summary: 'Get recent orders' })
  @ApiQuery({ name: 'limit', type: 'number', required: false })
  async getRecentOrders(@Query('limit') limit: number = 10) {
    return this.dashboardService.getRecentOrders(limit);
  }

  @Get('pending-purchase-orders')
  @Permissions('dashboard.view', 'purchase-orders.read')
  @ApiOperation({ summary: 'Get pending purchase orders' })
  @ApiQuery({ name: 'limit', type: 'number', required: false })
  async getPendingPurchaseOrders(@Query('limit') limit: number = 10) {
    return this.dashboardService.getPendingPurchaseOrders(limit);
  }

  @Get('stock-valuation')
  @Permissions('dashboard.view', 'stock.read')
  @ApiOperation({ summary: 'Get stock valuation by warehouse' })
  async getStockValuationByWarehouse() {
    return this.dashboardService.getStockValuationByWarehouse();
  }

  @Get('receivables')
  @Permissions('dashboard.view', 'customer_dues.read')
  @ApiOperation({ summary: 'Get receivables aging summary' })
  async getReceivablesSummary() {
    return this.dashboardService.getReceivablesSummary();
  }

  @Get('payables')
  @Permissions('dashboard.view', 'supplier_dues.read')
  @ApiOperation({ summary: 'Get payables aging summary' })
  async getPayablesSummary() {
    return this.dashboardService.getPayablesSummary();
  }
}
