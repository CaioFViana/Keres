import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import type { AdminUserInfo, AgeVerificationMode, Tier, UserTierSource } from '@keres/shared';
import { slugifyUserTag } from '@keres/shared/utils/userTag';
import { GiftPlanSection } from './GiftPlanSection';
import { RecoveryCodesModal } from './RecoveryCodesModal';
import { Checkbox } from '@/components/Checkbox';
import { Modal } from '@/components/Modal';
import { AdminUserApiService } from '@/api/AdminUserApiService';
import { RegistrationSettingsApiService } from '@/api/RegistrationSettingsApiService';
import { TierApiService } from '@/api/TierApiService';

/**
 * The age-verification standing of the account. Dates arrive as text over JSON, so they are formatted where they are
 * shown. An administrator marks or revokes it here, and only the server's mode says which of the two is allowed.
 */
interface Verification {
  isAdultVerified: boolean;
  verificationStatus: AdminUserInfo['verificationStatus'] | undefined;
  verifiedAt: AdminUserInfo['verifiedAt'] | undefined;
  verificationMethod: AdminUserInfo['verificationMethod'] | undefined;
}

const verificationOf = (user: AdminUserInfo): Verification => ({
  isAdultVerified: user.isAdultVerified,
  verificationStatus: user.verificationStatus,
  verifiedAt: user.verifiedAt,
  verificationMethod: user.verificationMethod,
});

/**
 * Creating and editing an account happens in a dialog over the user list, so
 * the list stays visible behind it. Giving a plan and the recovery-codes flow
 * open as further dialogs stacked on top of this one.
 */
