<script setup>
import { computed, nextTick, onMounted, ref, useId } from 'vue';
import { useAuth } from '../stores/auth.js';

// The text box used for new comments, replies and edits.
const MAX = 1000;
const props = defineProps({
  initial: { type: String, default: '' },
  placeholder: { type: String, default: 'Add a comment…' },
  submitLabel: { type: String, default: 'Comment' },
  busy: Boolean,
  autofocus: Boolean,
  compact: Boolean, // replies: smaller avatar
  alwaysOpen: Boolean, // show the buttons even before focusing (replies, edits)
});
const emit = defineEmits(['submit', 'cancel']);
const auth = useAuth();
const text = ref(props.initial);
const focused = ref(props.alwaysOpen);
const box = ref(null);
const fieldId = useId();

const trimmed = computed(() => text.value.trim());
const tooLong = computed(() => trimmed.value.length > MAX);
const canSend = computed(() => trimmed.value.length > 0 && !tooLong.value && !props.busy);
const initial = computed(() => (auth.user?.name || '?').charAt(0).toUpperCase());

function grow() {
  const el = box.value;
  if (!el) return;
  el.style.height = 'auto';
  el.style.height = `${Math.min(el.scrollHeight, 260)}px`;
}
function submit() {
  if (canSend.value) emit('submit', trimmed.value);
}
function cancel() {
  text.value = props.initial;
  focused.value = props.alwaysOpen;
  emit('cancel');
  nextTick(grow);
}
/** Called by the parent after a successful post. */
function reset() {
  text.value = '';
  focused.value = props.alwaysOpen;
  nextTick(grow);
}
defineExpose({ reset });

onMounted(() => {
  grow();
  if (props.autofocus) {
    box.value?.focus({ preventScroll: true });
    const end = text.value.length;
    box.value?.setSelectionRange?.(end, end);
  }
});
</script>

<template>
  <form class="composer" :class="{ compact }" @submit.prevent="submit">
    <span class="avatar" aria-hidden="true">
      <img v-if="auth.user?.avatarUrl" :src="auth.user.avatarUrl" alt="" referrerpolicy="no-referrer" />
      <template v-else>{{ initial }}</template>
    </span>
    <div class="field">
      <label class="sr-only" :for="fieldId">{{ placeholder }}</label>
      <textarea
        :id="fieldId" ref="box" v-model="text" rows="1" :placeholder="placeholder" :maxlength="MAX + 200"
        @focus="focused = true" @input="grow" @keydown.ctrl.enter.prevent="submit" @keydown.meta.enter.prevent="submit" @keydown.esc="cancel"
      />
      <div v-if="focused || text" class="row">
        <span class="count" :class="{ over: tooLong }" aria-live="polite">{{ trimmed.length > MAX - 100 ? `${trimmed.length} / ${MAX}` : '' }}</span>
        <button type="button" class="btn btn-sm btn-ghost" @click="cancel">Cancel</button>
        <button type="submit" class="btn btn-sm btn-primary" :disabled="!canSend">{{ busy ? 'Posting…' : submitLabel }}</button>
      </div>
    </div>
  </form>
</template>

<style scoped>
.composer { display: grid; grid-template-columns: 40px 1fr; gap: 12px; align-items: start; }
.composer.compact { grid-template-columns: 28px 1fr; gap: 10px; }
.avatar { width: 40px; height: 40px; border-radius: 50%; border: 2px solid var(--ink); background: var(--mustard); display: grid; place-items: center; overflow: hidden; font: 900 18px/1 var(--display); }
.compact .avatar { width: 28px; height: 28px; font-size: 14px; }
.avatar img { width: 100%; height: 100%; object-fit: cover; }
.field { display: grid; gap: 8px; min-width: 0; }
textarea {
  width: 100%; resize: none; overflow-y: auto; padding: 6px 0; border: 0; border-bottom: 2px solid var(--rule-strong);
  background: transparent; font: 400 16px/1.45 var(--serif); color: var(--ink); outline: none; transition: border-color 0.15s;
}
textarea:focus { border-bottom-color: var(--ink); }
.row { display: flex; align-items: center; justify-content: flex-end; gap: 8px; }
.count { margin-right: auto; font: 400 12px var(--mono); color: var(--ink-3); }
.count.over { color: var(--red-deep); font-weight: 700; }
</style>
