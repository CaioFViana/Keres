import { cloneElement, isValidElement, useId, type ReactElement, type ReactNode } from 'react';
import { Checkbox } from '@/components/Checkbox';
import { SettingIcon, type SettingIconName } from './SettingIcon';

/**
 * One adjustment as a card: its icon, what it is called, one sentence on what it does,
 * and the control at the end. On wide screens the card is a row; on narrow ones the
 * control drops below the text (see styles/settings.css). The title and description ids
 * are wired to the control (`aria-labelledby`/`aria-describedby`) so a screen reader
 * announces the name and the explanation, never a bare switch.
 */
function useSettingIds() {
  const raw = useId().replace(/:/g, '');
  return { titleId: `${raw}-title`, descriptionId: `${raw}-description` };
}

export function SettingCard({
  icon,
  title,
  description,
  titleId,
  descriptionId,
  descriptionTestId,
  disabled = false,
  children,
}: {
  icon: SettingIconName;
  title: string;
  description?: string;
  titleId?: string;
  descriptionId?: string;
  descriptionTestId?: string;
  disabled?: boolean;
  children: ReactNode;
}) {
  return (
    <div className={`setting-card${disabled ? ' setting-card--disabled' : ''}`}>
      <span className="setting-card-icon" aria-hidden="true">
        <SettingIcon name={icon} />
      </span>
      <div className="setting-card-texts">
        <span className="setting-card-title" id={titleId}>
          {title}
        </span>
        {description && (
          <span
            className="setting-card-description"
            id={descriptionId}
            data-testid={descriptionTestId}
          >
            {description}
          </span>
        )}
      </div>
      <div className="setting-card-control">{children}</div>
    </div>
  );
}

/** A boolean adjustment: the end control is the shared switch, named by the card title. */
export function SettingToggleCard({
  icon,
  title,
  description,
  checked,
  disabled = false,
  onChange,
}: {
  icon: SettingIconName;
  title: string;
  description?: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
}) {
  const { titleId, descriptionId } = useSettingIds();
  return (
    <SettingCard
      icon={icon}
      title={title}
      description={description}
      titleId={titleId}
      descriptionId={description ? descriptionId : undefined}
      disabled={disabled}
    >
      <Checkbox
        checked={checked}
        disabled={disabled}
        onChange={onChange}
        ariaLabel={title}
        describedBy={description ? descriptionId : undefined}
        className="setting-card-switch"
      />
    </SettingCard>
  );
}

/** A text/select adjustment: the end control keeps its own label wiring, pointed at the card. */
export function SettingFieldCard({
  icon,
  title,
  description,
  descriptionTestId,
  disabled = false,
  children,
}: {
  icon: SettingIconName;
  title: string;
  description?: string;
  descriptionTestId?: string;
  disabled?: boolean;
  children: ReactElement;
}) {
  const { titleId, descriptionId } = useSettingIds();
  const control = isValidElement(children)
    ? cloneElement(children as ReactElement<Record<string, unknown>>, {
        'aria-labelledby': titleId,
        'aria-describedby': description ? descriptionId : undefined,
      })
    : children;
  return (
    <SettingCard
      icon={icon}
      title={title}
      description={description}
      titleId={titleId}
      descriptionId={description ? descriptionId : undefined}
      descriptionTestId={descriptionTestId}
      disabled={disabled}
    >
      {control}
    </SettingCard>
  );
}

/**
 * The save bar of one settings section: always in place at the section's foot, saying
 * whether the section has unsaved changes, with Discard back to the saved state and a
 * button named for the section it saves. Sticks to the foot of the viewport while the
 * section scrolls (styles/settings.css), so the section's one way to save is never
 * below a long list of cards.
 */
export function SettingsSaveBar({
  status,
  dirty,
  saving,
  discardLabel,
  saveLabel,
  onDiscard,
  onSave,
  submit = false,
}: {
  /** The status line (unsaved changes / all saved), already translated. */
  status: string;
  dirty: boolean;
  saving: boolean;
  discardLabel: string;
  saveLabel: string;
  onDiscard: () => void;
  /** Fires the save action when not submitting a form. */
  onSave?: () => void;
  /** Inside a <form>: the save button submits it instead of firing onClick. */
  submit?: boolean;
}) {
  return (
    <div className={`settings-savebar${dirty ? ' settings-savebar--dirty' : ''}`}>
      <span className={dirty ? 'hint' : 'success-text'} role="status">
        {status}
      </span>
      <div className="settings-savebar-actions">
        <button
          type="button"
          className="button-secondary"
          disabled={saving || !dirty}
          onClick={onDiscard}
        >
          {discardLabel}
        </button>
        <button
          type={submit ? 'submit' : 'button'}
          disabled={saving || !dirty}
          onClick={submit ? undefined : onSave}
        >
          {saveLabel}
        </button>
      </div>
    </div>
  );
}
