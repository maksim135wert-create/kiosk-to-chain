import { useMemo } from 'react';
import { useGame } from '../game';
import { STAGES, STORE_TYPES } from '../engine/config';
import { expand, fmt, nextStepInfo, notify } from '../engine/engine';
import { periodTotals } from '../engine/reports';
import type { StageId } from '../engine/types';

const ORDER: StageId[] = ['kiosk', 'shop', 'chain'];

export function GrowthTab() {
  const { game, act } = useGame();
  const next = nextStepInfo(game);
  const cur = ORDER.indexOf(game.stage);
  const byStore = useMemo(
    () => Object.fromEntries(game.stores.map((s) => [s.id, periodTotals(game.ops.filter((o) => o.storeId === s.id))])),
    [game.ops, game.stores],
  );

  return (
    <div className="growth">
      <div className="stages">
        {ORDER.map((id, i) => {
          const st = STAGES[id];
          return (
            <div key={id} className={`stage ${i < cur ? 'done' : i === cur ? 'current' : 'future'}`}>
              <div className="stage-emoji">{st.emoji}</div>
              <div className="stage-title">{st.label} {i === cur && <span className="pill">вы здесь</span>}</div>
              <ul>
                {st.unlocks.map((u) => <li key={u}>{u}</li>)}
              </ul>
            </div>
          );
        })}
      </div>

      {next ? (
        <div className="card next-card">
          <div className="card-title">🚀 {next.title}</div>
          <p className="small muted">
            Стоимость: <b>{fmt(next.cost)}</b> — спишется из кассы операцией «Вложение». Требование к деньгам включает запас на закупку товара, чтобы после расширения
            было чем заполнить новые полки.
          </p>
          {next.reqs.map((r) => (
            <div key={r.label} className="req">
              <div className="req-row">
                <span>{r.met ? '✅' : '⬜'} {r.label}</span>
                <span>{fmt(r.current)} / {fmt(r.target)}</span>
              </div>
              <div className="bar"><div style={{ width: `${Math.min(100, Math.max(0, (r.current / r.target) * 100))}%` }} /></div>
            </div>
          ))}
          <button
            className="btn primary big"
            disabled={!next.available}
            onClick={() =>
              act((d) => {
                const r = expand(d);
                if (!r.ok) notify(d, 'error', r.error!);
              })
            }
          >
            {next.available ? `Расшириться за ${fmt(next.cost)}` : 'Условия ещё не выполнены'}
          </button>
          {game.dayState.inProgress && <p className="small muted">Расширение возможно только между днями.</p>}
        </div>
      ) : (
        <div className="card"><b>🏆 Максимальная сеть построена!</b> Дальше — оптимизируйте цены и правила.</div>
      )}

      <div className="card">
        <div className="card-title">🏬 Ваши точки</div>
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr><th>Точка</th><th>Формат</th><th className="num">Открыта</th><th className="num">Довольство</th><th className="num">Выручка всего</th><th className="num">Результат всего</th><th className="num">Расходы в день</th></tr>
            </thead>
            <tbody>
              {game.stores.map((s) => {
                const t = byStore[s.id];
                const cfg = STORE_TYPES[s.type];
                return (
                  <tr key={s.id}>
                    <td>{s.name}</td>
                    <td>{cfg.label}</td>
                    <td className="num">день {s.openedDay}</td>
                    <td className="num">{Math.round(s.satisfaction * 100)}%</td>
                    <td className="num">{fmt(t.revenue)}</td>
                    <td className={`num ${t.result < 0 ? 'bad-text' : 'good-text'}`}>{fmt(t.result)}</td>
                    <td className="num">{fmt(cfg.rent + cfg.salary)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <p className="small muted">Довольство падает, когда покупатель не находит товар, и растёт при удачных покупках. От него зависит, сколько людей придёт завтра.</p>
      </div>
    </div>
  );
}
