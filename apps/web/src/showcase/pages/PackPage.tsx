import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router-dom';
import type { ShowcasePackDetail, StorySchemaEntityType } from '@keres/shared';
import { STORY_SCHEMA_ENTITY_TYPES } from '@keres/shared/metadata/StorySchemaEntityType';
import { fetchPack } from '@/showcase/api/showcaseApi';
import { useDocumentTitle } from '@/showcase/config/ShowcaseConfigProvider';
import { OwnerAvatar } from '@/showcase/components/OwnerAvatar';
import { ThreadMark } from '@/showcase/components/ThreadMark';
import { ThreadFork, ThreadPage } from '@/thread/ThreadPage';
import { authorPath } from '@/showcase/format';

const CUSTOM_SUGGESTION_PREFIX = 'custom:';

export function PackPage() {
  const { packId = '' } = useParams();
  const { t } = useTranslation('showcase');
  const [pack, setPack] = useState<ShowcasePackDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  useDocumentTitle(pack?.name ?? null);

  useEffect(() => {
    fetchPack(packId)
      .then(setPack)
      .catch((caught: unknown) =>
        setError(caught instanceof Error ? caught.message : t('pack.load_failed')),
      );
  }, [packId, t]);

  const content = pack?.content ?? null;

  const vocabularyTerms = useMemo(
    () =>
      Object.entries(content?.settings.vocabulary?.terms ?? {}).flatMap(([entityType, term]) =>
        term ? [{ entityType, term }] : [],
      ),
    [content],
  );

  /** Fields grouped by the entity they extend, in the order the app itself presents them. */
  const fieldsByEntity = useMemo(() => {
    const groups = new Map<
      StorySchemaEntityType,
      NonNullable<typeof content>['storySchemaFields']
    >();
    for (const entityType of STORY_SCHEMA_ENTITY_TYPES) {
      const fields = (content?.storySchemaFields ?? [])
        .filter((field) => field.entityType === entityType)
        .sort((left, right) => left.order - right.order);
      if (fields.length > 0) groups.set(entityType, fields);
    }
    return groups;
  }, [content]);

  /**
   * The ladder of each stat axis.
   *
   * A tier with a null `statId` is the story default ladder, shared by every axis that does not
   * define one of its own - so it is shown once, apart, rather than repeated under each axis.
   */
  const ladders = useMemo(() => {
    const tiers = [...(content?.statStrengths ?? [])].sort((a, b) => a.minValue - b.minValue);
    return {
      shared: tiers.filter((tier) => tier.statId === null),
      byStat: new Map(
        (content?.stats ?? []).map((stat) => [
          stat.id,
          tiers.filter((tier) => tier.statId === stat.id),
        ]),
      ),
    };
  }, [content]);

  /**
   * Suggestion catalogues, counted per list.
   *
   * `custom:<fieldId>` is resolved to the name of its field, because "custom:01J2..." on a public
   * page tells a visitor nothing. A catalogue whose field is absent from this pack keeps its raw
   * key: that is a fact about the pack, not something to paper over.
   */
  const catalogues = useMemo(() => {
    const fieldNames = new Map((content?.storySchemaFields ?? []).map((f) => [f.id, f.name]));
    const counts = new Map<string, number>();
    for (const suggestion of content?.suggestions ?? []) {
      const label = suggestion.type.startsWith(CUSTOM_SUGGESTION_PREFIX)
        ? (fieldNames.get(suggestion.type.slice(CUSTOM_SUGGESTION_PREFIX.length)) ??
          suggestion.type)
        : suggestion.type;
      counts.set(label, (counts.get(label) ?? 0) + 1);
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1]);
  }, [content]);

  /**
   * The skeleton, as named groups. `extras` is absent on rows written before format v2, and the
   * showcase serves stored JSON unvalidated - so the page reads that one key the tolerant way and
   * simply shows no section. A present `extras` was validated on the way in and is complete.
   */
  const extrasGroups = useMemo(() => {
    const extras = (content as { extras?: ShowcasePackDetail['content']['extras'] } | null)?.extras;
    if (!extras) return [];
    const names = (rows: readonly { name?: unknown; title?: unknown }[]) =>
      rows.flatMap((row) => {
        const label = row.name ?? row.title;
        return typeof label === 'string' && label ? [label] : [];
      });
    const groups: { title: string; names: string[] }[] = [
      { title: 'pack.entity.chapter', names: names(extras.chapters) },
      { title: 'pack.entity.scene', names: names(extras.scenes) },
      { title: 'pack.entity.character', names: names(extras.characters) },
      { title: 'pack.entity.location', names: names(extras.locations) },
      { title: 'pack.entity.world_rule', names: names(extras.worldRules) },
      { title: 'pack.entity.note', names: names(extras.notes) },
      { title: 'pack.entity.board', names: names(extras.storyBoards) },
      { title: 'pack.entity.location_map', names: names(extras.storyLocationMaps) },
    ];
    return groups.filter((group) => group.names.length > 0);
  }, [content]);

  if (error) {
    return (
      <section className="story-page">
        <p className="error-text">{error}</p>
        <Link to="/packs" className="back-link">
          {t('pack.back')}
        </Link>
      </section>
    );
  }

  if (!pack || !content) {
    return <p className="muted story-page">{t('pack.loading')}</p>;
  }

  return (
    <ThreadPage className="story-page">
      <ThreadMark />

      <section className="hero thread-col story-top">
        <Link to="/packs" className="back-link">
          {t('pack.back')}
        </Link>

        <header className="story-head-text">
          <span className="badge badge-pack">{t('pack.version', { version: pack.version })}</span>
          <h1 className="pack-title" data-thread-knot>
            {pack.name}
          </h1>
          <Link to={authorPath(pack.owner.username)} className="owner">
            <OwnerAvatar owner={pack.owner} size={34} />
            <span className="owner-name">
              {pack.owner.username}
              <span className="owner-tag">
                #{pack.owner.tag} · {t('pack.shared_this')}
              </span>
            </span>
          </Link>
          {pack.description && <p className="story-description">{pack.description}</p>}
        </header>
      </section>

      <ThreadFork count={1}>
        <section className="card story-facts-card" data-thread-branch>
          <h2 data-thread-title>{t('pack.about_title')}</h2>
          <dl className="story-facts">
            {pack.authorName && (
              <div>
                <dt>{t('pack.author')}</dt>
                <dd>{pack.authorName}</dd>
              </div>
            )}
            {pack.language && (
              <div>
                <dt>{t('pack.language')}</dt>
                <dd>{pack.language}</dd>
              </div>
            )}
            <div>
              <dt>{t('pack.stat_system')}</dt>
              <dd>
                {content.settings.statSystem
                  ? t(`pack.notation.${content.settings.statNotation}`)
                  : t('pack.stat_system_off')}
              </dd>
            </div>
          </dl>
        </section>
      </ThreadFork>

      <section className="pack-contents thread-col">
        <h2 data-thread-knot>{t('pack.contents_title')}</h2>
        {/*
          A pack is structure, and the point of this page is that a visitor reads that structure in
          full before deciding. Nothing is withheld for a download: what is listed here is
          everything the pack carries.
        */}
        <p className="muted">{t('pack.contents_intro')}</p>
      </section>

      {/* Each part of the pack is a knot of the thread: the rail is the page's table of contents. */}
      {fieldsByEntity.size > 0 && (
        <section className="pack-section thread-col">
          <h3 data-thread-knot>{t('pack.fields')}</h3>
          {[...fieldsByEntity].map(([entityType, fields]) => (
            <div className="pack-group" key={entityType}>
              <h4>
                {t(
                  `pack.entity.${entityType.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase()}`,
                )}
              </h4>
              <ul className="pack-field-list">
                {fields.map((field) => (
                  <li key={field.id}>
                    <span className="pack-field-name">{field.name}</span>
                    <span className="pack-field-type">
                      {t(`pack.attribute_type.${field.type}`)}
                      {field.isRequired && ` · ${t('pack.required')}`}
                    </span>
                    {field.description && (
                      <span className="pack-field-desc">{field.description}</span>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </section>
      )}

      {content.stats.length > 0 && (
        <section className="pack-section thread-col">
          <h3 data-thread-knot>{t('pack.stats')}</h3>
          <ul className="pack-stat-list">
            {[...content.stats]
              .sort((left, right) => left.order - right.order)
              .map((stat) => {
                const own = ladders.byStat.get(stat.id) ?? [];
                return (
                  <li key={stat.id}>
                    <span className="pack-field-name">{stat.name}</span>
                    {!stat.isPrimary && (
                      <span className="pack-field-type">{t('pack.secondary_stat')}</span>
                    )}
                    {own.length > 0 && (
                      <span className="pack-ladder">
                        {own.map((tier) => tier.label).join(' · ')}
                      </span>
                    )}
                  </li>
                );
              })}
          </ul>
          {ladders.shared.length > 0 && (
            <p className="pack-ladder shared">
              {t('pack.default_ladder')}: {ladders.shared.map((tier) => tier.label).join(' · ')}
            </p>
          )}
        </section>
      )}

      {content.tags.length > 0 && (
        <section className="pack-section thread-col">
          <h3 data-thread-knot>{t('pack.tags')}</h3>
          <div className="chips">
            {content.tags.map((tag) => (
              <span
                className="chip"
                key={tag.id}
                style={tag.color ? { borderColor: tag.color } : undefined}
              >
                {tag.name}
              </span>
            ))}
          </div>
        </section>
      )}

      {vocabularyTerms.length > 0 && (
        <section className="pack-section thread-col">
          <h3 data-thread-knot>{t('pack.vocabulary')}</h3>
          <ul className="pack-field-list">
            {vocabularyTerms.map(({ entityType, term }) => (
              <li key={entityType}>
                <span className="pack-field-name">{term.singular}</span>
                <span className="pack-field-type">{term.plural}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {catalogues.length > 0 && (
        <section className="pack-section thread-col">
          <h3 data-thread-knot>{t('pack.suggestions')}</h3>
          <ul className="pack-field-list">
            {catalogues.map(([label, count]) => (
              <li key={label}>
                <span className="pack-field-name">{label}</span>
                <span className="pack-field-type">
                  {t(count === 1 ? 'pack.entry_count_one' : 'pack.entry_count_other', { count })}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {extrasGroups.length > 0 && (
        <section className="pack-section thread-col">
          <h3 data-thread-knot>{t('pack.extras')}</h3>
          <p className="muted">{t('pack.extras_intro')}</p>
          {extrasGroups.map((group) => (
            <div className="pack-group" key={group.title}>
              <h4>{t(group.title)}</h4>
              <div className="chips">
                {group.names.map((name, index) => (
                  <span className="chip" key={`${group.title}-${index}`}>
                    {name}
                  </span>
                ))}
              </div>
            </div>
          ))}
        </section>
      )}

      {/*
        No download button, deliberately. A pack applies to a story at creation, inside the app - a
        `.json` saved from a browser has nowhere to go, and offering one would be a button that
        leads nowhere. What the visitor needs is the address of this server. The thread ends here.
      */}
      <section className="pack-howto thread-col">
        <h2 data-thread-end>{t('pack.howto_title')}</h2>
        <p>{t('pack.howto_body')}</p>
      </section>
    </ThreadPage>
  );
}
