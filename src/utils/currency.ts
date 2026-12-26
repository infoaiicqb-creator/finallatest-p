export const DEFAULT_USD_TO_INR_RATE = 85;

/**
 * Resolves the official USD display price for any certification or exam level.
 * Uses explicit `examFeeUSD` / `feeUSD` when configured; otherwise converts INR fee using the exchange rate.
 */
export function getUsdPrice(
  item?: {
    examFeeUSD?: number;
    feeUSD?: number;
    amountUSD?: number;
    priceUSD?: number;
    price?: number;
    currency?: string;
    examFee?: number;
    examFeeINR?: number;
    feeINR?: number;
    exchangeRate?: number;
  } | null,
  fallbackUsd = 0
): number {
  if (!item) return fallbackUsd;
  const priceIfUsd = String(item.currency || '').toUpperCase() === 'USD' ? item.price : undefined;
  const directUsd = Number(item.priceUSD ?? item.examFeeUSD ?? item.feeUSD ?? item.amountUSD ?? priceIfUsd ?? 0);
  if (directUsd > 0) return Number(directUsd.toFixed(2));

  const inrVal = Number(item.examFeeINR ?? item.examFee ?? item.feeINR ?? 0);
  if (inrVal > 0) {
    const rate = Number(item.exchangeRate) || DEFAULT_USD_TO_INR_RATE;
    return Number((inrVal / rate).toFixed(2));
  }
  return fallbackUsd;
}

/**
 * Formats a USD amount cleanly (e.g., 59 -> "$59", 117.64 -> "$117.64").
 */
export function formatUsd(amountUsd: number): string {
  const num = Number(amountUsd) || 0;
  const isWhole = Math.abs(num - Math.round(num)) < 0.005;
  return `$${num.toLocaleString('en-US', {
    minimumFractionDigits: isWhole ? 0 : 2,
    maximumFractionDigits: 2,
  })}`;
}

/**
 * Converts a USD price to INR for Indian payment checkout.
 * Preserves exact configured INR only when it matches USD * rate within rounding tolerance (±2 INR);
 * otherwise computes the live conversion Math.round(usdAmount * rate).
 */
export function convertUsdToInr(
  usdAmount: number,
  explicitInr?: number,
  rate = DEFAULT_USD_TO_INR_RATE
): number {
  const effectiveRate = Number(rate) || DEFAULT_USD_TO_INR_RATE;
  const usd = Number(usdAmount) || 0;
  if (usd > 0) {
    const converted = usd * effectiveRate;
    if (explicitInr && Number(explicitInr) > 0 && Math.abs(converted - Number(explicitInr)) <= 2) {
      return Math.round(Number(explicitInr));
    }
    return Math.round(converted);
  }
  if (explicitInr && Number(explicitInr) > 0) {
    return Math.round(Number(explicitInr));
  }
  return 0;
}

/**
 * Resolves the INR display price for any certification or exam level.
 */
export function getInrPrice(
  item?: {
    examFee?: number;
    examFeeINR?: number;
    feeINR?: number;
    fee?: number;
    amount?: number;
    priceINR?: number;
    price?: number;
    examFeeUSD?: number;
    exchangeRate?: number;
  } | null,
  fallbackInr = 0
): number {
  if (!item) return fallbackInr;
  const directInr = Number(
    item.priceINR ?? item.examFeeINR ?? item.examFee ?? item.feeINR ?? item.fee ?? item.price ?? item.amount ?? 0
  );
  if (directInr > 0) return Math.round(directInr);
  const usdVal = Number(item.examFeeUSD ?? 0);
  if (usdVal > 0) {
    const rate = Number(item.exchangeRate) || DEFAULT_USD_TO_INR_RATE;
    return Math.max(1, Math.round(usdVal * rate));
  }
  return fallbackInr;
}

/**
 * Formats an INR amount cleanly (e.g., 1 -> "₹1", 9999 -> "₹9,999").
 */
export function formatInr(amountInr: number): string {
  const num = Math.round(Number(amountInr) || 0);
  return `₹${num.toLocaleString('en-IN')}`;
}
