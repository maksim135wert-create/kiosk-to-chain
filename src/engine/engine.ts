/**
 * Игровой движок. Все функции изменяют переданное состояние (в UI это черновик immer),
 * поэтому каждое действие игрока — одна атомарная транзакция над состоянием.
 *
 * Главные инварианты (проверяются в reports.reconcile и в тестах):
 *  1. Деньги бизнеса = сумма amount всех операций журнала.
 *  2. Остаток товара в магазине = Σ поставок − Σ продаж по журналу.
 *  3. Остаток никогда не бывает отрицательным; продажа невозможна без товара.
 *  4. Деньги владельца хранятся отдельно и меняются только операцией withdrawal.
 */
import {
  ADAPTATION_DEFAULTS,
  CUSTOMER_EMOJIS,
  HISTORY_LIMIT,
  MAX_STORES,
  OPEN_CHAIN,
  PRICE_ELASTICITY,
  PRICING_DEFAULTS,
  PRICING_LEADER_FACTOR,
  PRICING_LOWER_MIN_REFUSED,
  PRICING_MIN_MARKUP,
  PRICING_RAISE_MAX_REFUSED,
  PRODUCTS,
  STAGES,
  START_CAPITAL,
  STORE_TYPES,
  UPGRADE_TO_SHOP,
  assortmentFor,
  defaultPrice,
  fairPrice,
  newStoreCost,
  productById,
} from './config';
import type {
  AutomationEvent,
  Customer,
  CustomerResult,
  DayState,
  GameState,
  Notice,
  OpItem,
  Operation,
  Rule,
  Store,
  StoreType,
} from './types';

export const STATE_VERSION = 1;

export const defaultPricing = (): GameState['pricing'] => ({ ...PRICING_DEFAULTS, window: {}, log: [], nextId: 1 });

