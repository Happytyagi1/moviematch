import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import path from 'node:path';
import request from 'supertest';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { createApp } from '../src/app.js';
import { Recommender } from '../src/ml/recommender.js';
import { Comment } from '../src/models/Comment.js';
import { CommentLike } from '../src/models/CommentLike.js';
import { cleanCommentText } from '../src/services/comments.js';
import { fakeFirebase } from './helpers.js';

let mongod, app, rec, firebase, MOVIE;

beforeAll(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
  await Promise.all([Comment.init(), CommentLike.init()]);
  rec = Recommender.load(path.resolve(import.meta.dirname, '../model'));
  firebase = fakeFirebase();
  app = createApp({ recommender: rec, firebase });
  MOVIE = rec.movies.find((m) => m.title === 'Toy Story').id;
}, 120_000);
afterAll(async () => {
  await mongoose.disconnect();
  await mongod?.stop();
});
beforeEach(async () => {
  await Promise.all(Object.values(mongoose.connection.collections).map((c) => c.deleteMany({})));
});

/** A signed-in browser (keeps the session cookie). */
async function user(name) {
  const agent = request.agent(app);
  const email = `${name.toLowerCase()}@example.com`;
  await agent.post('/api/auth/session').send({ idToken: firebase.idToken({ uid: `uid-${name}`, email, name }) }).expect(201);
  return agent;
}
const post = (agent, body, movie = MOVIE) => agent.post(`/api/movies/${movie}/comments`).send(body);
const list = (agent, q = '') => agent.get(`/api/movies/${MOVIE}/comments${q}`);

describe('reading comments', () => {
  it('guests can read comments but not post, like, edit or delete', async () => {
    const ada = await user('Ada');
    const { body } = await post(ada, { text: 'Great film' }).expect(201);
    const guest = request(app);
    const page = await list(guest).expect(200);
    expect(page.body).toMatchObject({ total: 1, nextCursor: null });
    expect(page.body.comments[0]).toMatchObject({ text: 'Great film', author: { name: 'Ada' }, mine: false, likedByMe: false });
    expect((await post(guest, { text: 'hi' })).status).toBe(401);
    expect((await guest.put(`/api/comments/${body.comment.id}/like`).send({ liked: true })).status).toBe(401);
    expect((await guest.patch(`/api/comments/${body.comment.id}`).send({ text: 'x' })).status).toBe(401);
    expect((await guest.delete(`/api/comments/${body.comment.id}`)).status).toBe(401);
  });

  it('sorts by newest, and by top (most liked first)', async () => {
    const ada = await user('Ada');
    const bob = await user('Bob');
    const first = (await post(ada, { text: 'first' })).body.comment;
    await post(ada, { text: 'second' });
    const third = (await post(ada, { text: 'third' })).body.comment;
    await bob.put(`/api/comments/${first.id}/like`).send({ liked: true }).expect(200);
    expect((await list(bob, '?sort=new')).body.comments.map((c) => c.text)).toEqual(['third', 'second', 'first']);
    const top = (await list(bob, '?sort=top')).body.comments;
    expect(top[0]).toMatchObject({ text: 'first', likes: 1, likedByMe: true });
    expect(top.map((c) => c.id)).toContain(third.id);
  });

  it('pages through comments with cursors, with no repeats or gaps', async () => {
    const ada = await user('Ada');
    for (let i = 0; i < 25; i++) await post(ada, { text: `comment ${i}` });
    for (const sort of ['new', 'top']) {
      const seen = [];
      let cursor = '';
      for (let n = 0; n < 5; n++) {
        const { body } = await list(ada, `?sort=${sort}&limit=10${cursor ? `&cursor=${body0(cursor)}` : ''}`).expect(200);
        seen.push(...body.comments.map((c) => c.text));
        if (!body.nextCursor) break;
        cursor = body.nextCursor;
      }
      expect(seen).toHaveLength(25);
      expect(new Set(seen).size).toBe(25);
    }
    function body0(c) { return encodeURIComponent(c); }
  });

  it('rejects bad cursors and unknown films', async () => {
    const guest = request(app);
    expect((await list(guest, '?cursor=not-a-cursor')).status).toBe(400);
    expect((await guest.get('/api/movies/99999999/comments')).status).toBe(404);
    expect((await guest.get('/api/comments/not-an-id/replies')).status).toBe(404);
  });
});

