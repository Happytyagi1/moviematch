<script setup>
import { computed, ref } from 'vue';
import { Comments } from '../api.js';
import { useAuth } from '../stores/auth.js';
import { useUi } from '../stores/ui.js';
import { compactCount, timeAgo } from '../utils/time.js';
import CommentComposer from './CommentComposer.vue';
import Icon from './Icon.vue';

// One comment (or reply). A top-level comment also owns its thread of replies.
const props = defineProps({
  comment: { type: Object, required: true },
  movie: { type: Object, required: true }, // { id, title }
  isReply: Boolean,
});
const emit = defineEmits(['removed', 'reply-to']);
const auth = useAuth();
const ui = useUi();
const c = props.comment; // reactive object owned by the parent list

const LONG = 320;
const expanded = ref(false);
const isLong = computed(() => c.text.length > LONG || c.text.split('\n').length > 5);
const initial = computed(() => (c.author?.name || '?').charAt(0).toUpperCase());

/* ---------------------------------------------------------------- likes */
const liking = ref(false);
async function toggleLike() {
  if (!auth.isAuthed) return ui.askToComment(props.movie);
  if (liking.value) return;
  const next = !c.likedByMe;
  const prev = { likes: c.likes, likedByMe: c.likedByMe };
  Object.assign(c, { likedByMe: next, likes: Math.max(0, c.likes + (next ? 1 : -1)) }); // optimistic
  liking.value = true;
  try {
    Object.assign(c, await Comments.like(c.id, next));
  } catch (e) {
    Object.assign(c, prev);
    ui.toast(e.message, 'error');
  } finally {
    liking.value = false;
  }
}

/* ---------------------------------------------------------- edit / delete */
const editing = ref(false);
const saving = ref(false);
async function saveEdit(text) {
  saving.value = true;
  try {
    const { comment } = await Comments.edit(c.id, text);
    Object.assign(c, { text: comment.text, edited: comment.edited });
    editing.value = false;
  } catch (e) {
    ui.toast(e.message, 'error');
  } finally {
    saving.value = false;
  }
}
const confirmingDelete = ref(false);
async function remove() {
  try {
    await Comments.remove(c.id);
    emit('removed', c);
  } catch (e) {
    ui.toast(e.message, 'error');
  } finally {
    confirmingDelete.value = false;
  }
}

/* ---------------------------------------------- replies (top-level only) */
const replies = ref([]);
const repliesOpen = ref(false);
const repliesCursor = ref(null);
const repliesLoading = ref(false);
const replying = ref(false);
const replyPrefix = ref('');
const posting = ref(false);
const composer = ref(null);

async function loadReplies(more = false) {
  repliesLoading.value = true;
  try {
    const { comments, nextCursor } = await Comments.replies(c.id, { cursor: more ? repliesCursor.value : undefined });
    const have = new Set(replies.value.map((r) => r.id));
    replies.value = more ? [...replies.value, ...comments.filter((r) => !have.has(r.id))] : comments;
    repliesCursor.value = nextCursor;
  } catch (e) {
    ui.toast(e.message, 'error');
  } finally {
    repliesLoading.value = false;
  }
}
function toggleReplies() {
  repliesOpen.value = !repliesOpen.value;
  if (repliesOpen.value && !replies.value.length) loadReplies();
}
function startReply(prefix = '') {
  if (!auth.isAuthed) return ui.askToComment(props.movie);
  if (props.isReply) return emit('reply-to', c.author?.name || '');
  replyPrefix.value = prefix;
  replying.value = false; // re-mount so the new prefix takes effect
  queueMicrotask(() => { replying.value = true; });
}
async function postReply(text) {
  posting.value = true;
  try {
    const { comment } = await Comments.create(props.movie.id, text, c.id);
    c.replyCount += 1;
    if (!repliesOpen.value) {
      repliesOpen.value = true;
      await loadReplies(); // includes the new one
    } else if (!replies.value.some((r) => r.id === comment.id)) {
      replies.value.push(comment);
    }
    replying.value = false;
  } catch (e) {
    ui.toast(e.message, 'error');
  } finally {
    posting.value = false;
  }
}
function replyRemoved(reply) {
  replies.value = replies.value.filter((r) => r.id !== reply.id);
  c.replyCount = Math.max(0, c.replyCount - 1);
  // A deleted comment only stays while it has replies.
  if (c.deleted && c.replyCount === 0) emit('removed', c);
}
</script>

