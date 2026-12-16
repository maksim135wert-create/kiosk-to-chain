import type { GameState, Operation, OpType } from './types';

export interface OpFilter {
  storeId?: string | 'all';
  dayFrom?: number;
  dayTo?: number;
  types?: OpType[];
  source?: string | 'all';
  productId?: string | 'all';
  search?: string;
}

export function filterOps(ops: Operation[], f: OpFilter, productName: (id: string) => string): Operation[] {
  const q = f.search?.trim().toLowerCase();
  return ops.filter((o) => {
    if (f.storeId && f.storeId !== 'all' && o.storeId !== f.storeId) return false;
    if (f.dayFrom != null && o.day < f.dayFrom) return false;
    if (f.dayTo != null && o.day > f.dayTo) return false;
    if (f.types && f.types.length && !f.types.includes(o.type)) return false;
    if (f.source && f.source !== 'all') {
      if (f.source === 'sim' ? !o.sim : o.source !== f.source) return false;
    }
    if (f.productId && f.productId !== 'all' && !o.items.some((i) => i.productId === f.productId)) return false;
    if (q) {
      const hay = `#${o.id} ${o.note} ${o.ruleId ?? ''} ${o.items.map((i) => productName(i.productId)).join(' ')}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

/**
 * Итоги периода.
 *  Выручка — сумма продаж.
 *  Себестоимость продаж — сколько стоили проданные единицы (по средней цене закупки).
 *  Операционные расходы — аренда и зарплата.
 *  Результат периода = выручка − себестоимость − аренда − зарплата.
 *  Закупки, вложения в расширение и вывод денег владельцем меняют кассу, но не входят в результат:
 *  закупка превращает деньги в товар, вложение — в новую точку, вывод — это уже доход владельца.
 *  Движение кассы = Σ amount операций периода (сходится с кассой на начало/конец периода).
 */
export interface PeriodTotals {
  count: number;
  revenue: number;
  cogs: number;
  grossProfit: number;
  rent: number;
  salary: number;
  result: number;
  purchases: number;
  investment: number;
  withdrawals: number;
  capital: number;
  cashFlow: number;
  unitsSold: number;
  unitsBought: number;
}

export function periodTotals(ops: Operation[]): PeriodTotals {
  const t: PeriodTotals = {
    count: ops.length, revenue: 0, cogs: 0, grossProfit: 0, rent: 0, salary: 0, result: 0,
    purchases: 0, investment: 0, withdrawals: 0, capital: 0, cashFlow: 0, unitsSold: 0, unitsBought: 0,
  };
  for (const o of ops) {
    t.cashFlow += o.amount;
    switch (o.type) {
      case 'sale':
        t.revenue += o.amount;
        for (const i of o.items) {
          t.cogs += (i.unitCost ?? 0) * i.qty;
          t.unitsSold += i.qty;
        }
        break;
      case 'purchase':
        t.purchases += -o.amount;
        for (const i of o.items) t.unitsBought += i.qty;
        break;
      case 'expense':
        if (o.expenseKind === 'salary') t.salary += -o.amount;
        else t.rent += -o.amount;
        break;
      case 'investment':
        t.investment += -o.amount;
        break;
      case 'withdrawal':
        t.withdrawals += -o.amount;
        break;
      case 'capital':
        t.capital += o.amount;
        break;
    }
  }
  t.cogs = Math.round(t.cogs);
  t.grossProfit = t.revenue - t.cogs;
  t.result = t.grossProfit - t.rent - t.salary;
  t.cashFlow = Math.round(t.cashFlow * 100) / 100;
  return t;
}

export interface Check {
  label: string;
  expected: string;
  actual: string;
  ok: boolean;
}

/** Пересчитывает всё состояние заново из журнала и сравнивает с текущими значениями. */
export function reconcile(s: GameState): Check[] {
  const checks: Check[] = [];
  const cashFromLedger = Math.round(s.ops.reduce((a, o) => a + o.amount, 0) * 100) / 100;
  checks.push({
    label: 'Касса бизнеса = Σ всех операций журнала',
    expected: cashFromLedger.toFixed(2),
    actual: s.cash.toFixed(2),
    ok: Math.abs(cashFromLedger - s.cash) < 0.01,
  });

  let chainOk = true;
  let badId = 0;
  for (let i = 0; i < s.ops.length; i++) {
    const o = s.ops[i];
    const prev = i === 0 ? 0 : s.ops[i - 1].cashAfter;
    if (Math.abs(o.cashBefore - prev) > 0.01 || Math.abs(o.cashBefore + o.amount - o.cashAfter) > 0.01) {
      chainOk = false;
      badId = o.id;
      break;
    }
  }
  checks.push({
    label: 'Цепочка «деньги до → после» непрерывна',
    expected: 'без разрывов',
    actual: chainOk ? 'без разрывов' : `разрыв в операции #${badId}`,
    ok: chainOk,
  });

  const withdrawn =
    s.ops.filter((o) => o.type === 'withdrawal').reduce((a, o) => a - o.amount, 0) -
    s.ops.filter((o) => o.type === 'capital' && o.source === 'manual').reduce((a, o) => a + o.amount, 0);
  checks.push({
    label: 'Кошелёк владельца = выводы − вложения владельца',
    expected: withdrawn.toFixed(2),
    actual: s.ownerWallet.toFixed(2),
    ok: Math.abs(withdrawn - s.ownerWallet) < 0.01,
  });

  const stock: Record<string, number> = {};
  let negative = false;
  for (const o of s.ops) {
    if (o.type !== 'purchase' && o.type !== 'sale') continue;
    for (const i of o.items) {
      const k = `${o.storeId}:${i.productId}`;
      stock[k] = (stock[k] ?? 0) + (o.type === 'purchase' ? i.qty : -i.qty);
      if (stock[k] < 0) negative = true;
    }
  }
  let mismatches = 0;
  let positions = 0;
  for (const st of s.stores)
    for (const [pid, it] of Object.entries(st.stock)) {
      positions++;
      if ((stock[`${st.id}:${pid}`] ?? 0) !== it.qty) mismatches++;
    }
  checks.push({
    label: 'Остатки = поставки − продажи (по каждой точке и товару)',
    expected: `${positions} позиций совпадают`,
    actual: mismatches ? `${mismatches} расхождений` : `${positions} позиций совпадают`,
    ok: mismatches === 0,
  });
  checks.push({
    label: 'Остаток ни разу не уходил в минус',
    expected: 'да',
    actual: negative ? 'нет' : 'да',
    ok: !negative,
  });

  const revenue = s.ops.filter((o) => o.type === 'sale').reduce((a, o) => a + o.amount, 0);
  checks.push({
    label: 'Накопленная выручка = Σ продаж',
    expected: revenue.toFixed(2),
    actual: s.totals.revenue.toFixed(2),
    ok: Math.abs(revenue - s.totals.revenue) < 0.01,
  });
  return checks;
}

/** Касса на начало дня `day` (по журналу). */
export function cashAtStartOfDay(ops: Operation[], day: number): number {
  let cash = 0;
  for (const o of ops) {
    if (o.day >= day) break;
    cash = o.cashAfter;
  }
  return cash;
}
