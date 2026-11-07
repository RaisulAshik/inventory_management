import { ValidationPipe } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { CreateQuotationDto } from '@modules/quotations/dto/create-quotation.dto';
import { UpdateQuotationDto } from '@modules/quotations/dto/update-quotation.dto';
import { UpdatePurchaseOrderDto } from '@modules/purchasing/purchase-orders/dto/update-purchase-order.dto';

/**
 * Documents print the stored currency code as-is, so it must be stored in
 * one spelling whichever way it arrives.
 */
describe('CurrencyCode', () => {
  it('stores a code trimmed and in upper case', () => {
    expect(plainToInstance(CreateQuotationDto, { currency: ' inr ' }).currency).toBe('INR');
  });

  it('carries through to update DTOs built with PartialType', () => {
    expect(plainToInstance(UpdateQuotationDto, { currency: 'usd' }).currency).toBe('USD');
    expect(plainToInstance(UpdatePurchaseOrderDto, { currency: 'bdt' }).currency).toBe('BDT');
  });

  it('leaves an absent code absent', () => {
    expect(plainToInstance(CreateQuotationDto, {}).currency).toBeUndefined();
  });

  // The quotation form now sends a currency. The global pipe rejects any
  // property a DTO does not declare, so this is what keeps that form saving.
  it('is accepted on a quotation under the production validation pipe', async () => {
    const pipe = new ValidationPipe({
      transform: true,
      whitelist: true,
      forbidNonWhitelisted: true,
      transformOptions: { enableImplicitConversion: true },
    });

    const body = await pipe.transform(
      { currency: 'bdt' },
      { type: 'body', metatype: UpdateQuotationDto },
    );

    expect(body.currency).toBe('BDT');
  });
});
