import { Fragment, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import {
  AdminStoryApiService,
  type AdminStoryCollaborator,
  type AdminStoryItem,
} from '@/api/AdminStoryApiService';
import { Pagination } from '@/components/Pagination';
import { useAdminList } from '@/hooks/useAdminList';
import { StoryContent } from './components/StoryContent';

type NsfwFilter = 'all' | 'nsfw' | 'safe';

const PAGE_SIZE = 25;

function Collaborators({ story }: { story: AdminStoryItem }) {
  const { t } = useTranslation('admin');
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState<AdminStoryCollaborator[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    setOpen(true);
    if (rows !== null) return;
    try {
      setRows(await AdminStoryApiService.collaborators(story.id));
    } catch (err) {
      setError(err instanceof Error ? err.message : t('common.action_failed'));
    }
  };

  const remove = async (row: AdminStoryCollaborator) => {
    if (!confirm(t('stories.confirm_remove', { name: row.username, title: story.title }))) return;
    try {
      await AdminStoryApiService.removeCollaborator(story.id, row.userId);
      setRows((current) => (current ?? []).filter((entry) => entry.userId !== row.userId));
    } catch (err) {
      setError(err instanceof Error ? err.message : t('common.action_failed'));
    }
  };

  if (!open) {
    return (
      <button type="button" className="button-secondary" onClick={() => void load()}>
        {t('stories.show_collaborators')}
      </button>
    );
  }
  if (error) {
    return <span className="error-text">{error}</span>;
  }
  if (rows === null) {
    return <span className="loading-text">{t('common.loading')}</span>;
  }
  if (rows.length === 0) {
    return <span className="hint">{t('stories.no_collaborators')}</span>;
  }
  return (
    <ul>
      {rows.map((row) => (
        <li key={row.userId}>
          <Link to={`/users/${row.userId}`}>@{row.tag}</Link> ({row.permissionType}){' '}
          <button type="button" className="button-danger" onClick={() => void remove(row)}>
            {t('common.delete')}
          </button>
        </li>
      ))}
    </ul>
  );
}

export function StoriesPage() {
  const { t, i18n } = useTranslation('admin');
  const [searchInput, setSearchInput] = useState('');
  const [appliedSearch, setAppliedSearch] = useState('');
  const [nsfwFilter, setNsfwFilter] = useState<NsfwFilter>('all');
  const [page, setPage] = useState(1);
  const [toggling, setToggling] = useState<string | null>(null);
  const [contentOpenId, setContentOpenId] = useState<string | null>(null);

  const { items, total, loading, error, setItems, setError } = useAdminList(
    () =>
      AdminStoryApiService.list({
        search: appliedSearch || undefined,
        nsfw: nsfwFilter === 'all' ? undefined : nsfwFilter === 'nsfw',
        page,
        pageSize: PAGE_SIZE,
      }),
    [page, nsfwFilter, appliedSearch],
  );

  const toggleNsfw = async (story: AdminStoryItem) => {
    if (!story.isNsfw && !confirm(t('stories.confirm_nsfw', { title: story.title }))) {
      return;
    }
    setToggling(story.id);
    try {
      const updated = await AdminStoryApiService.setNsfw(story.id, !story.isNsfw);
      setItems((rows) =>
        rows.map((row) => (row.id === updated.id ? { ...row, isNsfw: updated.isNsfw } : row)),
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : t('common.action_failed'));
    } finally {
      setToggling(null);
    }
  };

  const onSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setPage(1);
    setAppliedSearch(searchInput.trim());
  };

  return (
    <div>
      <div className="page-header">
        <h1>{t('stories.title')}</h1>
      </div>
      <p className="hint">{t('stories.description')}</p>

      <form className="toolbar" onSubmit={onSearchSubmit}>
        <label>
          {t('common.search')}
          <input
            placeholder={t('stories.search_placeholder')}
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            aria-label={t('stories.search_aria_label')}
          />
        </label>
        <label>
          {t('stories.filter_nsfw')}
          <select
            value={nsfwFilter}
            onChange={(e) => {
              setNsfwFilter(e.target.value as NsfwFilter);
              setPage(1);
            }}
          >
            <option value="all">{t('stories.nsfw.all')}</option>
            <option value="nsfw">{t('stories.nsfw.nsfw')}</option>
            <option value="safe">{t('stories.nsfw.safe')}</option>
          </select>
        </label>
        <button type="submit">{t('common.search')}</button>
      </form>

      {error && <p className="error-text">{error}</p>}
      {loading ? (
        <p className="loading-text">{t('common.loading')}</p>
      ) : (
        <div className="table-scroll">
          <table className="data-table">
            <thead>
              <tr>
                <th>{t('stories.column_title')}</th>
                <th>{t('stories.column_owner')}</th>
                <th>{t('stories.column_nsfw')}</th>
                <th>{t('stories.column_updated')}</th>
                <th>{t('stories.column_collaborators')}</th>
                <th>{t('stories.column_content')}</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {items.map((story) => (
                <Fragment key={story.id}>
                  <tr className={story.isDeleted ? 'row-deleted' : ''}>
                    <td>{story.title}</td>
                    <td>
                      <Link to={`/users/${story.ownerUserId}`}>@{story.ownerTag}</Link>{' '}
                      <span className="hint">
                        {story.ownerUsername}
                        {story.ownerDeleted ? ` ${t('stories.owner_deleted')}` : ''}
                      </span>
                    </td>
                    <td>
                      {story.isNsfw ? (
                        <span className="status-badge accent">{t('stories.nsfw_badge')}</span>
                      ) : (
                        '-'
                      )}
                    </td>
                    <td>{new Date(story.updatedAt).toLocaleDateString(i18n.language)}</td>
                    <td>
                      <Collaborators story={story} />
                    </td>
                    <td>
                      <button
                        type="button"
                        className="button-secondary"
                        aria-expanded={contentOpenId === story.id}
                        onClick={() =>
                          setContentOpenId((current) => (current === story.id ? null : story.id))
                        }
                      >
                        {contentOpenId === story.id
                          ? t('stories.hide_content')
                          : t('stories.show_content')}
                      </button>
                    </td>
                    <td>
                      <button
                        type="button"
                        className="button-secondary"
                        disabled={toggling === story.id}
                        onClick={() => void toggleNsfw(story)}
                      >
                        {story.isNsfw ? t('stories.clear_nsfw') : t('stories.flag_nsfw')}
                      </button>
                    </td>
                  </tr>
                  {contentOpenId === story.id && (
                    <tr>
                      <td colSpan={7}>
                        <StoryContent story={story} autoOpen />
                      </td>
                    </tr>
                  )}
                </Fragment>
              ))}
              {items.length === 0 && (
                <tr>
                  <td colSpan={7} className="empty-state">
                    {t('stories.empty')}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      <Pagination page={page} pageSize={PAGE_SIZE} total={total} onPageChange={setPage} />
    </div>
  );
}
