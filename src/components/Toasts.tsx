import { useEffect, useRef, useState } from 'react';
import { useGame } from '../game';
import type { Notice } from '../engine/types';

// Всплывающие уведомления о новых событиях (данные — game.notices)
export function Toasts() {
  const { game } = useGame();
  const seen = useRef(game.notices.length ? game.notices[game.notices.length - 1].id : 0);
  const [shown, setShown] = useState<Notice[]>([]);

  useEffect(() => {
    const fresh = game.notices.filter((n) => n.id > seen.current);
    if (!fresh.length) return;
    seen.current = fresh[fresh.length - 1].id;
    setShown((s) => [...s, ...fresh].slice(-4));
    const ids = fresh.map((n) => n.id);
    // Таймер не отменяется при следующих уведомлениях — каждое живёт своё время
    window.setTimeout(() => setShown((s) => s.filter((n) => !ids.includes(n.id))), fresh.some((n) => n.kind === 'error') ? 7000 : 4500);
  }, [game.notices]);

  return (
    <div className="toasts" aria-live="polite">
      {shown.map((n) => (
        <div key={n.id} className={`toast toast-${n.kind}`} onClick={() => setShown((s) => s.filter((x) => x.id !== n.id))}>
          {n.text}
        </div>
      ))}
    </div>
  );
}
