import { useEffect, useState } from 'react';
import { useGame } from '../game';
import { STORE_TYPES, fairPrice, productById, PRICE_ELASTICITY } from '../engine/config';
import { capacityLeft, fmt, forecastOf, nextStepInfo, notify, purchase, setPrice, supplierUnitCost } from '../engine/engine';
import type { CustomerResult, Store } from '../engine/types';
import type { TabId } from '../App';
import { StoreSwitcher } from './common';
import { PricingPanel } from './PricingPanel';

export function StoreTab({ goTo, openOp }: { goTo: (t: TabId) => void; openOp: (id: number) => void }) {
  const { game } = useGame();
  const [storeId, setStoreId] = useState(game.stores[0].id);
  const store = game.stores.find((s) => s.id === storeId) ?? game.stores[0];
  const [productId, setProductId] = useState(Object.keys(store.stock)[0]);
  useEffect(() => {
    if (!store.stock[productId]) setProductId(Object.keys(store.stock)[0]);
  }, [store, productId]);
  const next = nextStepInfo(game);
  const firstVisit = game.ops.length <= 1;

  return (
    <div className="store-layout">
      <div className="main-col">
      <section className="card scene-card">
        <div className="card-head">
          <StoreSwitcher value={store.id} onChange={setStoreId} />
          <span className="muted small">
            Нажмите на товар на полке, чтобы заказать или изменить цену
          </span>
        </div>
        {firstVisit && (
          <div className="hint-box">
            👋 <b>С чего начать:</b> выберите товар на полке → «Принять поставку» → «☀️ Открыть день». Покупатели будут приходить и покупать то, что есть на полках.
          </div>
        )}
        <Scene store={store} selected={productId} onSelect={setProductId} />
      </section>
      <PricingPanel store={store} />
      </div>

      <aside className="side">
        <PurchasePanel store={store} productId={productId} onProduct={setProductId} />
        <EventFeed openOp={openOp} goTo={goTo} />
        {next && (
          <div className="card mini-next" onClick={() => goTo('growth')} role="button">
            <div className="card-title">🚀 Следующая цель: {next.title}</div>
            {next.reqs.map((r) => (
              <div key={r.label} className="req">
                <div className="req-row">
                  <span>{r.met ? '✅' : '⬜'} {r.label}</span>
                  <span className="muted">{Math.round(Math.min(100, (r.current / r.target) * 100))}%</span>
                </div>
                <div className="bar"><div style={{ width: `${Math.min(100, Math.max(0, (r.current / r.target) * 100))}%` }} /></div>
              </div>
            ))}
            {next.available && <div className="ok-text">Можно расширяться → вкладка «Развитие»</div>}
          </div>
        )}
      </aside>
    </div>
  );
}

