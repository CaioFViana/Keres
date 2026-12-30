import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { useShowcaseAuth } from '@/showcase/auth/ShowcaseAuthProvider';
import { authorPath } from '@/showcase/format';
import { OwnerAvatar } from './OwnerAvatar';

/**
 * The showcase's own sign-in: username + password in a small dialog, for unlocking the
 * adults-only shelf. Tab-scoped and separate from every other session on the origin.
 */
export function LoginDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation('showcase');
  const { login } = useShowcaseAuth();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!username.trim() || !password || busy) {
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await login(username.trim(), password);
      onClose();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : t('auth.login_failed'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="login-backdrop" onClick={onClose}>
      <div
        className="gate-card"
        role="dialog"
        aria-modal="true"
        aria-label={t('auth.sign_in')}
        onClick={(event) => event.stopPropagation()}
      >
        <h1>{t('auth.sign_in')}</h1>
        <p className="muted">{t('auth.sign_in_hint')}</p>
        <form onSubmit={(event) => void submit(event)}>
          <input
            value={username}
            onChange={(event) => setUsername(event.target.value)}
            placeholder={t('auth.username')}
            autoComplete="username"
            aria-label={t('auth.username')}
            autoFocus
            required
          />
          <input
            type="password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            placeholder={t('auth.password')}
            autoComplete="current-password"
            aria-label={t('auth.password')}
            required
          />
          {error && <p className="error-text">{error}</p>}
          <div className="gate-actions">
            <button type="button" className="button-secondary" onClick={onClose}>
              {t('common.cancel')}
            </button>
            <button type="submit" disabled={busy}>
              {busy ? t('auth.signing_in') : t('auth.sign_in')}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

export function AuthButton({ onSignIn }: { onSignIn: () => void }) {
  const { t } = useTranslation('showcase');
  const { status, viewer, logout } = useShowcaseAuth();

  if (status === 'loading') {
    return null;
  }
  if (status === 'anonymous' || status === 'unavailable') {
    return (
      <button type="button" className="button-secondary" onClick={onSignIn}>
        {t('auth.sign_in')}
      </button>
    );
  }
  // Just the avatar, linking to the viewer's own author page - no name, no standing suffix.
  return (
    <span className="auth-state">
      {viewer && (
        <Link
          to={authorPath(viewer.username)}
          className="auth-avatar-link"
          title={viewer.username}
          aria-label={viewer.username}
        >
          <OwnerAvatar
            owner={{
              username: viewer.username,
              tag: viewer.tag,
              avatarColor: viewer.avatarColor ?? null,
              avatarIcon: viewer.avatarIcon ?? null,
            }}
            size={28}
          />
        </Link>
      )}{' '}
      <button type="button" className="button-secondary" onClick={() => void logout()}>
        {t('auth.sign_out')}
      </button>
    </span>
  );
}
