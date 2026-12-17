const { computeStorePrice } = require("../dist/store-price");

const max = (1n << 63n) - 1n;

describe("computeStorePrice", () => {
  test.each([
    ["exact allowed point", 1000n, "0.04", "0.2", [1100n, 1200n, 1299n], 1200n],
    ["fraction of a minor unit above the boundary", 100n, "0", "0.000000001", [100n, 101n], 101n],
    ["larger web fee can reduce the minimum price", 100n, "0.5", "0", [49n, 50n, 100n], 50n],
    ["nine decimal places", 1n, "0.999999999", "0.999999999", [1n], 1n],
    ["one-billionth retained share", 1n, "0", "0.999999999", [999999999n, 1000000000n], 1000000000n],
    ["amount above Number.MAX_SAFE_INTEGER", 9007199254740993n, "0", "0", [9007199254740992n, 9007199254740993n], 9007199254740993n],
    ["maximum PostgreSQL bigint", max, "0.00", "0.000000000", [max - 1n, max], max],
  ])("%s", (_label, web, webFee, storeFee, points, expected) => {
    expect(computeStorePrice(web, webFee, storeFee, points)).toBe(expected);
  });

  test("selects the lowest eligible point from an immutable unsorted list with duplicates", () => {
    const points = Object.freeze([300n, 90n, 115n, 115n, 200n]);
    expect(computeStorePrice(100n, "0", "0.1", points)).toBe(115n);
  });

  test.each([
    { points: [] }, { points: [1n, 2n] }, { points: [max] },
  ])("rejects a ladder below the minimum $points", ({ points }) => {
    expect(() => computeStorePrice(max, "0", "0.999999999", points)).toThrow(RangeError);
  });

  test.each(["-0.01", "1", "1.000", "0.0000000001", "0.", ".2", "1e-9", "NaN", " 0", "0.5 ", null, 0.1])(
    "rejects invalid fee %p on either channel",
    (rate) => {
      expect(() => computeStorePrice(100n, rate, "0", [100n])).toThrow(RangeError);
      expect(() => computeStorePrice(100n, "0", rate, [100n])).toThrow(RangeError);
    },
  );

  test.each([0n, -1n, max + 1n, 10, "10", null])("rejects invalid amount %p even after a valid price point", (amount) => {
    expect(() => computeStorePrice(amount, "0", "0", [10n])).toThrow(RangeError);
    expect(() => computeStorePrice(10n, "0", "0", [10n, amount])).toThrow(RangeError);
  });

  test("rejects an absent price ladder", () => {
    expect(() => computeStorePrice(10n, "0", "0", null)).toThrow(RangeError);
  });
});