function Scene({ store, selected, onSelect }: { store: Store; selected: string; onSelect: (id: string) => void }) {
  const { game } = useGame();
  const cfg = STORE_TYPES[store.type];
  const ds = game.dayState;
  const stats = ds.stats[store.id];
  const recent = ds.recent.filter((r) => r.storeId === store.id).slice(-6);
  const items = Object.entries(store.stock);
  const isOpen = ds.inProgress;
  const lastAutoChange: Record<string, { up: boolean; day: number }> = {};
  for (const c of game.pricing.log) if (c.storeId === store.id) lastAutoChange[c.productId] = { up: c.after > c.before, day: c.day };

  return (
    <div className={`scene ${store.type} ${isOpen ? 'open' : 'closed'}`}>
      <div className="sky">
        <span className="sun">{isOpen ? '☀️' : '🌙'}</span>
        <span className="cloud c1">☁️</span>
        <span className="cloud c2">☁️</span>
      </div>
      <div className="building">
        <div className="awning" />
        <div className="signboard">
          <span>{store.type === 'kiosk' ? '🛖' : '🏪'} {store.name}</span>
          <span className={`open-sign ${isOpen ? 'on' : ''}`}>{isOpen ? 'ОТКРЫТО' : 'ЗАКРЫТО'}</span>
        </div>
        <div className="shelves" style={{ gridTemplateColumns: `repeat(${store.type === 'kiosk' ? 4 : 5}, 1fr)` }}>
          {items.map(([pid, it]) => {
            const p = productById(pid);
            const pct = (it.qty / cfg.capacityPerProduct) * 100;
            const f = forecastOf(game, store.id, pid).value;
            const low = it.qty === 0 ? 'empty' : it.qty < f ? 'low' : '';
            const auto = lastAutoChange[pid];
            return (
              <button key={pid} className={`shelf-item ${low} ${selected === pid ? 'sel' : ''}`} onClick={() => onSelect(pid)} title={p.name}>
                <span className="shelf-emoji">{it.qty > 0 ? p.emoji : '∅'}</span>
                <span className="shelf-name">{p.name}</span>
                <span className="shelf-qty">{it.qty} шт</span>
                <span className="shelf-bar"><i style={{ width: `${pct}%` }} /></span>
                <span className="shelf-price">
                  {fmt(it.price)}
                  {auto && it.price && (
                    <span className={auto.up ? 'good-text' : 'bad-text'} title={`Автоцены, день ${auto.day}`}> {auto.up ? '▲' : '▼'}</span>
                  )}
                </span>
              </button>
            );
          })}
        </div>
      </div>
      <div className="street">
        <div className="customers">
          {recent.length === 0 && <span className="street-empty">{isOpen ? 'Ждём покупателей…' : 'Магазин закрыт. Откройте день, чтобы пришли покупатели.'}</span>}
          {recent.map((r) => (
            <CustomerBubble key={r.customerId} r={r} />
          ))}
        </div>
        <div className="street-stats">
          <span>👥 {stats ? `${stats.served} купили / ${ds.queue.filter((c) => c.storeId === store.id).length} пришло` : '—'}</span>
          <span>💵 {stats ? fmt(stats.revenue) : '—'}</span>
          <span title="Чем выше, тем больше покупателей. Падает, когда нужного товара нет.">😊 {Math.round(store.satisfaction * 100)}%</span>
          {stats && stats.lostNoStock > 0 && <span className="bad-text">😞 не хватило {stats.lostNoStock} шт</span>}
        </div>
      </div>
    </div>
  );
}

function CustomerBubble({ r }: { r: CustomerResult }) {
  const mood = r.bought.length && !r.noStock.length ? 'happy' : r.bought.length ? 'meh' : 'sad';
  return (
    <div className={`customer ${mood}`}>
      <div className="bubble">
        {r.bought.map((b) => (
          <span key={b.productId}>{productById(b.productId).emoji}×{b.qty}</span>
        ))}
        {r.noStock.map((id) => (
          <span key={id} className="bad-text" title="Нет в наличии">❌{productById(id).emoji}</span>
        ))}
        {r.tooExpensive.map((id) => (
          <span key={id} title="Слишком дорого">💸{productById(id).emoji}</span>
        ))}
      </div>
      <div className="person">{r.emoji}</div>
    </div>
  );
}

