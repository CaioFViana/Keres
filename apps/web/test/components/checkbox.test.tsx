import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { Checkbox } from '@/components/Checkbox';
import { click, render } from '@test/helpers/react';

/** A controlled harness: the switch reflects whatever the click set, like a real form. */
function Harness({
  onToggle,
  disabled = false,
}: {
  onToggle: (checked: boolean) => void;
  disabled?: boolean;
}) {
  const [checked, setChecked] = useState(false);
  return (
    <Checkbox
      checked={checked}
      disabled={disabled}
      testId="harness-checkbox"
      onChange={(next) => {
        setChecked(next);
        onToggle(next);
      }}
    >
      Show deleted
    </Checkbox>
  );
}

describe('the shared Checkbox', () => {
  it('renders a real checkbox input with its label text', async () => {
    const view = await render(<Harness onToggle={() => {}} />);
    const input = view.container.querySelector<HTMLInputElement>('input[type="checkbox"]');
    expect(input).not.toBeNull();
    expect(input!.checked).toBe(false);
    expect(view.container.querySelector('[data-testid="harness-checkbox"]')).toBe(input);
    expect(view.container.textContent).toContain('Show deleted');
    await view.unmount();
  });

  it('reports the toggled value when clicked', async () => {
    const onToggle = vi.fn();
    const view = await render(<Harness onToggle={onToggle} />);
    const input = view.container.querySelector<HTMLInputElement>('input[type="checkbox"]')!;

    await click(input);
    expect(onToggle).toHaveBeenCalledWith(true);
    expect(input.checked).toBe(true);

    await click(input);
    expect(onToggle).toHaveBeenLastCalledWith(false);
    expect(input.checked).toBe(false);
    await view.unmount();
  });

  it('forwards disabled to the input', async () => {
    const view = await render(<Harness onToggle={() => {}} disabled />);
    const input = view.container.querySelector<HTMLInputElement>('input[type="checkbox"]');
    expect(input!.disabled).toBe(true);
    await view.unmount();
  });
});