<template>
  <article class="comment" :class="{ reply: isReply }" :aria-label="c.deleted ? 'Deleted comment' : `Comment by ${c.author.name}`">
    <span class="avatar" aria-hidden="true">
      <img v-if="c.author?.avatar" :src="c.author.avatar" alt="" loading="lazy" referrerpolicy="no-referrer" />
      <template v-else>{{ c.deleted ? '–' : initial }}</template>
    </span>

    <div class="main">
      <p class="meta">
        <b v-if="!c.deleted">{{ c.author.name }}</b>
        <span v-else class="gone">Comment deleted</span>
        <time :datetime="c.createdAt" :title="new Date(c.createdAt).toLocaleString()">{{ timeAgo(c.createdAt) }}</time>
        <span v-if="c.edited && !c.deleted" class="edited">(edited)</span>
      </p>

      <CommentComposer
        v-if="editing" :initial="c.text" submit-label="Save" :busy="saving" autofocus always-open
        :compact="isReply" placeholder="Edit your comment" @submit="saveEdit" @cancel="editing = false"
      />
      <template v-else-if="!c.deleted">
        <!-- Plain text interpolation: Vue escapes it, so comments can never inject HTML. -->
        <p class="text" :class="{ clamp: isLong && !expanded }">{{ c.text }}</p>
        <button v-if="isLong" type="button" class="link" @click="expanded = !expanded">{{ expanded ? 'Show less' : 'Read more' }}</button>

        <div class="actions">
          <button type="button" class="act" :class="{ on: c.likedByMe }" :aria-pressed="c.likedByMe" :aria-label="c.likedByMe ? 'Unlike' : 'Like'" @click="toggleLike">
            <Icon name="up" :size="16" /><span v-if="c.likes">{{ compactCount(c.likes) }}</span>
          </button>
          <button type="button" class="act text-act" @click="startReply()">Reply</button>
          <template v-if="c.mine">
            <button type="button" class="act text-act" @click="editing = true">Edit</button>
            <button v-if="!confirmingDelete" type="button" class="act text-act" @click="confirmingDelete = true">Delete</button>
            <span v-else class="confirm" role="group" aria-label="Confirm delete">
              Delete this comment?
              <button type="button" class="act text-act danger" @click="remove">Delete</button>
              <button type="button" class="act text-act" @click="confirmingDelete = false">Keep</button>
            </span>
          </template>
        </div>
      </template>

      <CommentComposer
        v-if="replying" ref="composer" :initial="replyPrefix" submit-label="Reply" placeholder="Add a reply…"
        :busy="posting" autofocus always-open compact class="reply-box" @submit="postReply" @cancel="replying = false"
      />

      <template v-if="!isReply && c.replyCount > 0">
        <button type="button" class="toggle" :aria-expanded="repliesOpen" @click="toggleReplies">
          <span class="chev" :class="{ open: repliesOpen }" aria-hidden="true">▾</span>
          {{ c.replyCount }} {{ c.replyCount === 1 ? 'reply' : 'replies' }}
        </button>
        <div v-if="repliesOpen" class="replies">
          <CommentItem
            v-for="r in replies" :key="r.id" :comment="r" :movie="movie" is-reply
            @removed="replyRemoved" @reply-to="(name) => startReply(name ? `@${name} ` : '')"
          />
          <div v-if="repliesLoading" class="skeleton" style="height: 44px" />
          <button v-else-if="repliesCursor" type="button" class="toggle" @click="loadReplies(true)">Show more replies</button>
        </div>
      </template>
    </div>
  </article>
</template>

<style scoped>
.comment { display: grid; grid-template-columns: 40px 1fr; gap: 12px; }
.comment.reply { grid-template-columns: 28px 1fr; gap: 10px; }
.avatar { width: 40px; height: 40px; border-radius: 50%; border: 2px solid var(--ink); background: var(--paper-2, var(--card)); display: grid; place-items: center; overflow: hidden; font: 900 18px/1 var(--display); }
.reply .avatar { width: 28px; height: 28px; font-size: 14px; }
.avatar img { width: 100%; height: 100%; object-fit: cover; }
.main { display: grid; gap: 4px; min-width: 0; }
.meta { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 10px; font: 400 12.5px var(--mono); color: var(--ink-3); }
.meta b { font: 700 13px var(--mono); color: var(--ink); }
.gone { font-style: italic; }
.edited { font-style: italic; }
.text { font: 400 16px/1.5 var(--serif); color: var(--ink); white-space: pre-wrap; overflow-wrap: anywhere; }
.text.clamp { display: -webkit-box; -webkit-line-clamp: 5; -webkit-box-orient: vertical; overflow: hidden; }
.link { justify-self: start; padding: 0; border: 0; background: none; font: 700 12px var(--mono); text-transform: uppercase; letter-spacing: 0.06em; color: var(--ink-2); cursor: pointer; }
.actions { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 8px; margin-top: 2px; }
.act { display: inline-flex; align-items: center; gap: 6px; min-height: 32px; padding: 4px 8px; border: 0; border-radius: 16px; background: none; color: var(--ink-2); font: 700 12px var(--mono); cursor: pointer; }
.act:hover { background: var(--paper-2, rgba(0, 0, 0, 0.06)); color: var(--ink); }
.act.on { color: var(--red); }
.text-act { text-transform: uppercase; letter-spacing: 0.06em; }
.danger { color: var(--red-deep); }
.confirm { display: inline-flex; align-items: center; gap: 4px; font: italic 400 14px var(--serif); color: var(--ink-2); }
.reply-box { margin-top: 8px; }
.toggle { justify-self: start; display: inline-flex; align-items: center; gap: 6px; padding: 6px 10px; margin-top: 2px; border: 0; border-radius: 16px; background: none; color: var(--red-deep); font: 700 12.5px var(--mono); cursor: pointer; }
.toggle:hover { background: rgba(224, 52, 27, 0.08); }
.chev { display: inline-block; transition: transform 0.15s; }
.chev.open { transform: rotate(180deg); }
.replies { display: grid; gap: 14px; margin-top: 8px; }
</style>
