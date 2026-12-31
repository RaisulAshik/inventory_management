import {
  Body,
  Controller,
  Get,
  INestApplication,
  Post,
  Query,
  UseGuards,
  ValidationPipe,
} from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { PriceVisibility } from '@common/decorators/price-visibility.decorator';
import { PriceAdminGuard } from '@common/guards/price-admin.guard';
import { TransformInterceptor } from './transform.interceptor';
import { PriceVisibilityInterceptor } from './price-visibility.interceptor';
import { CreatePurchaseReturnDto } from '@modules/purchasing/purchase-returns/dto/create-purchase-return.dto';
import { CreatePriceListItemDto } from '@modules/inventory/price-lists/dto/create-price-list-item.dto';

const ID = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';

@Controller('returns')
class ReturnsController {
  @Get()
  list(@Query('sortBy') sortBy?: string) {
    return { data: [{ sortBy, unitPrice: 5, totalAmount: 10 }] };
  }
  @Post()
  create(@Body() dto: CreatePurchaseReturnDto) {
    return { priceReceived: dto.items[0].unitPrice ?? null };
  }
}

@PriceVisibility({ keepInput: true })
@Controller('credit-notes')
class CreditNotesController {
  @Post()
  create(@Body() body: any) {
    return { priceReceived: body.unitPrice ?? null, unitPrice: 5 };
  }
}

@PriceVisibility({ extraFields: ['price'] })
@Controller('price-lists')
class PriceListsController {
  @Get()
  list() {
    return [{ price: 5, name: 'Retail' }];
  }
  @Post('items')
  @UseGuards(PriceAdminGuard)
  add(@Body() dto: CreatePriceListItemDto) {
    return dto;
  }
}

@PriceVisibility({ ignore: true })
@Controller('subscriptions')
class SubscriptionsController {
  @Get()
  get() {
    return { unitPrice: 99 };
  }
}

describe('PriceVisibilityInterceptor over HTTP', () => {
  let app: INestApplication;
  let user: any;

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [
        ReturnsController,
        CreditNotesController,
        PriceListsController,
        SubscriptionsController,
      ],
      providers: [
        { provide: APP_INTERCEPTOR, useClass: TransformInterceptor },
        { provide: APP_INTERCEPTOR, useClass: PriceVisibilityInterceptor },
      ],
    }).compile();
    app = module.createNestApplication();
    app.use((req: any, _res: any, next: () => void) => {
      req.user = user;
      next();
    });
    // Same options as main.ts
    app.useGlobalPipes(
      new ValidationPipe({
        transform: true,
        whitelist: true,
        forbidNonWhitelisted: true,
        transformOptions: { enableImplicitConversion: true },
      }),
    );
    await app.init();
  });
  afterAll(() => app.close());

  const newReturn = {
    grnId: ID,
    returnType: 'DAMAGED',
    reason: 'x',
    items: [{ productId: ID, uomId: ID, quantity: 1, unitPrice: 7 }],
  };
  const http = () => request(app.getHttpServer());

  describe.each([
    ['a user', { isAdmin: false, type: 'admin' }],
    ['an anonymous caller', undefined],
  ])('for %s', (_name, value) => {
    beforeEach(() => (user = value));

    it('removes prices from the response', async () => {
      const { body } = await http().get('/returns').expect(200);
      expect(body.success).toBe(true);
      expect(body.data).toEqual({ data: [{ totalAmount: 10 }] });
    });

    it('drops a submitted price and still passes validation', async () => {
      const { body } = await http()
        .post('/returns')
        .send(newReturn)
        .expect(201);
      expect(body.data.priceReceived).toBeNull();
    });

    it('refuses to sort by price', async () => {
      await http().get('/returns?sortBy=items.unitPrice').expect(403);
      await http().get('/returns?sortBy=returnDate').expect(200);
    });

    it('refuses to filter by price', async () => {
      await http().get('/returns?minPrice=5').expect(403);
      await http().get('/returns?maxPrice=0').expect(403);
    });

    it('keeps submitted prices only where the route asks for them', async () => {
      const { body } = await http()
        .post('/credit-notes')
        .send({ unitPrice: 7 });
      expect(body.data).toEqual({ priceReceived: 7 });
    });

    it('hides price list prices and refuses new ones clearly', async () => {
      const { body } = await http().get('/price-lists').expect(200);
      expect(body.data).toEqual([{ name: 'Retail' }]);
      const refused = await http()
        .post('/price-lists/items')
        .send({ productId: ID, price: 5 })
        .expect(403);
      expect(refused.body.message).toBe('Only an admin can set prices');
    });

    it('leaves subscription billing alone', async () => {
      const { body } = await http().get('/subscriptions');
      expect(body.data).toEqual({ unitPrice: 99 });
    });
  });

  it('changes nothing for an admin', async () => {
    user = { isAdmin: true };
    const list = await http()
      .get('/returns?sortBy=unitPrice&minPrice=1')
      .expect(200);
    expect(list.body.data.data[0].unitPrice).toBe(5);
    const made = await http().post('/returns').send(newReturn).expect(201);
    expect(made.body.data.priceReceived).toBe(7);
    await http()
      .post('/price-lists/items')
      .send({ productId: ID, price: 5 })
      .expect(201);
  });
});
