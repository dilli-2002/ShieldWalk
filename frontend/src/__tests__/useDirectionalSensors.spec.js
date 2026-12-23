import { describe, it, expect } from 'vitest'
import { ref } from 'vue'
import {
  useDirectionalSensors,
  activityLevel,
  activityColor,
  activitySummary,
} from '@/composables/useDirectionalSensors'

const USER = { lat: -37.8136, lng: 144.9631 }

function sensor(lat, lng, count = 50, desc = 'Test') {
  return { latitude: lat, longitude: lng, total_of_directions: count, sensor_description: desc, sensing_datetime: null }
}

describe('activityLevel', () => {
  it('returns Busy for count >= 100', () => {
    expect(activityLevel(100)).toBe('Busy')
    expect(activityLevel(999)).toBe('Busy')
  })

  it('returns Moderate for count 20 to 99', () => {
    expect(activityLevel(20)).toBe('Moderate')
    expect(activityLevel(99)).toBe('Moderate')
  })

  it('returns Quiet for count below 20', () => {
    expect(activityLevel(0)).toBe('Quiet')
    expect(activityLevel(19)).toBe('Quiet')
  })
})

describe('activityColor', () => {
  it('returns green for Busy', () => expect(activityColor('Busy')).toBe('#34A853'))
  it('returns amber for Moderate', () => expect(activityColor('Moderate')).toBe('#FBBC04'))
  it('returns red for Quiet', () => expect(activityColor('Quiet')).toBe('#EA4335'))
})

describe('activitySummary', () => {
  it('returns busy summary for Busy', () => {
    expect(activitySummary('Busy')).toBe('Lots of activity here at the moment')
  })

  it('returns moderate summary for Moderate', () => {
    expect(activitySummary('Moderate')).toBe('Some pedestrian activity in this area')
  })

  it('returns quiet summary for Quiet and any other value', () => {
    expect(activitySummary('Quiet')).toBe('Pretty quiet right now, not many people around')
    expect(activitySummary('')).toBe('Pretty quiet right now, not many people around')
  })
})

describe('useDirectionalSensors', () => {
  it('returns all null when userPosition is null', () => {
    const result = useDirectionalSensors(ref(null), ref([sensor(-37.81, 144.9631)]))
    expect(result.value).toEqual({ N: null, S: null, E: null, W: null })
  })

  it('returns all null when sensors list is empty', () => {
    const result = useDirectionalSensors(ref(USER), ref([]))
    expect(result.value).toEqual({ N: null, S: null, E: null, W: null })
  })

  it('assigns a sensor north of the user to N', () => {
    const north = sensor(-37.811, 144.9631, 150)
    const result = useDirectionalSensors(ref(USER), ref([north]))
    expect(result.value.N?.sensor).toStrictEqual(north)
    expect(result.value.S).toBeNull()
  })

  it('assigns a sensor south of the user to S', () => {
    const south = sensor(-37.816, 144.9631, 30)
    const result = useDirectionalSensors(ref(USER), ref([south]))
    expect(result.value.S?.sensor).toStrictEqual(south)
    expect(result.value.N).toBeNull()
  })

  it('assigns a sensor east of the user to E', () => {
    const east = sensor(-37.8136, 144.966, 80)
    const result = useDirectionalSensors(ref(USER), ref([east]))
    expect(result.value.E?.sensor).toStrictEqual(east)
    expect(result.value.W).toBeNull()
  })

  it('assigns a sensor west of the user to W', () => {
    const west = sensor(-37.8136, 144.960, 10)
    const result = useDirectionalSensors(ref(USER), ref([west]))
    expect(result.value.W?.sensor).toStrictEqual(west)
    expect(result.value.E).toBeNull()
  })

  it('picks the closer of two sensors in the same direction', () => {
    const closer = sensor(-37.812, 144.9631, 50, 'Closer')
    const farther = sensor(-37.810, 144.9631, 50, 'Farther')
    const result = useDirectionalSensors(ref(USER), ref([farther, closer]))
    expect(result.value.N?.sensor.sensor_description).toBe('Closer')
  })

  it('returns null when the only sensor in that direction is beyond 500m', () => {
    const farNorth = sensor(-37.769, 144.9631, 50)
    const result = useDirectionalSensors(ref(USER), ref([farNorth]))
    expect(result.value.N).toBeNull()
  })

  it('includes level and color in the result', () => {
    const busy = sensor(-37.811, 144.9631, 200)
    const result = useDirectionalSensors(ref(USER), ref([busy]))
    expect(result.value.N?.level).toBe('Busy')
    expect(result.value.N?.color).toBe('#34A853')
  })

  it('handles sensors in all four directions simultaneously', () => {
    const list = [
      sensor(-37.811, 144.9631, 200, 'North'),
      sensor(-37.816, 144.9631, 50, 'South'),
      sensor(-37.8136, 144.966, 15, 'East'),
      sensor(-37.8136, 144.960, 120, 'West'),
    ]
    const result = useDirectionalSensors(ref(USER), ref(list))
    expect(result.value.N?.level).toBe('Busy')
    expect(result.value.S?.level).toBe('Moderate')
    expect(result.value.E?.level).toBe('Quiet')
    expect(result.value.W?.level).toBe('Busy')
  })

  it('is reactive — updates when sensors change', () => {
    const sensorsRef = ref([])
    const result = useDirectionalSensors(ref(USER), sensorsRef)
    expect(result.value.N).toBeNull()
    sensorsRef.value = [sensor(-37.811, 144.9631, 150)]
    expect(result.value.N?.level).toBe('Busy')
  })

  it('is reactive - updates when userPosition changes', () => {
    const posRef = ref(USER)
    const s = sensor(-37.811, 144.9631, 150)
    const result = useDirectionalSensors(posRef, ref([s]))
    expect(result.value.N?.sensor).toStrictEqual(s)
    posRef.value = { lat: -37.809, lng: 144.9631 }
    expect(result.value.S?.sensor).toStrictEqual(s)
  })
})
