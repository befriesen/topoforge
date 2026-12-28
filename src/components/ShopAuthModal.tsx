import { useState } from 'react';
import { Lock, X } from 'lucide-react';

// SHA-256 of default shop passcode ("topoforge-cnc"). Override at build time via VITE_SHOP_PASSCODE_HASH.
const SHOP_PASSCODE_HASH =
  (import.meta.env.VITE_SHOP_PASSCODE_HASH as string | undefined) ||
  'd5b1c92c40abcbc1bdc2967b848cc24370608dcafba163aa51c8b02b43971b57';

async function sha256Hex(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

interface ShopAuthModalProps {
  open: boolean;
  onUnlocked: () => void;
  onCancel: () => void;
}

export function ShopAuthModal({ open, onUnlocked, onCancel }: ShopAuthModalProps) {
  const [passcode, setPasscode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setChecking(true);
    setError(null);
    try {
      const hash = await sha256Hex(passcode.trim());
      if (hash === SHOP_PASSCODE_HASH) {
        sessionStorage.setItem('topoforge_shop_unlocked', '1');
        setPasscode('');
        onUnlocked();
      } else {
        setError('Incorrect shop passcode.');
      }
    } finally {
      setChecking(false);
    }
  };

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="shop-auth-title">
      <div className="modal-card" style={{ maxWidth: 400 }}>
        <div className="modal-header">
          <div>
            <h2 id="shop-auth-title" className="modal-title" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <Lock size={16} style={{ color: 'var(--accent-primary)' }} />
              <span>Workshop Access</span>
            </h2>
            <p className="modal-subtitle">
              Enter your shop passcode to import customer configs and export CNC STL files.
            </p>
          </div>
          <button type="button" className="icon-btn" onClick={onCancel} aria-label="Close">
            <X size={18} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="modal-body">
          <div className="field-row">
            <label htmlFor="shop-passcode-input" className="field-label">
              Shop Passcode
            </label>
            <input
              id="shop-passcode-input"
              type="password"
              className="text-input"
              placeholder="Enter workshop passcode"
              autoFocus
              value={passcode}
              onChange={(e) => setPasscode(e.target.value)}
              required
            />
          </div>

          {error && <div className="error-banner">{error}</div>}

          <div className="modal-footer">
            <button type="button" className="secondary-btn" onClick={onCancel}>
              Return to Storefront
            </button>
            <button type="submit" id="unlock-shop-btn" className="primary-btn" disabled={checking}>
              Unlock Shop
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
