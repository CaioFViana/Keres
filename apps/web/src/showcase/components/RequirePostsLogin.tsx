import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useShowcaseAuth } from '@/showcase/auth/ShowcaseAuthProvider';
import { useShowcaseConfig } from '@/showcase/config/ShowcaseConfigProvider';
import { LoginDialog } from './LoginDialog';

/**
 * The News/Timeline gate, mirroring the server's: when this host requires a sign-in for posts,
 * an anonymous reader gets the sign-in offer instead of a page whose every fetch can only fail.
 * The server still answers 401 itself - this guard is the surface, never the enforcement.
 * A config that has not loaded (or an older server without the flag) reads as open.
 */
export function RequirePostsLogin({ children }: { children: ReactNode }) {
  const { t } = useTranslation('showcase');
  const config = useShowcaseConfig();
  const { status } = useShowcaseAuth();
  const [loginOpen, setLoginOpen] = useState(false);

  if (status === 'loading') {
    return <p className="muted">{t('post.loading')}</p>;
  }
  if (
    config?.newsTimelineLoginRequired === true &&
    (status === 'anonymous' || status === 'unavailable')
  ) {
    return (
      <section className="post-detail-page">
        {loginOpen && <LoginDialog onClose={() => setLoginOpen(false)} />}
        <p className="muted">
          {t('post.login_required')}{' '}
          <button type="button" className="button-secondary" onClick={() => setLoginOpen(true)}>
            {t('auth.sign_in')}
          </button>
        </p>
      </section>
    );
  }
  return <>{children}</>;
}
