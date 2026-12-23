import { ref, watch } from 'vue'
import { LocalNotifications } from '@capacitor/local-notifications'
import { useMapStore } from '@/stores/map'

const NOTIFY_DISTANCE_M = 50

const MANEUVER_ICONS = {
  'turn-left':         '←',
  'turn-slight-left':  '↖',
  'turn-sharp-left':   '⬅',
  'turn-right':        '→',
  'turn-slight-right': '↗',
  'turn-sharp-right':  '➡',
  'uturn-left':        '↩',
  'uturn-right':       '↪',
  'roundabout-left':   '↺',
  'roundabout-right':  '↻',
  'straight':          '↑',
  'ramp-left':         '↖',
  'ramp-right':        '↗',
  'merge':             '↑',
  'fork-left':         '↖',
  'fork-right':        '↗',
}

function stripHtml(html) {
  return (html || '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim()
}

function formatDistance(m) {
  if (m >= 1000) return `${(m / 1000).toFixed(1)} km`
  return `${Math.round(m)} m`
}

export function useNavigationNotifications() {
  const mapStore = useMapStore()
  const notifiedForStep = ref(-1)
  let permissionGranted = false

  async function ensurePermission() {
    if (permissionGranted) return true
    try {
      const { display } = await LocalNotifications.requestPermissions()
      permissionGranted = display === 'granted'
    } catch {
      permissionGranted = false
    }
    return permissionGranted
  }

  async function fireTurnNotification(step, distanceM) {
    const icon = MANEUVER_ICONS[step.maneuver] || '↑'
    const instruction = stripHtml(step.instruction)
    await LocalNotifications.schedule({
      notifications: [
        {
          id: 100,
          title: `${icon}  ${instruction}`,
          body: `In ${formatDistance(distanceM)}`,
          schedule: { at: new Date(Date.now() + 200) },
          sound: null,
        },
      ],
    })
  }

  // Reset the notified flag whenever the step advances so the next step can notify.
  watch(
    () => mapStore.currentStepIndex,
    () => {
      notifiedForStep.value = -1
    },
  )

  // Reset when navigation ends.
  watch(
    () => mapStore.isNavigating,
    (navigating) => {
      if (!navigating) notifiedForStep.value = -1
    },
  )

  // Fire the notification once per step when Mia is within threshold.
  watch(
    () => mapStore.distanceToNextTurn,
    async (dist) => {
      if (!mapStore.isNavigating || dist == null) return
      if (dist > NOTIFY_DISTANCE_M) return
      const stepIdx = mapStore.currentStepIndex
      if (notifiedForStep.value === stepIdx) return

      const ok = await ensurePermission()
      if (!ok) return

      notifiedForStep.value = stepIdx
      const step = mapStore.currentStep
      if (step) await fireTurnNotification(step, dist)
    },
  )
}
