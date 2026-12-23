<script setup>
import { computed, nextTick, ref, watch } from 'vue'

const props = defineProps({
  open: { type: Boolean, default: false },
  defaultName: { type: String, default: '' },
  originLabel: { type: String, default: '' },
  destinationLabel: { type: String, default: '' },
  isSubmitting: { type: Boolean, default: false },
  errorMessage: { type: String, default: '' },
})

const emit = defineEmits(['confirm', 'close'])

const name = ref(props.defaultName)
const localError = ref('')
const inputRef = ref(null)

watch(
  () => props.open,
  async (isOpen) => {
    if (!isOpen) return
    name.value = props.defaultName
    localError.value = ''
    await nextTick()
    inputRef.value?.focus()
    inputRef.value?.select()
  },
)

watch(
  () => props.defaultName,
  (next) => {
    if (props.open) name.value = next
  },
)

const trimmedName = computed(() => name.value.trim())
const canSubmit = computed(() => trimmedName.value.length > 0 && !props.isSubmitting)
const displayedError = computed(() => localError.value || props.errorMessage)

function onSubmit() {
  if (!trimmedName.value) {
    localError.value = 'Please give this route a name.'
    inputRef.value?.focus()
    return
  }
  localError.value = ''
  emit('confirm', trimmedName.value)
}

function onCancel() {
  emit('close')
}

function onBackdropClick() {
  if (props.isSubmitting) return
  emit('close')
}
</script>

<template>
  <Transition name="modal-fade">
    <div
      v-if="open"
      class="modal-root"
      role="dialog"
      aria-modal="true"
      :aria-labelledby="'saved-route-modal-title'"
      @click.self="onBackdropClick"
    >
      <div class="modal-card" @click.stop>
        <h3 id="saved-route-modal-title" class="modal-title">Save this route</h3>
        <p v-if="originLabel || destinationLabel" class="modal-subtitle">
          <span v-if="originLabel">{{ originLabel }}</span>
          <span v-if="originLabel && destinationLabel" aria-hidden="true"> → </span>
          <span v-if="destinationLabel">{{ destinationLabel }}</span>
        </p>

        <form @submit.prevent="onSubmit">
          <label class="field-label" for="saved-route-name">Route name</label>
          <input
            id="saved-route-name"
            ref="inputRef"
            v-model="name"
            class="field-input"
            type="text"
            maxlength="60"
            placeholder="e.g. Work → Melbourne Central"
            autocomplete="off"
            :aria-invalid="Boolean(displayedError)"
            :aria-describedby="displayedError ? 'saved-route-error' : undefined"
            :disabled="isSubmitting"
            @input="localError = ''"
          />

          <p
            v-if="displayedError"
            id="saved-route-error"
            class="field-error"
            role="alert"
          >
            {{ displayedError }}
          </p>

          <div class="actions">
            <button
              type="button"
              class="btn-ghost"
              :disabled="isSubmitting"
              @click="onCancel"
            >
              Cancel
            </button>
            <button
              type="submit"
              class="btn-primary"
              :disabled="!canSubmit"
            >
              {{ isSubmitting ? 'Saving…' : 'Save route' }}
            </button>
          </div>
        </form>
      </div>
    </div>
  </Transition>
</template>

<style scoped>
.modal-root {
  position: fixed;
  inset: 0;
  z-index: 2000;
  background: var(--sw-app-overlay);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
  -webkit-tap-highlight-color: transparent;
}

.modal-card {
  width: 100%;
  max-width: 360px;
  background: var(--sw-app-surface);
  color: var(--sw-app-ink);
  border-radius: 18px;
  border: 1px solid var(--sw-app-border);
  padding: 22px 22px 18px;
  box-shadow: 0 24px 60px -20px rgba(0, 0, 0, 0.35);
}

.modal-title {
  margin: 0 0 6px;
  font-family: 'Plus Jakarta Sans', sans-serif;
  font-size: 18px;
  font-weight: 700;
  color: var(--sw-app-ink-strong);
}

.modal-subtitle {
  margin: 0 0 16px;
  font-family: 'Plus Jakarta Sans', sans-serif;
  font-size: 13px;
  line-height: 1.4;
  color: var(--sw-app-ink-sub);
}

.field-label {
  display: block;
  font-family: 'Plus Jakarta Sans', sans-serif;
  font-size: 12px;
  font-weight: 600;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  color: var(--sw-app-ink-sub);
  margin-bottom: 6px;
}

.field-input {
  width: 100%;
  height: 44px;
  border: 1.5px solid var(--sw-app-border-strong);
  border-radius: 12px;
  padding: 0 14px;
  font-family: 'Plus Jakarta Sans', sans-serif;
  font-size: 16px;
  background: var(--sw-app-surface-2);
  color: var(--sw-app-ink);
  outline: none;
  transition: border-color 0.15s, background-color 0.15s;
}

.field-input::placeholder {
  color: var(--sw-app-ink-faint);
}

.field-input:focus {
  border-color: var(--sw-brand);
  background: var(--sw-app-surface);
}

.field-input[aria-invalid='true'] {
  border-color: var(--sw-app-danger);
}

.field-error {
  margin: 8px 0 0;
  font-size: 12.5px;
  color: var(--sw-app-danger);
}

.actions {
  display: flex;
  gap: 10px;
  margin-top: 18px;
  justify-content: flex-end;
}

.btn-ghost,
.btn-primary {
  height: 42px;
  padding: 0 18px;
  border-radius: 10px;
  font-family: 'Plus Jakarta Sans', sans-serif;
  font-size: 14px;
  font-weight: 600;
  cursor: pointer;
  -webkit-tap-highlight-color: transparent;
  touch-action: manipulation;
  transition: background-color 0.15s, opacity 0.15s, transform 0.1s;
}

.btn-ghost {
  background: transparent;
  border: 1.5px solid var(--sw-app-border-strong);
  color: var(--sw-app-ink);
}

.btn-ghost:hover:not(:disabled) {
  background: var(--sw-app-surface-2);
}

.btn-primary {
  background: var(--sw-brand);
  color: var(--sw-app-ink-on-brand);
  border: none;
}

.btn-primary:hover:not(:disabled) {
  filter: brightness(1.04);
}

.btn-primary:active:not(:disabled) {
  transform: scale(0.98);
}

.btn-primary:disabled,
.btn-ghost:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}

.modal-fade-enter-active,
.modal-fade-leave-active {
  transition: opacity 0.18s ease;
}

.modal-fade-enter-active .modal-card,
.modal-fade-leave-active .modal-card {
  transition: transform 0.22s cubic-bezier(0.4, 0, 0.2, 1), opacity 0.18s ease;
}

.modal-fade-enter-from,
.modal-fade-leave-to {
  opacity: 0;
}

.modal-fade-enter-from .modal-card,
.modal-fade-leave-to .modal-card {
  opacity: 0;
  transform: translateY(8px) scale(0.97);
}
</style>
