import type { FormEvent, KeyboardEvent } from 'react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { RECOVERABLE_ENTITY_TYPES } from '@keres/shared/metadata/recoverableEntityTypes';
import type { DeletedItem, OperationLogEntry } from '@/api/RecoveryApiService';
import { RecoveryApiService } from '@/api/RecoveryApiService';
import { Modal } from '@/components/Modal';
import { entityTypeLabel } from '@/i18n/entityTypeLabel';

export function RecoveryPage() {
  const { t, i18n } = useTranslation('admin');
  const [entityType, setEntityType] = useState('');
  const [storyId, setStoryId] = useState('');
  const [searchInput, setSearchInput] = useState('');
  const [items, setItems] = useState<DeletedItem[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const [logStoryId, setLogStoryId] = useState('');
  const [logSearchInput, setLogSearchInput] = useState('');
  const [logEntries, setLogEntries] = useState<OperationLogEntry[]>([]);
  const [selectedEntry, setSelectedEntry] = useState<OperationLogEntry | null>(null);
  const [logLoading, setLogLoading] = useState(false);
  const [logError, setLogError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const search = (e?: FormEvent) => {
    e?.preventDefault();
    setLoading(true);
    setError(null);
    RecoveryApiService.listDeleted({
      entityType: entityType || undefined,
      storyId: storyId.trim() || undefined,
      search: searchInput.trim() || undefined,
    })
      .then(setItems)
      .catch((err) => setError(err.message))
      .finally(() => setLoading(false));
  };

  const restore = async (item: DeletedItem) => {
    const label = item.name ? `"${item.name}"` : item.id;
    if (
      !confirm(
        t('recovery.confirm_restore', { entityType: entityTypeLabel(t, item.entityType), label }),
      )
    )
      return;
    try {
      await RecoveryApiService.restore(item.entityType, item.id);
      setItems((prev) =>
        prev.filter((i) => !(i.entityType === item.entityType && i.id === item.id)),
      );
    } catch (err) {
      setNotice(err instanceof Error ? err.message : t('common.restore_failed'));
    }
  };

  const searchLog = (e?: FormEvent) => {
    e?.preventDefault();
    setLogLoading(true);
    setLogError(null);
    RecoveryApiService.browseOperationLog({
      storyId: logStoryId.trim() || undefined,
      search: logSearchInput.trim() || undefined,
      pageSize: 50,
    })
      .then((res) => setLogEntries(res.items))
      .catch((err) => setLogError(err.message))
      .finally(() => setLogLoading(false));
  };

  const onRowKeyDown = (e: KeyboardEvent<HTMLTableRowElement>, entry: OperationLogEntry) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      setSelectedEntry(entry);
    }
  };

  const storyCell = (item: DeletedItem) => {
    if (item.storyTitle) {
      return <span title={item.storyId ?? undefined}>{item.storyTitle}</span>;
    }
    return item.storyId ?? t('common.none');
  };

  return (
    <div>
      <div className="page-header">
        <h1>{t('recovery.title')}</h1>
      </div>

      <section>
        <h2>{t('recovery.deleted_items')}</h2>
        <form className="toolbar" onSubmit={search}>
          <label>
            {t('recovery.entity_type')}
            <select value={entityType} onChange={(e) => setEntityType(e.target.value)}>
              <option value="">{t('recovery.all_entity_types')}</option>
              {RECOVERABLE_ENTITY_TYPES.map((type) => (
                <option key={type} value={type}>
                  {entityTypeLabel(t, type)}
                </option>
              ))}
            </select>
          </label>
          <label>
            {t('recovery.story_id')}
            <input
              placeholder={t('common.optional')}
              value={storyId}
              onChange={(e) => setStoryId(e.target.value)}
            />
          </label>
          <label>
            {t('common.search')}
            <input
              placeholder={t('recovery.search_placeholder')}
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
            />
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
                  <th>{t('recovery.column_entity')}</th>
                  <th>{t('recovery.column_name')}</th>
                  <th>{t('recovery.column_id')}</th>
                  <th>{t('recovery.column_story')}</th>
                  <th>{t('recovery.column_deleted_at')}</th>
                  <th>{t('recovery.column_version')}</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {items.map((item) => (
                  <tr key={`${item.entityType}:${item.id}`}>
                    <td>{entityTypeLabel(t, item.entityType)}</td>
                    <td>{item.name ?? <span className="hint">{t('recovery.unnamed')}</span>}</td>
                    <td className="mono-code">{item.id}</td>
                    <td>{storyCell(item)}</td>
                    <td>
                      {item.deletedAt
                        ? new Date(item.deletedAt).toLocaleString(i18n.language)
                        : t('common.none')}
                    </td>
                    <td>{item.version}</td>
                    <td>
                      <button type="button" onClick={() => void restore(item)}>
                        {t('common.restore')}
                      </button>
                    </td>
                  </tr>
                ))}
                {items.length === 0 && (
                  <tr>
                    <td colSpan={7} className="empty-state">
                      {t('recovery.empty')}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section>
        <h2>{t('recovery.operation_log')}</h2>
        <form className="toolbar" onSubmit={searchLog}>
          <label>
            {t('recovery.story_id')}
            <input value={logStoryId} onChange={(e) => setLogStoryId(e.target.value)} />
          </label>
          <label>
            {t('common.search')}
            <input
              placeholder={t('recovery.log_search_placeholder')}
              value={logSearchInput}
              onChange={(e) => setLogSearchInput(e.target.value)}
            />
          </label>
          <button type="submit">{t('common.search')}</button>
        </form>

        {logError && <p className="error-text">{logError}</p>}
        {logLoading ? (
          <p className="loading-text">{t('common.loading')}</p>
        ) : (
          <div className={`log-layout${selectedEntry ? ' has-detail' : ''}`}>
            <div className="table-scroll">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>{t('recovery.column_when')}</th>
                    <th>{t('recovery.column_type')}</th>
                    <th>{t('recovery.column_entity')}</th>
                    <th>{t('recovery.column_name')}</th>
                    <th>{t('recovery.column_story')}</th>
                    <th>{t('recovery.column_user')}</th>
                  </tr>
                </thead>
                <tbody>
                  {logEntries.map((entry) => (
                    <tr
                      key={entry.id}
                      onClick={() => setSelectedEntry(entry)}
                      onKeyDown={(e) => onRowKeyDown(e, entry)}
                      tabIndex={0}
                      role="button"
                      aria-pressed={selectedEntry?.id === entry.id}
                      className={`clickable-row${selectedEntry?.id === entry.id ? ' is-selected' : ''}`}
                    >
                      <td>{new Date(entry.createdAt).toLocaleString(i18n.language)}</td>
                      <td>{entry.operationType}</td>
                      <td>{entityTypeLabel(t, entry.entityType)}</td>
                      <td>{entry.entityName ?? <span className="hint">{entry.entityId}</span>}</td>
                      <td title={entry.storyId}>{entry.storyTitle ?? entry.storyId}</td>
                      <td title={entry.userId}>{entry.username ?? entry.userId}</td>
                    </tr>
                  ))}
                  {logEntries.length === 0 && (
                    <tr>
                      <td colSpan={6} className="empty-state">
                        {t('recovery.log_empty')}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>

            {selectedEntry && (
              <div className="detail-panel">
                <div className="detail-header">
                  <h3>{t('recovery.operation_detail')}</h3>
                  <button type="button" onClick={() => setSelectedEntry(null)}>
                    {t('common.close')}
                  </button>
                </div>
                <dl>
                  <dt>{t('recovery.column_type')}</dt>
                  <dd>{selectedEntry.operationType}</dd>
                  <dt>{t('recovery.column_entity')}</dt>
                  <dd>
                    {entityTypeLabel(t, selectedEntry.entityType)}
                    {selectedEntry.entityName ? ` · ${selectedEntry.entityName}` : ''}
                  </dd>
                  <dt>{t('recovery.column_id')}</dt>
                  <dd className="mono-code">{selectedEntry.entityId}</dd>
                  <dt>{t('recovery.column_story')}</dt>
                  <dd title={selectedEntry.storyId}>
                    {selectedEntry.storyTitle ?? selectedEntry.storyId}
                  </dd>
                  <dt>{t('recovery.column_user')}</dt>
                  <dd title={selectedEntry.userId}>
                    {selectedEntry.username ?? selectedEntry.userId}
                  </dd>
                  <dt>{t('recovery.operation_version')}</dt>
                  <dd>{selectedEntry.operationVersion}</dd>
                  <dt>{t('recovery.entity_version')}</dt>
                  <dd>{selectedEntry.entityVersion ?? t('common.none')}</dd>
                  <dt>{t('recovery.column_when')}</dt>
                  <dd>{new Date(selectedEntry.createdAt).toLocaleString(i18n.language)}</dd>
                </dl>
                <pre>{JSON.stringify(selectedEntry.payload, null, 2)}</pre>
              </div>
            )}
          </div>
        )}
      </section>

      {notice && (
        <Modal title={t('common.notice')} onClose={() => setNotice(null)}>
          <p>{notice}</p>
        </Modal>
      )}
    </div>
  );
}
