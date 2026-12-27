import { useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useDrizzle } from '@/src/db';
import {
  createShippedPackService,
  type ShippedPackPreview,
} from '@/src/services/storymanagement/packs/ShippedPackService';
import { packExtrasChips } from '@/src/services/storymanagement/packs/packChips';
import { useNotificationStore } from '@/src/state/ui/notificationStore';
import { useShippedPacksInstallerStore } from '@/src/state/app/shippedPacksInstallerStore';
import { logger } from '@/src/utils/logging/logger';

/** Groups the flat previews back into one row per pack, the way the catalogue reads. */
export interface ShippedPackGroup {
  slug: string;
  languages: ShippedPackPreview[];
}

function groupBySlug(previews: ShippedPackPreview[]): ShippedPackGroup[] {
  const groups = new Map<string, ShippedPackPreview[]>();
  for (const preview of previews) {
    const existing = groups.get(preview.slug);
    if (existing) existing.push(preview);
    else groups.set(preview.slug, [preview]);
  }
  return [...groups].map(([slug, languages]) => ({ slug, languages }));
}

/**
 * The shipped-packs catalogue's data and install flow, for `ShippedPacksContent` to render.
 *
 * Loaded on mount rather than on focus: the previews are static bundled data, so refetching on
 * every focus bought nothing even when this was a screen alone - and the overlay host has no
 * focus events at all.
 */
export function useShippedPacksCatalogue() {
  const { t, i18n } = useTranslation();
  const drizzleDb = useDrizzle();
  const showNotification = useNotificationStore((state) => state.showNotification);
  const markInstalled = useShippedPacksInstallerStore((state) => state.markInstalled);

  const groups = useMemo(
    () => groupBySlug(createShippedPackService(drizzleDb).previewShippedPacks()),
    [drizzleDb],
  );
  const [installingSlug, setInstallingSlug] = useState<string | null>(null);
  const [chosenLanguageBySlug, setChosenLanguageBySlug] = useState<Record<string, string>>({});

  const chooseLanguage = useCallback((slug: string, language: string) => {
    setChosenLanguageBySlug((previous) => ({ ...previous, [slug]: language }));
  }, []);

  const handleInstall = useCallback(
    async (slug: string, language: string) => {
      setInstallingSlug(slug);
      try {
        const result = await createShippedPackService(drizzleDb).installShippedPack(slug, language);
        if (result.status === 'installed') {
          markInstalled(result.packId);
          showNotification(t('shipped_packs_install_success'), 'success');
        } else {
          showNotification(t('shipped_packs_install_failed'), 'error');
        }
      } catch (error) {
        logger.error(`ShippedPacksContent: failed to install ${slug}/${language}.`, error);
        showNotification(t('shipped_packs_install_failed'), 'error');
      } finally {
        setInstallingSlug(null);
      }
    },
    [drizzleDb, markInstalled, showNotification, t],
  );

  /**
   * The preview a pack row shows: the language the person chose in its own dropdown, falling back
   * to the language the app is read in, then to whatever the pack ships first. The preview follows
   * the dropdown - choosing Portuguese must show the Portuguese pack, since it is a different pack
   * and not a translation of the one above it.
   */
  const previewFor = useCallback(
    (group: ShippedPackGroup) => {
      const preferred =
        group.languages.find((language) => language.language === i18n.language) ??
        group.languages[0];
      if (!preferred) return null;

      const selectedLanguage = chosenLanguageBySlug[group.slug] ?? preferred.language;
      const shown =
        group.languages.find((language) => language.language === selectedLanguage) ?? preferred;

      const chips = [
        shown.counts.customAttributes > 0 &&
          t('packs_chip_attributes', { count: shown.counts.customAttributes }),
        shown.counts.suggestions > 0 &&
          t('packs_chip_suggestions', { count: shown.counts.suggestions }),
        shown.counts.tags > 0 && t('packs_chip_tags', { count: shown.counts.tags }),
        shown.counts.stats > 0 && t('packs_chip_stats', { count: shown.counts.stats }),
        shown.counts.hasVocabulary && t('packs_chip_vocabulary'),
        shown.statSystem && t('shipped_packs_chip_stat_system'),
        ...packExtrasChips(shown.counts, t),
      ].filter((chip): chip is string => Boolean(chip));

      return { shown, selectedLanguage, chips };
    },
    [chosenLanguageBySlug, i18n.language, t],
  );

  return { groups, installingSlug, chooseLanguage, handleInstall, previewFor };
}
