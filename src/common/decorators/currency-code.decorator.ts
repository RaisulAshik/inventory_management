import { Transform } from 'class-transformer';

/**
 * Stores a currency code the one way documents print it: trimmed and in
 * upper case.
 *
 * Codes reach the API from forms, imports and direct calls. Without this, an
 * `inr` sent from anywhere was saved exactly as sent, and printed in lower
 * case on every document raised from that record.
 */
export const CurrencyCode = () =>
  Transform(({ value }) =>
    typeof value === 'string' ? value.trim().toUpperCase() : value,
  );
