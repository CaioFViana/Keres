import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import SparkMD5 from 'spark-md5';
import type {
  AdminNewsPost,
  NewsPostAttachment,
  NewsPostKind,
  NewsPostStatus,
  NewsPostWriteInput,
} from '@keres/shared';
import { StorySearchSelect } from './StorySearchSelect';
import { NewsPostsApiService } from '@/api/NewsPostsApiService';
import { Modal } from '@/components/Modal';
import { Pagination } from '@/components/Pagination';

/** What an image is, before it reaches the server: a declared hash and, for a new one, its bytes. */
interface DraftImage {
  hash: string;
  mimeType: string;
  sizeBytes: number;
  caption: string;
  file: File | null;
  /** The picked file's own name; null for an image already on the server, which has none to show. */
  fileName: string | null;
}

const PAGE_SIZE = 25;

const IMAGE_ACCEPT = 'image/png,image/jpeg,image/webp,image/gif,image/bmp';
const IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/bmp']);

const emptyForm = (): NewsPostWriteInput & { images: DraftImage[] } => ({
  title: '',
  body: '',
  referencedStoryId: null,
  isNsfw: false,
  attachments: [],
  images: [],
});

const formatDate = (value: string | null): string =>
  value === null ? '—' : new Date(value).toLocaleString();

const imageOf = (attachment: NewsPostAttachment): DraftImage => ({
  hash: attachment.hash,
  mimeType: attachment.mimeType,
  sizeBytes: attachment.sizeBytes,
  caption: attachment.caption ?? '',
  file: null,
  fileName: null,
});

/**
 * News and Timeline in the panel: the official posts are written and published here, and a user's
 * post is only moderated - hidden, restored or deleted - never edited. The two collections share
 * one table, one editor and one lifecycle; `kind` is what separates them.
 */
