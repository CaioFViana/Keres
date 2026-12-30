import type { FormEvent } from 'react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  EVIDENCE_HOLD_DEFAULT_DAYS,
  EVIDENCE_HOLD_MAX_DAYS,
} from '@keres/shared/metadata/EvidenceHolds';
import { EvidenceHoldsApiService, type EvidenceHoldDetail } from '@/api/EvidenceHoldsApiService';
import { Modal } from '@/components/Modal';

interface EvidenceHoldDialogProps {
  id: string;
  onClose: () => void;
  /** Called after the hold changed on the server, so the list behind the dialog reads again. */
  onChanged: () => void;
}

/**
 * One hold: the copy of the item as it was reported (read only), when it lasts until, and the two things an
 * administrator may do with it: extend it when an authority asks, or let it go when the report was unfounded.
 */
export function EvidenceHoldDialog({ id, onClose, onChanged }: EvidenceHoldDialogProps) {
  const { t, i18n } = useTranslation('admin');
  const [hold, setHold] = useState<EvidenceHoldDetail | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  // Kept as typed, so a half-typed number is not reset under the administrator's hand.
  const [days, setDays] = useState(String(EVIDENCE_HOLD_DEFAULT_DAYS));
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  // Opening the dialog reads the hold, and that read is itself on the activity record (by the server).
  useEffect(() => {
    let ignore = false;
    EvidenceHoldsApiService.get(id)
      .then((detail) => {
        if (!ignore) setHold(detail);
      })
      .catch((err: unknown) => {
        if (!ignore) setLoadError(err instanceof Error ? err.message : String(err));
      });
    return () => {
      ignore = true;
    };
  }, [id]);

  const when = (value: string) => new Date(value).toLocaleString(i18n.language);

  const extend = async (event: FormEvent) => {
    event.preventDefault();
    const count = Number(days);
    if (!Number.isInteger(count) || count < 1 || count > EVIDENCE_HOLD_MAX_DAYS) {
      setNotice(t('evidence_holds.days_range', { max: EVIDENCE_HOLD_MAX_DAYS }));
      return;
    }
    setBusy(true);
    try {
      const updated = await EvidenceHoldsApiService.extend(id, count);
      setHold((current) => (current ? { ...current, ...updated } : current));
      onChanged();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : t('common.action_failed'));
    } finally {
      setBusy(false);
    }
  };

  const release = async () => {
    if (!confirm(t('evidence_holds.confirm_release'))) return;
    setBusy(true);
    try {
      await EvidenceHoldsApiService.release(id);
      onChanged();
      onClose();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : t('common.delete_failed'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title={t('evidence_holds.dialog_title')} onClose={onClose}>
      {loadError && <p className="error-text">{loadError}</p>}
      {!hold && !loadError && <p className="loading-text">{t('common.loading')}</p>}
      {hold && (
        <>
          <div className="detail-panel">
            <dl>
              <dt>{t('evidence_holds.column_target')}</dt>
              <dd>
                {t(`evidence_holds.targets.${hold.targetKind}`)} <code>{hold.targetId}</code>
              </dd>
              <dt>{t('evidence_holds.column_subject')}</dt>
              <dd>{hold.subjectUserId ? <code>{hold.subjectUserId}</code> : '-'}</dd>
              <dt>{t('evidence_holds.column_created')}</dt>
              <dd>{when(hold.createdAt)}</dd>
              <dt>{t('evidence_holds.column_expires')}</dt>
              <dd>{when(hold.expiresAt)}</dd>
              <dt>{t('evidence_holds.column_made_by')}</dt>
              <dd>
                {hold.createdBy === null
                  ? t('evidence_holds.automatic')
                  : t('evidence_holds.by_admin')}
              </dd>
              <dt>{t('evidence_holds.column_note')}</dt>
              <dd>{hold.note ?? '-'}</dd>
            </dl>
            <p className="hint">{t('evidence_holds.copy_title')}</p>
            <pre>{JSON.stringify(hold.snapshot, null, 2)}</pre>
          </div>

          <form className="form-card" onSubmit={(e) => void extend(e)}>
            <label>
              {t('evidence_holds.extend_label')}
              <input
                type="number"
                min={1}
                max={EVIDENCE_HOLD_MAX_DAYS}
                step={1}
                value={days}
                onChange={(e) => setDays(e.target.value)}
              />
            </label>
            <span className="hint">{t('evidence_holds.extend_hint')}</span>
            <div className="form-actions">
              <button type="submit" disabled={busy}>
                {t('evidence_holds.extend')}
              </button>
            </div>
          </form>

          <div className="form-actions">
            <button
              type="button"
              className="button-danger"
              disabled={busy}
              onClick={() => void release()}
            >
              {t('evidence_holds.let_go')}
            </button>
          </div>
        </>
      )}
      {notice && (
        <Modal title={t('common.notice')} onClose={() => setNotice(null)}>
          <p>{notice}</p>
        </Modal>
      )}
    </Modal>
  );
}
