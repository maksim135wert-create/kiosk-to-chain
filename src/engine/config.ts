import type { Product, StageId, StoreType } from './types';

// Каталог. popularity — «истинный» спрос, который игрок и система прогноза не видят напрямую.
export const PRODUCTS: Product[] = [
  { id: 'water', name: 'Вода 0.5 л', emoji: '💧', category: 'Напитки', cost: 90, popularity: 3.0, assortment: 'kiosk' },
  { id: 'bread', name: 'Хлеб', emoji: '🍞', category: 'Выпечка', cost: 110, popularity: 2.4, assortment: 'kiosk' },
  { id: 'chips', name: 'Чипсы', emoji: '🥔', category: 'Снеки', cost: 260, popularity: 1.6, assortment: 'kiosk' },
  { id: 'gum', name: 'Жвачка', emoji: '🍬', category: 'Снеки', cost: 120, popularity: 1.0, assortment: 'kiosk' },
  { id: 'milk', name: 'Молоко', emoji: '🥛', category: 'Молочное', cost: 320, popularity: 2.2, assortment: 'shop' },
  { id: 'eggs', name: 'Яйца (10 шт)', emoji: '🥚', category: 'Молочное', cost: 450, popularity: 1.5, assortment: 'shop' },
  { id: 'coffee', name: 'Кофе', emoji: '☕', category: 'Напитки', cost: 900, popularity: 0.8, assortment: 'shop' },
  { id: 'apples', name: 'Яблоки (1 кг)', emoji: '🍎', category: 'Фрукты', cost: 380, popularity: 1.4, assortment: 'shop' },
  { id: 'pasta', name: 'Макароны', emoji: '🍝', category: 'Бакалея', cost: 280, popularity: 1.2, assortment: 'shop' },
  { id: 'choco', name: 'Шоколад', emoji: '🍫', category: 'Снеки', cost: 350, popularity: 1.1, assortment: 'shop' },
];

export const productById = (id: string): Product => {
  const p = PRODUCTS.find((x) => x.id === id);
  if (!p) throw new Error(`Неизвестный товар ${id}`);
  return p;
};

export const assortmentFor = (type: StoreType): Product[] =>
  PRODUCTS.filter((p) => type === 'shop' || p.assortment === 'kiosk');

/** Цена, при которой покупатель берёт товар без раздумий. Выше — часть покупателей уходит. */
export const fairPrice = (p: Product) => Math.round(p.cost * 1.6);
export const defaultPrice = (p: Product) => Math.round((p.cost * 1.7) / 10) * 10;
export const PRICE_ELASTICITY = 2.2;

export interface StoreTypeConfig {
  label: string;
  baseCustomers: number;
  maxWantsPerCustomer: number;
  capacityPerProduct: number;
  rent: number; // ₸ в день
  salary: number; // ₸ в день
}

export const STORE_TYPES: Record<StoreType, StoreTypeConfig> = {
  kiosk: { label: 'Ларёк', baseCustomers: 14, maxWantsPerCustomer: 1, capacityPerProduct: 40, rent: 400, salary: 0 },
  shop: { label: 'Магазин', baseCustomers: 34, maxWantsPerCustomer: 3, capacityPerProduct: 150, rent: 2500, salary: 1500 },
};

export interface StageConfig {
  id: StageId;
  label: string;
  emoji: string;
  maxRules: number;
  supplierDiscount: number; // скидка поставщика
  unlocks: string[];
}

export const STAGES: Record<StageId, StageConfig> = {
  kiosk: {
    id: 'kiosk',
    label: 'Ларёк',
    emoji: '🛖',
    maxRules: 1,
    supplierDiscount: 0,
    unlocks: ['4 товара, полка до 40 шт', '≈14 покупателей в день', '1 правило автозаказа'],
  },
  shop: {
    id: 'shop',
    label: 'Магазин',
    emoji: '🏪',
    maxRules: 4,
    supplierDiscount: 0,
    unlocks: [
      '10 товаров, полка до 150 шт',
      '≈34 покупателя, корзина до 3 товаров',
      'До 4 правил автозаказа',
      'Аренда 2 500 ₸ + продавец 1 500 ₸ в день',
    ],
  },
  chain: {
    id: 'chain',
    label: 'Торговая сеть',
    emoji: '🏙️',
    maxRules: 12,
    supplierDiscount: 0.1,
    unlocks: [
      'Открытие новых точек (до 5)',
      'Оптовая скидка поставщика −10%',
      'До 12 правил, правила «для всех магазинов»',
      'Отчёты и фильтры по каждой точке',
    ],
  },
};

export const START_CAPITAL = 8000;
// reserve — деньги, которые должны остаться после вложения, чтобы было на что закупить товар
export const UPGRADE_TO_SHOP = { revenue: 20000, cost: 12000, reserve: 8000 };
export const OPEN_CHAIN = { revenue: 300000, cost: 80000, reserve: 30000 };
export const MAX_STORES = 5;
export const newStoreCost = (storeCount: number) =>
  Math.round((OPEN_CHAIN.cost * Math.pow(1.35, Math.max(0, storeCount - 1))) / 1000) * 1000;

export const ADAPTATION_DEFAULTS = { alpha: 0.3, prior: 4 };
export const HISTORY_LIMIT = 3000;
export const CUSTOMER_EMOJIS = ['🧑', '👩', '👨', '👵', '👴', '🧒', '👱‍♀️', '🧔', '👩‍🦱', '🧑‍🦰'];

// Автоцены: лидер продаж = продано ≥ LEADER_FACTOR × среднее по точке
export const PRICING_DEFAULTS = { enabled: false, periodDays: 20, stepPct: 5, maxMarkup: 2.5 };
export const PRICING_LEADER_FACTOR = 1.2;
export const PRICING_RAISE_MAX_REFUSED = 0.2; // поднимаем, только если «дорого» говорят < 20% желающих
export const PRICING_LOWER_MIN_REFUSED = 0.4; // снижаем, если «дорого» говорят > 40%
export const PRICING_MIN_MARKUP = 1.2;