export function NewsPage() {
  const { t } = useTranslation('admin');
  const [posts, setPosts] = useState<AdminNewsPost[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const [kind, setKind] = useState<NewsPostKind | ''>('');
  const [status, setStatus] = useState<NewsPostStatus | ''>('');
  const [includeDeleted, setIncludeDeleted] = useState(false);
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);

  // `new` opens an empty official draft; any other value is the post being edited.
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState(emptyForm);
  // The referenced story's title as loaded for editing, until a fresh pick replaces it.
  const [referencedLabel, setReferencedLabel] = useState<string | null>(null);
  const [inspecting, setInspecting] = useState<AdminNewsPost | null>(null);

  const filters = useMemo(
    () => ({
      kind: kind === '' ? undefined : kind,
      status: status === '' ? undefined : status,
      includeDeleted: includeDeleted ? ('true' as const) : undefined,
      q: search.trim() === '' ? undefined : search.trim(),
      limit: PAGE_SIZE,
      offset: (page - 1) * PAGE_SIZE,
    }),
    [kind, status, includeDeleted, search, page],
  );

  const load = () => {
    setLoading(true);
    NewsPostsApiService.list(filters)
      .then((page) => {
        setPosts(page.items);
        setTotal(page.total);
      })
      .catch((err) => setError(err.message))
      .finally(() => setLoading(false));
  };
  useEffect(load, [filters]);

  const startNew = () => {
    setError(null);
    setEditingId('new');
    setReferencedLabel(null);
    setForm(emptyForm());
  };

  const startEdit = (post: AdminNewsPost) => {
    setError(null);
    setEditingId(post.id);
    setReferencedLabel(post.referencedStoryTitle);
    setForm({
      title: post.title,
      body: post.body,
      referencedStoryId: post.referencedStoryId,
      isNsfw: post.isNsfw,
      attachments: [],
      images: post.attachments.map(imageOf),
    });
  };

  const cancel = () => {
    setEditingId(null);
    setReferencedLabel(null);
    setForm(emptyForm());
  };

  const addImages = async (files: FileList | null) => {
    if (!files) return;
    const picked: File[] = Array.from(files);
    const rejected = picked.filter((file) => !IMAGE_TYPES.has(file.type));
    if (rejected.length > 0) {
      setError(t('news.imagesOnly'));
      return;
    }
    const added: DraftImage[] = [];
    for (const file of picked) {
      const hash = SparkMD5.ArrayBuffer.hash(await file.arrayBuffer());
      added.push({
        hash,
        mimeType: file.type,
        sizeBytes: file.size,
        caption: '',
        file,
        fileName: file.name,
      });
    }
    setForm((current) => ({ ...current, images: [...current.images, ...added] }));
  };

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    setSaving(true);
    try {
      const payload: NewsPostWriteInput = {
        title: form.title,
        body: form.body,
        referencedStoryId: form.referencedStoryId,
        isNsfw: form.isNsfw,
        attachments: form.images.map((image, index) => ({
          hash: image.hash,
          mimeType: image.mimeType,
          sizeBytes: image.sizeBytes,
          sortOrder: index,
          caption: image.caption.trim() === '' ? null : image.caption.trim(),
        })),
      };
      const saved =
        editingId === 'new'
          ? await NewsPostsApiService.create(payload)
          : await NewsPostsApiService.update(editingId as string, payload);
      // The metadata is stored; the bytes go up one by one, deduplicated on the server.
      for (const image of form.images) {
        if (image.file) await NewsPostsApiService.upload(saved.id, image.hash, image.file);
      }
      cancel();
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : t('common.saveFailed'));
    } finally {
      setSaving(false);
    }
  };

  const publish = async (post: AdminNewsPost) => {
    try {
      await NewsPostsApiService.publish(post.id);
      load();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : t('common.saveFailed'));
    }
  };

  const toggleHidden = async (post: AdminNewsPost) => {
    try {
      await NewsPostsApiService.setHidden(post.id, !post.isHidden);
      load();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : t('common.saveFailed'));
    }
  };

  const remove = async (post: AdminNewsPost) => {
    if (!confirm(t('news.confirmDelete', { title: post.title || t('news.untitled') }))) return;
    try {
      await NewsPostsApiService.remove(post.id);
      load();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : t('common.deleteFailed'));
    }
  };

  return (
    <div>
      <div className="page-header">
        <h1>{t('news.title')}</h1>
        <button type="button" onClick={startNew}>
          {t('news.newPost')}
        </button>
      </div>

      <p className="hint">{t('news.intro')}</p>

      <form
        className="toolbar news-filters"
        onSubmit={(event) => {
          event.preventDefault();
          setPage(1);
          load();
        }}
      >
        <label>
          {t('news.kind')}
          <select
            value={kind}
            onChange={(event) => {
              setKind(event.target.value as NewsPostKind | '');
              setPage(1);
            }}
          >
            <option value="">{t('news.allKinds')}</option>
            <option value="official">{t('news.kindOfficial')}</option>
            <option value="user">{t('news.kindUser')}</option>
          </select>
        </label>
        <label>
          {t('news.status')}
          <select
            value={status}
            onChange={(event) => {
              setStatus(event.target.value as NewsPostStatus | '');
              setPage(1);
            }}
          >
            <option value="">{t('news.allStatuses')}</option>
            <option value="draft">{t('news.statusDraft')}</option>
            <option value="published">{t('news.statusPublished')}</option>
          </select>
        </label>
        <label className="news-search">
          {t('news.search')}
          <input
            value={search}
            onChange={(event) => {
              setSearch(event.target.value);
              setPage(1);
            }}
          />
        </label>
        <label className="checkbox-label switch">
          <input
            type="checkbox"
            checked={includeDeleted}
            onChange={(event) => {
              setIncludeDeleted(event.target.checked);
              setPage(1);
            }}
          />
          {t('news.includeDeleted')}
        </label>
        <button type="submit">{t('news.apply')}</button>
      </form>

      {error && <p className="error-text">{error}</p>}

      {loading ? (
        <p className="loading-text">{t('common.loading')}</p>
      ) : posts.length === 0 ? (
        <p className="empty-state news-empty">{t('news.empty')}</p>
      ) : (
        <>
          <p className="hint">{t('news.count', { count: total })}</p>
          <div className="table-scroll">
            <table className="data-table">
              <thead>
                <tr>
                  <th>{t('news.columnTitle')}</th>
                  <th>{t('news.columnAuthor')}</th>
                  <th>{t('news.columnKind')}</th>
                  <th>{t('news.columnStatus')}</th>
                  <th>{t('news.columnPublished')}</th>
                  <th>{t('news.columnActions')}</th>
                </tr>
              </thead>
              <tbody>
                {posts.map((post) => (
                  <tr key={post.id} className={post.isDeleted ? 'row-deleted' : undefined}>
                    <td>
                      <button
                        type="button"
                        className="link-button"
                        onClick={() => setInspecting(post)}
                      >
                        {post.title || t('news.untitled')}
                      </button>
                      {post.isNsfw && (
                        <span className="news-badges">
                          <span className="status-badge accent">{t('news.nsfw')}</span>
                        </span>
                      )}
                    </td>
                    <td>@{post.author.username}</td>
                    <td>
                      {post.kind === 'official' ? t('news.kindOfficial') : t('news.kindUser')}
                    </td>
                    <td>
                      <span
                        className={
                          post.status === 'published' ? 'status-badge published' : 'status-badge'
                        }
                      >
                        {post.status === 'published'
                          ? t('news.statusPublished')
                          : t('news.statusDraft')}
                      </span>
                      {(post.isHidden || post.isDeleted) && (
                        <span className="news-badges">
                          {post.isHidden && (
                            <span className="status-badge deleted">{t('news.hidden')}</span>
                          )}
                          {post.isDeleted && (
                            <span className="status-badge deleted">{t('news.deleted')}</span>
                          )}
                        </span>
                      )}
                    </td>
                    <td>{formatDate(post.publishedAt)}</td>
                    <td className="row-actions">
                      {post.kind === 'official' && !post.isDeleted && (
                        <button
                          type="button"
                          className="button-secondary"
                          onClick={() => startEdit(post)}
                        >
                          {t('common.edit')}
                        </button>
                      )}
                      {post.kind === 'official' && post.status === 'draft' && !post.isDeleted && (
                        <button
                          type="button"
                          className="button-secondary"
                          onClick={() => void publish(post)}
                        >
                          {t('news.publish')}
                        </button>
                      )}
                      {post.kind === 'user' && !post.isDeleted && (
                        <button
                          type="button"
                          className="button-secondary"
                          onClick={() => void toggleHidden(post)}
                        >
                          {post.isHidden ? t('news.restore') : t('news.hide')}
                        </button>
                      )}
                      {!post.isDeleted && (
                        <button
                          type="button"
                          className="button-danger"
                          onClick={() => void remove(post)}
                        >
                          {t('common.delete')}
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pagination page={page} pageSize={PAGE_SIZE} total={total} onPageChange={setPage} />
        </>
      )}

      {editingId && (
        <Modal
          title={editingId === 'new' ? t('news.newPost') : t('news.editPost')}
          onClose={cancel}
        >
          <form className="form-card" onSubmit={(event) => void save(event)}>
            <label>
              {t('news.fieldTitle')}
              <input
                value={form.title}
                maxLength={200}
                onChange={(event) =>
                  setForm((current) => ({ ...current, title: event.target.value }))
                }
              />
            </label>
            <label>
              {t('news.fieldBody')}
              <textarea
                rows={8}
                value={form.body}
                onChange={(event) =>
                  setForm((current) => ({ ...current, body: event.target.value }))
                }
              />
            </label>
            <label>
              {t('news.fieldStory')} <span className="hint">{t('news.fieldStoryHint')}</span>
              <StorySearchSelect
                value={form.referencedStoryId ?? null}
                initialLabel={referencedLabel}
                disabled={saving}
                onChange={(storyId) =>
                  setForm((current) => ({ ...current, referencedStoryId: storyId }))
                }
              />
            </label>
            <label className="checkbox-label switch">
              <input
                type="checkbox"
                checked={form.isNsfw}
                onChange={(event) =>
                  setForm((current) => ({ ...current, isNsfw: event.target.checked }))
                }
              />
              {t('news.fieldNsfw')}
            </label>
            <p className="hint">{t('news.fieldNsfwHint')}</p>

            <fieldset className="news-images">
              <legend>{t('news.images')}</legend>
              <label className="file-picker">
                <span className="file-picker-button">{t('news.addImages')}</span>
                <input
                  type="file"
                  accept={IMAGE_ACCEPT}
                  multiple
                  onChange={(event) => void addImages(event.target.files)}
                />
              </label>
              {form.images.length > 0 && (
                <ul className="attachment-list">
                  {form.images.map((image, index) => (
                    <li key={`${image.hash}-${index}`}>
                      <span className="attachment-name" title={image.fileName ?? image.hash}>
                        {image.fileName ?? `${image.hash.slice(0, 8)}…`}
                      </span>
                      <span className="hint attachment-type">{image.mimeType}</span>
                      <input
                        value={image.caption}
                        placeholder={t('news.caption')}
                        onChange={(event) =>
                          setForm((current) => ({
                            ...current,
                            images: current.images.map((candidate, candidateIndex) =>
                              candidateIndex === index
                                ? { ...candidate, caption: event.target.value }
                                : candidate,
                            ),
                          }))
                        }
                      />
                      <button
                        type="button"
                        className="button-secondary"
                        onClick={() =>
                          setForm((current) => ({
                            ...current,
                            images: current.images.filter(
                              (_, candidateIndex) => candidateIndex !== index,
                            ),
                          }))
                        }
                      >
                        {t('news.removeImage')}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </fieldset>

            <div className="form-actions">
              <button type="submit" disabled={saving}>
                {saving ? t('common.saving') : t('common.save')}
              </button>
              <button type="button" className="button-secondary" onClick={cancel}>
                {t('common.cancel')}
              </button>
            </div>
          </form>
        </Modal>
      )}

      {inspecting && (
        <Modal title={inspecting.title || t('news.untitled')} onClose={() => setInspecting(null)}>
          <p className="hint news-inspect-meta">
            @{inspecting.author.username} ·{' '}
            {inspecting.kind === 'official' ? t('news.kindOfficial') : t('news.kindUser')}
          </p>
          {inspecting.referencedStoryTitle && (
            <p className="hint news-inspect-meta">
              {t('news.referencedStory')}: {inspecting.referencedStoryTitle}
            </p>
          )}
          <p className="news-body">{inspecting.body}</p>
          {inspecting.attachments.length > 0 && (
            <p className="hint">{t('news.imageCount', { count: inspecting.attachments.length })}</p>
          )}
        </Modal>
      )}

      {notice && (
        <Modal title={t('common.notice')} onClose={() => setNotice(null)}>
          <p>{notice}</p>
        </Modal>
      )}
    </div>
  );
}
