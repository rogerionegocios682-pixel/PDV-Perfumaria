import React from 'react';

/** Logomarca PDV Gestão — Herculano Gestor: monograma H com barra dourada de crescimento. */
export const BrandMark: React.FC<{ className?: string }> = ({ className = 'h-10 w-10' }) => (
  <svg viewBox="0 0 512 512" className={className} role="img" aria-label="PDV Gestão — Herculano Gestor">
    <defs>
      <linearGradient id="hg-g" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="#8a4b2a" />
        <stop offset="1" stopColor="#3d2012" />
      </linearGradient>
    </defs>
    <rect width="512" height="512" rx="112" fill="url(#hg-g)" />
    <rect x="26" y="26" width="460" height="460" rx="92" fill="none" stroke="#d9a441" strokeOpacity=".65" strokeWidth="4" />
    <rect x="138" y="124" width="64" height="264" rx="14" fill="#fff7ec" />
    <rect x="310" y="124" width="64" height="264" rx="14" fill="#fff7ec" />
    <polygon points="176,292 374,196 374,252 176,348" fill="#d9a441" />
    <polygon points="330,176 398,176 374,244" fill="#d9a441" />
  </svg>
);

export const BrandLogo: React.FC<{ dark?: boolean; compact?: boolean }> = ({ dark = false, compact = false }) => (
  <span className="inline-flex items-center gap-3">
    <BrandMark className={compact ? 'h-9 w-9 shrink-0' : 'h-12 w-12 shrink-0'} />
    <span className="leading-tight">
      <span className={`block font-serif font-bold ${compact ? 'text-base' : 'text-2xl'} ${dark ? 'text-[#fff7ec]' : 'text-stone-900'}`}>PDV Gestão</span>
      <span className={`block text-[10px] font-bold uppercase tracking-[0.28em] ${dark ? 'text-[#d9a441]' : 'text-[#8a4b2a]'}`}>Herculano Gestor</span>
    </span>
  </span>
);

/** Logo da loja enviada em Configurações; sem envio, mantém a marca Herculano. */
export const StoreLogo: React.FC<{
  logoDataUrl?: string;
  storeName?: string;
  className?: string;
}> = ({ logoDataUrl, storeName, className = 'h-10 w-10' }) =>
  logoDataUrl ? (
    <img
      src={logoDataUrl}
      alt={storeName ? `Logomarca de ${storeName}` : 'Logomarca da loja'}
      className={`${className} rounded-lg object-contain bg-white`}
    />
  ) : (
    <BrandMark className={className} />
  );
