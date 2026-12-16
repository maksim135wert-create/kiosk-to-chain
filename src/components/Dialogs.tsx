import { useState, type ReactNode } from 'react';
import { useGame } from '../game';
import { fmt, invest, notify, simulateDays, withdraw } from '../engine/engine';

function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  return (
    <div className="modal-bg" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-label={title}>
        <div className="modal-head">
          <b>{title}</b>
          <button className="link" onClick={onClose} aria-label="Закрыть">✕</button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function SimulateDialog({ onClose, afterRun }: { onClose: () => void; afterRun: () => void }) {
  const { game, act } = useGame();
  const [days, setDays] = useState(7);
  const auto = game.rules.filter((r) => r.enabled).length;
  return (
    <Modal title="⏩ Сгенерировать поток операций" onClose={onClose}>
      <p className="small">
        Игра мгновенно проведёт несколько дней подряд: придут покупатели, спишутся аренда и зарплата, сработают ваши правила автозаказа, обновится прогноз спроса.
        Все операции попадут в журнал с пометкой «ген.».
      </p>
      {auto === 0 && (
        <div className="hint-box warn">
          ⚠️ У вас нет включённых правил автозаказа. Без них полки быстро опустеют — покупатели будут уходить ни с чем, а аренда продолжит списываться.
        </div>
      )}
      <label className="field">
        <span>Сколько дней</span>
        <div className="row-tight">
          {[3, 7, 14, 30].map((n) => (
            <button key={n} className={days === n ? 'chip active' : 'chip'} onClick={() => setDays(n)}>{n}</button>
          ))}
          <input type="number" min={1} max={120} value={days} onChange={(e) => setDays(Math.min(120, Math.max(1, Math.floor(Number(e.target.value)))))} />
        </div>
      </label>
      <p className="small muted">
        Ориентир: ≈{Math.round(game.stores.reduce((a, s) => a + (s.type === 'kiosk' ? 13 : 30), 0) * days).toLocaleString('ru-RU')} продаж плюс расходы и автозаказы.
      </p>
      <div className="modal-actions">
        <button className="btn" onClick={onClose}>Отмена</button>
        <button
          className="btn primary"
          onClick={() => {
            act((d) => simulateDays(d, days));
            onClose();
            afterRun();
          }}
        >
          Провести {days} дн.
        </button>
      </div>
    </Modal>
  );
}

export function MoneyDialog({ onClose }: { onClose: () => void }) {
  const { game, act } = useGame();
  const [amount, setAmount] = useState(Math.max(0, Math.floor(game.cash * 0.2)));
  return (
    <Modal title="💰 Деньги владельца" onClose={onClose}>
      <div className="money-split">
        <div className="money-box">
          <div className="muted small">Касса бизнеса</div>
          <div className="big-num">{fmt(game.cash)}</div>
          <div className="small muted">на товар, аренду, расширение</div>
        </div>
        <div className="money-arrow">⇄</div>
        <div className="money-box owner">
          <div className="muted small">Кошелёк владельца</div>
          <div className="big-num">{fmt(game.ownerWallet)}</div>
          <div className="small muted">ваш личный доход</div>
        </div>
      </div>
      <p className="small">
        Забранные деньги уходят из кассы операцией «Вывод владельцу». Это не расход магазина и не уменьшает результат периода, но после вывода на закупки останется меньше.
      </p>
      <label className="field">
        <span>Сумма</span>
        <div className="row-tight">
          <input type="number" min={1} value={amount} onChange={(e) => setAmount(Math.max(0, Math.floor(Number(e.target.value))))} />
          <button className="chip" onClick={() => setAmount(Math.max(0, Math.floor(game.cash * 0.1)))}>10%</button>
          <button className="chip" onClick={() => setAmount(Math.max(0, Math.floor(game.cash * 0.5)))}>50%</button>
        </div>
      </label>
      <div className="modal-actions">
        <button
          className="btn"
          disabled={amount <= 0 || amount > game.ownerWallet}
          title="Вернуть личные деньги в бизнес"
          onClick={() =>
            act((d) => {
              const r = invest(d, amount);
              if (!r.ok) notify(d, 'error', r.error!);
            })
          }
        >
          ← Вложить в бизнес
        </button>
        <button
          className="btn owner"
          disabled={amount <= 0 || amount > game.cash}
          onClick={() =>
            act((d) => {
              const r = withdraw(d, amount);
              if (!r.ok) notify(d, 'error', r.error!);
            })
          }
        >
          Забрать себе →
        </button>
      </div>
    </Modal>
  );
}
