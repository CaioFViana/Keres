import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import type { AdminUserInfo, Tier } from '@keres/shared';
import { AdminUserApiService } from '@/api/AdminUserApiService';
import { TierApiService } from '@/api/TierApiService';
import { Checkbox } from '@/components/Checkbox';
import { Modal } from '@/components/Modal';
import { Pagination } from '@/components/Pagination';
import { useAdminList } from '@/hooks/useAdminList';

export function UsersListPage() {
  const { t, i18n } = useTranslation('admin');
  const [tiers, setTiers] = useState<Tier[]>([]);
  const [searchInput, setSearchInput] = useState('');
  const [appliedSearch, setAppliedSearch] = useState('');
  const [showDeleted, setShowDeleted] = useState(false);
  const [verifiedOnly, setVerifiedOnly] = useState(false);
  const [page, setPage] = useState(1);
  const [notice, setNotice] = useState<string | null>(null);
  const pageSize = 25;

  useEffect(() => {
    TierApiService.list()
      .then(setTiers)
      .catch(() => {
        // Tier names are a nicety; the list still works with raw ids.
      });
  }, []);

  const {
    items: users,
    total,
    loading,
    error,
    reload,
  } = useAdminList(
    () =>
      AdminUserApiService.list({
        search: appliedSearch || undefined,
        // Off means active only; on means everyone, deleted included.
        isDeleted: showDeleted ? undefined : false,
        adultVerified: verifiedOnly ? true : undefined,
        page,
        pageSize,
      }),
    [page, showDeleted, verifiedOnly, appliedSearch],
  );

  const onSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setPage(1);
    setAppliedSearch(searchInput.trim());
  };

  const tierName = (tierId: string | null) => {
    if (!tierId) return '-';
    return tiers.find((t) => t.id === tierId)?.name ?? tierId;
  };

  const toggleDelete = async (user: AdminUserInfo) => {
    try {
      if (user.isDeleted) {
        await AdminUserApiService.restore(user.id);
      } else {
        const message = user.isAdmin
          ? t('users.confirm_delete_admin', { username: user.username })
          : t('users.confirm_delete', { username: user.username });
        if (!confirm(message)) return;
        await AdminUserApiService.softDelete(user.id);
      }
      reload();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : t('common.action_failed'));
    }
  };

  return (
    <div>
      <div className="page-header">
        <h1>{t('users.title')}</h1>
        <Link to="/users/new" className="button">
          {t('users.new_user')}
        </Link>
      </div>

      <form className="toolbar" onSubmit={onSearchSubmit}>
        <label>
          {t('common.search')}
          <input
            placeholder={t('users.search_placeholder')}
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            aria-label={t('users.search_aria_label')}
          />
        </label>
        <Checkbox
          checked={showDeleted}
          onChange={(checked) => {
            setShowDeleted(checked);
            setPage(1);
          }}
        >
          {t('users.show_deleted')}
        </Checkbox>
        <Checkbox
          checked={verifiedOnly}
          onChange={(checked) => {
            setVerifiedOnly(checked);
            setPage(1);
          }}
        >
          {t('users.verified_only')}
        </Checkbox>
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
                <th>{t('users.column_username')}</th>
                <th>{t('users.column_tag')}</th>
                <th>{t('users.column_tier')}</th>
                <th>{t('users.column_verified')}</th>
                <th>{t('users.column_created')}</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {users.map((u) => (
                <tr key={u.id} className={u.isDeleted ? 'row-deleted' : ''}>
                  <td>
                    <span className="username-cell">
                      <Link to={`/users/${u.id}`}>{u.username}</Link>
                      {u.isAdmin && (
                        <svg
                          className="admin-shield"
                          width="14"
                          height="14"
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="2"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          role="img"
                          aria-label={t('users.admin_badge')}
                        >
                          <title>{t('users.admin_badge')}</title>
                          <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
                        </svg>
                      )}
                    </span>
                  </td>
                  <td>@{u.tag}</td>
                  <td>
                    {/* The plan the person is on, which a paid subscription decides; the assigned one is its tooltip. */}
                    {tierName(u.effectiveTierId === undefined ? u.tierId : u.effectiveTierId)}
                    {u.tierSource === 'subscription' && ' '}
                    {u.tierSource === 'subscription' && (
                      <span
                        className="status-badge"
                        title={t('users.tier_assigned_title', { name: tierName(u.tierId) })}
                      >
                        {t('users.tier_paid')}
                      </span>
                    )}
                  </td>
                  <td>
                    {u.isAdultVerified ? (
                      <span className="status-badge" title={t('users.verified_title')}>
                        {t('users.verified_short')}
                      </span>
                    ) : u.verificationStatus === 'pending' ? (
                      <span className="status-badge" data-testid="standing-pending">
                        {t('users.standing_pending')}
                      </span>
                    ) : u.verificationStatus === 'rejected' ? (
                      <span className="status-badge" data-testid="standing-rejected">
                        {t('users.standing_rejected')}
                      </span>
                    ) : (
                      '-'
                    )}
                  </td>
                  <td>{new Date(u.createdAt).toLocaleDateString(i18n.language)}</td>
                  <td>
                    <button
                      type="button"
                      className={u.isDeleted ? undefined : 'button-danger'}
                      onClick={() => void toggleDelete(u)}
                    >
                      {u.isDeleted ? t('common.restore') : t('common.delete')}
                    </button>
                  </td>
                </tr>
              ))}
              {users.length === 0 && (
                <tr>
                  <td colSpan={8} className="empty-state">
                    {t('users.empty')}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      <Pagination page={page} pageSize={pageSize} total={total} onPageChange={setPage} />

      {notice && (
        <Modal title={t('common.notice')} onClose={() => setNotice(null)}>
          <p>{notice}</p>
        </Modal>
      )}
    </div>
  );
}
