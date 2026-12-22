import test from "node:test";
import assert from "node:assert/strict";
import {
  calculateExpenseSplits,
  calculateMaintenanceSummary,
  calculateWhoPaysWhom,
  findDuplicateShoppingItems,
  generateUserIdCode,
} from "../src/lib/calculations.ts";

test("calculateExpenseSplits handles equal split with exact paisa remainder", () => {
  const splits = calculateExpenseSplits(100, "equal", [
    { userId: "u1" },
    { userId: "u2" },
    { userId: "u3" },
  ]);
  assert.equal(splits.length, 3);
  assert.equal(splits[0].share_amount, 33.34);
  assert.equal(splits[1].share_amount, 33.33);
  assert.equal(splits[2].share_amount, 33.33);
  const sum = splits.reduce((acc, s) => acc + s.share_amount, 0);
  assert.equal(Math.round(sum * 100), 10000);
});

test("calculateExpenseSplits validates custom and percentage splits", () => {
  const custom = calculateExpenseSplits(500, "custom", [
    { userId: "u1", customAmount: 300 },
    { userId: "u2", customAmount: 200 },
  ]);
  assert.equal(custom[0].share_percentage, 60);
  assert.equal(custom[1].share_percentage, 40);

  const pct = calculateExpenseSplits(1000, "percentage", [
    { userId: "u1", percentage: 25 },
    { userId: "u2", percentage: 75 },
  ]);
  assert.equal(pct[0].share_amount, 250);
  assert.equal(pct[1].share_amount, 750);

  assert.throws(() =>
    calculateExpenseSplits(1000, "percentage", [
      { userId: "u1", percentage: 25 },
      { userId: "u2", percentage: 50 },
    ])
  );
});

test("calculateMaintenanceSummary computes expected, paid, pending, and remaining balance", () => {
  const summary = calculateMaintenanceSummary({
    memberCount: 5,
    amountPerPerson: 500,
    confirmedPaymentsTotal: 1500,
    pendingPaymentsTotal: 500,
    maintenanceFundedExpensesTotal: 360,
    maintenanceFundedPurchasesTotal: 0,
  });

  assert.equal(summary.individualContribution, 500);
  assert.equal(summary.expectedCollection, 2500);
  assert.equal(summary.amountPaid, 1500);
  assert.equal(summary.amountPending, 1000);
  assert.equal(summary.pendingVerificationAmount, 500);
  assert.equal(summary.totalExpenditure, 360);
  assert.equal(summary.remainingBalance, 1140);
});

test("findDuplicateShoppingItems detects overlapping pending items only", () => {
  const items = [
    { id: "1", item_name: "Sunflower Cooking Oil", status: "Pending" },
    { id: "2", item_name: "Sona Masoori Rice", status: "Purchased" },
  ];
  const dup = findDuplicateShoppingItems("Cooking Oil", items);
  assert.equal(dup.length, 1);
  assert.equal(dup[0].id, "1");

  const boughtDup = findDuplicateShoppingItems("Rice", items);
  assert.equal(boughtDup.length, 0);
});

test("generateUserIdCode formats role prefixes", () => {
  assert.equal(generateUserIdCode("admin", 1), "BM-ADM-001");
  assert.equal(generateUserIdCode("user", 12), "BM-USR-012");
});

test("calculateWhoPaysWhom computes transfers to product payers", () => {
  const transfers = calculateWhoPaysWhom([
    { userId: "u1", name: "Gowtham", paid: 300, share: 120 },
    { userId: "u2", name: "Jayaprakash", paid: 60, share: 120 },
    { userId: "u3", name: "Hariprathap", paid: 0, share: 120 },
  ]);

  assert.equal(transfers.length, 2);
  assert.deepEqual(transfers[0], {
    fromUserId: "u3",
    fromName: "Hariprathap",
    toUserId: "u1",
    toName: "Gowtham",
    amount: 120,
  });
  assert.deepEqual(transfers[1], {
    fromUserId: "u2",
    fromName: "Jayaprakash",
    toUserId: "u1",
    toName: "Gowtham",
    amount: 60,
  });
});
