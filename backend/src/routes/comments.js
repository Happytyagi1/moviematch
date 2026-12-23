/**
 * Comments on films, YouTube-style: top-level comments sorted by Top or Newest, one level
 * of replies, likes, and editing/deleting your own.
 *
 *   GET    /api/movies/:id/comments?sort=top|new&cursor=&limit=   (anyone)
 *   GET    /api/comments/:id/replies?cursor=&limit=               (anyone)
 *   POST   /api/movies/:id/comments  { text, parentId? }          (signed in)
 *   PATCH  /api/comments/:id         { text }                     (author only)
 *   DELETE /api/comments/:id                                      (author only)
 *   PUT    /api/comments/:id/like    { liked }                    (signed in)
 *
 * Pages use cursors (not offsets), so each page is one indexed range query however
 * far down someone scrolls.
 */
import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import mongoose from 'mongoose';
import { z } from 'zod';
import { config } from '../config.js';
import { Comment, COMMENT_MAX_LENGTH } from '../models/Comment.js';
import { CommentLike } from '../models/CommentLike.js';
import { User } from '../models/User.js';
import { HttpError, optionalAuth, requireAuth, validate } from '../middleware/index.js';
import { cleanCommentText, hardDeleteComment, shapeComment } from '../services/comments.js';

const objectId = z.string().regex(/^[a-f0-9]{24}$/i, 'Invalid id');
const text = z
  .string()
  .max(COMMENT_MAX_LENGTH * 2) // generous before cleaning; the real limit is checked after
  .transform(cleanCommentText)
  .refine((t) => t.length > 0, 'Please write something first')
  .refine((t) => t.length <= COMMENT_MAX_LENGTH, `Comments can be at most ${COMMENT_MAX_LENGTH} characters`);

const listQuery = z.object({
  sort: z.enum(['top', 'new']).default('top'),
  cursor: z.string().max(300).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});
const repliesQuery = z.object({ cursor: z.string().max(300).optional(), limit: z.coerce.number().int().min(1).max(50).default(10) });

/* ------------------------------------------------------------------ cursors */
const cursorShape = z.object({ t: z.string().datetime(), id: objectId, l: z.number().int().min(0).optional() });
const encodeCursor = (c, sort) =>
  Buffer.from(JSON.stringify({ t: c.createdAt.toISOString(), id: String(c._id), ...(sort === 'top' ? { l: c.likes } : {}) })).toString('base64url');
function decodeCursor(raw) {
  if (!raw) return null;
  try {
    return cursorShape.parse(JSON.parse(Buffer.from(raw, 'base64url').toString('utf8')));
  } catch {
    throw new HttpError(400, 'Invalid page cursor');
  }
}
/** Mongo filter for "after this cursor" in the given order. */
function afterCursor(cur, sort) {
  if (!cur) return {};
  const t = new Date(cur.t);
  const id = new mongoose.Types.ObjectId(cur.id);
  if (sort === 'replies') return { $or: [{ createdAt: { $gt: t } }, { createdAt: t, _id: { $gt: id } }] };
  if (sort === 'new') return { $or: [{ createdAt: { $lt: t } }, { createdAt: t, _id: { $lt: id } }] };
  const l = cur.l ?? 0;
  return { $or: [{ likes: { $lt: l } }, { likes: l, createdAt: { $lt: t } }, { likes: l, createdAt: t, _id: { $lt: id } }] };
}
const SORTS = { top: { likes: -1, createdAt: -1, _id: -1 }, new: { createdAt: -1, _id: -1 }, replies: { createdAt: 1, _id: 1 } };

/** Which of these comments the viewer has liked (one indexed query). */
async function likedSet(viewerId, comments) {
  if (!viewerId || !comments.length) return new Set();
  const docs = await CommentLike.find({ user: viewerId, comment: { $in: comments.map((c) => c._id) } }).select('comment -_id').lean();
  return new Set(docs.map((d) => String(d.comment)));
}

async function page(filter, sortName, cursor, limit, viewerId) {
  const docs = await Comment.find({ ...filter, ...afterCursor(cursor, sortName) })
    .sort(SORTS[sortName])
    .limit(limit + 1) // one extra tells us whether there's a next page
    .lean();
  const more = docs.length > limit;
  const items = more ? docs.slice(0, limit) : docs;
  const likedIds = await likedSet(viewerId, items);
  return {
    comments: items.map((c) => shapeComment(c, { viewerId, likedIds })),
    nextCursor: more ? encodeCursor(items.at(-1), sortName === 'top' ? 'top' : 'new') : null,
  };
}

