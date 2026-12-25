import type { ReactElement } from 'react';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { initI18n } from '@/site/i18n';

export async function render(
  ui: ReactElement,
): Promise<{ container: HTMLDivElement; unmount: () => Promise<void> }> {
  // The landing's own translation stack, started as its entry point starts it; the suite
  // setup starts the panel's, and this module's guard keeps the second init for this file.
  initI18n('keres_test_language');
  const container = document.createElement('div');
  document.body.append(container);
  const root: Root = createRoot(container);

  await act(async () => {
    root.render(ui);
  });

  return {
    container,
    unmount: async () => {
      await act(async () => root.unmount());
      container.remove();
    },
  };
}

export async function click(element: Element): Promise<void> {
  await act(async () => {
    element.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
}

export async function changeInput(
  input: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement,
  value: string,
): Promise<void> {
  await act(async () => {
    const setter = Object.getPrototypeOf(input)
      ? Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), 'value')?.set
      : undefined;
    setter?.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  });
}
