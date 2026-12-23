import mongoose from 'mongoose';

/**
 * A comment on a film, YouTube-style: top-level comments and one level of replies.
 *
 * The author's name and photo are copied onto the comment when it is written, so a
 * page of comments is one indexed query with no joins. `likes` and `replyCount` are
 * counters kept in step atomically ($inc) by the routes.
 */
export const COMMENT_MAX_LENGTH = 1000;

const commentSchema = new mongoose.Schema(
  {
    movieId: { type: Number, required: true },
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    parent: { type: mongoose.Schema.Types.ObjectId, ref: 'Comment', default: null }, // null = top-level
    authorName: { type: String, required: true, maxlength: 60 },
    authorAvatar: { type: String, default: null },
    text: { type: String, default: '', maxlength: COMMENT_MAX_LENGTH },
    likes: { type: Number, default: 0, min: 0 },
    replyCount: { type: Number, default: 0, min: 0 },
    edited: { type: Boolean, default: false },
    // A deleted comment that still has replies keeps its place (like YouTube), without its text or author.
    deleted: { type: Boolean, default: false },
  },
  { timestamps: true },
);

// "Newest" and "Top" pages of a film's top-level comments, and a comment's replies in order.
commentSchema.index({ movieId: 1, parent: 1, createdAt: -1, _id: -1 });
commentSchema.index({ movieId: 1, parent: 1, likes: -1, createdAt: -1, _id: -1 });
commentSchema.index({ parent: 1, createdAt: 1, _id: 1 });
// Account deletion: find everything one person wrote.
commentSchema.index({ user: 1 });

export const Comment = mongoose.models.Comment || mongoose.model('Comment', commentSchema);
