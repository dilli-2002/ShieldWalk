import { ref } from 'vue'
import { defineStore } from 'pinia'

export const useCompanionStore = defineStore('companion', () => {
  const isListening = ref(false)
  const isProcessing = ref(false)
  const isSpeaking = ref(false)
  const isExecutingIntent = ref(false)
  const lastIntent = ref(null)
  const lastTranscript = ref('')
  const lastSpeechResponse = ref('')
  const error = ref(null)
  const showEmergency = ref(false)
  const isWhisperMode = ref(false)

  function setListening(val) {
    isListening.value = !!val
  }

  function setProcessing(val) {
    isProcessing.value = !!val
  }

  function setSpeaking(val) {
    isSpeaking.value = !!val
  }

  function setIsExecutingIntent(val) {
    isExecutingIntent.value = !!val
  }

  function setIntent(intent) {
    lastIntent.value = intent
  }

  function setTranscript(transcript) {
    lastTranscript.value = transcript ?? ''
  }

  function setSpeechResponse(response) {
    lastSpeechResponse.value = response ?? ''
  }

  function setError(err) {
    error.value = err
  }

  function setShowEmergency(val) {
    showEmergency.value = !!val
  }

  function toggleWhisperMode() {
    isWhisperMode.value = !isWhisperMode.value
  }

  function reset() {
    isListening.value = false
    isProcessing.value = false
    isSpeaking.value = false
    isExecutingIntent.value = false
    lastIntent.value = null
    lastTranscript.value = ''
    lastSpeechResponse.value = ''
    error.value = null
    showEmergency.value = false
  }

  return {
    isListening,
    isProcessing,
    isSpeaking,
    isExecutingIntent,
    lastIntent,
    lastTranscript,
    lastSpeechResponse,
    error,
    showEmergency,
    isWhisperMode,
    setListening,
    setProcessing,
    setSpeaking,
    setIsExecutingIntent,
    setIntent,
    setTranscript,
    setSpeechResponse,
    setError,
    setShowEmergency,
    toggleWhisperMode,
    reset,
  }
})
