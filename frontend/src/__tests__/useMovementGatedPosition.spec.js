import { describe, it, expect } from 'vitest'
import { ref, nextTick } from 'vue'
import { useMovementGatedPosition } from '@/composables/useMovementGatedPosition'

// near Melbourne CBD; 0.001 deg lat is roughly 111m
const BASE = { lat: -37.8136, lng: 144.9631 }

// Move lat by enough degrees to represent the given metres (approx)
function moveNorth(pos, metres) {
  return { lat: pos.lat - metres / 111000, lng: pos.lng }
}

describe('useMovementGatedPosition', () => {
  it('returns null when position is null and not active', () => {
    const result = useMovementGatedPosition(ref(null), ref(false))
    expect(result.value).toBeNull()
  })

  it('returns null when position is set but navigation is not active', () => {
    const result = useMovementGatedPosition(ref(BASE), ref(false))
    expect(result.value).toBeNull()
  })

  it('sets initial gated position on first fix when active', () => {
    const result = useMovementGatedPosition(ref(BASE), ref(true))
    expect(result.value).toEqual(BASE)
  })

  it('does not update for movement below 30m', async () => {
    const posRef = ref(BASE)
    const result = useMovementGatedPosition(posRef, ref(true))
    expect(result.value).toEqual(BASE)

    posRef.value = moveNorth(BASE, 10)
    await nextTick()
    expect(result.value).toEqual(BASE)

    posRef.value = moveNorth(BASE, 29)
    await nextTick()
    expect(result.value).toEqual(BASE)
  })

  it('updates when movement is exactly 30m', async () => {
    const posRef = ref(BASE)
    const result = useMovementGatedPosition(posRef, ref(true))

    const newPos = moveNorth(BASE, 30)
    posRef.value = newPos
    await nextTick()
    expect(result.value).toEqual(newPos)
  })

  it('updates when movement exceeds 30m', async () => {
    const posRef = ref(BASE)
    const result = useMovementGatedPosition(posRef, ref(true))

    const newPos = moveNorth(BASE, 100)
    posRef.value = newPos
    await nextTick()
    expect(result.value).toEqual(newPos)
  })

  it('measures next threshold from the last accepted position', async () => {
    const posRef = ref(BASE)
    const result = useMovementGatedPosition(posRef, ref(true))

    // first accepted update at 35m
    const step1 = moveNorth(BASE, 35)
    posRef.value = step1
    await nextTick()
    expect(result.value).toEqual(step1)

    // only 10m further, should not update
    const step2 = moveNorth(step1, 10)
    posRef.value = step2
    await nextTick()
    expect(result.value).toEqual(step1)

    // 30m from step1, should update
    const step3 = moveNorth(step1, 30)
    posRef.value = step3
    await nextTick()
    expect(result.value).toEqual(step3)
  })

  it('does not update when not active even if position changes significantly', async () => {
    const posRef = ref(BASE)
    const activeRef = ref(false)
    const result = useMovementGatedPosition(posRef, activeRef)

    posRef.value = moveNorth(BASE, 500)
    await nextTick()
    expect(result.value).toBeNull()
  })

  it('initialises from current position when navigation starts mid-session', async () => {
    const posRef = ref(BASE)
    const activeRef = ref(false)
    const result = useMovementGatedPosition(posRef, activeRef)
    expect(result.value).toBeNull()

    // User was already at a different position when nav started
    const navStart = moveNorth(BASE, 200)
    posRef.value = navStart
    activeRef.value = true
    await nextTick()
    expect(result.value).toEqual(navStart)
  })
})
