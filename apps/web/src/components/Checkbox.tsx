import type { ReactNode } from 'react';
import './checkbox.css';

/**
 * The one checkbox of the web app, admin and showcase alike: a switch whose input stays a real
 * checkbox, so keyboard, screen-reader and form behaviour do not change - only the paint does.
 * Its styles travel with the component (checkbox.css), so the showcase - which loads none of the
 * admin stylesheets - draws the same switch instead of the browser's raw box.
 */
export function Checkbox({
  checked,
  onChange,
  disabled = false,
  className,
  testId,
  ariaLabel,
  describedBy,
  children,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
  /** Extra classes for the label. Defaults to the admin form layout (`checkbox-label`). */
  className?: string;
  testId?: string;
  ariaLabel?: string;
  /** Id of the element describing this switch (its settings-card description). */
  describedBy?: string;
  children?: ReactNode;
}) {
  return (
    <label className={`kerk-checkbox ${className ?? 'checkbox-label'}`}>
      <input
        type="checkbox"
        className="kerk-checkbox-input"
        checked={checked}
        disabled={disabled}
        aria-label={ariaLabel}
        aria-describedby={describedBy}
        data-testid={testId}
        onChange={(event) => onChange(event.target.checked)}
      />
      {children != null && <span className="kerk-checkbox-label">{children}</span>}
    </label>
  );
}
