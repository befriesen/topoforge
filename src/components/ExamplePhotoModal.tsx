import { X } from 'lucide-react';

interface ExamplePhotoModalProps {
  open: boolean;
  onClose: () => void;
}

export function ExamplePhotoModal({ open, onClose }: ExamplePhotoModalProps) {
  if (!open) return null;

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="example-photo-title"
      onClick={onClose}
    >
      <div
        className="modal-card"
        style={{ maxWidth: 520 }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-header">
          <div>
            <h2 id="example-photo-title" className="modal-title">
              Finished Wood Carving Example
            </h2>
            <p className="modal-subtitle">
              135 × 135 mm CNC-carved solid hardwood float-mounted inside a black shadowbox frame.
            </p>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">
            <X size={18} />
          </button>
        </div>

        <div className="modal-body" style={{ paddingTop: 12 }}>
          <img
            src="./example-carving.jpg"
            alt="Finished 135x135mm CNC carved wooden terrain map mounted in a black shadowbox frame"
            style={{
              width: '100%',
              maxHeight: '62vh',
              objectFit: 'cover',
              borderRadius: 'var(--radius-md)',
              border: '1px solid var(--border-subtle)',
            }}
          />
          <p className="field-hint" style={{ textAlign: 'center' }}>
            Carved to up to 15.5 mm relief depth with a fine 0.3 mm 30° finishing bit for crisp ridges and valleys.
          </p>
        </div>
      </div>
    </div>
  );
}