export function UserEditModal({
  userId,
  onClose,
}: {
  /** Null means an account that is being created. */
  userId: string | null;
  onClose: () => void;
}) {
  const { t, i18n } = useTranslation('admin');
  const isNew = userId === null;

  const [tiers, setTiers] = useState<Tier[]>([]);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [tag, setTag] = useState('');
  const [isAdmin, setIsAdmin] = useState(false);
  const [initialIsAdmin, setInitialIsAdmin] = useState(false);
  // Null until the account is loaded, and for a new one (which has no verification yet).
  const [verification, setVerification] = useState<Verification | null>(null);
  const [revoking, setRevoking] = useState(false);
  const [granting, setGranting] = useState(false);
  // The server's age-verification mode. Null while loading, and when it cannot be read: then no grant is offered.
  const [ageMode, setAgeMode] = useState<AgeVerificationMode | null>(null);
  const [tierId, setTierId] = useState<string>('');
  // The plan the person is on now, which is not the one assigned when they have paid for another.
  const [inUse, setInUse] = useState<{ tierId: string | null; source: UserTierSource } | null>(
    null,
  );
  const [bio, setBio] = useState('');
  const [loading, setLoading] = useState(!isNew);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tierError, setTierError] = useState<string | null>(null);
  const [giftOpen, setGiftOpen] = useState(false);
  const [recoveryOpen, setRecoveryOpen] = useState(false);
  const [clearingAuthorPage, setClearingAuthorPage] = useState(false);
  const [authorPageCleared, setAuthorPageCleared] = useState(false);
  /** After creating: the dialog over this one showing the codes exactly once. */
  const [created, setCreated] = useState<{ id: string; codes: string[] } | null>(null);

  useEffect(() => {
    TierApiService.list()
      .then(setTiers)
      .catch((err) =>
        setTierError(err instanceof Error ? err.message : t('user_form.load_tiers_failed')),
      );
  }, [t]);

  useEffect(() => {
    if (isNew) return;
    let ignore = false;
    RegistrationSettingsApiService.get()
      .then((loaded) => {
        if (!ignore) setAgeMode(loaded.ageVerificationMode ?? null);
      })
      .catch(() => {
        if (!ignore) setAgeMode(null);
      });
    return () => {
      ignore = true;
    };
  }, [isNew]);

  useEffect(() => {
    if (isNew || !userId) return;
    let ignore = false;
    setLoading(true);
    AdminUserApiService.get(userId)
      .then((u) => {
        if (ignore) return;
        setUsername(u.username);
        setTag(u.tag);
        setIsAdmin(u.isAdmin);
        setInitialIsAdmin(u.isAdmin);
        setVerification(verificationOf(u));
        setTierId(u.tierId ?? '');
        setInUse(u.tierSource ? { tierId: u.effectiveTierId ?? null, source: u.tierSource } : null);
        setBio(u.bio ?? '');
      })
      .catch((err) => {
        if (!ignore) setError(err.message);
      })
      .finally(() => {
        if (!ignore) setLoading(false);
      });
    return () => {
      ignore = true;
    };
  }, [userId, isNew]);

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const grantingAdmin = isAdmin && (isNew || !initialIsAdmin);
      if (
        grantingAdmin &&
        !confirm(
          isNew
            ? t('user_form.confirm_admin')
            : `Grant admin access to "${username}"? They will be able to manage the panel.`,
        )
      ) {
        return;
      }

      if (isNew) {
        const createdUser = await AdminUserApiService.create({
          username,
          password,
          tag: tag || undefined,
          isAdmin,
          tierId: tierId || null,
        });
        setCreated({ id: createdUser.id, codes: createdUser.recoveryCodes });
        return;
      } else if (userId) {
        // No verification field here: it changes only through its own buttons (mark and revoke), never on save.
        await AdminUserApiService.update(userId, {
          isAdmin,
          tierId: tierId || null,
          tag: tag || undefined,
          bio: bio || null,
        });
      }
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : t('common.save_failed'));
    } finally {
      setSaving(false);
    }
  };

  /** The one verification change an administrator can make. Revoking takes the account out of every +18 story. */
  const onRevoke = async () => {
    if (!userId || revoking) return;
    if (!confirm(t('user_form.confirm_revoke', { username }))) return;
    setRevoking(true);
    setError(null);
    try {
      await AdminUserApiService.update(userId, { isAdultVerified: false });
      setVerification((current) => current && { ...current, isAdultVerified: false });
    } catch (err) {
      setError(err instanceof Error ? err.message : t('user_form.revoke_failed'));
    } finally {
      setRevoking(false);
    }
  };

  /**
   * Moderation of the public author page: empties the biography, links and theme the person wrote for it. The
   * account, its short bio and its stories stay, and the person may write the page again.
   */
  const onClearAuthorPage = async () => {
    if (!userId || clearingAuthorPage) return;
    if (!confirm(t('user_form.confirm_clear_author_page', { username }))) return;
    setClearingAuthorPage(true);
    setError(null);
    setAuthorPageCleared(false);
    try {
      await AdminUserApiService.clearPublicProfile(userId);
      setAuthorPageCleared(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : t('user_form.clear_author_page_failed'));
    } finally {
      setClearingAuthorPage(false);
    }
  };

  /** Manual mode only: the server refuses a grant in `required`, where the service alone verifies. */
  const onGrant = async () => {
    if (!userId || granting) return;
    if (!confirm(t('user_form.confirm_grant', { username }))) return;
    setGranting(true);
    setError(null);
    try {
      await AdminUserApiService.update(userId, { isAdultVerified: true });
      setVerification(
        (current) =>
          current && {
            ...current,
            isAdultVerified: true,
            verificationStatus: 'active',
            verifiedAt: new Date(),
            verificationMethod: 'manual',
          },
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : t('user_form.grant_failed'));
    } finally {
      setGranting(false);
    }
  };

  const verifiedDate =
    verification?.verifiedAt != null
      ? new Date(verification.verifiedAt).toLocaleDateString(i18n.language)
      : null;
  const verifiedLine = verifiedDate
    ? verification?.verificationMethod
      ? t('user_form.verified_with_method', {
          method: verification.verificationMethod,
          date: verifiedDate,
        })
      : t('user_form.verified_on', { date: verifiedDate })
    : t('user_form.verified_plain');

  return (
    <Modal
      title={isNew ? t('user_form.new_title') : t('user_form.edit_title', { username })}
      onClose={onClose}
    >
      {loading ? (
        <p className="loading-text">{t('common.loading')}</p>
      ) : (
        <div>
          <form className="form-card" onSubmit={(e) => void onSubmit(e)}>
            {isNew && (
              <>
                <label>
                  {t('user_form.username')}
                  <input value={username} onChange={(e) => setUsername(e.target.value)} required />
                </label>
                <label>
                  {t('user_form.password')}
                  <input
                    type="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    required
                    minLength={8}
                  />
                </label>
              </>
            )}
            <label>
              {t('user_form.tag')}
              <input
                value={tag}
                onChange={(e) => setTag(e.target.value)}
                // The tag the account will start with: the username read as a slug (see deriveUserTag).
                placeholder={
                  isNew ? slugifyUserTag(username) || t('user_form.tag_placeholder') : ''
                }
              />
            </label>
            {!isNew && (
              <label>
                {t('user_form.bio')}
                <textarea value={bio} onChange={(e) => setBio(e.target.value)} maxLength={200} />
              </label>
            )}
            <label>
              {t('user_form.tier')}
              <select value={tierId} onChange={(e) => setTierId(e.target.value)}>
                <option value="">{t('user_form.tier_none')}</option>
                {tiers.map((entry) => (
                  <option key={entry.id} value={entry.id}>
                    {entry.name}
                  </option>
                ))}
              </select>
            </label>
            {inUse && (inUse.source === 'subscription' || inUse.source === 'default') && (
              <p className="hint" data-testid="tier-in-use">
                {t(
                  inUse.source === 'subscription'
                    ? 'user_form.tier_in_use_subscription'
                    : 'user_form.tier_in_use_default',
                  {
                    name:
                      tiers.find((entry) => entry.id === inUse.tierId)?.name ?? inUse.tierId ?? '',
                  },
                )}
              </p>
            )}
            {tierError && <p className="error-text">{tierError}</p>}
            <Checkbox checked={isAdmin} onChange={setIsAdmin}>
              {t('user_form.admin_access')}
            </Checkbox>
            {!isNew && verification && (
              <div className="verification-card" data-testid="verification">
                <p>
                  <strong>{t('user_form.verification_title')}</strong>{' '}
                  {verification.verificationStatus === 'pending' && (
                    <span className="status-badge">{t('users.standing_pending')}</span>
                  )}
                  {verification.verificationStatus === 'rejected' && (
                    <span className="status-badge">{t('users.standing_rejected')}</span>
                  )}
                </p>
                <p data-testid="verification-state">
                  {verification.isAdultVerified ? verifiedLine : t('user_form.not_verified')}
                </p>
                {verification.isAdultVerified && (
                  <button
                    type="button"
                    className="button-danger"
                    disabled={revoking || saving}
                    onClick={() => void onRevoke()}
                  >
                    {revoking ? t('user_form.revoking') : t('user_form.revoke')}
                  </button>
                )}
                {!verification.isAdultVerified && ageMode === 'manual' && (
                  <button
                    type="button"
                    disabled={granting || saving}
                    onClick={() => void onGrant()}
                  >
                    {granting ? t('user_form.granting') : t('user_form.grant')}
                  </button>
                )}
                {ageMode && (
                  <p className="hint" data-testid="verification-source">
                    {t(
                      ageMode === 'manual'
                        ? 'user_form.verification_source_manual'
                        : 'user_form.verification_source_required',
                    )}
                  </p>
                )}
              </div>
            )}
            {error && <p className="error-text">{error}</p>}
            <div className="form-actions">
              <button type="submit" disabled={saving}>
                {saving ? t('common.saving') : t('common.save')}
              </button>
              <button type="button" className="button-secondary" onClick={onClose}>
                {t('common.cancel')}
              </button>
            </div>
          </form>
          {!isNew && userId && (
            <div className="form-actions modal-secondary-actions">
              <Link
                to={`/activity?user=${encodeURIComponent(userId)}`}
                className="button button-secondary"
              >
                {t('users.view_activity')}
              </Link>
              <button type="button" onClick={() => setGiftOpen(true)}>
                {t('user_form.gift.title')}
              </button>
              <button type="button" onClick={() => setRecoveryOpen(true)}>
                {t('user_form.open_recovery')}
              </button>
              {/* The page is public: seeing it is how a moderator judges it. Another site (bundle) of the same origin, so a plain link. */}
              <a
                href={`/showcase/author/${encodeURIComponent(username)}`}
                target="_blank"
                rel="noopener noreferrer"
                className="button button-secondary"
              >
                {t('user_form.view_author_page')}
              </a>
              <button
                type="button"
                className="button-danger"
                disabled={clearingAuthorPage}
                onClick={() => void onClearAuthorPage()}
              >
                {clearingAuthorPage
                  ? t('user_form.clearing_author_page')
                  : t('user_form.clear_author_page')}
              </button>
            </div>
          )}
          {authorPageCleared && (
            <p className="hint" data-testid="author-page-cleared">
              {t('user_form.author_page_cleared')}
            </p>
          )}
        </div>
      )}
      {giftOpen && userId && (
        <Modal title={t('user_form.gift.title')} onClose={() => setGiftOpen(false)}>
          <GiftPlanSection userId={userId} username={username} tiers={tiers} titleHidden />
        </Modal>
      )}
      {recoveryOpen && userId && (
        <RecoveryCodesModal
          username={username}
          userId={userId}
          initialCodes={null}
          onClose={() => setRecoveryOpen(false)}
        />
      )}
      {created && (
        <RecoveryCodesModal
          username={username}
          userId={created.id}
          initialCodes={created.codes}
          onClose={onClose}
        />
      )}
    </Modal>
  );
}