// ---------- Случайные числа (детерминированные, зерно хранится в состоянии) ----------
export function rand(s: GameState): number {
  let t = (s.rngSeed = (s.rngSeed + 0x6d2b79f5) | 0);
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

const round2 = (x: number) => Math.round(x * 100) / 100;

// ---------- Создание ----------
function emptyDayState(): DayState {
  return { inProgress: false, queue: [], idx: 0, stats: {}, demand: {}, recent: [], sim: false, autoOrders: 0 };
}

function makeStore(id: string, name: string, type: StoreType, day: number): Store {
  const stock: Store['stock'] = {};
  for (const p of assortmentFor(type)) stock[p.id] = { qty: 0, price: defaultPrice(p), avgCost: 0 };
  return { id, name, type, openedDay: day, stock, satisfaction: 1 };
}

export function createInitialState(seed = 12345): GameState {
  const s: GameState = {
    version: STATE_VERSION,
    day: 1,
    stage: 'kiosk',
    cash: 0,
    ownerWallet: 0,
    stores: [makeStore('s1', 'Ларёк у остановки', 'kiosk', 1)],
    ops: [],
    nextOpId: 1,
    rules: [],
    automationLog: [],
    nextAutoEventId: 1,
    adaptation: { ...ADAPTATION_DEFAULTS, forecasts: {}, history: [] },
    pricing: defaultPricing(),
    dayState: emptyDayState(),
    daySummaries: [],
    totals: { revenue: 0 },
    rngSeed: seed,
    nextCustomerId: 1,
    notices: [],
    nextNoticeId: 1,
  };
  pushOp(s, { type: 'capital', storeId: null, items: [], amount: START_CAPITAL, source: 'system', note: 'Стартовый капитал' });
  notify(s, 'info', 'Добро пожаловать! Полки пусты — закупите товар у поставщика и откройте день.');
  return s;
}

// ---------- Служебное ----------
export function notify(s: GameState, kind: Notice['kind'], text: string) {
  if (s.dayState.sim && kind !== 'error') return; // при генерации потока не засыпаем игрока уведомлениями
  s.notices.push({ id: s.nextNoticeId++, kind, text });
  if (s.notices.length > 30) s.notices.splice(0, s.notices.length - 30);
}

export const getStore = (s: GameState, id: string): Store => {
  const st = s.stores.find((x) => x.id === id);
  if (!st) throw new Error(`Нет магазина ${id}`);
  return st;
};

type NewOp = Omit<Operation, 'id' | 'day' | 'cashBefore' | 'cashAfter'>;

/** Единственное место, где меняются деньги бизнеса. */
function pushOp(s: GameState, op: NewOp): Operation {
  const cashBefore = s.cash;
  s.cash = round2(s.cash + op.amount);
  const full: Operation = { ...op, id: s.nextOpId++, day: s.day, cashBefore, cashAfter: s.cash };
  if (s.dayState.sim) full.sim = true;
  s.ops.push(full);
  return full;
}

export const supplierUnitCost = (s: GameState, productId: string) =>
  Math.round(productById(productId).cost * (1 - STAGES[s.stage].supplierDiscount));

export const capacityLeft = (store: Store, productId: string) =>
  STORE_TYPES[store.type].capacityPerProduct - (store.stock[productId]?.qty ?? 0);

// ---------- Закупка (поставка) ----------
export interface PurchaseResult {
  ok: boolean;
  error?: string;
  op?: Operation;
}

export function purchase(
  s: GameState,
  storeId: string,
  productId: string,
  qty: number,
  source: 'manual' | 'auto' = 'manual',
  ruleId?: string,
): PurchaseResult {
  const store = getStore(s, storeId);
  const item = store.stock[productId];
  const p = productById(productId);
  if (!item) return { ok: false, error: `${p.name} не продаётся в формате «${STORE_TYPES[store.type].label}».` };
  if (!Number.isInteger(qty) || qty <= 0) return { ok: false, error: 'Количество должно быть целым и больше нуля.' };
  const free = capacityLeft(store, productId);
  if (qty > free)
    return { ok: false, error: `На полке место только для ${free} шт. (вместимость ${STORE_TYPES[store.type].capacityPerProduct}).` };
  const unit = supplierUnitCost(s, productId);
  const total = unit * qty;
  if (total > s.cash) {
    return {
      ok: false,
      error: `Не хватает денег: заказ стоит ${fmt(total)}, в кассе ${fmt(s.cash)}. Заказ не проведён — деньги и остатки не изменились.`,
    };
  }
  const before = item.qty;
  item.avgCost = round2((item.avgCost * item.qty + unit * qty) / (item.qty + qty));
  item.qty += qty;
  const op = pushOp(s, {
    type: 'purchase',
    storeId,
    items: [{ productId, qty, unitPrice: unit, stockBefore: before, stockAfter: item.qty }],
    amount: -total,
    source,
    ruleId,
    note: source === 'auto' ? `Автозаказ по правилу ${ruleId}` : `Поставка: ${p.name}`,
  });
  if (source === 'manual') notify(s, 'success', `Поставка принята: ${p.emoji} ${p.name} +${qty} шт. за ${fmt(total)}`);
  return { ok: true, op };
}

export function setPrice(s: GameState, storeId: string, productId: string, price: number) {
  const item = getStore(s, storeId).stock[productId];
  if (!item || !Number.isFinite(price) || price <= 0) return;
  item.price = Math.round(price);
}

// ---------- Деньги владельца ----------
export function withdraw(s: GameState, amount: number): { ok: boolean; error?: string } {
  amount = Math.floor(amount);
  if (!(amount > 0)) return { ok: false, error: 'Сумма должна быть больше нуля.' };
  if (amount > s.cash) return { ok: false, error: `В кассе бизнеса только ${fmt(s.cash)}.` };
  pushOp(s, { type: 'withdrawal', storeId: null, items: [], amount: -amount, source: 'manual', note: 'Владелец забрал деньги себе' });
  s.ownerWallet = round2(s.ownerWallet + amount);
  notify(s, 'success', `Вы забрали себе ${fmt(amount)}. Это уже не деньги магазина.`);
  return { ok: true };
}

/** Владелец вкладывает свои деньги обратно в бизнес (например, чтобы закрыть кассовый разрыв). */
export function invest(s: GameState, amount: number): { ok: boolean; error?: string } {
  amount = Math.floor(amount);
  if (!(amount > 0)) return { ok: false, error: 'Сумма должна быть больше нуля.' };
  if (amount > s.ownerWallet) return { ok: false, error: `В кошельке владельца только ${fmt(s.ownerWallet)}.` };
  s.ownerWallet = round2(s.ownerWallet - amount);
  pushOp(s, { type: 'capital', storeId: null, items: [], amount, source: 'manual', note: 'Владелец вложил свои деньги в бизнес' });
  notify(s, 'success', `Вы вложили в бизнес ${fmt(amount)} из личного кошелька.`);
  return { ok: true };
}

/** Банкротство: касса в минусе и на полках нечего продавать, а у владельца нет денег, чтобы спасти бизнес. */
export function isBankrupt(s: GameState): boolean {
  const stockUnits = s.stores.reduce((a, st) => a + Object.values(st.stock).reduce((b, i) => b + i.qty, 0), 0);
  return s.cash <= 0 && stockUnits === 0 && s.ownerWallet < 100 && s.ops.length > 1;
}

// ---------- День ----------
function pickWeighted<T>(s: GameState, items: T[], weight: (t: T) => number): T {
  const total = items.reduce((a, t) => a + weight(t), 0);
  let r = rand(s) * total;
  for (const t of items) {
    r -= weight(t);
    if (r <= 0) return t;
  }
  return items[items.length - 1];
}

export function startDay(s: GameState) {
  if (s.dayState.inProgress) return;
  const sim = s.dayState.sim;
  const ds: DayState = { ...emptyDayState(), inProgress: true, sim };
  const perStore: Customer[][] = [];
  for (const store of s.stores) {
    const cfg = STORE_TYPES[store.type];
    const n = Math.max(1, Math.round(cfg.baseCustomers * store.satisfaction * (0.85 + 0.3 * rand(s))));
    const assortment = assortmentFor(store.type);
    const list: Customer[] = [];
    for (let i = 0; i < n; i++) {
      const k = 1 + Math.floor(rand(s) * cfg.maxWantsPerCustomer);
      const wants: Customer['wants'] = [];
      const pool = [...assortment];
      for (let j = 0; j < k && pool.length; j++) {
        const p = pickWeighted(s, pool, (x) => x.popularity);
        pool.splice(pool.indexOf(p), 1);
        wants.push({ productId: p.id, qty: rand(s) < 0.3 ? 2 : 1 });
      }
      list.push({
        id: s.nextCustomerId++,
        storeId: store.id,
        emoji: CUSTOMER_EMOJIS[Math.floor(rand(s) * CUSTOMER_EMOJIS.length)],
        wants,
      });
    }
    perStore.push(list);
    ds.stats[store.id] = { customers: n, served: 0, revenue: 0, lostNoStock: 0, lostPrice: 0 };
    ds.demand[store.id] = {};
    for (const p of assortment) ds.demand[store.id][p.id] = { sold: 0, lost: 0, refused: 0 };
  }
  // Перемешиваем очереди разных магазинов, чтобы в сети покупатели шли вперемешку
  const queue = perStore.flat();
  for (let i = queue.length - 1; i > 0; i--) {
    const j = Math.floor(rand(s) * (i + 1));
    [queue[i], queue[j]] = [queue[j], queue[i]];
  }
  ds.queue = queue;
  s.dayState = ds;
  // Утренняя автопоставка: правила срабатывают при открытии дня, до прихода покупателей,
  // поэтому их закупки попадают в расходы этого же дня
  ds.autoOrders = runAutomation(s);
}

/** Обслужить следующего покупателя. Возвращает null, если очередь закончилась. */
export function processNextCustomer(s: GameState): CustomerResult | null {
  const ds = s.dayState;
  if (!ds.inProgress || ds.idx >= ds.queue.length) return null;
  const c = ds.queue[ds.idx++];
  const store = s.stores.find((x) => x.id === c.storeId);
  if (!store) return null;
  const stats = ds.stats[store.id];
  const res: CustomerResult = { customerId: c.id, storeId: store.id, emoji: c.emoji, bought: [], noStock: [], tooExpensive: [] };
  const items: OpItem[] = [];
  for (const w of c.wants) {
    const p = productById(w.productId);
    const it = store.stock[w.productId];
    const dem = ds.demand[store.id][w.productId];
    if (!it) continue;
    const willingness = Math.min(1, Math.pow(fairPrice(p) / it.price, PRICE_ELASTICITY));
    if (rand(s) > willingness) {
      res.tooExpensive.push(w.productId);
      stats.lostPrice += w.qty;
      dem.refused += w.qty;
      continue;
    }
    if (it.qty <= 0) {
      // Товара нет — продажа невозможна, фиксируем упущенный спрос
      res.noStock.push(w.productId);
      stats.lostNoStock += w.qty;
      dem.lost += w.qty;
      continue;
    }
    const q = Math.min(w.qty, it.qty);
    if (q < w.qty) {
      stats.lostNoStock += w.qty - q;
      dem.lost += w.qty - q;
    }
    const before = it.qty;
    it.qty -= q;
    dem.sold += q;
    items.push({ productId: w.productId, qty: q, unitPrice: it.price, unitCost: it.avgCost, stockBefore: before, stockAfter: it.qty });
    res.bought.push({ productId: w.productId, qty: q });
  }
  if (items.length) {
    const amount = items.reduce((a, i) => a + i.qty * i.unitPrice, 0);
    pushOp(s, { type: 'sale', storeId: store.id, items, amount, source: 'customer', note: `Покупатель #${c.id}` });
    stats.served++;
    stats.revenue += amount;
    s.totals.revenue += amount;
  }
  // Удовлетворённость точки: пустые полки отпугивают, хорошее обслуживание привлекает
  if (res.noStock.length) store.satisfaction -= 0.008 * res.noStock.length;
  else if (res.bought.length) store.satisfaction += 0.005;
  store.satisfaction = Math.min(1.2, Math.max(0.7, Math.round(store.satisfaction * 1000) / 1000));
  ds.recent.push(res);
  if (ds.recent.length > 8) ds.recent.shift();
  return res;
}

export function endDay(s: GameState) {
  const ds = s.dayState;
  if (!ds.inProgress) return;
  while (processNextCustomer(s)) {
    /* дообслужить оставшихся */
  }
  // 1. Расходы
  for (const store of s.stores) {
    const cfg = STORE_TYPES[store.type];
    pushOp(s, { type: 'expense', expenseKind: 'rent', storeId: store.id, items: [], amount: -cfg.rent, source: 'system', note: `Аренда: ${store.name}` });
    if (cfg.salary)
      pushOp(s, { type: 'expense', expenseKind: 'salary', storeId: store.id, items: [], amount: -cfg.salary, source: 'system', note: `Зарплата продавца: ${store.name}` });
  }
  if (s.cash < 0) notify(s, 'error', `Кассовый разрыв: ${fmt(s.cash)}. Закупки и вывод денег заблокированы, пока касса не станет положительной.`);
  // 2. Адаптация прогноза спроса (влияет только на будущие решения)
  updateForecasts(s);
  // 3. Автоцены (меняют цены только на будущие продажи)
  runAutoPricing(s);
  // 4. Итоги дня
  // Все операции текущего дня: утренние автозаказы, ручные закупки, продажи, расходы
  const dayOps = opsOfDay(s, s.day);
  const st = Object.values(ds.stats);
  s.daySummaries.push({
    day: s.day,
    revenue: st.reduce((a, x) => a + x.revenue, 0),
    expenses: -dayOps.filter((o) => o.type === 'expense').reduce((a, o) => a + o.amount, 0),
    purchases: -dayOps.filter((o) => o.type === 'purchase').reduce((a, o) => a + o.amount, 0),
    customers: st.reduce((a, x) => a + x.customers, 0),
    served: st.reduce((a, x) => a + x.served, 0),
    lostNoStock: st.reduce((a, x) => a + x.lostNoStock, 0),
    autoOrders: ds.autoOrders,
  });
  const sum = s.daySummaries[s.daySummaries.length - 1];
  notify(
    s,
    'info',
    `День ${s.day} закрыт: выручка ${fmt(sum.revenue)}, обслужено ${sum.served}/${sum.customers}` +
      (sum.lostNoStock ? `, не хватило товара: ${sum.lostNoStock} шт.` : ''),
  );
  s.day++;
  s.dayState = { ...emptyDayState(), sim: ds.sim };
}

/** Провести день целиком без анимации. */
export function runDayInstant(s: GameState) {
  if (!s.dayState.inProgress) startDay(s);
  endDay(s);
}

/** Генератор большого потока операций: N игровых дней подряд. */
export function simulateDays(s: GameState, days: number) {
  const opsBefore = s.ops.length;
  const revenueBefore = s.totals.revenue;
  if (s.dayState.inProgress) endDay(s);
  s.dayState.sim = true;
  for (let i = 0; i < days; i++) runDayInstant(s);
  s.dayState.sim = false;
  notify(
    s,
    'success',
    `Сгенерировано ${days} дн.: ${s.ops.length - opsBefore} операций, выручка ${fmt(s.totals.revenue - revenueBefore)}. Сверьте итоги на вкладке «Отчёт».`,
  );
}

/** Операции одного дня (журнал упорядочен по дням, поэтому идём с конца). */
export function opsOfDay(s: GameState, day: number): Operation[] {
  const out: Operation[] = [];
  for (let i = s.ops.length - 1; i >= 0 && s.ops[i].day >= day; i--) if (s.ops[i].day === day) out.push(s.ops[i]);
  return out.reverse();
}

/** Сколько потрачено за день: закупки + аренда + зарплата (вложения в расширение не входят). */
export function spentOfDay(s: GameState, day: number) {
  let purchases = 0;
  let expenses = 0;
  for (const o of opsOfDay(s, day)) {
    if (o.type === 'purchase') purchases -= o.amount;
    else if (o.type === 'expense') expenses -= o.amount;
  }
  return { purchases, expenses, total: purchases + expenses };
}

// ---------- Автоцены ----------
/**
 * Данные копятся всегда (даже если автоцены выключены), решение принимается раз в periodDays дней:
 *  - лидер продаж (продано ≥ 1.2 × среднего по точке) и «дорого» говорят < 20% → цена +stepPct;
 *  - «дорого» говорят > 40% желающих → цена −stepPct (откат слишком высокой цены);
 *  - цена не выше закупочной × maxMarkup и не ниже закупочной × 1.2.
 */
function runAutoPricing(s: GameState) {
  const pr = s.pricing;
  for (const [storeId, byProduct] of Object.entries(s.dayState.demand)) {
    const w = (pr.window[storeId] ??= { days: 0, byProduct: {} });
    w.days++;
    for (const [pid, d] of Object.entries(byProduct)) {
      const acc = (w.byProduct[pid] ??= { sold: 0, refused: 0 });
      acc.sold += d.sold;
      acc.refused += d.refused;
    }
    if (w.days < pr.periodDays) continue;
    if (pr.enabled) applyPriceDecisions(s, storeId, w.byProduct);
    pr.window[storeId] = { days: 0, byProduct: {} }; // новый период наблюдения
  }
}

export interface PriceDecision {
  productId: string;
  sold: number;
  refusedPct: number;
  leader: boolean;
  action: 'raise' | 'lower' | 'keep';
  newPrice: number;
  reason: string;
}

/** Что решат автоцены по накопленным данным (используется и для предпросмотра в интерфейсе). */
export function priceDecisions(s: GameState, storeId: string, byProduct: Record<string, { sold: number; refused: number }>): PriceDecision[] {
  const store = getStore(s, storeId);
  const pids = Object.keys(store.stock);
  const avg = pids.reduce((a, pid) => a + (byProduct[pid]?.sold ?? 0), 0) / Math.max(1, pids.length);
  return pids.map((pid) => {
    const p = productById(pid);
    const it = store.stock[pid];
    const { sold, refused } = byProduct[pid] ?? { sold: 0, refused: 0 };
    const refusedShare = sold + refused ? refused / (sold + refused) : 0;
    const leader = sold > 0 && sold >= avg * PRICING_LEADER_FACTOR;
    const step = s.pricing.stepPct / 100;
    const cap = Math.round((p.cost * s.pricing.maxMarkup) / 10) * 10;
    const floor = Math.ceil((p.cost * PRICING_MIN_MARKUP) / 10) * 10;
    const base = { productId: pid, sold, refusedPct: Math.round(refusedShare * 100), leader };
    if (refusedShare > PRICING_LOWER_MIN_REFUSED) {
      const np = Math.max(floor, Math.round((it.price * (1 - step)) / 10) * 10);
      if (np < it.price) return { ...base, action: 'lower', newPrice: np, reason: `«дорого» сказали ${base.refusedPct}% желающих (> 40%)` };
    }
    if (leader && refusedShare < PRICING_RAISE_MAX_REFUSED) {
      const np = Math.min(cap, Math.max(it.price + 10, Math.round((it.price * (1 + step)) / 10) * 10));
      if (np > it.price) return { ...base, action: 'raise', newPrice: np, reason: `лидер продаж: ${sold} шт. при среднем ${avg.toFixed(0)}, «дорого» — ${base.refusedPct}%` };
      return { ...base, action: 'keep', newPrice: it.price, reason: `лидер, но цена уже у потолка ${fmt(cap)}` };
    }
    return {
      ...base,
      action: 'keep',
      newPrice: it.price,
      reason: leader ? `лидер, но «дорого» — ${base.refusedPct}% (нужно < 20%)` : `не лидер (${sold} шт., нужно ≥ ${Math.ceil(avg * PRICING_LEADER_FACTOR)})`,
    };
  });
}

function applyPriceDecisions(s: GameState, storeId: string, byProduct: Record<string, { sold: number; refused: number }>) {
  const store = getStore(s, storeId);
  const changed: string[] = [];
  for (const d of priceDecisions(s, storeId, byProduct)) {
    if (d.action === 'keep') continue;
    const before = store.stock[d.productId].price;
    store.stock[d.productId].price = d.newPrice;
    s.pricing.log.push({
      id: s.pricing.nextId++, day: s.day, storeId, productId: d.productId, before, after: d.newPrice, sold: d.sold, refusedPct: d.refusedPct, reason: d.reason,
    });
    const p = productById(d.productId);
    changed.push(`${p.emoji} ${fmt(before)} → ${fmt(d.newPrice)}`);
  }
  if (s.pricing.log.length > HISTORY_LIMIT) s.pricing.log.splice(0, s.pricing.log.length - HISTORY_LIMIT);
  notify(s, 'adapt', changed.length ? `💲 Автоцены (${store.name}): ${changed.join(', ')}` : `💲 Автоцены (${store.name}): за ${s.pricing.periodDays} дн. менять нечего.`);
}

export function setPricingParams(s: GameState, patch: Partial<Pick<GameState['pricing'], 'enabled' | 'periodDays' | 'stepPct' | 'maxMarkup'>>) {
  const pr = s.pricing;
  if (patch.enabled !== undefined) {
    pr.enabled = patch.enabled;
    notify(s, 'adapt', patch.enabled ? `💲 Автоцены включены. Решение — раз в ${pr.periodDays} дн. по накопленным продажам.` : '💲 Автоцены выключены. Данные продолжают копиться.');
  }
  if (patch.periodDays !== undefined) pr.periodDays = Math.min(60, Math.max(1, Math.floor(patch.periodDays)));
  if (patch.stepPct !== undefined) pr.stepPct = Math.min(30, Math.max(1, patch.stepPct));
  if (patch.maxMarkup !== undefined) pr.maxMarkup = Math.min(5, Math.max(1.3, patch.maxMarkup));
}

export function resetPricing(s: GameState) {
  const enabled = s.pricing.enabled;
  s.pricing = { ...defaultPricing(), enabled };
  notify(s, 'adapt', '💲 Автоцены сброшены: период наблюдения начат заново, журнал изменений цен очищен. Текущие цены и проведённые операции не изменились.');
}

// ---------- Адаптация ----------
export const forecastOf = (s: GameState, storeId: string, productId: string) =>
  s.adaptation.forecasts[storeId]?.[productId] ?? { value: s.adaptation.prior, days: 0 };

function updateForecasts(s: GameState) {
  const a = s.adaptation;
  let best: { text: string; delta: number } | null = null;
  for (const [storeId, byProduct] of Object.entries(s.dayState.demand)) {
    a.forecasts[storeId] ??= {};
    for (const [productId, d] of Object.entries(byProduct)) {
      const cur = forecastOf(s, storeId, productId);
      // Наблюдаемый спрос = продано + не хватило товара. Так пустая полка не занижает прогноз.
      const observed = d.sold + d.lost;
      const after = round2(cur.value + a.alpha * (observed - cur.value));
      a.forecasts[storeId][productId] = { value: after, days: cur.days + 1 };
      a.history.push({ day: s.day, storeId, productId, sold: d.sold, lost: d.lost, before: cur.value, after });
      const delta = Math.abs(after - cur.value);
      if (!best || delta > best.delta) {
        const p = productById(productId);
        best = { delta, text: `${p.emoji} ${p.name}: ${cur.value.toFixed(1)} → ${after.toFixed(1)} шт/день (продано ${d.sold}, не хватило ${d.lost})` };
      }
    }
  }
  if (a.history.length > HISTORY_LIMIT) a.history.splice(0, a.history.length - HISTORY_LIMIT);
  if (best && best.delta >= 0.5) notify(s, 'adapt', `Прогноз спроса обновлён. Сильнее всего: ${best.text}`);
}

export function resetAdaptation(s: GameState) {
  s.adaptation = { ...ADAPTATION_DEFAULTS, forecasts: {}, history: [] };
  notify(s, 'adapt', 'Адаптация сброшена: прогнозы вернулись к начальному значению. Проведённые операции не изменились.');
}

export function setAdaptationParams(s: GameState, alpha: number, prior: number) {
  s.adaptation.alpha = Math.min(1, Math.max(0.01, alpha));
  s.adaptation.prior = Math.max(0, prior);
}

// ---------- Автоматизация ----------
export const ruleTargets = (s: GameState, r: Rule) => {
  const stores = r.storeId === 'all' ? s.stores : s.stores.filter((x) => x.id === r.storeId);
  const out: { store: Store; productId: string }[] = [];
  for (const store of stores)
    for (const pid of Object.keys(store.stock)) if (r.productId === 'all' || r.productId === pid) out.push({ store, productId: pid });
  return out;
};

export function ruleNeed(s: GameState, r: Rule, store: Store, productId: string) {
  const qty = store.stock[productId].qty;
  const free = capacityLeft(store, productId);
  if (r.mode === 'fixed') {
    return { trigger: qty < r.threshold, wanted: Math.min(r.orderQty, free), basis: `остаток ${qty} < порога ${r.threshold}` };
  }
  const f = forecastOf(s, store.id, productId).value;
  const point = Math.ceil(f * r.triggerDays);
  const target = Math.ceil(f * r.coverDays);
  return {
    trigger: qty < point,
    wanted: Math.max(0, Math.min(target - qty, free)),
    basis: `остаток ${qty} < ${point} (прогноз ${f.toFixed(1)}/день × ${r.triggerDays} дн.), цель ${target} шт. на ${r.coverDays} дн.`,
  };
}

function runAutomation(s: GameState): number {
  let count = 0;
  const done = new Set<string>(); // одна позиция — один автозаказ за утро (первое правило выигрывает)
  for (const r of s.rules) {
    if (!r.enabled) continue;
    for (const { store, productId } of ruleTargets(s, r)) {
      const key = `${store.id}:${productId}`;
      if (done.has(key)) continue;
      const need = ruleNeed(s, r, store, productId);
      if (!need.trigger) continue;
      done.add(key);
      const p = productById(productId);
      const unit = supplierUnitCost(s, productId);
      const ev: AutomationEvent = {
        id: s.nextAutoEventId++,
        day: s.day,
        ruleId: r.id,
        storeId: store.id,
        productId,
        stockBefore: store.stock[productId].qty,
        wanted: need.wanted,
        ordered: 0,
        status: 'skipped',
        reason: need.basis,
      };
      const affordable = s.cash > 0 ? Math.floor(s.cash / unit) : 0;
      const qty = Math.min(need.wanted, affordable);
      if (need.wanted <= 0) ev.reason += '; полка заполнена';
      else if (qty <= 0) ev.reason += `; не хватает денег (нужно ${fmt(unit * need.wanted)}, в кассе ${fmt(s.cash)}) — заказ пропущен`;
      else {
        const res = purchase(s, store.id, productId, qty, 'auto', r.id);
        if (res.ok && res.op) {
          ev.ordered = qty;
          ev.opId = res.op.id;
          ev.status = qty < need.wanted ? 'partial' : 'ok';
          if (qty < need.wanted) ev.reason += `; денег хватило на ${qty} из ${need.wanted} шт.`;
          count++;
          notify(s, 'auto', `⚙️ Правило ${r.id}: ${store.name} — ${p.emoji} ${p.name} ${ev.stockBefore} → ${ev.stockBefore + qty} шт. (−${fmt(unit * qty)})`);
        } else ev.reason += `; ${res.error}`;
      }
      if (ev.status === 'skipped') notify(s, 'warn', `⚙️ Правило ${r.id} сработало, но заказ не создан: ${p.name} — ${ev.reason}`);
      s.automationLog.push(ev);
    }
  }
  if (s.automationLog.length > HISTORY_LIMIT) s.automationLog.splice(0, s.automationLog.length - HISTORY_LIMIT);
  return count;
}

export function addRule(s: GameState, rule: Omit<Rule, 'id'>): { ok: boolean; error?: string } {
  const max = STAGES[s.stage].maxRules;
  if (s.rules.length >= max) return { ok: false, error: `На этапе «${STAGES[s.stage].label}» доступно не больше ${max} правил.` };
  if (rule.storeId === 'all' && s.stage !== 'chain') return { ok: false, error: 'Правила для всех точек доступны на этапе сети.' };
  let n = 1;
  while (s.rules.some((r) => r.id === `R${n}`)) n++;
  s.rules.push({ ...rule, id: `R${n}` });
  notify(s, 'success', `Правило R${n} добавлено. Оно срабатывает каждое утро при открытии дня.`);
  return { ok: true };
}

export function updateRule(s: GameState, id: string, patch: Partial<Rule>) {
  const r = s.rules.find((x) => x.id === id);
  if (r) Object.assign(r, patch, { id });
}

export function deleteRule(s: GameState, id: string) {
  s.rules = s.rules.filter((r) => r.id !== id);
}

// ---------- Развитие ----------
export interface Requirement {
  label: string;
  current: number;
  target: number;
  met: boolean;
}

export function nextStepInfo(s: GameState): { title: string; cost: number; reqs: Requirement[]; available: boolean } | null {
  if (s.stage === 'kiosk') {
    const reqs = [
      { label: 'Накопленная выручка', current: s.totals.revenue, target: UPGRADE_TO_SHOP.revenue, met: s.totals.revenue >= UPGRADE_TO_SHOP.revenue },
      {
        label: `Деньги: ремонт ${fmt(UPGRADE_TO_SHOP.cost)} + запас на товар ${fmt(UPGRADE_TO_SHOP.reserve)}`,
        current: s.cash,
        target: UPGRADE_TO_SHOP.cost + UPGRADE_TO_SHOP.reserve,
        met: s.cash >= UPGRADE_TO_SHOP.cost + UPGRADE_TO_SHOP.reserve,
      },
    ];
    return { title: 'Перестроить ларёк в магазин', cost: UPGRADE_TO_SHOP.cost, reqs, available: reqs.every((r) => r.met) };
  }
  if (s.stores.length >= MAX_STORES) return null;
  const cost = newStoreCost(s.stores.length);
  const reqs: Requirement[] = [];
  if (s.stage === 'shop')
    reqs.push({ label: 'Накопленная выручка', current: s.totals.revenue, target: OPEN_CHAIN.revenue, met: s.totals.revenue >= OPEN_CHAIN.revenue });
  const need = cost + OPEN_CHAIN.reserve;
  reqs.push({ label: `Деньги: открытие ${fmt(cost)} + запас на товар ${fmt(OPEN_CHAIN.reserve)}`, current: s.cash, target: need, met: s.cash >= need });
  return {
    title: s.stage === 'shop' ? 'Открыть вторую точку и стать сетью' : `Открыть магазин №${s.stores.length + 1}`,
    cost,
    reqs,
    available: reqs.every((r) => r.met),
  };
}

export function expand(s: GameState): { ok: boolean; error?: string } {
  if (s.dayState.inProgress) return { ok: false, error: 'Расширяться можно между днями — сначала закройте текущий день.' };
  const info = nextStepInfo(s);
  if (!info) return { ok: false, error: 'Достигнут максимум точек.' };
  if (!info.available) return { ok: false, error: 'Условия перехода ещё не выполнены.' };
  if (s.stage === 'kiosk') {
    const store = s.stores[0];
    pushOp(s, { type: 'investment', storeId: store.id, items: [], amount: -info.cost, source: 'manual', note: 'Перестройка ларька в магазин' });
    store.type = 'shop';
    store.name = 'Магазин «У остановки»';
    for (const p of assortmentFor('shop')) store.stock[p.id] ??= { qty: 0, price: defaultPrice(p), avgCost: 0 };
    s.stage = 'shop';
    notify(s, 'success', '🏪 Ларёк стал магазином! Новые товары, больше покупателей и больше правил автозаказа.');
  } else {
    const id = `s${s.stores.length + 1}`;
    const names = ['Магазин «Центральный»', 'Магазин «Набережная»', 'Магазин «Спальный район»', 'Магазин «Вокзал»'];
    const store = makeStore(id, names[s.stores.length - 1] ?? `Магазин №${s.stores.length + 1}`, 'shop', s.day);
    pushOp(s, { type: 'investment', storeId: id, items: [], amount: -info.cost, source: 'manual', note: `Открытие точки: ${store.name}` });
    s.stores.push(store);
    const wasShop = s.stage === 'shop';
    s.stage = 'chain';
    notify(s, 'success', wasShop ? `🏙️ Теперь у вас сеть! Открыт ${store.name}. Поставщик даёт скидку 10%.` : `Открыт ${store.name}. Не забудьте закупить товар.`);
  }
  return { ok: true };
}

// ---------- Формат ----------
export const fmt = (n: number) => `${(Math.round(n) || 0).toLocaleString('ru-RU')} ₸`; // || 0 убирает «-0»
export { PRODUCTS };
