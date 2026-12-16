import { useState } from 'react';
import { useGame } from '../game';
import { productById } from '../engine/config';
import type { OpType, Operation } from '../engine/types';

export function StoreSwitcher({ value, onChange, allowAll }: { value: string; onChange: (id: string) => void; allowAll?: boolean }) {
  const { game } = useGame();
  if (game.stores.length === 1 && !allowAll) return <div className="store-name">{game.stores[0].name}</div>;
  return (
    <div className="chips">
      {allowAll && (
        <button className={value === 'all' ? 'chip active' : 'chip'} onClick={() => onChange('all')}>
          Все точки
        </button>
      )}
      {game.stores.map((s) => (
        <button key={s.id} className={value === s.id ? 'chip active' : 'chip'} onClick={() => onChange(s.id)}>
          {s.type === 'kiosk' ? '🛖' : '🏪'} {s.name}
        </button>
      ))}
    </div>
  );
}

export const OP_LABELS: Record<OpType, string> = {
  capital: 'Капитал',
  purchase: 'Поставка',
  sale: 'Продажа',
  expense: 'Расход',
  investment: 'Вложение',
  withdrawal: 'Вывод владельцу',
};

export const SOURCE_LABELS: Record<string, string> = {
  manual: 'Игрок',
  auto: 'Автоматизация',
  customer: 'Покупатель',
  system: 'Система',
  sim: 'Генератор',
};

export function OpItemsCell({ op }: { op: Operation }) {
  if (!op.items.length) return <span className="muted">—</span>;
  return (
    <div className="op-items">
      {op.items.map((i) => (
        <span key={i.productId} title={productById(i.productId).name}>
          {productById(i.productId).emoji} {op.type === 'sale' ? '−' : '+'}
          {i.qty} <span className="muted">({i.stockBefore}→{i.stockAfter})</span>
        </span>
      ))}
    </div>
  );
}

export function Pager({ page, pages, onPage }: { page: number; pages: number; onPage: (p: number) => void }) {
  if (pages <= 1) return null;
  return (
    <div className="pager">
      <button className="btn small" disabled={page === 0} onClick={() => onPage(0)}>
        «
      </button>
      <button className="btn small" disabled={page === 0} onClick={() => onPage(page - 1)}>
        ‹
      </button>
      <span>
        стр. {page + 1} из {pages}
      </span>
      <button className="btn small" disabled={page >= pages - 1} onClick={() => onPage(page + 1)}>
        ›
      </button>
      <button className="btn small" disabled={page >= pages - 1} onClick={() => onPage(pages - 1)}>
        »
      </button>
    </div>
  );
}

export const storeName = (stores: { id: string; name: string }[], id: string | null) =>
  id ? stores.find((s) => s.id === id)?.name ?? id : 'Бизнес целиком';

/** Кнопка с подтверждением внутри страницы (window.confirm блокируется в некоторых окружениях). */
export function ConfirmButton({ className, label, question, onConfirm }: { className?: string; label: string; question: string; onConfirm: () => void }) {
  const [ask, setAsk] = useState(false);
  if (!ask)
    return (
      <button className={className} onClick={() => setAsk(true)}>
        {label}
      </button>
    );
  return (
    <span className="confirm">
      <span className="small">{question}</span>
      <button className="btn small danger" onClick={() => { setAsk(false); onConfirm(); }}>Да</button>
      <button className="btn small" onClick={() => setAsk(false)}>Нет</button>
    </span>
  );
}
