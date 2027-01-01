/**
 * Add stock quantities.
 *
 * MySQL hands decimal columns back as text, whatever the entity type says, so
 * `stock.quantityOnHand += 5` on "10.0000" joins the two into "10.00005"
 * instead of giving 15. Rounded to the 4 decimals the columns keep, so sums
 * can be compared as well as saved.
 */
export function sumQuantity(
  ...values: (number | string | null | undefined)[]
): number {
  const total = values.reduce<number>((sum, v) => sum + Number(v ?? 0), 0);
  return Math.round(total * 10000) / 10000;
}
