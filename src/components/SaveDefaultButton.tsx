import { Bookmark, Check, Loader2 } from 'lucide-react';

interface SaveDefaultButtonProps {
  featureKey: string;
  featureLabel: string;
  isCurrentDefault: boolean;
  isCustomSaved: boolean;
  saving: boolean;
  justSaved: boolean;
  compact?: boolean;
  onSave: () => void;
}

export function SaveDefaultButton({
  featureKey,
  featureLabel,
  isCurrentDefault,
  isCustomSaved,
  saving,
  justSaved,
  compact = false,
  onSave,
}: SaveDefaultButtonProps) {
  let stateClass = '';
  if (justSaved) {
    stateClass = 'saved';
  } else if (!isCurrentDefault) {
    stateClass = 'modified';
  } else if (isCustomSaved) {
    stateClass = 'custom-saved';
  }

  const label = saving
    ? 'Saving…'
    : justSaved
      ? 'Saved'
      : isCurrentDefault
        ? 'Default'
        : 'Set default';

  const title = justSaved
    ? `${featureLabel} saved as default for shop & design modes`
    : isCurrentDefault
      ? `Current ${featureLabel} matches default for shop & design modes (click to re-save)`
      : `Save current ${featureLabel} as default for shop & design modes`;

  return (
    <button
      type="button"
      id={`save-default-${featureKey}`}
      className={`save-default-btn ${stateClass} ${compact ? 'compact' : ''}`}
      disabled={saving}
      title={title}
      aria-label={title}
      onClick={(e) => {
        e.stopPropagation();
        onSave();
      }}
    >
      {saving ? (
        <Loader2 size={10} className="spin" />
      ) : justSaved || isCurrentDefault ? (
        <Check size={10} strokeWidth={2.2} />
      ) : (
        <Bookmark size={10} strokeWidth={2} />
      )}
      <span>{label}</span>
    </button>
  );
}