describe('writing comments', () => {
  it('validates and cleans text', async () => {
    const ada = await user('Ada');
    expect((await post(ada, { text: '   ' })).body.error).toMatch(/write something/);
    expect((await post(ada, { text: 'x'.repeat(1001) })).body.error).toMatch(/at most 1000/);
    expect((await post(ada, {})).status).toBe(400);
    const { body } = await post(ada, { text: '  Line one\r\n\n\n\n\nLine two\u0000\u202E  ' }).expect(201);
    expect(body.comment.text).toBe('Line one\n\nLine two');
    expect((await post(ada, { text: 'hi' }, 99999999)).status).toBe(404);
  });

  it('stores HTML as plain text (the page never renders it as HTML)', async () => {
    const ada = await user('Ada');
    const { body } = await post(ada, { text: '<img src=x onerror=alert(1)>' }).expect(201);
    expect(body.comment.text).toBe('<img src=x onerror=alert(1)>');
    expect(cleanCommentText('<b>bold</b>')).toBe('<b>bold</b>');
  });

  it('only the author can edit or delete, and others just get "not found"', async () => {
    const ada = await user('Ada');
    const bob = await user('Bob');
    const c = (await post(ada, { text: 'mine' })).body.comment;
    expect(c.mine).toBe(true);
    expect((await bob.patch(`/api/comments/${c.id}`).send({ text: 'hacked' })).status).toBe(404);
    expect((await bob.delete(`/api/comments/${c.id}`)).status).toBe(404);
    const edited = (await ada.patch(`/api/comments/${c.id}`).send({ text: 'mine, edited' }).expect(200)).body.comment;
    expect(edited).toMatchObject({ text: 'mine, edited', edited: true });
    await ada.delete(`/api/comments/${c.id}`).expect(204);
    expect((await list(ada)).body).toMatchObject({ total: 0, comments: [] });
  });
});

describe('replies', () => {
  it('threads one level deep, counts replies, and lists them oldest first', async () => {
    const ada = await user('Ada');
    const bob = await user('Bob');
    const top = (await post(ada, { text: 'top' })).body.comment;
    const r1 = (await post(bob, { text: 'reply 1', parentId: top.id }).expect(201)).body.comment;
    // replying to a reply joins the same thread
    const r2 = (await post(ada, { text: 'reply 2', parentId: r1.id }).expect(201)).body.comment;
    expect(r2.parentId).toBe(top.id);
    const page = (await list(ada)).body;
    expect(page.total).toBe(3);
    expect(page.comments).toHaveLength(1);
    expect(page.comments[0].replyCount).toBe(2);
    const replies = (await request(app).get(`/api/comments/${top.id}/replies`).expect(200)).body.comments;
    expect(replies.map((c) => c.text)).toEqual(['reply 1', 'reply 2']);
  });

  it('deleting a comment with replies keeps the thread; the last reply going removes it', async () => {
    const ada = await user('Ada');
    const bob = await user('Bob');
    const top = (await post(ada, { text: 'top' })).body.comment;
    const reply = (await post(bob, { text: 'reply', parentId: top.id })).body.comment;
    await ada.delete(`/api/comments/${top.id}`).expect(204);
    const placeholder = (await list(bob)).body.comments[0];
    expect(placeholder).toMatchObject({ deleted: true, text: '', author: null, replyCount: 1 });
    expect((await post(bob, { text: 'x', parentId: top.id })).status).toBe(404); // can't reply to a deleted comment
    await bob.delete(`/api/comments/${reply.id}`).expect(204);
    expect((await list(bob)).body.comments).toHaveLength(0);
  });
});

describe('likes', () => {
  it('are idempotent, per person, and reversible', async () => {
    const ada = await user('Ada');
    const bob = await user('Bob');
    const c = (await post(ada, { text: 'like me' })).body.comment;
    const like = (agent, liked) => agent.put(`/api/comments/${c.id}/like`).send({ liked }).expect(200);
    expect((await like(bob, true)).body).toEqual({ likes: 1, likedByMe: true });
    expect((await like(bob, true)).body.likes).toBe(1); // liking twice changes nothing
    expect((await like(ada, true)).body.likes).toBe(2);
    expect((await like(bob, false)).body.likes).toBe(1);
    expect((await like(bob, false)).body.likes).toBe(1); // un-liking twice changes nothing
    expect((await list(ada)).body.comments[0].likedByMe).toBe(true);
    expect((await list(bob)).body.comments[0].likedByMe).toBe(false);
  });
});

describe('account deletion', () => {
  it('removes the person’s comments and likes, keeping other people’s replies', async () => {
    const ada = await user('Ada');
    const bob = await user('Bob');
    const adaTop = (await post(ada, { text: 'ada top' })).body.comment;
    await post(ada, { text: 'ada alone' });
    const bobTop = (await post(bob, { text: 'bob top' })).body.comment;
    await post(bob, { text: 'bob reply', parentId: adaTop.id });
    await post(ada, { text: 'ada reply', parentId: bobTop.id });
    await ada.put(`/api/comments/${bobTop.id}/like`).send({ liked: true });

    await ada.delete('/api/auth/me').expect(204);

    const comments = (await list(bob, '?sort=new')).body.comments;
    expect(comments.map((c) => c.text).sort()).toEqual(['', 'bob top']);
    expect(comments.find((c) => c.deleted)).toMatchObject({ author: null, replyCount: 1 }); // bob's reply kept its thread
    const bobTopNow = comments.find((c) => c.text === 'bob top');
    expect(bobTopNow).toMatchObject({ likes: 0, replyCount: 0 }); // ada's like and reply are gone
    expect(await Comment.countDocuments({ authorName: 'Ada' })).toBe(0);
    expect(await CommentLike.countDocuments()).toBe(0);
  });
});
