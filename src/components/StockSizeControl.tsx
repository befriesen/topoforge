import { useEffect, useState } from 'react';
import { Link2, Unlink2 } from 'lucide-react';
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
  const [linked, setLinked] = useState(widthMm === depthMm);
  const [wDraft, setWDraft] = useState(String(widthMm));
  const [dDraft, setDDraft] = useState(String(depthMm));

  useEffect(() => {
    setWDraft(String(widthMm));
  }, [widthMm]);

  useEffect(() => {
    setDDraft(String(depthMm));
  }, [depthMm]);

  useEffect(() => {
    if (widthMm !== depthMm) {
      setLinked(false);
    }
  }, [widthMm, depthMm]);

  const handleToggleLink = () => {
    const nextLinked = !linked;
    setLinked(nextLinked);
    if (nextLinked && widthMm !== depthMm) {
      onChange(widthMm, widthMm);
    }
  };

  const handleWidthDraft = (raw: string) => {
    setWDraft(raw);
    const num = Number(raw);
    if (raw.trim() !== '' && Number.isFinite(num) && num >= MIN_STOCK_MM && num <= MAX_STOCK_MM) {
      const nextW = Math.round(num);
      onChange(nextW, linked ? nextW : depthMm);
    }
  };

  const handleDepthDraft = (raw: string) => {
    setDDraft(raw);
    const num = Number(raw);
    if (raw.trim() !== '' && Number.isFinite(num) && num >= MIN_STOCK_MM && num <= MAX_STOCK_MM) {
      const nextD = Math.round(num);
      onChange(linked ? nextD : widthMm, nextD);
    }
  };

  const commitWidth = () => {
    const num = Number(wDraft);
    const nextW = Number.isFinite(num) && wDraft.trim() !== '' ? clampDim(num) : widthMm;
    setWDraft(String(nextW));
    const nextD = linked ? nextW : depthMm;
    if (nextW !== widthMm || nextD !== depthMm) {
      onChange(nextW, nextD);
    }
  };

  const commitDepth = () => {
    const num = Number(dDraft);
    const nextD = Number.isFinite(num) && dDraft.trim() !== '' ? clampDim(num) : depthMm;
    setDDraft(String(nextD));
    const nextW = linked ? nextD : widthMm;
    if (nextW !== widthMm || nextD !== depthMm) {
      onChange(nextW, nextD);
    }
  };

  const maxSide = Math.max(widthMm, depthMm);
  const handleSlider = (nextMax: number) => {
    if (linked) {
      const side = clampDim(nextMax);
      onChange(side, side);
      return;
    }
    const safeMax = Math.max(1, maxSide);
    const ratio = nextMax / safeMax;
    const nextW = clampDim(widthMm * ratio);
    const nextD = clampDim(depthMm * ratio);
    onChange(nextW, nextD);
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
            onChange={(e) => handleWidthDraft(e.target.value)}
            onBlur={commitWidth}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                commitWidth();
                (e.target as HTMLInputElement).blur();
              }
            }}
          />
        </label>

        <button
          type="button"
          id={`${idPrefix}-stock-link`}
          className={`stock-link-btn ${linked ? 'active' : ''}`}
          title={linked ? 'Unlink width and height for rectangular stock' : 'Link width and height to keep stock square'}
          aria-label={linked ? 'Unlink stock dimensions' : 'Link stock dimensions'}
          aria-pressed={linked}
          onClick={handleToggleLink}
        >
          {linked ? <Link2 size={13} strokeWidth={1.8} /> : <Unlink2 size={13} strokeWidth={1.8} />}
        </button>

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
            onChange={(e) => handleDepthDraft(e.target.value)}
            onBlur={commitDepth}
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

      <input
        id={`${idPrefix}-stock-slider`}
        type="range"
        className="studio-slider"
        min={MIN_STOCK_MM}
        max={400}
        step={5}
        value={Math.min(400, maxSide)}
        onChange={(e) => handleSlider(Number(e.target.value))}
        aria-label="Stock size slider"
      />
    </div>
  );
}
