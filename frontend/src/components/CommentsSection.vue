<script setup>
import { onBeforeUnmount, onMounted, ref } from 'vue';
import { Comments } from '../api.js';
import { useAuth } from '../stores/auth.js';
import { useUi } from '../stores/ui.js';
import { compactCount } from '../utils/time.js';
import CommentComposer from './CommentComposer.vue';
import CommentItem from './CommentItem.vue';

// YouTube-style comments for one film. Nothing is fetched until the section scrolls
// near the screen, so opening a film stays as fast as before.
const props = defineProps({ movie: { type: Object, required: true } }); // { id, title }
const auth = useAuth();
const ui = useUi();

const sort = ref('top');
const comments = ref([]);
const total = ref(null);
const cursor = ref(null);
const loading = ref(false);
const loadedOnce = ref(false);
const error = ref('');
const posting = ref(false);
const composer = ref(null);
const root = ref(null);
let ctl;
let observer;

async function load(more = false) {
  ctl?.abort();
  ctl = new AbortController();
  loading.value = true;
  error.value = '';
  try {
    const page = await Comments.list(props.movie.id, { sort: sort.value, cursor: more ? cursor.value : undefined }, ctl.signal);
    const have = new Set(comments.value.map((x) => x.id));
    comments.value = more ? [...comments.value, ...page.comments.filter((x) => !have.has(x.id))] : page.comments;
    cursor.value = page.nextCursor;
    if (page.total !== undefined) total.value = page.total;
    loadedOnce.value = true;
  } catch (e) {
    if (e.name !== 'AbortError') error.value = e.message;
  } finally {
    loading.value = false;
  }
}
function changeSort(next) {
  if (sort.value === next) return;
  sort.value = next;
  load();
}

async function post(text) {
  posting.value = true;
  try {
    const { comment } = await Comments.create(props.movie.id, text);
    comments.value.unshift(comment); // your new comment shows first, like YouTube
    total.value = (total.value || 0) + 1;
    composer.value?.reset();
  } catch (e) {
    ui.toast(e.message, 'error');
  } finally {
    posting.value = false;
  }
}
function removed(c) {
  if (c.replyCount > 0 && !c.deleted) {
    // Kept as a placeholder for its replies.
    Object.assign(c, { deleted: true, text: '', author: null, mine: false, likes: 0, likedByMe: false });
  } else {
    comments.value = comments.value.filter((x) => x.id !== c.id);
  }
  total.value = Math.max(0, (total.value || 1) - 1);
}

onMounted(() => {
  if (typeof IntersectionObserver === 'undefined') return load();
  observer = new IntersectionObserver(
    ([entry]) => {
      if (entry.isIntersecting && !loadedOnce.value && !loading.value) {
        observer.disconnect();
        load();
      }
    },
    { rootMargin: '300px 0px' },
  );
  if (root.value) observer.observe(root.value);
});
onBeforeUnmount(() => {
  observer?.disconnect();
  ctl?.abort();
});
</script>

<template>
  <section ref="root" class="comments" aria-labelledby="comments-title">
    <header class="head">
      <h3 id="comments-title">{{ total === null ? 'Comments' : `${compactCount(total)} ${total === 1 ? 'comment' : 'comments'}` }}</h3>
      <div class="sort" role="group" aria-label="Sort comments">
        <button type="button" class="chip" :class="{ selected: sort === 'top' }" :aria-pressed="sort === 'top'" @click="changeSort('top')">Top</button>
        <button type="button" class="chip" :class="{ selected: sort === 'new' }" :aria-pressed="sort === 'new'" @click="changeSort('new')">Newest</button>
      </div>
    </header>

    <CommentComposer v-if="auth.isAuthed" ref="composer" :busy="posting" :placeholder="`Add a comment about ${movie.title}…`" @submit="post" />
    <button v-else type="button" class="signin" @click="ui.askToComment(movie)">
      <span class="ghost-avatar" aria-hidden="true">?</span> Sign in to comment
    </button>

    <p v-if="error" class="state">{{ error }} <button type="button" class="link" @click="load()">Try again</button></p>
    <p v-else-if="loadedOnce && !comments.length" class="state">No comments yet. {{ auth.isAuthed ? 'Be the first to say what you thought.' : 'Sign in to start the conversation.' }}</p>

    <div class="list">
      <CommentItem v-for="c in comments" :key="c.id" :comment="c" :movie="movie" @removed="removed" />
      <template v-if="loading">
        <div v-for="n in (loadedOnce ? 1 : 3)" :key="n" class="skel"><span class="skeleton dot" /><span class="skeleton line" /></div>
      </template>
    </div>
    <button v-if="cursor && !loading" type="button" class="btn btn-sm more" @click="load(true)">Show more comments</button>
  </section>
</template>

<style scoped>
.comments { display: grid; gap: 20px; padding: 26px 36px 34px; border-top: 2px solid var(--ink); }
.head { display: flex; flex-wrap: wrap; align-items: center; gap: 12px 20px; }
h3 { font-size: 30px; }
.sort { display: flex; gap: 8px; }
.sort .chip { padding: 8px 14px; font-size: 12px; }
.signin {
  display: flex; align-items: center; gap: 12px; width: 100%; padding: 10px 0; border: 0; border-bottom: 2px solid var(--rule-strong);
  background: none; text-align: left; font: italic 400 16px var(--serif); color: var(--ink-3); cursor: pointer;
}
.signin:hover { color: var(--ink); border-bottom-color: var(--ink); }
.ghost-avatar { width: 40px; height: 40px; border-radius: 50%; border: 2px dashed var(--ink-3); display: grid; place-items: center; font: 900 18px var(--display); font-style: normal; }
.state { font: italic 400 16px var(--serif); color: var(--ink-2); }
.link { padding: 0; border: 0; background: none; font: 700 12px var(--mono); text-transform: uppercase; color: var(--red-deep); cursor: pointer; }
.list { display: grid; gap: 22px; }
.skel { display: grid; grid-template-columns: 40px 1fr; gap: 12px; align-items: center; }
.skel .dot { width: 40px; height: 40px; border-radius: 50%; }
.skel .line { height: 40px; }
.more { justify-self: start; }
@media (max-width: 720px) { .comments { padding: 22px 20px 28px; } h3 { font-size: 26px; } }
</style>
