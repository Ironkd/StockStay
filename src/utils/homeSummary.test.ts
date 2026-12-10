import { describe, expect, it } from "vitest";
import { buildRunningLow, groupWaitingByClient } from "./homeSummary";
import type { LocationLowStockRow, Sku, UnbilledLine } from "../types";

const lowRow = (over: Partial<LocationLowStockRow> = {}): LocationLowStockRow => ({
  id: "t1",
  stockLocationId: "loc-1",
  supplyItemId: "item-tp",
  reorderPoint: "60.000000",
  reorderQuantity: "48.000000",
  onHandBase: "48.000000",
  suggestedBuyBase: "48.000000",
  stockLocation: { id: "loc-1", name: "Central supply" },
  supplyItem: {
    id: "item-tp",
    name: "Toilet paper",
    category: "Bathroom",
    baseUnitId: "uom_ea",
    baseUnit: { id: "uom_ea", code: "ea", name: "Each" },
  },
  ...over,
});

const sku = (over: Partial<Sku> = {}): Sku =>
  ({
    id: "sku-1",
    teamId: "team-1",
    supplyItemId: "item-tp",
    name: "TP 24",
    supplier: null,
    brand: null,
    packSize: "24.000000",
    purchasePrice: "20",
    unitRate: "0.83",
    archivedAt: null,
    createdAt: "",
    updatedAt: "",
    stockOnHands: [
      { id: "s1", skuId: "sku-1", stockLocationId: "loc-1", quantity: "2.000000" },
    ],
    ...over,
  }) as Sku;

describe("buildRunningLow", () => {
  it("words a row in plain language and shows the packs behind the total (TP 24 x 2 = 48 items)", () => {
    const { rows, hiddenCount } = buildRunningLow([lowRow()], [sku()]);
    expect(hiddenCount).toBe(0);
    expect(rows[0]).toMatchObject({
      itemName: "Toilet paper",
      category: "Bathroom",
      locationId: "loc-1",
      locationName: "Central supply",
      inStock: "48 items",
      packs: "2 × pack of 24",
      alertAt: "60 items",
      buy: "48 items",
      isOut: false,
    });
  });

  it("flags an item that has run out and has no pack line", () => {
    const { rows } = buildRunningLow([lowRow({ onHandBase: "0.000000" })], [sku({ stockOnHands: [] })]);
    expect(rows[0].isOut).toBe(true);
    expect(rows[0].inStock).toBe("0 items");
    expect(rows[0].packs).toBeNull();
  });

  it("skips the pack line when several kinds of pack are in stock", () => {
    const skus = [
      sku(),
      sku({
        id: "sku-2",
        packSize: "12.000000",
        stockOnHands: [{ id: "s2", skuId: "sku-2", stockLocationId: "loc-1", quantity: "1.000000" }],
      } as Partial<Sku>),
    ];
    expect(buildRunningLow([lowRow()], skus).rows[0].packs).toBeNull();
  });

  it("only counts packs held at that row's location", () => {
    const elsewhere = sku({
      stockOnHands: [{ id: "s3", skuId: "sku-1", stockLocationId: "loc-2", quantity: "9.000000" }],
    } as Partial<Sku>);
    expect(buildRunningLow([lowRow()], [elsewhere]).rows[0].packs).toBeNull();
  });

  it("uses the item's own unit for measured items", () => {
    const row = lowRow({
      reorderPoint: "5000.000000",
      onHandBase: "2250.000000",
      suggestedBuyBase: "4500.000000",
      supplyItem: {
        id: "item-tp",
        name: "Bleach",
        category: "",
        baseUnitId: "uom_ml",
        baseUnit: { id: "uom_ml", code: "ml", name: "Millilitre" },
      },
    });
    const { rows } = buildRunningLow([row], []);
    expect(rows[0].inStock).toBe("2,250 ml");
    expect(rows[0].alertAt).toBe("5,000 ml");
    expect(rows[0].category).toBe("");
  });

  it("omits the buy suggestion when there is nothing to buy and caps the list", () => {
    const many = Array.from({ length: 9 }, (_, i) =>
      lowRow({ id: `t${i}`, suggestedBuyBase: i === 0 ? "0" : "5" })
    );
    const { rows, hiddenCount } = buildRunningLow(many, [], 6);
    expect(rows).toHaveLength(6);
    expect(hiddenCount).toBe(3);
    expect(rows[0].buy).toBeNull();
    expect(rows[1].buy).toBe("5 items");
  });
});

const line = (clientId: string | null, name: string | null, amount: string): UnbilledLine =>
  ({
    id: `${clientId}-${amount}`,
    billBackAmount: amount,
    property: clientId
      ? { id: "p", name: "Maple St", client: { id: clientId, name: name ?? "" } }
      : { id: "p2", name: "Loose", client: null },
  }) as unknown as UnbilledLine;

describe("groupWaitingByClient", () => {
  it("adds up each client's charges (credits take away), biggest first, no-client last", () => {
    const groups = groupWaitingByClient([
      line("a", "Alder Co", "10.10"),
      line("b", "Birch Ltd", "50"),
      line(null, null, "999"),
      line("a", "Alder Co", "-2.05"),
      line("a", "Alder Co", "10"),
    ]);
    expect(groups.map((g) => [g.name, g.count, g.net])).toEqual([
      ["Birch Ltd", 1, 50],
      ["Alder Co", 3, 18.05],
      ["No client set", 1, 999],
    ]);
  });

  it("returns nothing when nothing is waiting", () => {
    expect(groupWaitingByClient([])).toEqual([]);
  });
});
