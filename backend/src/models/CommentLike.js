import mongoose from 'mongoose';

/** One document per (user, comment) like. The unique index makes double-liking impossible. */
const commentLikeSchema = new mongoose.Schema(
  {
    comment: { type: mongoose.Schema.Types.ObjectId, ref: 'Comment', required: true },
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

commentLikeSchema.index({ comment: 1, user: 1 }, { unique: true });
commentLikeSchema.index({ user: 1 });

export const CommentLike = mongoose.models.CommentLike || mongoose.model('CommentLike', commentLikeSchema);
