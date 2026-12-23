/**
 * Comment helpers shared by the comment routes and account deletion.
 */
import { Comment } from '../models/Comment.js';
import { CommentLike } from '../models/CommentLike.js';

/**
 * Normalise comment text: trim, drop control characters (keeping line breaks and tabs),
 * use \n line endings and allow at most one blank line in a row. Comments are always
 * rendered as plain text by the frontend, so no HTML is ever interpreted.
 */
export function cleanCommentText(raw) {
  return String(raw ?? '')
    .replace(/\r\n?/g, '\n')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u200B-\u200F\u202A-\u202E\u2066-\u2069]/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** The public shape of a comment. `viewerId` decides `mine`; `likedIds` decides `likedByMe`. */
export function shapeComment(c, { viewerId, likedIds } = {}) {
  const mine = !!viewerId && String(c.user) === String(viewerId);
  return {
    id: String(c._id),
    movieId: c.movieId,
    parentId: c.parent ? String(c.parent) : null,
    author: c.deleted ? null : { name: c.authorName, avatar: c.authorAvatar || null },
    text: c.deleted ? '' : c.text,
    likes: c.likes,
    replyCount: c.replyCount,
    edited: !!c.edited,
    deleted: !!c.deleted,
    createdAt: c.createdAt,
    mine: mine && !c.deleted,
    likedByMe: !!likedIds?.has(String(c._id)),
  };
}

/** Remove a comment that has no replies left, with its likes, and tidy its parent. */
export async function hardDeleteComment(c) {
  await Promise.all([Comment.deleteOne({ _id: c._id }), CommentLike.deleteMany({ comment: c._id })]);
  if (c.parent) {
    const parent = await Comment.findOneAndUpdate({ _id: c.parent, replyCount: { $gt: 0 } }, { $inc: { replyCount: -1 } }, { returnDocument: 'after' }).lean();
    // A deleted comment was only kept for its replies: once the last one goes, so does it.
    if (parent?.deleted && parent.replyCount === 0) await hardDeleteComment(parent);
  }
}

/**
 * Account deletion: remove everything one person wrote or liked, keeping other people's
 * replies intact (their top-level comments that have replies become "deleted" placeholders).
 */
export async function deleteUserComments(userId) {
  // 1. Their likes: take them back off the counters, then delete them.
  const likes = await CommentLike.find({ user: userId }).select('comment -_id').lean();
  if (likes.length) {
    await Comment.updateMany({ _id: { $in: likes.map((l) => l.comment) }, likes: { $gt: 0 } }, { $inc: { likes: -1 } });
    await CommentLike.deleteMany({ user: userId });
  }

  // 2. Their replies first (so their own threads don't keep their comments alive).
  const replies = await Comment.find({ user: userId, parent: { $ne: null } }).lean();
  for (const reply of replies) await hardDeleteComment(reply);

  // 3. Their top-level comments: placeholder if others replied, otherwise gone.
  const tops = await Comment.find({ user: userId, parent: null }).lean();
  for (const top of tops) {
    if (top.replyCount > 0) {
      await Comment.updateOne({ _id: top._id }, { $set: { deleted: true, text: '', authorName: 'Deleted', authorAvatar: null } });
    } else {
      await hardDeleteComment(top);
    }
  }
}
