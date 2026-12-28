import { useState } from 'react';
import { Lock, X } from 'lucide-react';
import { adminLogin } from '../core/api/client';
import { IS_ADMIN_SITE } from '../core/siteMode';

// Fallback SHA-256 of default passcode ("topoforge-cnc") used ONLY on static GitHub Pages builds
const STATIC_PASSCODE_HASH =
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
  allowCancel?: boolean;
  onUnlocked: () => void;
  onCancel: () => void;
}

export function ShopAuthModal({
  open,
  allowCancel = true,
  onUnlocked,
  onCancel,
}: ShopAuthModalProps) {
  const [passcode, setPasscode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setChecking(true);
    setError(null);
    try {
      if (IS_ADMIN_SITE) {
        await adminLogin(passcode.trim());
        setPasscode('');
        onUnlocked();
      } else {
        const hash = await sha256Hex(passcode.trim());
        if (hash === STATIC_PASSCODE_HASH) {
          sessionStorage.setItem('topoforge_shop_unlocked', '1');
          setPasscode('');
          onUnlocked();
        } else {
          setError('Incorrect shop passcode.');
        }
      }
    } catch (err) {
      setError((err as Error).message || 'Authentication failed.');
    } finally {
      setChecking(false);
    }
  };

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="shop-auth-title">
      <div className="modal-card" style={{ maxWidth: 400 }}>
        <div className="modal-header">
          <div>
            <h2
              id="shop-auth-title"
              className="modal-title"
              style={{ display: 'flex', alignItems: 'center', gap: 8 }}
            >
              <Lock size={16} style={{ color: 'var(--accent-primary)' }} />
              <span>Workshop Admin Login</span>
            </h2>
            <p className="modal-subtitle">
              Sign in to view Etsy Design Codes &amp; Direct orders and export production 400×400 STL files.
            </p>
          </div>
          {allowCancel && (
            <button type="button" className="icon-btn" onClick={onCancel} aria-label="Close">
              <X size={18} />
            </button>
          )}
        </div>

        <form onSubmit={handleSubmit} className="modal-body">
          <div className="field-row">
            <label htmlFor="shop-passcode-input" className="field-label">
              Admin Password
            </label>
            <input
              id="shop-passcode-input"
              type="password"
              className="text-input"
              placeholder="Enter workshop admin password"
              autoFocus
              value={passcode}
              onChange={(e) => setPasscode(e.target.value)}
              required
            />
          </div>

          {error && <div className="error-banner">{error}</div>}

          <div className="modal-footer">
            {allowCancel && (
              <button type="button" className="secondary-btn" onClick={onCancel}>
                Return to Storefront
              </button>
            )}
            <button type="submit" id="unlock-shop-btn" className="primary-btn" disabled={checking}>
              {checking ? 'Signing in…' : 'Sign In'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
