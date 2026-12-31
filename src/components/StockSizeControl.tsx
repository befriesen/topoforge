import { useEffect, useRef, useState } from 'react';
import { MAX_STOCK_MM, MIN_STOCK_MM } from '../core/defaults';

interface StockSizeControlProps {
  idPrefix: string;
  widthMm: number;
  depthMm: number;
  onChange: (widthMm: number, depthMm: number) => void;
}

function clampDim(val: number): number {
  return Math.max(MIN_STOCK_MM, Math.min(MAX_STOCK_MM, Math.round(val)));
}

export function StockSizeControl({
  idPrefix,
  widthMm,
  depthMm,
  onChange,
}: StockSizeControlProps) {
  const [wDraft, setWDraft] = useState(String(widthMm));
  const [dDraft, setDDraft] = useState(String(depthMm));
  const focusedFieldRef = useRef<'w' | 'd' | null>(null);
  const wTimerRef = useRef<number | null>(null);
  const dTimerRef = useRef<number | null>(null);
  const latestDimsRef = useRef({ widthMm, depthMm, onChange });
  latestDimsRef.current = { widthMm, depthMm, onChange };

  useEffect(() => {
    if (focusedFieldRef.current !== 'w') {
      setWDraft(String(widthMm));
    }
  }, [widthMm]);

  useEffect(() => {
    if (focusedFieldRef.current !== 'd') {
      setDDraft(String(depthMm));
    }
  }, [depthMm]);

  useEffect(() => {
    return () => {
      if (wTimerRef.current !== null) window.clearTimeout(wTimerRef.current);
      if (dTimerRef.current !== null) window.clearTimeout(dTimerRef.current);
    };
  }, []);

  const handleWidthDraft = (raw: string) => {
    setWDraft(raw);
    if (wTimerRef.current !== null) {
      window.clearTimeout(wTimerRef.current);
      wTimerRef.current = null;
    }
    const num = Number(raw);
    if (raw.trim() !== '' && Number.isFinite(num) && num >= MIN_STOCK_MM && num <= MAX_STOCK_MM) {
      const nextW = Math.round(num);
      wTimerRef.current = window.setTimeout(() => {
        wTimerRef.current = null;
        latestDimsRef.current.onChange(nextW, latestDimsRef.current.depthMm);
      }, 350);
    }
  };

  const handleDepthDraft = (raw: string) => {
    setDDraft(raw);
    if (dTimerRef.current !== null) {
      window.clearTimeout(dTimerRef.current);
      dTimerRef.current = null;
    }
    const num = Number(raw);
    if (raw.trim() !== '' && Number.isFinite(num) && num >= MIN_STOCK_MM && num <= MAX_STOCK_MM) {
      const nextD = Math.round(num);
      dTimerRef.current = window.setTimeout(() => {
        dTimerRef.current = null;
        latestDimsRef.current.onChange(latestDimsRef.current.widthMm, nextD);
      }, 350);
    }
  };

  const commitWidth = () => {
    if (wTimerRef.current !== null) {
      window.clearTimeout(wTimerRef.current);
      wTimerRef.current = null;
    }
    const num = Number(wDraft);
    const nextW = Number.isFinite(num) && wDraft.trim() !== '' ? clampDim(num) : widthMm;
    setWDraft(String(nextW));
    if (nextW !== widthMm) {
      onChange(nextW, depthMm);
    }
  };

  const commitDepth = () => {
    if (dTimerRef.current !== null) {
      window.clearTimeout(dTimerRef.current);
      dTimerRef.current = null;
    }
    const num = Number(dDraft);
    const nextD = Number.isFinite(num) && dDraft.trim() !== '' ? clampDim(num) : depthMm;
    setDDraft(String(nextD));
    if (nextD !== depthMm) {
      onChange(widthMm, nextD);
    }
  };

  return (
    <div className="stock-size-control">
      <div className="stock-size-inputs">
        <label className="stock-dim-field" htmlFor={`${idPrefix}-stock-w`}>
          <span className="stock-dim-tag">W</span>
          <input
            id={`${idPrefix}-stock-w`}
            type="number"
            className="stock-dim-input"
            min={MIN_STOCK_MM}
            max={MAX_STOCK_MM}
            step={1}
            value={wDraft}
            onFocus={() => {
              focusedFieldRef.current = 'w';
            }}
            onChange={(e) => handleWidthDraft(e.target.value)}
            onBlur={() => {
              focusedFieldRef.current = null;
              commitWidth();
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                commitWidth();
                (e.target as HTMLInputElement).blur();
              }
            }}
          />
        </label>

        <span className="stock-times" aria-hidden="true">
          ×
        </span>

        <label className="stock-dim-field" htmlFor={`${idPrefix}-stock-d`}>
          <span className="stock-dim-tag">H</span>
          <input
            id={`${idPrefix}-stock-d`}
            type="number"
            className="stock-dim-input"
            min={MIN_STOCK_MM}
            max={MAX_STOCK_MM}
            step={1}
            value={dDraft}
            onFocus={() => {
              focusedFieldRef.current = 'd';
            }}
            onChange={(e) => handleDepthDraft(e.target.value)}
            onBlur={() => {
              focusedFieldRef.current = null;
              commitDepth();
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                commitDepth();
                (e.target as HTMLInputElement).blur();
              }
            }}
          />
        </label>
        <span className="stock-unit">mm</span>
      </div>
      <span className="stock-size-hint">
        {MIN_STOCK_MM}–{MAX_STOCK_MM} mm (up to 2 m)
      </span>
    </div>
  );
}