export function commentRoutes(rec) {
  const r = Router();
  const limiter = (limit, windowMs, byUser) =>
    rateLimit({
      windowMs,
      limit: config.isTest ? 10_000 : limit,
      standardHeaders: 'draft-8',
      legacyHeaders: false,
      // Signed-in limits follow the account, so people sharing a network don't block each other.
      ...(byUser ? { keyGenerator: (req) => `user:${req.userId}` } : {}),
      message: { error: 'You’re doing that a lot. Please wait a moment and try again.' },
    });
  const readLimiter = limiter(600, 15 * 60 * 1000, false);
  const postBurst = limiter(6, 60 * 1000, true); // 6 comments a minute…
  const postHourly = limiter(60, 60 * 60 * 1000, true); // …and 60 an hour
  const likeLimiter = limiter(120, 60 * 1000, true);
  const editLimiter = limiter(30, 60 * 1000, true);

  const movieOr404 = (id) => {
    const movieId = Number(id);
    if (!Number.isInteger(movieId) || !rec.index.has(movieId)) throw new HttpError(404, 'Movie not found');
    return movieId;
  };
  const commentIdOr404 = (id) => {
    if (!objectId.safeParse(id).success) throw new HttpError(404, 'Comment not found');
    return id;
  };

  /* -------------------------------------------------------------- reading */
  r.get('/movies/:id/comments', readLimiter, optionalAuth, validate(listQuery, 'query'), async (req, res) => {
    const movieId = movieOr404(req.params.id);
    const { sort, cursor, limit } = req.validQuery;
    const result = await page({ movieId, parent: null }, sort, decodeCursor(cursor), limit, req.userId);
    // The total (comments + replies, like YouTube) only on the first page.
    if (!cursor) result.total = await Comment.countDocuments({ movieId, deleted: false });
    res.json(result);
  });

  r.get('/comments/:id/replies', readLimiter, optionalAuth, validate(repliesQuery, 'query'), async (req, res) => {
    const id = commentIdOr404(req.params.id);
    const { cursor, limit } = req.validQuery;
    res.json(await page({ parent: new mongoose.Types.ObjectId(id) }, 'replies', decodeCursor(cursor), limit, req.userId));
  });

  /* -------------------------------------------------------------- writing */
  r.post(
    '/movies/:id/comments',
    requireAuth,
    postBurst,
    postHourly,
    validate(z.object({ text, parentId: objectId.optional() })),
    async (req, res) => {
      const movieId = movieOr404(req.params.id);
      let parent = null;
      if (req.body.parentId) {
        const target = await Comment.findOne({ _id: req.body.parentId, movieId }).lean();
        if (!target) throw new HttpError(404, 'That comment no longer exists');
        // One level of threads, like YouTube: replying to a reply joins the same thread.
        parent = target.parent ? await Comment.findById(target.parent).lean() : target;
        if (!parent || parent.deleted) throw new HttpError(404, 'That comment no longer exists');
      }
      const author = await User.findById(req.userId).select('name avatarUrl').lean();
      if (!author) throw new HttpError(401, 'Please sign in');
      const comment = await Comment.create({
        movieId,
        user: req.userId,
        parent: parent?._id || null,
        authorName: author.name.slice(0, 60),
        authorAvatar: author.avatarUrl || null,
        text: req.body.text,
      });
      if (parent) await Comment.updateOne({ _id: parent._id }, { $inc: { replyCount: 1 } });
      res.status(201).json({ comment: shapeComment(comment.toObject(), { viewerId: req.userId }) });
    },
  );

  r.patch('/comments/:id', requireAuth, editLimiter, validate(z.object({ text })), async (req, res) => {
    const id = commentIdOr404(req.params.id);
    // Only the author's own live comments match: anyone else gets the same "not found".
    const updated = await Comment.findOneAndUpdate(
      { _id: id, user: req.userId, deleted: false },
      { $set: { text: req.body.text, edited: true } },
      { returnDocument: 'after' },
    ).lean();
    if (!updated) throw new HttpError(404, 'Comment not found');
    const likedIds = await likedSet(req.userId, [updated]);
    res.json({ comment: shapeComment(updated, { viewerId: req.userId, likedIds }) });
  });

  r.delete('/comments/:id', requireAuth, editLimiter, async (req, res) => {
    const id = commentIdOr404(req.params.id);
    const c = await Comment.findOne({ _id: id, user: req.userId, deleted: false }).lean();
    if (!c) throw new HttpError(404, 'Comment not found');
    if (!c.parent && c.replyCount > 0) {
      // Keep the thread for the people who replied; remove the text and author.
      await Comment.updateOne({ _id: c._id }, { $set: { deleted: true, text: '', authorName: 'Deleted', authorAvatar: null, likes: 0 } });
      await CommentLike.deleteMany({ comment: c._id });
    } else {
      await hardDeleteComment(c);
    }
    res.status(204).end();
  });

  r.put('/comments/:id/like', requireAuth, likeLimiter, validate(z.object({ liked: z.boolean() })), async (req, res) => {
    const id = commentIdOr404(req.params.id);
    const exists = await Comment.exists({ _id: id, deleted: false });
    if (!exists) throw new HttpError(404, 'Comment not found');
    if (req.body.liked) {
      try {
        await CommentLike.create({ comment: id, user: req.userId });
        await Comment.updateOne({ _id: id }, { $inc: { likes: 1 } });
      } catch (e) {
        if (e?.code !== 11000) throw e; // already liked: nothing to do (idempotent)
      }
    } else {
      const { deletedCount } = await CommentLike.deleteOne({ comment: id, user: req.userId });
      if (deletedCount) await Comment.updateOne({ _id: id, likes: { $gt: 0 } }, { $inc: { likes: -1 } });
    }
    const { likes } = await Comment.findById(id).select('likes').lean();
    res.json({ likes, likedByMe: req.body.liked });
  });

  return r;
}
