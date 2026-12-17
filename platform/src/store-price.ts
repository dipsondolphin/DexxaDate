const RATE_SCALE = 1_000_000_000n;
const MAX_AMOUNT_MINOR = (1n << 63n) - 1n;

function requireAmount(amount: bigint): void {
  if (typeof amount !== "bigint" || amount <= 0n || amount > MAX_AMOUNT_MINOR) {
    throw new RangeError("A price must be a positive PostgreSQL bigint in minor units.");
  }
}

function retainedShare(rate: string): bigint {
  // Rates match the database's nine decimal places and must leave a positive net.
  if (typeof rate !== "string" || !/^0(?:\.[0-9]{1,9})?$/.test(rate)) {
    throw new RangeError("A fee rate must be a decimal from 0 up to 1, exclusive, with at most nine decimal places.");
  }
  const fraction = rate.slice(2).padEnd(9, "0");
  return RATE_SCALE - BigInt(fraction);
}

export function computeStorePrice(
  webPriceMinor: bigint,
  webFeeRate: string,
  storeFeeRate: string,
  allowedPricePoints: readonly bigint[],
): bigint {
  requireAmount(webPriceMinor);
  const webNet = webPriceMinor * retainedShare(webFeeRate);
  const storeShare = retainedShare(storeFeeRate);
  if (!Array.isArray(allowedPricePoints)) {
    throw new RangeError("An array of allowed store price points is required.");
  }
  let lowest: bigint | undefined;
  for (const point of allowedPricePoints) {
    requireAmount(point);
    // Cross multiplication preserves fractional minor units until point selection.
    if (point * storeShare >= webNet && (lowest === undefined || point < lowest)) {
      lowest = point;
    }
  }
  if (lowest === undefined) {
    throw new RangeError("No allowed store price point covers the web price after fees.");
  }
  return lowest;
}