function PurchasePanel({ store, productId, onProduct }: { store: Store; productId: string; onProduct: (id: string) => void }) {
  const { game, act } = useGame();
  const item = store.stock[productId];
  const [qty, setQty] = useState(10);
  const [price, setPriceInput] = useState(item?.price ?? 0);
  useEffect(() => setPriceInput(item?.price ?? 0), [productId, store.id, item?.price]);
  if (!item) return null;
  const p = productById(productId);
  const unit = supplierUnitCost(game, productId);
  const free = capacityLeft(store, productId);
  const total = unit * qty;
  const f = forecastOf(game, store.id, productId);
  const rec = Math.max(0, Math.min(free, Math.ceil(f.value * 3) - item.qty));
  const tooMuch = total > game.cash;
  const willing = Math.min(1, Math.pow(fairPrice(p) / Math.max(1, price), PRICE_ELASTICITY));
  const margin = price - unit;

  return (
    <div className="card">
      <div className="card-title">🚚 Закупка у поставщика</div>
      <label className="field">
        <span>Товар</span>
        <select value={productId} onChange={(e) => onProduct(e.target.value)}>
          {Object.entries(store.stock).map(([pid, it]) => (
            <option key={pid} value={pid}>
              {productById(pid).emoji} {productById(pid).name} — {it.qty} шт
            </option>
          ))}
        </select>
      </label>
      <div className="kv">
        <span>Цена поставщика</span>
        <b>{fmt(unit)} / шт</b>
        <span>На полке / свободно</span>
        <b>
          {item.qty} / {free} шт
        </b>
        <span>Прогноз спроса</span>
        <b title={`Обучен на ${f.days} днях`}>{f.value.toFixed(1)} шт/день {f.days === 0 && <em className="muted">(нет данных)</em>}</b>
      </div>
      <label className="field">
        <span>Количество</span>
        <div className="row-tight">
          <input type="number" min={1} max={free} value={qty} onChange={(e) => setQty(Math.max(0, Math.floor(Number(e.target.value))))} />
          <button className="btn small" onClick={() => setQty(Math.max(1, rec))} title="Запас на 3 дня по прогнозу">
            по прогнозу: {rec}
          </button>
          <button className="btn small" onClick={() => setQty(free)}>
            до полной
          </button>
        </div>
      </label>
      <div className={`total-line ${tooMuch ? 'bad' : ''}`}>
        Итого: <b>{fmt(total)}</b> → в кассе останется <b>{fmt(game.cash - total)}</b>
      </div>
      {qty > free && <div className="bad-text small">На полке место только для {free} шт. (вместимость {STORE_TYPES[store.type].capacityPerProduct}).</div>}
      {tooMuch && <div className="bad-text small">Денег не хватает: заказ не пройдёт целиком. Уменьшите количество.</div>}
      <button
        className="btn primary wide"
        disabled={qty <= 0 || qty > free}
        onClick={() =>
          act((d) => {
            const r = purchase(d, store.id, productId, qty, 'manual');
            if (!r.ok) notify(d, 'error', r.error!);
          })
        }
      >
        Принять поставку: {p.emoji} +{qty} шт
      </button>

      <div className="divider" />
      <div className="card-title">🏷️ Цена продажи</div>
      <div className="row-tight">
        <input type="number" min={1} value={price} onChange={(e) => setPriceInput(Number(e.target.value))} />
        <button className="btn" disabled={price === item.price || price <= 0} onClick={() => act((d) => setPrice(d, store.id, productId, price))}>
          Сохранить
        </button>
      </div>
      <div className="small muted">
        Наценка {fmt(margin)} ({unit ? Math.round((margin / unit) * 100) : 0}%). При этой цене купят ≈{Math.round(willing * 100)}% желающих.
        Комфортная цена для покупателя — до {fmt(fairPrice(p))}.
      </div>
    </div>
  );
}

function EventFeed({ openOp, goTo }: { openOp: (id: number) => void; goTo: (t: TabId) => void }) {
  const { game } = useGame();
  const items = [...game.notices].reverse().slice(0, 7);
  const lastOps = game.ops.slice(-5).reverse();
  return (
    <div className="card">
      <div className="card-title">📰 Что происходит</div>
      <ul className="feed">
        {items.map((n) => (
          <li key={n.id} className={`feed-${n.kind}`} onClick={() => (n.kind === 'auto' ? goTo('auto') : n.kind === 'adapt' ? goTo('adapt') : undefined)}>
            {n.text}
          </li>
        ))}
      </ul>
      <div className="card-subtitle">Последние операции</div>
      <ul className="mini-ops">
        {lastOps.map((o) => (
          <li key={o.id} onClick={() => openOp(o.id)} title="Открыть в журнале">
            <span className="muted">#{o.id}</span> {o.note}{' '}
            <b className={o.amount >= 0 ? 'good-text' : 'bad-text'}>
              {o.amount >= 0 ? '+' : ''}
              {fmt(o.amount)}
            </b>
          </li>
        ))}
      </ul>
    </div>
  );
}
