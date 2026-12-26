import { useEffect } from 'react';
import { isWebPlatform } from '@/src/utils/platform/clientFlavor';
import { useTheme } from '@/src/theme';

/** Applies the active Keres theme to browser scrollbars without affecting native platforms. */
const WebScrollbarTheme = () => {
  const { colors } = useTheme();

  useEffect(() => {
    if (!isWebPlatform()) return;

    const styleId = 'keres-web-scrollbar-theme';
    let styleElement = document.getElementById(styleId) as HTMLStyleElement | null;
    if (!styleElement) {
      styleElement = document.createElement('style');
      styleElement.id = styleId;
      document.head.appendChild(styleElement);
    }

    styleElement.textContent = `
      * {
        scrollbar-width: thin;
        scrollbar-color: ${colors.primaryContainer} transparent;
      }

      *::-webkit-scrollbar {
        width: 10px;
        height: 10px;
      }

      *::-webkit-scrollbar-track {
        background: transparent;
      }

      *::-webkit-scrollbar-thumb {
        background: ${colors.primaryContainer};
        background: color-mix(in srgb, ${colors.primary} 54%, ${colors.surface});
        border: 3px solid ${colors.surface};
        border-radius: 999px;
      }

      *::-webkit-scrollbar-thumb:hover {
        background: ${colors.primary};
        background: color-mix(in srgb, ${colors.primary} 76%, ${colors.surface});
      }

      *::-webkit-scrollbar-thumb:active {
        background: ${colors.primaryVariant};
      }

      *::-webkit-scrollbar-corner {
        background: transparent;
      }

      /* Chromium/Electron applies its own orange focus ring to keyboard-focused controls.
         Keep that visible accessibility cue, but make it follow the active Keres theme.
         Text fields are excluded: the app TextInput already draws their focused border, and the
         ring around them read as a second, offset border. */
      *:not(input):not(textarea):focus-visible {
        outline: 2px solid ${colors.secondary} !important;
        outline-offset: 2px;
      }
    `;
  }, [
    colors.primary,
    colors.primaryContainer,
    colors.primaryVariant,
    colors.secondary,
    colors.surface,
  ]);

  return null;
};

export default WebScrollbarTheme;
