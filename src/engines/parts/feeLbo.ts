// =============================================================================
// AN LBO OF THE FEE BUSINESS ALONE
// What a buyer of the fee business (its fee-related earnings, without the
// performance fees, the balance sheet or an owned insurer) could earn: bought
// at a multiple of fee-related earnings with debt at a multiple of them, the
// earnings grow, interest and tax are paid, and every dollar left repays debt
// (then builds cash); sold at an exit multiple after the hold. Gives the
// return, and the entry multiple a target return allows. Fee-related earnings
// are treated as cash: a manager's capital spending is small and its
// depreciation is inside them. Pure.
// =============================================================================

export interface FeeLboInput {
  /** Fee-related earnings over the latest twelve months, before tax. */
  feeEarnings: number;
  /** Their yearly growth through the hold. */
  growth: number;
  entryMultiple: number;
  exitMultiple: number;
  /** Debt at entry ÷ fee-related earnings. */
  leverage: number;
  interestRate: number;
  taxRate: number;
  years: number;
  /** The return the entry multiple that it allows is solved for. */
  targetIrr: number;
}

export interface FeeLboYear {
  year: number;
  feeEarnings: number;
  interest: number;
  tax: number;
  /** Fee-related earnings − interest − tax. */
  cashAfterDebtService: number;
  repayment: number;
  debtEnd: number;
  cashEnd: number;
  /** Debt at the year end ÷ the year's fee-related earnings. */
  leverage: number;
}

export interface FeeLboResult {
  ok: true;
  entry: { enterpriseValue: number; debt: number; equity: number };
  years: FeeLboYear[];
  exit: { feeEarnings: number; enterpriseValue: number; debt: number; cash: number; equity: number };
  /** Exit equity ÷ entry equity. */
  moic: number;
  irr: number;
  /** The entry multiple of fee-related earnings at which the return is the target, at the same leverage and exit. */
  affordableMultiple: number;
  affordableEnterpriseValue: number;
}

export type FeeLboOutput = FeeLboResult | { ok: false; reason: string };

const finite = (value: number): boolean => Number.isFinite(value);

export function feeBusinessLbo(input: FeeLboInput): FeeLboOutput {
  const { feeEarnings, growth, entryMultiple, exitMultiple, leverage, interestRate, taxRate, years, targetIrr } = input;
  if (![feeEarnings, growth, entryMultiple, exitMultiple, leverage, interestRate, taxRate, years, targetIrr].every(finite)) return { ok: false, reason: "An input is not a number." };
  if (feeEarnings <= 0) return { ok: false, reason: "Fee-related earnings are not positive: there is nothing to lend against." };
  if (!Number.isInteger(years) || years < 1 || years > 15) return { ok: false, reason: "The hold must be 1 to 15 whole years." };
  if (leverage < 0 || leverage >= entryMultiple) return { ok: false, reason: "Debt must be at least zero and less than the price." };
  if (growth <= -1 || targetIrr <= -1) return { ok: false, reason: "Growth and the target return must be above −100%." };

  const entryEv = feeEarnings * entryMultiple;
  const entryDebt = feeEarnings * leverage;
  const entryEquity = entryEv - entryDebt;
  let debt = entryDebt;
  let cash = 0;
  let earnings = feeEarnings;
  const rows: FeeLboYear[] = [];
  for (let year = 1; year <= years; year++) {
    earnings *= 1 + growth;
    const interest = debt * interestRate;
    const tax = Math.max(earnings - interest, 0) * taxRate;
    const free = earnings - interest - tax;
    const repayment = free > 0 ? Math.min(free, debt) : 0;
    debt -= repayment;
    cash += free - repayment;
    rows.push({ year, feeEarnings: earnings, interest, tax, cashAfterDebtService: free, repayment, debtEnd: debt, cashEnd: cash, leverage: debt / earnings });
  }
  const exitEv = earnings * exitMultiple;
  const exitEquity = exitEv - debt + cash;
  const moic = exitEquity / entryEquity;
  const irr = moic > 0 ? moic ** (1 / years) - 1 : -1;
  // The exit equity does not depend on the entry price (the debt is set on earnings), so the price the target allows is closed form.
  const affordableEv = entryDebt + exitEquity / (1 + targetIrr) ** years;
  return {
    ok: true,
    entry: { enterpriseValue: entryEv, debt: entryDebt, equity: entryEquity },
    years: rows,
    exit: { feeEarnings: earnings, enterpriseValue: exitEv, debt, cash, equity: exitEquity },
    moic,
    irr,
    affordableMultiple: affordableEv / feeEarnings,
    affordableEnterpriseValue: affordableEv,
  };
}
