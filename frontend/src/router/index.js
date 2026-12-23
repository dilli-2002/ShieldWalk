import { createRouter, createWebHashHistory } from 'vue-router'
import HomeView from '@/views/HomeView.vue'

const router = createRouter({
  history: createWebHashHistory(),
  routes: [
    {
      path: '/',
      name: 'home',
      component: HomeView,
    },
    {
      path: '/map',
      name: 'map',
      component: () => import('@/views/MapScreen.vue'),
    },
    {
      path: '/data',
      name: 'data',
      component: () => import('@/views/DataView.vue'),
    },
    {
      path: '/live/:token?',
      name: 'live-tracking',
      component: () => import('@/views/LiveTrackingView.vue'),
    },
    {
      path: '/saved-routes',
      name: 'saved-routes',
      component: () => import('@/views/SavedRoutesListScreen.vue'),
    },
  ],
})

export default router
