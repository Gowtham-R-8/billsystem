import type { SplitMethod } from "@/types/database";

export function roundMoney(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export function formatCurrency(amount: number, currency = "INR"): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency,
    minimumFractionDigits: safe % 1 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(safe);
}

export interface SplitParticipantInput {
  userId: string;
  customAmount?: number;
  percentage?: number;
}

export interface ComputedSplit {
  user_id: string;
  share_amount: number;
  share_percentage: number;
}

/**
 * Computes exact 2-decimal split amounts so the total always equals `totalAmount`.
 */
export function calculateExpenseSplits(
  totalAmount: number,
  method: SplitMethod,
  participants: SplitParticipantInput[]
): ComputedSplit[] {
  if (totalAmount <= 0) {
    throw new Error("Expense amount must be greater than zero.");
  }
  if (participants.length === 0) {
    throw new Error("At least one room member must be included in the split.");
  }

  const totalPaise = Math.round(totalAmount * 100);

  if (method === "equal") {
    const count = participants.length;
    const basePaise = Math.floor(totalPaise / count);
    let remainder = totalPaise - basePaise * count;
    const basePct = roundMoney(100 / count);

    return participants.map((p, idx) => {
      const extra = remainder > 0 ? 1 : 0;
      if (remainder > 0) remainder -= 1;
      const pct =
        idx === count - 1
          ? roundMoney(100 - basePct * (count - 1))
          : basePct;
      return {
        user_id: p.userId,
        share_amount: (basePaise + extra) / 100,
        share_percentage: pct,
      };
    });
  }

  if (method === "custom") {
    const sum = roundMoney(
      participants.reduce((acc, p) => acc + Number(p.customAmount ?? 0), 0)
    );
    const expected = roundMoney(totalAmount);
    if (Math.abs(sum - expected) > 0.05) {
      throw new Error(
        `Custom split total (${sum.toFixed(2)}) must equal expense amount (${expected.toFixed(2)}).`
      );
    }

    return participants.map((p) => {
      const amt = roundMoney(Number(p.customAmount ?? 0));
      if (amt < 0) throw new Error("Split amount cannot be negative.");
      return {
        user_id: p.userId,
        share_amount: amt,
        share_percentage: roundMoney((amt / totalAmount) * 100),
      };
    });
  }

  // Percentage split
  const pctSum = roundMoney(
    participants.reduce((acc, p) => acc + Number(p.percentage ?? 0), 0)
  );
  if (Math.abs(pctSum - 100) > 0.1) {
    throw new Error(`Percentages must add up to 100% (currently ${pctSum.toFixed(2)}%).`);
  }

  const rawPaise = participants.map((p) => {
    const pct = Number(p.percentage ?? 0);
    if (pct < 0) throw new Error("Percentage cannot be negative.");
    return Math.floor((totalPaise * pct) / 100);
  });

  const allocated = rawPaise.reduce((a, b) => a + b, 0);
  const diff = totalPaise - allocated;
  if (diff !== 0 && rawPaise.length > 0) {
    rawPaise[rawPaise.length - 1] += diff;
  }

  return participants.map((p, idx) => ({
    user_id: p.userId,
    share_amount: rawPaise[idx] / 100,
    share_percentage: roundMoney(Number(p.percentage ?? 0)),
  }));
}

export interface MaintenanceMathInput {
  memberCount: number;
  amountPerPerson: number;
  confirmedPaymentsTotal: number;
  pendingPaymentsTotal: number;
  maintenanceFundedExpensesTotal: number;
  maintenanceFundedPurchasesTotal: number;
}

export interface MaintenanceMathSummary {
  individualContribution: number;
  expectedCollection: number;
  amountPaid: number;
  amountPending: number;
  pendingVerificationAmount: number;
  totalExpenditure: number;
  remainingBalance: number;
}

