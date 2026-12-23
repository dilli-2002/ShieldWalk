import { watch } from 'vue'
import { useMapStore } from '@/stores/map'
import { useCompanionStore } from '@/stores/companion'
import { useCompanion } from '@/composables/useCompanion'

const MIN_TIP_GAP_MS = 20000 // 20 seconds minimum between safety tips

export function useNavigationVoice() {
  const mapStore = useMapStore()
  const companionStore = useCompanionStore()
  const { speak } = useCompanion()

  let _stopWatchers = null
  let _spoken100m = false
  let _spoken50m = false
  let _lastSpokenStepIdx = -1
  let _lastTipTime = 0

  function _stripHtml(html) {
    return (html || '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim()
  }

  // Map Google Maps maneuver keys to spoken direction words
  function _maneuverDirection(maneuver) {
    if (!maneuver) return null
    if (maneuver.includes('sharp-left') || maneuver.includes('slight-left') || maneuver === 'turn-left') return 'left'
    if (maneuver.includes('sharp-right') || maneuver.includes('slight-right') || maneuver === 'turn-right') return 'right'
    if (maneuver.includes('uturn')) return 'U-turn'
    if (maneuver.includes('roundabout')) return 'roundabout'
    if (maneuver === 'straight' || maneuver === 'merge') return 'straight'
    return null
  }

  // Build a turn announcement string from the current step
  function _turnText(step, distanceLabel) {
    const direction = _maneuverDirection(step.maneuver)
    const instruction = _stripHtml(step.instruction)
    if (direction && direction !== 'straight') {
      return `In ${distanceLabel}, turn ${direction}`
    }
    if (instruction) {
      return `In ${distanceLabel}, ${instruction}`
    }
    return `In ${distanceLabel}, continue straight`
  }

  // Build safety commentary for the section that maps to a step index
  function _sectionTip(stepIdx) {
    const route = mapStore.selectedRoute
    if (!route?.sections?.length) return null
    const section = route.sections[stepIdx] ?? route.sections[route.sections.length - 1]
    if (!section) return null

    const light = section.light_score ?? 100
    const bar = section.bar_risk_score ?? 0
    const crowd = section.crowd_score ?? 100

    if (light >= 70) return 'You are entering a well lit section'
    if (bar > 70) return 'Bar activity ahead — stay on the well lit side of the street'
    if (crowd < 30) return 'Quieter street ahead — stay aware of your surroundings'
    return null
  }

  async function _speakTurn(text) {
    if (companionStore.isSpeaking) return
    await speak(text)
  }

  async function _speakTip(text) {
    if (companionStore.isSpeaking) return
    const now = Date.now()
    if (now - _lastTipTime < MIN_TIP_GAP_MS) return
    _lastTipTime = now
    await speak(text)
  }

  function startNavigationVoice() {
    if (_stopWatchers) stopNavigationVoice()

    _spoken100m = false
    _spoken50m = false
    _lastSpokenStepIdx = -1
    _lastTipTime = 0

    // Watch step index — reset turn flags and speak section safety tip
    const stopStepWatch = watch(
      () => mapStore.currentStepIndex,
      (newIdx) => {
        if (!mapStore.isNavigating) return
        _spoken100m = false
        _spoken50m = false

        if (newIdx !== _lastSpokenStepIdx) {
          const tip = _sectionTip(newIdx)
          if (tip) {
            _lastSpokenStepIdx = newIdx
            _speakTip(tip)
          }
        }
      },
    )

    // Watch distance to next turn — announce at 100 m and 50 m
    const stopDistanceWatch = watch(
      () => mapStore.distanceToNextTurn,
      (dist) => {
        if (!mapStore.isNavigating || dist == null) return
        const step = mapStore.currentStep
        if (!step) return

        if (dist <= 50 && !_spoken50m) {
          _spoken50m = true
          _spoken100m = true
          _speakTurn(_turnText(step, '50 metres'))
        } else if (dist <= 100 && !_spoken100m) {
          _spoken100m = true
          _speakTurn(_turnText(step, '100 metres'))
        }
      },
    )

    _stopWatchers = () => {
      stopStepWatch()
      stopDistanceWatch()
    }
  }

  function stopNavigationVoice() {
    if (_stopWatchers) {
      _stopWatchers()
      _stopWatchers = null
    }
  }

  return { startNavigationVoice, stopNavigationVoice }
}
