<script setup>
import { useThemeStore } from '@/stores/theme'

const themeStore = useThemeStore()

defineProps({
  // Visual variant — 'header' is the soft pill used on AppHeader, 'compact'
  // is the smaller round icon button used inside the map's SearchPanel
  // header where horizontal space is tighter.
  variant: { type: String, default: 'header' },
})

function onToggle() {
  themeStore.toggle()
}
</script>

<template>
  <button
    class="theme-toggle"
    :class="`theme-toggle--${variant}`"
    :aria-label="themeStore.isNight ? 'Switch to day mode' : 'Switch to night mode'"
    :title="themeStore.isNight ? 'Day mode' : 'Night mode'"
    type="button"
    @click="onToggle"
  >
    <span class="moon" aria-hidden="true">
      <span class="moon-cut" />
    </span>
  </button>
</template>

<style scoped>
.theme-toggle {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: 12px;
  background: var(--sw-app-surface);
  border: 1px solid var(--sw-app-border-strong);
  cursor: pointer;
  -webkit-tap-highlight-color: transparent;
  touch-action: manipulation;
  padding: 0;
  color: var(--sw-app-ink);
  flex-shrink: 0;
  transition: background-color 0.15s, border-color 0.15s, transform 0.1s;
}

.theme-toggle:hover {
  background: var(--sw-app-surface-2);
}

.theme-toggle:active {
  transform: scale(0.96);
}

.theme-toggle--header {
  width: 38px;
  height: 38px;
}

/* Compact variant — used inside SearchPanel header where the surrounding
   icon buttons are 38px square. Match their size and chrome so the row
   reads as one consistent toolbar in both day + night. */
.theme-toggle--compact {
  width: 38px;
  height: 38px;
  border-radius: 12px;
  background: var(--sw-app-surface-2);
  border-color: var(--sw-app-border);
}

.theme-toggle--compact:hover {
  background: var(--sw-brand-soft);
  border-color: color-mix(in srgb, var(--sw-brand) 28%, transparent);
}

/* Half-moon glyph: filled circle with a same-bg circle clipped over one
   side. The masking circle uses the active surface colour so the moon
   stays correct in both themes without an SVG asset swap. */
.moon {
  position: relative;
  width: 18px;
  height: 18px;
  border-radius: 50%;
  background: currentColor;
  overflow: hidden;
  display: block;
}

.theme-toggle--compact .moon {
  width: 16px;
  height: 16px;
}

.moon-cut {
  position: absolute;
  top: -4px;
  right: -8px;
  width: 18px;
  height: 26px;
  border-radius: 50%;
  background: var(--sw-app-surface);
  transition: background-color 0.25s ease;
}

.theme-toggle--compact .moon-cut {
  background: var(--sw-app-surface-2);
}
</style>
