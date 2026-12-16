// Все типы игрового состояния. Состояние — обычный JSON: его легко сохранить и проверить.

export type StageId = 'kiosk' | 'shop' | 'chain';
export type StoreType = 'kiosk' | 'shop';

export interface Product {
  id: string;
  name: string;
  emoji: string;
  category: string;
  cost: number; // закупочная цена у поставщика, ₸
  popularity: number; // «истинный» спрос — скрыт от игрока и от адаптации
  assortment: StoreType; // с какого формата точки товар доступен
}

export interface StockItem {
  qty: number;
  price: number; // цена продажи, задаёт игрок
  avgCost: number; // средняя себестоимость остатка (скользящее среднее)
}

export interface Store {
  id: string;
  name: string;
  type: StoreType;
  openedDay: number;
  stock: Record<string, StockItem>;
  satisfaction: number; // 0.7..1.2 — влияет на число покупателей
}

export type OpType = 'capital' | 'purchase' | 'sale' | 'expense' | 'investment' | 'withdrawal';
export type OpSource = 'manual' | 'auto' | 'customer' | 'system';
export type ExpenseKind = 'rent' | 'salary';

export interface OpItem {
  productId: string;
  qty: number; // всегда положительное; направление задаёт тип операции
  unitPrice: number; // цена закупки (purchase) или продажи (sale)
  unitCost?: number; // себестоимость единицы при продаже
  stockBefore: number;
  stockAfter: number;
}

/** Строка журнала. Журнал только дополняется и никогда не переписывается. */
export interface Operation {
  id: number;
  day: number;
  type: OpType;
  storeId: string | null;
  items: OpItem[];
  amount: number; // изменение денег бизнеса со знаком
  cashBefore: number;
  cashAfter: number;
  source: OpSource;
  sim?: boolean; // создана генератором потока операций
  ruleId?: string;
  expenseKind?: ExpenseKind;
  note: string;
}

export type RuleMode = 'fixed' | 'forecast';

export interface Rule {
  id: string;
  enabled: boolean;
  storeId: string | 'all';
  productId: string | 'all';
  mode: RuleMode;
  threshold: number; // fixed: заказать, если остаток < threshold
  orderQty: number; // fixed: сколько заказать
  triggerDays: number; // forecast: заказать, если остатка меньше чем на N дней
  coverDays: number; // forecast: дозаказать до запаса на N дней
}

export interface AutomationEvent {
  id: number;
  day: number;
  ruleId: string;
  storeId: string;
  productId: string;
  stockBefore: number;
  wanted: number;
  ordered: number;
  status: 'ok' | 'partial' | 'skipped';
  reason: string;
  opId?: number;
}

export interface ForecastCell {
  value: number; // ожидаемый спрос, шт/день
  days: number; // сколько дней данных учтено
}

export interface ForecastUpdate {
  day: number;
  storeId: string;
  productId: string;
  sold: number;
  lost: number;
  before: number;
  after: number;
}

export interface Adaptation {
  alpha: number; // скорость обучения (0..1)
  prior: number; // начальный прогноз, шт/день
  forecasts: Record<string, Record<string, ForecastCell>>; // storeId -> productId
  history: ForecastUpdate[]; // последние обновления (ограничено)
}

export interface Customer {
  id: number;
  storeId: string;
  emoji: string;
  wants: { productId: string; qty: number }[];
}

export interface CustomerResult {
  customerId: number;
  storeId: string;
  emoji: string;
  bought: { productId: string; qty: number }[];
  noStock: string[];
  tooExpensive: string[];
}

export interface StoreDayStats {
  customers: number;
  served: number;
  revenue: number;
  lostNoStock: number; // единиц не продано из-за пустой полки
  lostPrice: number; // единиц не продано из-за высокой цены
}

export interface DayState {
  inProgress: boolean;
  queue: Customer[];
  idx: number;
  stats: Record<string, StoreDayStats>;
  demand: Record<string, Record<string, { sold: number; lost: number; refused: number }>>;
  recent: CustomerResult[]; // для анимации сцены
  sim: boolean; // идёт генерация потока операций
  autoOrders: number; // сколько автозаказов было утром
}

export interface DaySummary {
  day: number;
  revenue: number;
  expenses: number; // аренда + зарплата
  purchases: number;
  customers: number;
  served: number;
  lostNoStock: number;
  autoOrders: number;
}

export interface Notice {
  id: number;
  kind: 'info' | 'success' | 'warn' | 'error' | 'auto' | 'adapt';
  text: string;
}

export interface PriceChange {
  id: number;
  day: number;
  storeId: string;
  productId: string;
  before: number;
  after: number;
  sold: number; // продано за период наблюдения
  refusedPct: number; // доля отказов «дорого» за период, %
  reason: string;
}

/** Автоматическая корректировка цен по накопленным продажам. */
export interface AutoPricing {
  enabled: boolean;
  periodDays: number; // сколько дней копить данные перед решением
  stepPct: number; // на сколько % менять цену за раз
  maxMarkup: number; // потолок цены: закупочная × maxMarkup
  window: Record<string, { days: number; byProduct: Record<string, { sold: number; refused: number }> }>; // storeId -> накопленное
  log: PriceChange[];
  nextId: number;
}

export interface GameState {
  version: number;
  day: number;
  stage: StageId;
  cash: number; // деньги бизнеса
  ownerWallet: number; // деньги, которые игрок забрал себе (не часть бизнеса)
  stores: Store[];
  ops: Operation[];
  nextOpId: number;
  rules: Rule[];
  automationLog: AutomationEvent[];
  nextAutoEventId: number;
  adaptation: Adaptation;
  pricing: AutoPricing;
  dayState: DayState;
  daySummaries: DaySummary[];
  totals: { revenue: number }; // накопленная выручка — условие перехода этапов
  rngSeed: number;
  nextCustomerId: number;
  notices: Notice[];
  nextNoticeId: number;
}
