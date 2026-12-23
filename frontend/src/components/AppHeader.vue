<script setup>
import { useDrawer } from '@/composables/useDrawer'
import ThemeToggleButton from '@/components/ThemeToggleButton.vue'

const props = defineProps({
  title: { type: String, default: '' },
  logo: { type: Boolean, default: false },
  variant: { type: String, default: 'app' }, // 'app' | 'transparent'
})

const { open: openDrawer } = useDrawer()
</script>

<template>
  <div
    class="app-header"
    :class="[
      `app-header--${props.variant}`,
      { 'app-header--logo': props.logo },
    ]"
  >
    <button
      class="header-pill"
      aria-label="Open navigation menu"
      @click="openDrawer"
    >
      <span class="menu-bar" />
      <span class="menu-bar" />
      <span class="menu-bar" />
    </button>

    <div v-if="props.logo" class="app-header__logo">
      <div class="app-header__shield" aria-hidden="true" />
      <span class="app-header__brand">Shield<em>Walk</em></span>
    </div>
    <span v-else class="app-header__title">{{ props.title }}</span>

    <ThemeToggleButton variant="header" />
  </div>
</template>

<style scoped>
.app-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 14px 20px;
  padding-top: calc(env(safe-area-inset-top, 0px) + 14px);
  flex-shrink: 0;
  position: relative;
  z-index: 1;
  background: var(--sw-app-header-bg);
  color: var(--sw-app-header-ink);
  transition: background-color 0.25s ease, color 0.25s ease;
}

/* Transparent variant — used inside MapScreen / sheets that paint their own
   background. The header just floats above. */
.app-header--transparent {
  background: transparent;
}

.header-pill {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 4px;
  width: 38px;
  height: 38px;
  border: 1px solid var(--sw-app-border-strong);
  background: var(--sw-app-surface);
  border-radius: 12px;
  cursor: pointer;
  -webkit-tap-highlight-color: transparent;
  touch-action: manipulation;
  transition: background-color 0.15s, border-color 0.15s, transform 0.1s;
  padding: 0;
  color: var(--sw-app-ink);
  flex-shrink: 0;
}

.header-pill:hover  { background: var(--sw-app-surface-2); }
.header-pill:active { transform: scale(0.96); }

.menu-bar {
  width: 16px;
  height: 1.5px;
  background: currentColor;
  border-radius: 1px;
  display: block;
}

.app-header__logo {
  display: flex;
  align-items: center;
  gap: 8px;
}

.app-header__shield {
  width: 18px;
  height: 22px;
  background: var(--sw-brand);
  clip-path: polygon(50% 0, 100% 18%, 100% 68%, 50% 100%, 0 68%, 0 18%);
}

.app-header__brand {
  font-family: var(--sw-app-font-display);
  font-weight: 700;
  font-size: 19px;
  letter-spacing: -0.01em;
  color: var(--sw-app-header-ink);
}

.app-header__brand em {
  font-style: normal;
  color: var(--sw-brand);
}

.app-header__title {
  font-family: var(--sw-app-font-display);
  font-size: 16px;
  font-weight: 600;
  color: var(--sw-app-header-ink);
}
</style>
