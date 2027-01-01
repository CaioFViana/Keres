import Button from '@/src/components/common/controls/Button/Button';
import {
  ScreenError,
  ScreenLoading,
} from '@/src/components/common/feedback/ScreenState/ScreenState';
import ThemedText from '@/src/components/common/display/ThemedText/ThemedText';
import FormField from '@/src/components/common/forms/FormField/FormField';
import PasswordInput from '@/src/components/common/inputs/PasswordInput/PasswordInput';
import TextInput from '@/src/components/common/inputs/TextInput/TextInput';
import EntityFormContainer from '@/src/components/common/forms/EntityFormContainer/EntityFormContainer';
import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, Text, TouchableOpacity } from 'react-native';
import { LoadingIndicator } from '@/src/components/common/feedback/LoadingIndicator/LoadingIndicator';
import { useDrizzle } from '@/src/db';
import type { ServerSelect } from '@/src/db/schema';
import { redeemRecoveryCode } from '@/src/services/api/AuthApiService';
import { isOfflineError } from '@/src/services/api/apiClient';
import { accountNeedsVerification } from '@/src/services/auth/ageVerificationRouting';
import { authTokenManager } from '@/src/services/auth/AuthTokenManager';
import {
  authenticateWithKeresServer,
  keresAuthAlertMessage,
} from '@/src/services/auth/keresServerAuth';
import { createServerService } from '@/src/services/servers/ServerService';
import { entityEventEmitter } from '@/src/state/events/EventEmitter';
import { AppAlert } from '@/src/state/ui/AppAlert';
import { useUserSettingsStore } from '@/src/state/app/userSettingsStore';
import { useTheme } from '@/src/theme';
import { getCommonInputStyles } from '@/src/theme/commonStyles';
import { isDefaultServerUrl, serverDisplayName } from '@/src/utils/auth/defaultServer';
import { isHostedByApi } from '@/src/utils/platform/clientFlavor';
import { fireAndLog } from '@/src/utils/logging/fireAndLog';
import { logger } from '@/src/utils/logging/logger';

export type ServerReLoginMode = 'login' | 'recover';

/** How a re-login ended: the renewed server, and whether its account must be verified first. */
export interface ServerReLoginResult {
  serverId: string;
  needsVerification: boolean;
}

interface ServerReLoginFormProps {
  serverId: string;
  /** Controlled by the owning screen: it registers the way back (recover returns to login). */
  mode: ServerReLoginMode;
  onModeChange: (mode: ServerReLoginMode) => void;
  onCompleted: (result: ServerReLoginResult) => void;
  /** Leaves without renewing anything (the server is gone, or the error screen's back). */
  onClose: () => void;
}

const MIN_PASSWORD_LENGTH = 8;

/**
 * Renews the session of one server already registered on this device: the password again on
 * `login`, or a recovery code plus a new password on `recover` - the same exchange the
 * registration form and ChangePasswordScreen already make, pointed at the saved server instead
 * of a new one. Nothing here navigates: where a finished re-login lands is each stack's own
 * business (see the two screens that wrap this form), which is what keeps the back button and
 * the header arrow honest in both of them.
 */
