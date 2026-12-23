import { Capacitor } from '@capacitor/core'

export const EMERGENCY_NUMBER = '000'
export const TRUSTED_CONTACT_STORAGE_KEY = 'shieldwalk.trustedContactNumber'

export function normalizePhoneNumber(phoneNumber) {
  const raw = String(phoneNumber || '').trim()
  if (!raw) return ''

  const hasLeadingPlus = raw.startsWith('+')
  const digits = raw.replace(/\D/g, '')
  if (!digits) return ''

  return hasLeadingPlus ? `+${digits}` : digits
}

export function isValidPhoneNumber(phoneNumber) {
  const normalized = normalizePhoneNumber(phoneNumber)
  if (!normalized) return false
  const digitsOnly = normalized.replace(/\D/g, '')
  return digitsOnly.length >= 5
}

export function buildTelUri(number = EMERGENCY_NUMBER) {
  return `tel:${normalizePhoneNumber(number)}`
}

export function buildGoogleMapsLink(latitude, longitude) {
  return `https://www.google.com/maps?q=${latitude},${longitude}`
}

export function buildSosMessage(locationLink = '') {
  const prefix = 'I feel unsafe.'
  if (!locationLink) {
    return `${prefix} My current location could not be determined.`
  }
  return `${prefix} My current location: ${locationLink}`
}

export function buildSmsUri(phoneNumber, message) {
  const recipient = normalizePhoneNumber(phoneNumber)
  return `sms:${recipient}?body=${encodeURIComponent(message)}`
}

export function openDeviceUri(uri) {
  const link = document.createElement('a')
  link.href = uri
  link.rel = 'noopener'

  if (Capacitor.isNativePlatform()) {
    link.target = '_system'
  }

  link.style.display = 'none'
  document.body.appendChild(link)
  link.click()
  document.body.removeChild(link)

  if (Capacitor.isNativePlatform()) {
    window.open(uri, '_system')
  } else {
    window.open(uri, '_blank')
  }

  window.location.assign(uri)
}

export function getStoredTrustedContact(storage = window.localStorage) {
  return storage.getItem(TRUSTED_CONTACT_STORAGE_KEY) || ''
}

export function setStoredTrustedContact(phoneNumber, storage = window.localStorage) {
  const normalized = normalizePhoneNumber(phoneNumber)
  if (!normalized) {
    storage.removeItem(TRUSTED_CONTACT_STORAGE_KEY)
    return ''
  }
  storage.setItem(TRUSTED_CONTACT_STORAGE_KEY, normalized)
  return normalized
}

export function canProbablyPlaceCalls(userAgent = navigator.userAgent) {
  return /Android|iPhone|iPad|iPod|Mobile/i.test(userAgent)
}
