import type { ReactElement } from 'react';
import { describe, expect, it, vi } from 'vitest';
import {
  SettingFieldCard,
  SettingsSaveBar,
  SettingToggleCard,
} from '@/pages/settings/components/SettingCard';
import { SettingIcon, type SettingIconName } from '@/pages/settings/components/SettingIcon';
import { click, flush, render } from '@test/helpers/react';

/**
 * The settings card primitives: a toggle card names its switch by the card title and
 * describes it with the card description; a field card wires the same ids onto its
 * control; the save bar disables both actions while clean or saving.
 */

const inputOf = (container: HTMLDivElement) => container.querySelector('input') as HTMLInputElement;

describe('SettingToggleCard', () => {
  it('names the switch by the title and describes it by the description', async () => {
    const onChange = vi.fn();
    const view = await render(
      <SettingToggleCard
        icon="search"
        title="Discovery"
        description="Lets crawlers in."
        checked={false}
        onChange={onChange}
      />,
    );
    const input = inputOf(view.container);

    expect(input.getAttribute('aria-label')).toBe('Discovery');
    const describedBy = input.getAttribute('aria-describedby');
    expect(describedBy).toBeTruthy();
    expect(view.container.querySelector(`#${describedBy}`)?.textContent).toBe('Lets crawlers in.');

    await click(input);
    await flush();
    expect(onChange).toHaveBeenCalledWith(true);
    await view.unmount();
  });

  it('leaves the switch undescribed when the card has no description', async () => {
    const view = await render(
      <SettingToggleCard icon="search" title="Discovery" checked onChange={vi.fn()} />,
    );

    expect(inputOf(view.container).getAttribute('aria-describedby')).toBeNull();
    await view.unmount();
  });

  it('marks the card disabled with its switch', async () => {
    const view = await render(
      <SettingToggleCard
        icon="search"
        title="Discovery"
        description="Lets crawlers in."
        checked={false}
        disabled
        onChange={vi.fn()}
      />,
    );

    expect(inputOf(view.container).disabled).toBe(true);
    expect(view.container.querySelector('.setting-card--disabled')).not.toBeNull();
    await view.unmount();
  });
});

describe('SettingFieldCard', () => {
  it('labels the control by the card title and describes it by the description', async () => {
    const view = await render(
      <SettingFieldCard icon="siteName" title="Site name" description="Shown everywhere.">
        <input type="text" defaultValue="Keres" />
      </SettingFieldCard>,
    );
    const input = inputOf(view.container);

    const labelledBy = input.getAttribute('aria-labelledby');
    expect(view.container.querySelector(`#${labelledBy}`)?.textContent).toBe('Site name');
    const describedBy = input.getAttribute('aria-describedby');
    expect(view.container.querySelector(`#${describedBy}`)?.textContent).toBe('Shown everywhere.');
    await view.unmount();
  });

  it('renders a non-element child as-is instead of wiring it', async () => {
    const view = await render(
      <SettingFieldCard icon="palette" title="Palette">
        {'Plain text' as unknown as ReactElement}
      </SettingFieldCard>,
    );

    expect(view.container.textContent).toContain('Plain text');
    await view.unmount();
  });

  it('leaves the control undescribed when the card has no description', async () => {
    const view = await render(
      <SettingFieldCard icon="palette" title="Palette">
        <select defaultValue="default">
          <option value="default">Default</option>
        </select>
      </SettingFieldCard>,
    );
    const select = view.container.querySelector('select')!;

    expect(select.getAttribute('aria-describedby')).toBeNull();
    expect(select.getAttribute('aria-labelledby')).toBeTruthy();
    await view.unmount();
  });
});

describe('SettingsSaveBar', () => {
  const bar = (over: Partial<Parameters<typeof SettingsSaveBar>[0]> = {}) => (
    <SettingsSaveBar
      status="Unsaved changes."
      dirty
      saving={false}
      discardLabel="Discard"
      saveLabel="Save section"
      onDiscard={vi.fn()}
      onSave={vi.fn()}
      {...over}
    />
  );

  const buttonsByText = (container: HTMLDivElement) =>
    Object.fromEntries(
      Array.from(container.querySelectorAll('button')).map((button) => [
        button.textContent,
        button as HTMLButtonElement,
      ]),
    ) as Record<string, HTMLButtonElement>;

  it('fires discard and save while dirty', async () => {
    const onDiscard = vi.fn();
    const onSave = vi.fn();
    const view = await render(bar({ onDiscard, onSave }));
    const buttons = buttonsByText(view.container);

    await click(buttons.Discard!);
    await click(buttons['Save section']!);

    expect(onDiscard).toHaveBeenCalledOnce();
    expect(onSave).toHaveBeenCalledOnce();
    await view.unmount();
  });

  it('disables both actions while clean', async () => {
    const view = await render(bar({ dirty: false }));
    const buttons = buttonsByText(view.container);

    expect(buttons.Discard!.disabled).toBe(true);
    expect(buttons['Save section']!.disabled).toBe(true);
    await view.unmount();
  });

  it('disables both actions while saving', async () => {
    const view = await render(bar({ saving: true }));
    const buttons = buttonsByText(view.container);

    expect(buttons.Discard!.disabled).toBe(true);
    expect(buttons['Save section']!.disabled).toBe(true);
    await view.unmount();
  });
});

describe('SettingIcon', () => {
  const names: SettingIconName[] = [
    'autoManage',
    'registrationOpen',
    'maxUsers',
    'onboarding',
    'defaultTier',
    'nsfw',
    'currency',
    'tiersDisplay',
    'showcase',
    'landing',
    'hostedClient',
    'search',
    'favourites',
    'login',
    'siteName',
    'palette',
    'logo',
    'theme',
  ];

  it.each(names)('draws the %s glyph', async (name) => {
    const view = await render(<SettingIcon name={name} />);

    const svg = view.container.querySelector('svg');
    expect(svg).not.toBeNull();
    expect(svg!.childElementCount).toBeGreaterThan(0);
    expect(svg!.getAttribute('aria-hidden')).toBe('true');
    await view.unmount();
  });
});
