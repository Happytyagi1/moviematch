import { describe, it, expect, vi, beforeEach } from 'vitest';
import { mount, flushPromises } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';

vi.mock('../src/api.js', async (orig) => ({
  ...(await orig()),
  Comments: { list: vi.fn(), replies: vi.fn(), create: vi.fn(), edit: vi.fn(), remove: vi.fn(), like: vi.fn() },
}));

const { Comments, ApiError } = await import('../src/api.js');
const { useAuth } = await import('../src/stores/auth.js');
const { useUi } = await import('../src/stores/ui.js');
const { timeAgo, compactCount } = await import('../src/utils/time.js');
const CommentsSection = (await import('../src/components/CommentsSection.vue')).default;
const CommentItem = (await import('../src/components/CommentItem.vue')).default;

const movie = { id: 1, title: 'Toy Story' };
const comment = (over = {}) => ({
  id: 'c1', movieId: 1, parentId: null, author: { name: 'Ada', avatar: null }, text: 'Loved it', likes: 3, replyCount: 0,
  edited: false, deleted: false, createdAt: new Date(Date.now() - 3 * 86400_000).toISOString(), mine: false, likedByMe: false, ...over,
});
const page = (comments, extra = {}) => ({ comments, nextCursor: null, total: comments.length, ...extra });

let pinia;
beforeEach(() => {
  vi.resetAllMocks();
  pinia = createPinia();
  setActivePinia(pinia);
});
const signIn = () => { useAuth().user = { id: 'u', name: 'Bob', onboarded: true }; };
const mountSection = () => mount(CommentsSection, { props: { movie }, global: { plugins: [pinia] }, attachTo: document.body });

describe('comments section', () => {
  it('loads the film’s comments, Top first, with the total', async () => {
    Comments.list.mockResolvedValue(page([comment(), comment({ id: 'c2', text: 'Classic' })], { total: 5 }));
    const w = mountSection();
    await flushPromises();
    expect(Comments.list).toHaveBeenCalledWith(1, { sort: 'top', cursor: undefined }, expect.anything());
    expect(w.find('h3').text()).toBe('5 comments');
    expect(w.text()).toContain('Loved it');
    expect(w.text()).toContain('3 days ago');
    w.unmount();
  });

  it('never renders comment text as HTML', async () => {
    Comments.list.mockResolvedValue(page([comment({ text: '<img src=x onerror="window.hacked=1"><b>bold</b>' })]));
    const w = mountSection();
    await flushPromises();
    expect(w.find('.text').text()).toBe('<img src=x onerror="window.hacked=1"><b>bold</b>');
    expect(w.find('.text img').exists()).toBe(false);
    expect(w.find('.text b').exists()).toBe(false);
    expect(window.hacked).toBeUndefined();
    w.unmount();
  });

  it('guests see "Sign in to comment", which sends them to sign up', async () => {
    Comments.list.mockResolvedValue(page([]));
    const w = mountSection();
    await flushPromises();
    expect(w.find('textarea').exists()).toBe(false);
    await w.find('.signin').trigger('click');
    expect(useUi().signInPrompt).toEqual({ title: 'Toy Story', intent: 'comment' });
    w.unmount();
  });

  it('signed-in users can post; the new comment appears first and the total goes up', async () => {
    signIn();
    Comments.list.mockResolvedValue(page([comment()]));
    Comments.create.mockResolvedValue({ comment: comment({ id: 'new', text: 'My take', author: { name: 'Bob' }, likes: 0, mine: true }) });
    const w = mountSection();
    await flushPromises();
    await w.find('textarea').setValue('  My take  ');
    await w.find('form').trigger('submit');
    await flushPromises();
    expect(Comments.create).toHaveBeenCalledWith(1, 'My take');
    expect(w.findAll('.comment')[0].text()).toContain('My take');
    expect(w.find('h3').text()).toBe('2 comments');
    expect(w.find('textarea').element.value).toBe(''); // box is cleared
    w.unmount();
  });

  it('switching to Newest reloads in that order', async () => {
    Comments.list.mockResolvedValue(page([comment()]));
    const w = mountSection();
    await flushPromises();
    await w.findAll('.sort .chip')[1].trigger('click');
    await flushPromises();
    expect(Comments.list).toHaveBeenLastCalledWith(1, { sort: 'new', cursor: undefined }, expect.anything());
    w.unmount();
  });
});

describe('a single comment', () => {
  const mountItem = (c) => mount(CommentItem, { props: { comment: c, movie }, global: { plugins: [pinia] } });

  it('likes optimistically, and rolls back if the server refuses', async () => {
    signIn();
    const c = comment();
    let resolve;
    Comments.like.mockReturnValueOnce(new Promise((r) => { resolve = r; }));
    const w = mountItem(c);
    await w.find('[aria-label="Like"]').trigger('click');
    expect(c).toMatchObject({ likedByMe: true, likes: 4 }); // before the server answers
    resolve({ likes: 4, likedByMe: true });
    await flushPromises();
    Comments.like.mockRejectedValueOnce(new ApiError(500, 'Something went wrong'));
    await w.find('[aria-label="Unlike"]').trigger('click');
    await flushPromises();
    expect(c).toMatchObject({ likedByMe: true, likes: 4 }); // rolled back
    expect(useUi().toasts.at(-1)).toMatchObject({ type: 'error' });
  });

  it('guests pressing like are asked to sign up', async () => {
    const w = mountItem(comment());
    await w.find('[aria-label="Like"]').trigger('click');
    expect(Comments.like).not.toHaveBeenCalled();
    expect(useUi().signInPrompt).toMatchObject({ intent: 'comment' });
  });

  it('only your own comments have Edit and Delete; delete asks first', async () => {
    signIn();
    expect(mountItem(comment()).text()).not.toMatch(/Edit|Delete/);
    Comments.remove.mockResolvedValue(null);
    const w = mountItem(comment({ mine: true }));
    const del = () => w.findAll('.act').find((b) => b.text() === 'Delete');
    await del().trigger('click');
    expect(w.text()).toContain('Delete this comment?');
    expect(Comments.remove).not.toHaveBeenCalled();
    await w.find('.confirm .danger').trigger('click');
    await flushPromises();
    expect(Comments.remove).toHaveBeenCalledWith('c1');
    expect(w.emitted('removed')).toHaveLength(1);
  });

  it('shows "N replies" and loads them on demand', async () => {
    Comments.replies.mockResolvedValue(page([comment({ id: 'r1', parentId: 'c1', text: 'Agreed', author: { name: 'Cy' } })]));
    const w = mountItem(comment({ replyCount: 1 }));
    expect(Comments.replies).not.toHaveBeenCalled();
    await w.find('.toggle').trigger('click');
    await flushPromises();
    expect(Comments.replies).toHaveBeenCalledWith('c1', { cursor: undefined });
    expect(w.text()).toContain('Agreed');
  });
});

describe('time and count helpers', () => {
  it('formats like YouTube', () => {
    const now = Date.parse('2026-12-22T12:00:00Z');
    expect(timeAgo('2026-12-22T11:59:40Z', now)).toBe('just now');
    expect(timeAgo('2026-12-22T11:55:00Z', now)).toBe('5 minutes ago');
    expect(timeAgo('2026-12-21T12:00:00Z', now)).toBe('1 day ago');
    expect(timeAgo('2024-12-01T12:00:00Z', now)).toBe('2 years ago');
    expect([999, 1200, 15_000, 2_500_000].map(compactCount)).toEqual(['999', '1.2K', '15K', '2.5M']);
  });
});
