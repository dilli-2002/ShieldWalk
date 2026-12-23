<script setup>
import { onMounted, onUnmounted } from 'vue'
import { useSensorStore } from '@/stores/sensor'
import { useThemeStore } from '@/stores/theme'
import AppDrawer from '@/components/AppDrawer.vue'

const sensorStore = useSensorStore()

// Pull the theme store in once so its setup logic — which reads the
// stored mode (or computes the time-based default) and applies the
// data-theme attribute — runs at app startup.
useThemeStore()

onMounted(() => sensorStore.startPolling())
onUnmounted(() => sensorStore.stopPolling())
</script>

<template>
  <router-view />
  <AppDrawer />
</template>

<style>
*,
*::before,
*::after {
  box-sizing: border-box;
  margin: 0;
  padding: 0;
}

html,
body {
  height: 100%;
  width: 100%;
  overflow: hidden;
  font-family:
    'Plus Jakarta Sans',
    -apple-system,
    BlinkMacSystemFont,
    'Segoe UI',
    Roboto,
    'Helvetica Neue',
    Arial,
    sans-serif;
  -webkit-font-smoothing: antialiased;
  -moz-osx-font-smoothing: grayscale;
  -webkit-tap-highlight-color: transparent;
  -webkit-text-size-adjust: 100%;
  user-select: none;
  -webkit-user-select: none;
}

#app {
  height: 100%;
  width: 100%;
}

input,
button {
  font-family: inherit;
}

input {
  user-select: text;
  -webkit-user-select: text;
}
</style>
