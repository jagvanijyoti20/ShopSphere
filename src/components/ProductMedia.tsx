import { useState } from 'react';
import type { GarmentMotif, Product, VisualTone } from '../types.ts';

interface ProductMediaProps {
  product: Pick<
    Product,
    'name' | 'brand' | 'color' | 'imageUrl' | 'imagePosition' | 'visualTone' | 'garmentMotif'
  >;
  className?: string;
}

const TONE_MAP: Record<VisualTone, { bg: string; stroke: string; fill: string; text: string }> = {
  sand: { bg: '#EFEAE2', stroke: '#8C7B65', fill: '#E3DACB', text: '#574B3D' },
  slate: { bg: '#E6EAEE', stroke: '#2C4152', fill: '#D5DCE3', text: '#243544' },
  espresso: { bg: '#EDE7E2', stroke: '#5C4033', fill: '#DFD4CA', text: '#422D23' },
  graphite: { bg: '#EAECEE', stroke: '#32363E', fill: '#D8DCE2', text: '#23262B' },
};

function EditorialMotif({ motif, tone }: { motif: GarmentMotif; tone: VisualTone }) {
  const palette = TONE_MAP[tone];
  return (
    <div
      className="flex h-full w-full flex-col items-center justify-between p-6 select-none"
      style={{ backgroundColor: palette.bg }}
    >
      <div className="w-full flex items-center justify-between text-[11px] tracking-[0.08em] uppercase" style={{ color: palette.text }}>
        <span>Studio Plate</span>
        <span>{tone}</span>
      </div>

      <div className="flex flex-1 items-center justify-center w-full">
        {motif === 'tunic' && (
          <svg viewBox="0 0 180 220" className="w-40 h-48" fill="none" aria-hidden="true">
            <path
              d="M66 26L44 42L24 102L46 110L56 76L44 196H136L124 76L134 110L156 102L136 42L114 26L90 42L66 26Z"
              fill={palette.fill}
              stroke={palette.stroke}
              strokeWidth="1.5"
              strokeLinejoin="round"
            />
            <path d="M90 42V196" stroke={palette.stroke} strokeWidth="1" strokeDasharray="3 4" opacity="0.55" />
            <path d="M74 196L70 112M106 196L110 112" stroke={palette.stroke} strokeWidth="1" opacity="0.4" />
            <path d="M68 26Q90 36 112 26" stroke={palette.stroke} strokeWidth="1.5" />
          </svg>
        )}
        {motif === 'polo' && (
          <svg viewBox="0 0 180 200" className="w-40 h-44" fill="none" aria-hidden="true">
            <path
              d="M64 28L38 42L16 86L46 100L56 78V176H124V78L134 100L164 86L142 42L116 28L90 48L64 28Z"
              fill={palette.fill}
              stroke={palette.stroke}
              strokeWidth="1.5"
              strokeLinejoin="round"
            />
            <path d="M64 28L78 52L90 48L102 52L116 28" stroke={palette.stroke} strokeWidth="1.4" strokeLinejoin="round" />
            <path d="M90 48V86" stroke={palette.stroke} strokeWidth="1.4" />
            <circle cx="90" cy="61" r="2" fill={palette.stroke} />
            <circle cx="90" cy="73" r="2" fill={palette.stroke} />
          </svg>
        )}
        {motif === 'loafer' && (
          <svg viewBox="0 0 220 140" className="w-48 h-32" fill="none" aria-hidden="true">
            <path
              d="M28 96H194C198 84 192 74 176 70L128 60L104 38C92 48 64 56 42 52C32 66 24 80 28 96Z"
              fill={palette.fill}
              stroke={palette.stroke}
              strokeWidth="1.6"
              strokeLinejoin="round"
            />
            <path d="M26 96H196V106C196 108 194 110 192 110H78L72 104H30C27 104 26 102 26 100V96Z" stroke={palette.stroke} strokeWidth="1.5" fill={palette.bg} />
            <path d="M96 58L128 66L122 80L92 72L96 58Z" stroke={palette.stroke} strokeWidth="1.2" />
            <path d="M126 68C144 74 166 80 184 82" stroke={palette.stroke} strokeWidth="1" opacity="0.5" strokeDasharray="3 3" />
          </svg>
        )}
        {motif === 'watch' && (
          <svg viewBox="0 0 160 220" className="w-36 h-48" fill="none" aria-hidden="true">
            <rect x="62" y="16" width="36" height="58" rx="2" fill={palette.fill} stroke={palette.stroke} strokeWidth="1.4" />
            <rect x="62" y="146" width="36" height="58" rx="2" fill={palette.fill} stroke={palette.stroke} strokeWidth="1.4" />
            <circle cx="80" cy="110" r="46" fill={palette.bg} stroke={palette.stroke} strokeWidth="1.8" />
            <circle cx="80" cy="110" r="39" fill={palette.fill} stroke={palette.stroke} strokeWidth="0.9" />
            <path d="M80 77V83M80 137V143M47 110H53M107 110H113" stroke={palette.stroke} strokeWidth="1.4" />
            <path d="M80 110L80 86M80 110L98 118" stroke={palette.stroke} strokeWidth="1.6" strokeLinecap="round" />
            <circle cx="80" cy="110" r="2.8" fill={palette.stroke} />
            <rect x="125" y="104" width="6" height="12" rx="1" fill={palette.stroke} />
          </svg>
        )}
      </div>

      <div className="w-full text-center border-t border-black/10 pt-3">
        <p className="font-display text-lg font-semibold leading-tight" style={{ color: palette.text }}>
          {productLabelFallback(motif)}
        </p>
      </div>
    </div>
  );
}

function productLabelFallback(motif: GarmentMotif): string {
  switch (motif) {
    case 'tunic':
      return 'Handloom Chanderi';
    case 'polo':
      return 'Supima Knit 240 GSM';
    case 'loafer':
      return 'Box Calfskin Welt';
    case 'watch':
      return 'Sapphire 38 mm';
  }
}

export function ProductMedia({ product, className = '' }: ProductMediaProps) {
  const [failed, setFailed] = useState(false);

  if (product.imageUrl && !failed) {
    return (
      <div className={`relative overflow-hidden bg-[#F3F2EF] ${className}`}>
        <img
          src={product.imageUrl}
          alt={`${product.brand} ${product.name}`}
          referrerPolicy="no-referrer"
          onError={() => setFailed(true)}
          className={`h-full w-full object-cover transition-transform duration-500 ease-out group-hover:scale-[1.03] ${
            product.imagePosition === 'center' ? 'object-center' : 'object-top'
          }`}
        />
      </div>
    );
  }

  return (
    <div className={`relative overflow-hidden ${className}`}>
      <EditorialMotif
        motif={product.garmentMotif || 'tunic'}
        tone={product.visualTone || 'sand'}
      />
    </div>
  );
}