const ServerReLoginForm = ({
  serverId,
  mode,
  onModeChange,
  onCompleted,
  onClose,
}: ServerReLoginFormProps) => {
  const { t, i18n } = useTranslation();
  const { colors } = useTheme();
  const commonInputStyles = getCommonInputStyles(colors);
  const drizzleDb = useDrizzle();
  const [serverService] = useState(() => createServerService(drizzleDb));
  const activeServer = useUserSettingsStore((state) => state.activeServer);
  const setActiveServer = useUserSettingsStore((state) => state.setActiveServer);

  const [server, setServer] = useState<ServerSelect | null>(null);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [recoveryCode, setRecoveryCode] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    fireAndLog(
      (async () => {
        setLoading(true);
        setError(null);
        try {
          const fetchedServer = await serverService.getServerById(serverId);
          if (cancelled) return;
          if (!fetchedServer) {
            setError(t('server_not_found'));
          } else {
            setServer(fetchedServer);
            setUsername(fetchedServer.userName);
          }
        } catch (err) {
          logger.error('Failed to load server:', err);
          if (!cancelled) setError(t('failed_to_load_server'));
        } finally {
          if (!cancelled) setLoading(false);
        }
      })(),
      'ServerReLoginForm',
    );
    return () => {
      cancelled = true;
    };
  }, [serverId, serverService, t]);

  /**
   * Persists a fresh session on the saved row - never a new one, so the stories linked to this
   * server keep pointing at it. Only the active server is re-pointed at its refreshed copy:
   * renewing a server must not switch which server the app is talking to.
   */
  const saveSession = useCallback(
    async (next: {
      userId: string;
      userName: string;
      tag: string | null;
      accessToken: string;
      refreshToken: string;
    }) => {
      await serverService.updateServer(serverId, {
        idUser: next.userId,
        userName: next.userName,
        tag: next.tag,
      });
      await authTokenManager.updateTokens(serverId, next.accessToken, next.refreshToken);
      if (activeServer?.id === serverId) {
        const refreshed = await serverService.getServerById(serverId);
        if (refreshed) setActiveServer(refreshed);
      }
      entityEventEmitter.emit('server_connection_changed');
    },
    [activeServer?.id, serverId, serverService, setActiveServer],
  );

  const handleLogin = useCallback(async () => {
    if (!server) return;
    if (!username.trim()) {
      AppAlert.alert(t('error'), t('server_relogin_username_required'));
      return;
    }
    if (!password) {
      AppAlert.alert(t('error'), t('server_relogin_password_required'));
      return;
    }

    setSaving(true);
    setError(null);
    try {
      const auth = await authenticateWithKeresServer({
        address: server.url,
        username: username.trim(),
        password,
        isRegistering: false,
        needsAuth: true,
        urlChangedWithoutPassword: false,
        existingUserId: server.idUser,
        existingTag: server.tag,
        language: i18n.language,
      });
      if (!auth.ok) {
        AppAlert.alert(t('error'), keresAuthAlertMessage(t, auth));
        setSaving(false);
        return;
      }

      await saveSession({
        userId: auth.userId,
        userName: username.trim(),
        tag: auth.tag,
        accessToken: auth.accessToken,
        refreshToken: auth.refreshToken,
      });
      const needsVerification = await accountNeedsVerification(
        { ...server, idUser: auth.userId, userName: username.trim(), tag: auth.tag },
        auth,
        false,
      );
      AppAlert.alert(t('success'), t('account_signed_in_successfully'));
      onCompleted({ serverId, needsVerification });
    } catch (err) {
      logger.error('Failed to sign in again:', err);
      const message = isOfflineError(err) ? t('server_unreachable') : t('failed_to_save_server');
      setError(message);
      AppAlert.alert(t('error'), message);
    } finally {
      setSaving(false);
    }
  }, [server, serverId, username, password, i18n.language, saveSession, onCompleted, t]);

  const handleRecover = useCallback(async () => {
    if (!server) return;
    if (!username.trim()) {
      AppAlert.alert(t('error'), t('server_relogin_username_required'));
      return;
    }
    if (!recoveryCode.trim()) {
      AppAlert.alert(t('error'), t('recovery_code_required'));
      return;
    }
    if (password.length < MIN_PASSWORD_LENGTH) {
      AppAlert.alert(t('error'), t('new_password_too_short'));
      return;
    }
    if (password !== confirmPassword) {
      AppAlert.alert(t('error'), t('passwords_do_not_match'));
      return;
    }

    setSaving(true);
    setError(null);
    try {
      const outcome = await redeemRecoveryCode(server.url, username.trim(), recoveryCode, password);
      if (!outcome.success) {
        AppAlert.alert(
          t('error'),
          outcome.reason === 'invalid_code'
            ? t('recovery_code_invalid')
            : outcome.reason === 'rate_limited'
              ? t('recovery_code_rate_limited')
              : `${t('server_error')}: ${outcome.status}`,
        );
        setSaving(false);
        return;
      }

      await saveSession({
        userId: outcome.result.userId,
        userName: username.trim(),
        tag: outcome.result.tag,
        accessToken: outcome.result.accessToken,
        refreshToken: outcome.result.refreshToken,
      });
      AppAlert.alert(t('success'), t('password_reset_successfully'));
      onCompleted({ serverId, needsVerification: false });
    } catch (err) {
      logger.error('Failed to recover account with a code:', err);
      const message = isOfflineError(err) ? t('server_unreachable') : t('failed_to_save_server');
      setError(message);
      AppAlert.alert(t('error'), message);
    } finally {
      setSaving(false);
    }
  }, [
    server,
    serverId,
    username,
    recoveryCode,
    password,
    confirmPassword,
    saveSession,
    onCompleted,
    t,
  ]);

  if (loading) return <ScreenLoading message={t('loading_server_data')} />;
  if (error && !server) {
    return <ScreenError message={error} onGoBack={onClose} />;
  }
  if (!server) return <ScreenError message={t('server_not_found')} onGoBack={onClose} />;

  return (
    <EntityFormContainer
      planUsage={false}
      title={t('server_relogin_title')}
      description={t('server_relogin_description')}
      actions={
        <Button
          onPress={mode === 'recover' ? handleRecover : handleLogin}
          disabled={saving}
          testID={mode === 'recover' ? 'server-relogin-recover-button' : 'server-relogin-button'}
        >
          {saving ? (
            <LoadingIndicator color={colors.onPrimary} />
          ) : mode === 'recover' ? (
            t('reset_password_button')
          ) : (
            t('log_in')
          )}
        </Button>
      }
    >
      <ThemedText tone="secondary" style={styles.serverLine}>
        {`${serverDisplayName(server, t)} · ${server.url}`}
        {isDefaultServerUrl(server.url)
          ? ` · ${t(isHostedByApi() ? 'default_server_title_hosted' : 'default_server_title')}`
          : ''}
      </ThemedText>

      <FormField label={t('username')}>
        {(fieldAccessibility) => (
          <TextInput
            {...fieldAccessibility}
            placeholder={t('username_placeholder')}
            value={username}
            onChangeText={setUsername}
            style={commonInputStyles.input}
            autoCapitalize="none"
          />
        )}
      </FormField>

      {mode === 'login' ? (
        <>
          <FormField label={t('password')}>
            {(fieldAccessibility) => (
              <PasswordInput
                {...fieldAccessibility}
                placeholder={t('password_placeholder')}
                value={password}
                onChangeText={setPassword}
              />
            )}
          </FormField>
          <TouchableOpacity onPress={() => onModeChange('recover')} style={styles.linkRow}>
            <Text style={[styles.linkText, { color: colors.primary }]}>
              {t('forgot_password_link')}
            </Text>
          </TouchableOpacity>
        </>
      ) : (
        <>
          <ThemedText tone="secondary" style={{ marginBottom: 20 }}>
            {t('recover_account_description')}
          </ThemedText>
          <FormField label={t('recovery_code_label')}>
            {(fieldAccessibility) => (
              <TextInput
                {...fieldAccessibility}
                placeholder={t('recovery_code_placeholder')}
                value={recoveryCode}
                onChangeText={setRecoveryCode}
                style={commonInputStyles.input}
                autoCapitalize="characters"
                autoCorrect={false}
                spellCheck={false}
              />
            )}
          </FormField>
          <FormField label={t('new_password')}>
            {(fieldAccessibility) => (
              <PasswordInput
                {...fieldAccessibility}
                placeholder={t('new_password_placeholder')}
                value={password}
                onChangeText={setPassword}
              />
            )}
          </FormField>
          <FormField label={t('confirm_new_password')}>
            {(fieldAccessibility) => (
              <PasswordInput
                {...fieldAccessibility}
                placeholder={t('confirm_new_password_placeholder')}
                value={confirmPassword}
                onChangeText={setConfirmPassword}
              />
            )}
          </FormField>
          <TouchableOpacity onPress={() => onModeChange('login')} style={styles.linkRow}>
            <Text style={[styles.linkText, { color: colors.primary }]}>{t('back_to_login')}</Text>
          </TouchableOpacity>
        </>
      )}

      {error ? <Text style={[styles.errorText, { color: colors.error }]}>{error}</Text> : null}
    </EntityFormContainer>
  );
};

const styles = StyleSheet.create({
  serverLine: { marginBottom: 16 },
  errorText: { marginTop: 10, textAlign: 'center' },
  linkRow: { marginTop: 8, alignSelf: 'flex-start' },
  linkText: { fontSize: 14, fontWeight: '600' },
});

export default ServerReLoginForm;
