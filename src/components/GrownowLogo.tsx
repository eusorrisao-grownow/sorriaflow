import React from 'react';

// Marca Grownow. A estrela (o "o" de "now") serve de ícone em espaço quadrado;
// o logo completo (public/marca/grownow-logo.png) vai onde o nome aparece por extenso.
export const COR_DA_MARCA = '#ED411A';

const ESTRELA =
  '24,1.5 29.22,7.93 37.23,5.8 37.67,14.07 45.4,17.05 40.9,24 45.4,30.95 37.67,33.93 37.23,42.2 29.22,40.07 24,46.5 18.78,40.07 10.77,42.2 10.33,33.93 2.6,30.95 7.1,24 2.6,17.05 10.33,14.07 10.77,5.8 18.78,7.93';

/** Ícone da marca (a estrela). */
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
  return (
    <div
      className={['gn-logo', hero ? 'gn-logo-hero' : '', className].filter(Boolean).join(' ')}
      role={onClick ? 'button' : 'img'}
      aria-label={title}
      tabIndex={onClick ? 0 : undefined}
      title={title}
      onClick={onClick}
      onKeyDown={(e) => e.key === 'Enter' && onClick?.()}
      style={{ width: size, height: size, flexShrink: 0, cursor: onClick ? 'pointer' : 'default', display: 'grid', placeItems: 'center' }}
    >
      <svg width={size} height={size} viewBox="0 0 48 48" aria-hidden="true">
        <polygon className="gn-logo-estrela" fill={COR_DA_MARCA} points={ESTRELA} />
      </svg>
    </div>
  );
}

/** Logo completo, com o nome. A altura manda; a largura acompanha (proporção 2954 × 610). */
export function GrownowMarca({ altura = 22, className = '' }: { altura?: number; className?: string }) {
  return <img src="/marca/grownow-logo.png" alt="Grownow" height={altura} width={Math.round((altura * 2954) / 610)} className={['gn-marca', className].filter(Boolean).join(' ')} />;
}
