import { useMemo, useState } from 'react';
import { useGame } from '../game';
import { PRODUCTS, STORE_TYPES, productById } from '../engine/config';
import { fmt, forecastOf, setPrice } from '../engine/engine';
import type { Product, StockItem, Store } from '../engine/types';

interface Row {
  key: string; store: Store; p: Product; it: StockItem; forecast: number; sold: number; revenue: number; margin: number; value: number; cap: number;
}

type SortKey = 'name' | 'qty' | 'price' | 'margin' | 'forecast' | 'sold' | 'revenue' | 'value';

export function ProductsTab() {
  const { game, act } = useGame();
  const [search, setSearch] = useState('');
  const [store, setStore] = useState<string>('all');
  const [cat, setCat] = useState('all');
  const [lowOnly, setLowOnly] = useState(false);
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: 'name', dir: 1 });

  // Продажи по товарам считаются из журнала — те же данные, что и в отчёте
  const salesIdx = useMemo(() => {
    const m: Record<string, { sold: number; revenue: number }> = {};
    for (const o of game.ops) {
      if (o.type !== 'sale') continue;
      for (const i of o.items) {
        const k = `${o.storeId}:${i.productId}`;
        m[k] ??= { sold: 0, revenue: 0 };
        m[k].sold += i.qty;
        m[k].revenue += i.qty * i.unitPrice;
      }
    }
    return m;
  }, [game.ops]);

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    const out: Row[] = [];
    for (const st of game.stores) {
      if (store !== 'all' && st.id !== store) continue;
      for (const [pid, it] of Object.entries(st.stock)) {
        const p = productById(pid);
        if (cat !== 'all' && p.category !== cat) continue;
        if (q && !`${p.name} ${p.category}`.toLowerCase().includes(q)) continue;
        const f = forecastOf(game, st.id, pid).value;
        if (lowOnly && it.qty >= f) continue;
        const s = salesIdx[`${st.id}:${pid}`] ?? { sold: 0, revenue: 0 };
        out.push({
          key: `${st.id}:${pid}`, store: st, p, it, forecast: f, sold: s.sold, revenue: s.revenue,
          margin: it.price - (it.avgCost || p.cost), value: it.qty * it.avgCost,
          cap: STORE_TYPES[st.type].capacityPerProduct,
        });
      }
    }
    const get = (r: Row): number | string =>
      sort.key === 'name' ? r.p.name : sort.key === 'qty' ? r.it.qty : sort.key === 'price' ? r.it.price : r[sort.key];
    return out.sort((a, b) => {
      const x = get(a), y = get(b);
      return (typeof x === 'string' ? x.localeCompare(y as string) : x - (y as number)) * sort.dir;
    });
  }, [game, search, store, cat, lowOnly, sort, salesIdx]);

  const totals = rows.reduce((a, r) => ({ qty: a.qty + r.it.qty, value: a.value + r.value, sold: a.sold + r.sold, revenue: a.revenue + r.revenue }), { qty: 0, value: 0, sold: 0, revenue: 0 });
  const cats = [...new Set(PRODUCTS.map((p) => p.category))];
  const th = (key: SortKey, label: string, cls = '') => (
    <th className={`sortable ${cls}`} onClick={() => setSort((s) => ({ key, dir: s.key === key ? (-s.dir as 1 | -1) : 1 }))}>
      {label} {sort.key === key ? (sort.dir === 1 ? '▲' : '▼') : ''}
    </th>
  );

  return (
    <div className="card">
      <div className="filters">
        <input className="search" placeholder="🔍 Поиск товара…" value={search} onChange={(e) => setSearch(e.target.value)} />
        <select value={store} onChange={(e) => setStore(e.target.value)}>
          <option value="all">Все точки</option>
          {game.stores.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
        <select value={cat} onChange={(e) => setCat(e.target.value)}>
          <option value="all">Все категории</option>
          {cats.map((c) => <option key={c}>{c}</option>)}
        </select>
        <label className="check">
          <input type="checkbox" checked={lowOnly} onChange={(e) => setLowOnly(e.target.checked)} /> Только где остаток меньше дневного прогноза
        </label>
      </div>
      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              {th('name', 'Товар')}
              <th>Точка</th>
              {th('qty', 'Остаток', 'num')}
              {th('price', 'Цена продажи', 'num')}
              <th className="num">Ср. себест.</th>
              {th('margin', 'Наценка', 'num')}
              {th('value', 'Запас по себест.', 'num')}
              {th('forecast', 'Прогноз/день', 'num')}
              {th('sold', 'Продано', 'num')}
              {th('revenue', 'Выручка', 'num')}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.key} className={r.it.qty === 0 ? 'row-bad' : r.it.qty < r.forecast ? 'row-warn' : ''}>
                <td>{r.p.emoji} {r.p.name} <span className="muted small">{r.p.category}</span></td>
                <td className="small">{r.store.name}</td>
                <td className="num">
                  <b>{r.it.qty}</b> <span className="muted small">/ {r.cap}</span>
                </td>
                <td className="num">
                  <input
                    className="cell-input"
                    type="number"
                    defaultValue={r.it.price}
                    key={r.it.price}
                    onBlur={(e) => {
                      const v = Number(e.target.value);
                      if (v > 0 && v !== r.it.price) act((d) => setPrice(d, r.store.id, r.p.id, v));
                    }}
                  />
                </td>
                <td className="num">{r.it.avgCost ? fmt(r.it.avgCost) : '—'}</td>
                <td className="num">{fmt(r.margin)}</td>
                <td className="num">{fmt(r.value)}</td>
                <td className="num">{r.forecast.toFixed(1)}</td>
                <td className="num">{r.sold}</td>
                <td className="num">{fmt(r.revenue)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <td colSpan={2}>Итого по фильтру: {rows.length} позиций</td>
              <td className="num">{totals.qty}</td>
              <td colSpan={3} />
              <td className="num">{fmt(totals.value)}</td>
              <td />
              <td className="num">{totals.sold}</td>
              <td className="num">{fmt(totals.revenue)}</td>
            </tr>
          </tfoot>
        </table>
      </div>
      <p className="small muted">
        Цену можно поменять прямо в таблице (сохраняется при выходе из поля). «Продано» и «Выручка» посчитаны из журнала операций, поэтому совпадают с отчётом.
      </p>
    </div>
  );
}
