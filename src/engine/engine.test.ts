import { describe, expect, it } from 'vitest';
import { produce } from 'immer';
import {
  addRule, createInitialState, endDay, expand, forecastOf, nextStepInfo, processNextCustomer,
  purchase, resetAdaptation, runDayInstant, simulateDays, startDay, withdraw,
} from './engine';
import { periodTotals, reconcile } from './reports';
import type { GameState } from './types';

const fresh = () => createInitialState(42);
const allOk = (s: GameState) => reconcile(s).every((c) => c.ok);

describe('закупка и продажа', () => {
  it('поставка увеличивает запас и уменьшает деньги', () => {
    const s = fresh();
    const cash = s.cash;
    const r = purchase(s, 's1', 'water', 10);
    expect(r.ok).toBe(true);
    expect(s.stores[0].stock.water.qty).toBe(10);
    expect(s.cash).toBe(cash - 10 * 90);
    expect(r.op!.items[0]).toMatchObject({ stockBefore: 0, stockAfter: 10 });
  });

  it('продажа уменьшает запас и увеличивает деньги', () => {
    const s = fresh();
    purchase(s, 's1', 'water', 40);
    purchase(s, 's1', 'bread', 40);
    startDay(s);
    const cash = s.cash;
    const stock = s.stores[0].stock.water.qty + s.stores[0].stock.bread.qty;
    let sold = 0;
    let revenue = 0;
    for (let i = 0; i < 10; i++) {
      processNextCustomer(s);
    }
    for (const o of s.ops.filter((o) => o.type === 'sale'))
      for (const it of o.items) {
        if (it.productId === 'water' || it.productId === 'bread') sold += it.qty;
        revenue += it.qty * it.unitPrice;
      }
    expect(s.cash).toBe(cash + revenue);
    expect(s.stores[0].stock.water.qty + s.stores[0].stock.bread.qty).toBe(stock - sold);
  });

  it('нельзя продать товар, которого нет', () => {
    const s = fresh(); // полки пусты
    runDayInstant(s);
    expect(s.ops.filter((o) => o.type === 'sale')).toHaveLength(0);
    expect(s.daySummaries[0].lostNoStock).toBeGreaterThan(0);
    for (const it of Object.values(s.stores[0].stock)) expect(it.qty).toBe(0);
  });

  it('если денег не хватает, заказ отклоняется целиком и ничего не меняет', () => {
    const s = fresh();
    const before = JSON.stringify({ cash: s.cash, stock: s.stores[0].stock, ops: s.ops.length });
    const r = purchase(s, 's1', 'chips', 40); // 40 × 260 = 10 400 > 8 000
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/Не хватает денег/);
    expect(JSON.stringify({ cash: s.cash, stock: s.stores[0].stock, ops: s.ops.length })).toBe(before);
  });

  it('нельзя превысить вместимость полки', () => {
    const s = fresh();
    expect(purchase(s, 's1', 'water', 41).ok).toBe(false);
  });
});

describe('деньги владельца', () => {
  it('вывод уменьшает кассу и копится отдельно', () => {
    const s = fresh();
    withdraw(s, 1000);
    expect(s.cash).toBe(7000);
    expect(s.ownerWallet).toBe(1000);
    expect(withdraw(s, 999999).ok).toBe(false);
    const t = periodTotals(s.ops);
    expect(t.withdrawals).toBe(1000);
    expect(t.result).toBe(0); // вывод не является расходом бизнеса
  });
});

describe('автоматизация', () => {
  it('правило заказывает товар при низком остатке и пишет журнал', () => {
    const s = fresh();
    addRule(s, { enabled: true, storeId: 's1', productId: 'water', mode: 'fixed', threshold: 5, orderQty: 20, triggerDays: 1, coverDays: 3 });
    runDayInstant(s);
    const ev = s.automationLog[0];
    expect(ev.status).toBe('ok');
    expect(ev.ordered).toBe(20);
    const op = s.ops.find((o) => o.id === ev.opId)!;
    expect(op.source).toBe('auto');
    expect(op.ruleId).toBe('R1');
    expect(s.stores[0].stock.water.qty).toBe(20);
  });

  it('при нехватке денег автозаказ частичный, затем пропускается', () => {
    const s = fresh();
    withdraw(s, 7000); // в кассе 1000
    addRule(s, { enabled: true, storeId: 's1', productId: 'water', mode: 'fixed', threshold: 5, orderQty: 40, triggerDays: 1, coverDays: 3 });
    runDayInstant(s); // аренда 400 → касса 600 → хватает на 6 шт.
    expect(s.automationLog[0].status).toBe('partial');
    expect(s.automationLog[0].ordered).toBe(6);
    expect(s.cash).toBeGreaterThanOrEqual(0);
  });
});

describe('адаптация', () => {
  it('прогноз учится на продажах и упущенном спросе, сброс возвращает начальное значение', () => {
    const s = fresh();
    const prior = s.adaptation.prior;
    purchase(s, 's1', 'water', 40);
    runDayInstant(s);
    runDayInstant(s);
    const f = forecastOf(s, 's1', 'water');
    expect(f.days).toBe(2);
    expect(f.value).not.toBe(prior);
    const opsBefore = JSON.stringify(s.ops);
    resetAdaptation(s);
    expect(forecastOf(s, 's1', 'water')).toEqual({ value: prior, days: 0 });
    expect(JSON.stringify(s.ops)).toBe(opsBefore); // проведённые операции не меняются
  });

  it('правило по прогнозу заказывает больше популярного товара', () => {
    const s = fresh();
    addRule(s, { enabled: true, storeId: 's1', productId: 'all', mode: 'forecast', threshold: 0, orderQty: 0, triggerDays: 1, coverDays: 3 });
    simulateDays(s, 15);
    const water = forecastOf(s, 's1', 'water').value;
    const gum = forecastOf(s, 's1', 'gum').value;
    expect(water).toBeGreaterThan(gum);
  });
});

describe('большой поток и сверка', () => {
  it('после 60 дней с правилами и расширением итоги сходятся с журналом', () => {
    let s = fresh();
    s = produce(s, (d) => {
      addRule(d, { enabled: true, storeId: 's1', productId: 'all', mode: 'forecast', threshold: 0, orderQty: 0, triggerDays: 1, coverDays: 3 });
    });
    for (let i = 0; i < 60; i++) {
      s = produce(s, (d) => {
        runDayInstant(d);
        const info = nextStepInfo(d);
        if (info?.available) expand(d);
        if (d.stage === 'chain' && !d.rules.some((r) => r.storeId === 'all'))
          addRule(d, { enabled: true, storeId: 'all', productId: 'all', mode: 'forecast', threshold: 0, orderQty: 0, triggerDays: 1, coverDays: 3 });
      });
    }
    expect(allOk(s)).toBe(true);
    expect(s.ops.length).toBeGreaterThan(1000);
    const t = periodTotals(s.ops);
    expect(Math.abs(t.cashFlow - s.cash)).toBeLessThan(0.01);
    console.log('этап', s.stage, 'точек', s.stores.length, 'касса', Math.round(s.cash), 'операций', s.ops.length, 'выручка', s.totals.revenue);
  });

  it('незавершённый день можно продолжить и закрыть', () => {
    const s = fresh();
    purchase(s, 's1', 'water', 30);
    startDay(s);
    processNextCustomer(s);
    const copy: GameState = JSON.parse(JSON.stringify(s)); // как после перезапуска
    endDay(copy);
    expect(copy.day).toBe(2);
    expect(allOk(copy)).toBe(true);
  });
});
