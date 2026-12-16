import { describe, expect, it } from 'vitest';
import { produce } from 'immer';
import {
  addRule, createInitialState, endDay, expand, forecastOf, nextStepInfo, processNextCustomer,
  purchase, resetAdaptation, runDayInstant, setPrice, setPricingParams, simulateDays, spentOfDay, startDay, withdraw,
} from './engine';
import { periodTotals, reconcile } from './reports';
import type { GameState } from './types';
import { productById } from './config';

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

describe('потрачено за день', () => {
  it('учитывает ручные закупки, автозаказы, аренду и зарплату', () => {
    const s = fresh();
    purchase(s, 's1', 'water', 10); // 900
    addRule(s, { enabled: true, storeId: 's1', productId: 'gum', mode: 'fixed', threshold: 5, orderQty: 35, triggerDays: 1, coverDays: 3 });
    expect(spentOfDay(s, 1).total).toBe(900);
    runDayInstant(s); // утром автозаказ 35 × 120, вечером аренда 400
    const sp = spentOfDay(s, 1);
    expect(sp).toEqual({ purchases: 900 + 35 * 120, expenses: 400, total: 900 + 35 * 120 + 400 });
    expect(s.daySummaries[0].purchases + s.daySummaries[0].expenses).toBe(sp.total);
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
  it('правило срабатывает утром при открытии дня, до покупателей, и пишет журнал', () => {
    const s = fresh();
    addRule(s, { enabled: true, storeId: 's1', productId: 'water', mode: 'fixed', threshold: 5, orderQty: 20, triggerDays: 1, coverDays: 3 });
    startDay(s);
    expect(s.dayState.idx).toBe(0); // покупатели ещё не приходили
    const ev = s.automationLog[0];
    expect(ev).toMatchObject({ status: 'ok', ordered: 20, day: 1 });
    const op = s.ops.find((o) => o.id === ev.opId)!;
    expect(op).toMatchObject({ source: 'auto', ruleId: 'R1', day: 1 });
    expect(s.stores[0].stock.water.qty).toBe(20);
    expect(spentOfDay(s, 1).purchases).toBe(20 * 90); // входит в «потрачено сегодня»
    endDay(s);
    expect(s.daySummaries[0].autoOrders).toBe(1);
  });

  it('при нехватке денег автозаказ частичный', () => {
    const s = fresh();
    withdraw(s, 7000); // в кассе 1000 → хватает на 11 шт. воды по 90
    addRule(s, { enabled: true, storeId: 's1', productId: 'water', mode: 'fixed', threshold: 5, orderQty: 40, triggerDays: 1, coverDays: 3 });
    startDay(s);
    expect(s.automationLog[0].status).toBe('partial');
    expect(s.automationLog[0].ordered).toBe(11);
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

describe('автоцены', () => {
  const setup = (enabled: boolean) => {
    const s = fresh();
    addRule(s, { enabled: true, storeId: 's1', productId: 'all', mode: 'forecast', threshold: 0, orderQty: 0, triggerDays: 1, coverDays: 3 });
    for (const pid of ['water', 'bread', 'chips', 'gum']) setPrice(s, 's1', pid, Math.round(productById(pid).cost * 1.5)); // дёшево — отказов нет
    setPricingParams(s, { enabled, periodDays: 10 });
    return s;
  };

  it('ждёт период, потом поднимает цену лидеру продаж; прошлые продажи не меняются', () => {
    const s = setup(true);
    const water0 = s.stores[0].stock.water.price;
    simulateDays(s, 9);
    expect(s.stores[0].stock.water.price).toBe(water0); // данных ещё мало — ничего не трогаем
    simulateDays(s, 1);
    expect(s.stores[0].stock.water.price).toBeGreaterThan(water0);
    const ch = s.pricing.log.find((c) => c.productId === 'water')!;
    expect(ch).toMatchObject({ day: 10, before: water0 });
    expect(s.pricing.log.some((c) => c.productId === 'gum' && c.after > c.before)).toBe(false); // жвачка не лидер
    expect(s.pricing.window.s1.days).toBe(0); // начался новый период наблюдения
    // все продажи воды за первые 10 дней остались по старой цене
    const waterPrices = s.ops.filter((o) => o.type === 'sale' && o.day <= 10).flatMap((o) => o.items).filter((i) => i.productId === 'water').map((i) => i.unitPrice);
    expect(waterPrices.length).toBeGreaterThan(0);
    expect(new Set(waterPrices)).toEqual(new Set([water0]));
    simulateDays(s, 1);
    expect(s.ops.filter((o) => o.type === 'sale' && o.day === 11).flatMap((o) => o.items).find((i) => i.productId === 'water')?.unitPrice).toBe(ch.after);
  });

  it('снижает цену, если слишком много отказов «дорого»', () => {
    const s = setup(true);
    setPrice(s, 's1', 'water', 400); // вдвое дороже комфортной
    simulateDays(s, 10);
    const ch = s.pricing.log.find((c) => c.productId === 'water')!;
    expect(ch.after).toBeLessThan(400);
  });

  it('выключенные автоцены не меняют цены, но данные копятся', () => {
    const s = setup(false);
    const prices = JSON.stringify(s.stores[0].stock);
    simulateDays(s, 5);
    expect(s.pricing.window.s1.days).toBe(5);
    expect(Object.values(s.stores[0].stock).map((i) => i.price)).toEqual(Object.values(JSON.parse(prices)).map((i: any) => i.price));
    expect(s.pricing.log).toHaveLength(0);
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
