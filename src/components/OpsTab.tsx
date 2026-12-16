import { useEffect, useMemo, useState } from 'react';
import { useGame } from '../game';
import { PRODUCTS, productById } from '../engine/config';
import { fmt } from '../engine/engine';
import { filterOps, periodTotals } from '../engine/reports';
import type { OpType } from '../engine/types';
import { OP_LABELS, OpItemsCell, Pager, SOURCE_LABELS, storeName } from './common';

const PAGE = 50;

export function OpsTab({ focusOpId, clearFocus }: { focusOpId: number | null; clearFocus: () => void }) {
  const { game } = useGame();
  const [search, setSearch] = useState('');
  const [types, setTypes] = useState<OpType[]>([]);
  const [store, setStore] = useState('all');
  const [source, setSource] = useState('all');
  const [product, setProduct] = useState('all');
  const [dayFrom, setDayFrom] = useState('');
  const [dayTo, setDayTo] = useState('');
  const [page, setPage] = useState(0);

  const filtered = useMemo(
    () =>
      filterOps(
        game.ops,
        { search, types, storeId: store, source, productId: product, dayFrom: dayFrom ? Number(dayFrom) : undefined, dayTo: dayTo ? Number(dayTo) : undefined },
        (id) => productById(id).name,
      ),
    [game.ops, search, types, store, source, product, dayFrom, dayTo],
  );
  const sorted = useMemo(() => [...filtered].reverse(), [filtered]); // новые сверху
  const pages = Math.max(1, Math.ceil(sorted.length / PAGE));
  useEffect(() => setPage(0), [search, types, store, source, product, dayFrom, dayTo]);

  // Переход к конкретной операции (из ленты событий или журнала автоматизации)
  useEffect(() => {
    if (focusOpId == null) return;
    setSearch('');
    setTypes([]);
    setStore('all');
    setSource('all');
    setProduct('all');
    setDayFrom('');
    setDayTo('');
    const idx = game.ops.length - 1 - game.ops.findIndex((o) => o.id === focusOpId);
    setTimeout(() => {
      setPage(Math.floor(idx / PAGE));
      setTimeout(() => document.getElementById(`op-${focusOpId}`)?.scrollIntoView({ block: 'center', behavior: 'smooth' }), 50);
    }, 0);
    const t = setTimeout(clearFocus, 4000);
    return () => clearTimeout(t);
  }, [focusOpId]); // eslint-disable-line react-hooks/exhaustive-deps

  const t = periodTotals(filtered);
  const toggleType = (tp: OpType) => setTypes((x) => (x.includes(tp) ? x.filter((y) => y !== tp) : [...x, tp]));
  const pageRows = sorted.slice(page * PAGE, page * PAGE + PAGE);

  return (
    <div className="card">
      <div className="filters">
        <input className="search" placeholder="🔍 Поиск: №, товар, примечание, правило…" value={search} onChange={(e) => setSearch(e.target.value)} />
        <select value={store} onChange={(e) => setStore(e.target.value)}>
          <option value="all">Все точки</option>
          {game.stores.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
        <select value={source} onChange={(e) => setSource(e.target.value)}>
          <option value="all">Любой источник</option>
          {Object.entries(SOURCE_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
        <select value={product} onChange={(e) => setProduct(e.target.value)}>
          <option value="all">Любой товар</option>
          {PRODUCTS.map((p) => <option key={p.id} value={p.id}>{p.emoji} {p.name}</option>)}
        </select>
        <span className="row-tight">
          <input className="day-input" type="number" min={1} placeholder="день с" value={dayFrom} onChange={(e) => setDayFrom(e.target.value)} />
          <input className="day-input" type="number" min={1} placeholder="по" value={dayTo} onChange={(e) => setDayTo(e.target.value)} />
        </span>
      </div>
      <div className="chips">
        {(Object.keys(OP_LABELS) as OpType[]).map((tp) => (
          <button key={tp} className={`chip type-${tp} ${types.includes(tp) ? 'active' : ''}`} onClick={() => toggleType(tp)}>
            {OP_LABELS[tp]}
          </button>
        ))}
        {types.length > 0 && <button className="link" onClick={() => setTypes([])}>сбросить типы</button>}
      </div>

      <div className="sum-strip">
        <span>Найдено: <b>{filtered.length.toLocaleString('ru-RU')}</b></span>
        <span>Σ движения денег: <b className={t.cashFlow >= 0 ? 'good-text' : 'bad-text'}>{fmt(t.cashFlow)}</b></span>
        <span>Продажи: <b>{fmt(t.revenue)}</b> ({t.unitsSold} шт)</span>
        <span>Поставки: <b>{fmt(t.purchases)}</b> ({t.unitsBought} шт)</span>
        <span>Расходы: <b>{fmt(t.rent + t.salary)}</b></span>
        <span>Выводы: <b>{fmt(t.withdrawals)}</b></span>
      </div>

      <div className="table-wrap">
        <table className="table ops">
          <thead>
            <tr>
              <th>№</th>
              <th>День</th>
              <th>Тип</th>
              <th>Точка</th>
              <th>Товары (остаток до→после)</th>
              <th className="num">Сумма</th>
              <th className="num">Касса до → после</th>
              <th>Источник</th>
              <th>Примечание</th>
            </tr>
          </thead>
          <tbody>
            {pageRows.map((o) => (
              <tr key={o.id} id={`op-${o.id}`} className={focusOpId === o.id ? 'row-focus' : ''}>
                <td className="muted">#{o.id}</td>
                <td>{o.day}</td>
                <td><span className={`badge type-${o.type}`}>{OP_LABELS[o.type]}</span></td>
                <td className="small">{storeName(game.stores, o.storeId)}</td>
                <td><OpItemsCell op={o} /></td>
                <td className={`num ${o.amount >= 0 ? 'good-text' : 'bad-text'}`}>
                  {o.amount >= 0 ? '+' : ''}{fmt(o.amount)}
                </td>
                <td className="num small">{fmt(o.cashBefore)} → <b>{fmt(o.cashAfter)}</b></td>
                <td className="small">
                  {o.source === 'auto' ? <span className="badge auto">⚙️ {o.ruleId}</span> : SOURCE_LABELS[o.source]}
                  {o.sim && <span className="badge sim">ген.</span>}
                </td>
                <td className="small">{o.note}</td>
              </tr>
            ))}
            {pageRows.length === 0 && (
              <tr><td colSpan={9} className="muted center">Ничего не найдено</td></tr>
            )}
          </tbody>
        </table>
      </div>
      <Pager page={page} pages={pages} onPage={setPage} />
      <p className="small muted">
        Журнал только дополняется: операции не редактируются и не удаляются. Сумма «Σ движения денег» по всем операциям без фильтров равна кассе бизнеса ({fmt(game.cash)}).
      </p>
    </div>
  );
}
