import React, { useEffect, useId, useRef, useState } from 'react';

// Marca Grownow. O robozinho laranja é o ícone (menu, telas pequenas, favicon);
// o logo completo (public/marca/grownow-logo.png) vai onde o nome aparece por extenso.
export const COR_DA_MARCA = '#ED411A';
const AMARELO = '#ffd166';

/** Ícone da marca: a cabeça do robô laranja. Pisca de vez em quando e, no modo hero, segue o mouse com os olhos. */
export function GrownowLogo({
  size = 42,
  onClick,
  title = 'Grownow',
  className = '',
  hero = false,
}: {
  size?: number;
  onClick?: () => void;
  title?: string;
  className?: string;
  hero?: boolean;
}) {
  const id = useId().replace(/:/g, '');
  const ref = useRef<HTMLDivElement | null>(null);
  const [olhar, setOlhar] = useState({ x: 0, y: 0 });
  const [piscando, setPiscando] = useState(false);

  useEffect(() => {
    let t = 0;
    const agenda = () => {
      t = window.setTimeout(() => {
        setPiscando(true);
        window.setTimeout(() => setPiscando(false), 140);
        agenda();
      }, 3200 + Math.random() * 3000);
    };
    agenda();
    return () => window.clearTimeout(t);
  }, []);

  useEffect(() => {
    if (!hero) return;
    const mover = (e: MouseEvent) => {
      const r = ref.current?.getBoundingClientRect();
      if (!r) return;
      const dx = e.clientX - (r.left + r.width / 2);
      const dy = e.clientY - (r.top + r.height / 2);
      const d = Math.hypot(dx, dy) || 1;
      const f = Math.min(1, d / 240);
      setOlhar({ x: (dx / d) * 2.6 * f, y: (dy / d) * 2.6 * f });
    };
    window.addEventListener('mousemove', mover, { passive: true });
    return () => window.removeEventListener('mousemove', mover);
  }, [hero]);

  return (
    <div
      ref={ref}
      className={['gn-logo', hero ? 'gn-logo-hero' : '', className].filter(Boolean).join(' ')}
      role={onClick ? 'button' : 'img'}
      aria-label={title}
      tabIndex={onClick ? 0 : undefined}
      title={title}
      onClick={onClick}
      onKeyDown={(e) => e.key === 'Enter' && onClick?.()}
      style={{ width: size, height: size, flexShrink: 0, cursor: onClick ? 'pointer' : 'default', display: 'grid', placeItems: 'center' }}
    >
      <svg width={size} height={size} viewBox="0 0 48 48" fill="none" aria-hidden="true">
        <defs>
          <linearGradient id={`${id}-c`} x1="4" y1="4" x2="44" y2="44" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#ff8a5c" />
            <stop offset="55%" stopColor={COR_DA_MARCA} />
            <stop offset="100%" stopColor="#b8300f" />
          </linearGradient>
          <linearGradient id={`${id}-v`} x1="10" y1="14" x2="38" y2="34" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#1d0f0a" />
            <stop offset="100%" stopColor="#33180f" />
          </linearGradient>
        </defs>
        <g className="gn-logo-antena">
          <path d="M24 3v5" stroke={AMARELO} strokeWidth="3" strokeLinecap="round" />
          <circle cx="24" cy="3.5" r="2.5" fill={AMARELO} />
        </g>
        <rect x="4" y="8" width="40" height="36" rx="14" fill={`url(#${id}-c)`} />
        <rect x="9" y="15" width="30" height="20" rx="9" fill={`url(#${id}-v)`} />
        <g transform={`translate(${olhar.x.toFixed(2)}, ${olhar.y.toFixed(2)})`}>
          {piscando ? (
            <>
              <rect x="14.5" y="24" width="6.5" height="2" rx="1" fill={AMARELO} />
              <rect x="27" y="24" width="6.5" height="2" rx="1" fill={AMARELO} />
            </>
          ) : (
            <>
              <rect x="15" y="20.5" width="5.5" height="8.5" rx="2.75" fill={AMARELO} />
              <rect x="27.5" y="20.5" width="5.5" height="8.5" rx="2.75" fill={AMARELO} />
              <circle cx="16.8" cy="22.8" r="1.1" fill="#fff" />
              <circle cx="29.3" cy="22.8" r="1.1" fill="#fff" />
            </>
          )}
        </g>
      </svg>
    </div>
  );
}

/** Logo completo, com o nome. A altura manda; a largura acompanha (proporção 2954 × 610). */
export function GrownowMarca({ altura = 22, className = '' }: { altura?: number; className?: string }) {
  return <img src="/marca/grownow-logo.png" alt="Grownow" height={altura} width={Math.round((altura * 2954) / 610)} className={['gn-marca', className].filter(Boolean).join(' ')} />;
}