export function calculateMaintenanceSummary(
  input: MaintenanceMathInput
): MaintenanceMathSummary {
  const individualContribution = roundMoney(Math.max(0, input.amountPerPerson));
  const expectedCollection = roundMoney(
    Math.max(0, input.memberCount) * individualContribution
  );
  const amountPaid = roundMoney(Math.max(0, input.confirmedPaymentsTotal));
  const amountPending = roundMoney(Math.max(0, expectedCollection - amountPaid));
  const pendingVerificationAmount = roundMoney(Math.max(0, input.pendingPaymentsTotal));
  const totalExpenditure = roundMoney(
    Math.max(0, input.maintenanceFundedExpensesTotal) +
      Math.max(0, input.maintenanceFundedPurchasesTotal)
  );
  const remainingBalance = roundMoney(amountPaid - totalExpenditure);

  return {
    individualContribution,
    expectedCollection,
    amountPaid,
    amountPending,
    pendingVerificationAmount,
    totalExpenditure,
    remainingBalance,
  };
}

/**
 * Checks if a shopping item name matches or strongly overlaps an existing pending item.
 */
export function findDuplicateShoppingItems<T extends { id: string; item_name: string; status: string }>(
  candidateName: string,
  items: T[]
): T[] {
  const normalize = (s: string) =>
    s
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, " ")
      .replace(/\s+/g, " ")
      .trim();

  const target = normalize(candidateName);
  if (!target) return [];

  const targetTokens = new Set(target.split(" ").filter((w) => w.length >= 2));

  return items.filter((item) => {
    if (item.status !== "Pending") return false;
    const existing = normalize(item.item_name);
    if (!existing) return false;
    if (existing === target) return true;
    if (existing.includes(target) || target.includes(existing)) return true;

    const existingTokens = existing.split(" ").filter((w) => w.length >= 2);
    const overlap = existingTokens.filter((t) => targetTokens.has(t));
    return overlap.length > 0 && overlap.length >= Math.min(targetTokens.size, existingTokens.length);
  });
}

export function generateUserIdCode(role: "admin" | "user", sequenceNumber: number): string {
  const prefix = role === "admin" ? "BM-ADM" : "BM-USR";
  return `${prefix}-${String(sequenceNumber).padStart(3, "0")}`;
}

export interface MemberSettlementInput {
  userId: string;
  name: string;
  paid: number;
  share: number;
}

export interface SettlementTransfer {
  fromUserId: string;
  fromName: string;
  toUserId: string;
  toName: string;
  amount: number;
}

/**
 * Computes minimal person-to-person transfers so members who underpaid
 * pay the exact split difference to the members who paid for the products/bills.
 */
export function calculateWhoPaysWhom(
  members: MemberSettlementInput[]
): SettlementTransfer[] {
  const debtors: { userId: string; name: string; paise: number }[] = [];
  const creditors: { userId: string; name: string; paise: number }[] = [];

  for (const m of members) {
    const diffPaise = Math.round((m.paid - m.share) * 100);
    if (diffPaise < -1) {
      debtors.push({ userId: m.userId, name: m.name, paise: -diffPaise });
    } else if (diffPaise > 1) {
      creditors.push({ userId: m.userId, name: m.name, paise: diffPaise });
    }
  }

  debtors.sort((a, b) => b.paise - a.paise);
  creditors.sort((a, b) => b.paise - a.paise);

  const transfers: SettlementTransfer[] = [];
  let i = 0;
  let j = 0;

  while (i < debtors.length && j < creditors.length) {
    const payPaise = Math.min(debtors[i].paise, creditors[j].paise);
    if (payPaise > 0) {
      transfers.push({
        fromUserId: debtors[i].userId,
        fromName: debtors[i].name,
        toUserId: creditors[j].userId,
        toName: creditors[j].name,
        amount: roundMoney(payPaise / 100),
      });
    }
    debtors[i].paise -= payPaise;
    creditors[j].paise -= payPaise;
    if (debtors[i].paise <= 1) i++;
    if (creditors[j].paise <= 1) j++;
  }

  return transfers;
}
