import { Capacitor } from '@capacitor/core'
import { SpeechRecognition } from '@capacitor-community/speech-recognition'
import { TextToSpeech } from '@capacitor-community/text-to-speech'
import { useCompanionStore } from '@/stores/companion'
import { sendTranscript } from '@/services/companionService'
import { useMapStore } from '@/stores/map'
import { usePredictionStore } from '@/stores/prediction'
import { initGoogleMaps } from '@/services/googleMaps'
import router from '@/router'

const isNative = Capacitor.isNativePlatform()

let _webRecognition = null
let _nativeListener = null
let _nativeFinalListener = null
let _speechTimeout = null

export function useCompanion() {
  const companionStore = useCompanionStore()
  const predictionStore = usePredictionStore()

  async function startListening() {
    companionStore.setTranscript('')
    companionStore.setError(null)
    companionStore.setListening(true)

    if (isNative) {
      try {
        // 1. Check available
        const available = await SpeechRecognition.available()
        console.log('[Companion] available:', JSON.stringify(available))
        if (!available.available) {
          companionStore.setError('Speech recognition not available')
          companionStore.setListening(false)
          return
        }

        // 2. Request permission
        const { speechRecognition } = await SpeechRecognition.requestPermissions()
        console.log('[Companion] permission:', JSON.stringify(speechRecognition))
        if (speechRecognition !== 'granted') {
          companionStore.setError('Microphone permission denied')
          companionStore.setListening(false)
          return
        }

        // 3. Remove any old listeners and pending timers
        if (_speechTimeout) {
          clearTimeout(_speechTimeout)
          _speechTimeout = null
        }
        if (_nativeListener) {
          _nativeListener.remove()
          _nativeListener = null
        }
        if (_nativeFinalListener) {
          _nativeFinalListener.remove()
          _nativeFinalListener = null
        }

        // 4. Set up result listeners BEFORE start
        _nativeListener = await SpeechRecognition.addListener(
          'partialResults',
          (data) => {
            console.log('[Companion] partialResults:', JSON.stringify(data))
            const match = Array.isArray(data.matches) && data.matches.length > 0
              ? data.matches[0]
              : null
            if (match) companionStore.setTranscript(match)
          }
        )

        _nativeFinalListener = await SpeechRecognition.addListener(
          'listeningState',
          async (data) => {
            console.log('[Companion] listeningState event:', JSON.stringify(data))
            if (data.status === 'stopped') {
              // Wait 400ms for the final partialResults to arrive after stopped
              await new Promise(resolve => setTimeout(resolve, 400))
              const transcript = companionStore.lastTranscript
              console.log('[Companion] engine stopped, processing transcript:', transcript)
              if (transcript && transcript.trim().length > 0) {
                if (_speechTimeout) { clearTimeout(_speechTimeout); _speechTimeout = null }
                stopListening() // fire and forget — do NOT await
                _processTranscript(transcript)
              }
            }
          }
        )

        // 5. Start recognition
        console.log('[Companion] calling start...')
        await SpeechRecognition.start({
          language: 'en-AU',
          maxResults: 2,
          prompt: '',
          partialResults: true,
          popup: false,
        })
        console.log('[Companion] start() returned successfully')

        // 6. Timeout fallback — fires after 7 s if no transcript arrived
        _speechTimeout = setTimeout(async () => {
          const currentTranscript = companionStore.lastTranscript
          console.log('[Companion] timeout fired, transcript so far:', currentTranscript)
          if (currentTranscript && currentTranscript.trim().length > 0) {
            stopListening() // fire and forget
            _processTranscript(currentTranscript)
          } else {
            console.log('[Companion] timeout with no transcript — stopping cleanly')
            stopListening() // fire and forget
          }
        }, 7000)

      } catch (err) {
        const msg = (err.message || err).toString().toLowerCase()
        const isNoMatch = msg.includes('no match') ||
                          msg.includes('didn\'t understand') ||
                          msg.includes('no speech') ||
                          msg.includes('speech timeout')
        if (isNoMatch) {
          console.log('[Companion] no match — auto retrying...')
          // Clear old listeners before retry
          if (_nativeListener) { _nativeListener.remove(); _nativeListener = null }
          if (_nativeFinalListener) { _nativeFinalListener.remove(); _nativeFinalListener = null }
          if (_speechTimeout) { clearTimeout(_speechTimeout); _speechTimeout = null }
          // Small delay then retry once
          await new Promise(resolve => setTimeout(resolve, 500))
          if (companionStore.isListening) {
            startListening()
          }
        } else {
          console.error('[Companion] native startListening error:', err)
          companionStore.setError('Voice error: ' + (err.message || err))
          companionStore.setListening(false)
        }
      }
      return
    }

    try {
      const SR = window.SpeechRecognition || window.webkitSpeechRecognition
      if (!SR) {
        companionStore.setError('Speech recognition is not supported in this browser')
        companionStore.setListening(false)
        return
      }

      _webRecognition = new SR()
      _webRecognition.lang = 'en-US'
      // Bug Fix 2: interim results give real-time transcript feedback in the modal
      _webRecognition.interimResults = true
      _webRecognition.maxAlternatives = 1
      _webRecognition.continuous = false

      _webRecognition.onresult = async (event) => {
        const result = event.results[event.results.length - 1]
        const transcript = result[0].transcript

        if (!result.isFinal) {
          // Show interim transcript immediately in the listening modal
          companionStore.setTranscript(transcript)
          return
        }

        // Final result — begin processing immediately
        await _processTranscript(transcript)
      }

      _webRecognition.onerror = () => {
        companionStore.setListening(false)
      }

      _webRecognition.onend = () => {
        companionStore.setListening(false)
      }

      _webRecognition.start()
    } catch (e) {
      companionStore.setError(e.message || 'Failed to start listening')
      companionStore.setListening(false)
    }
  }

  async function stopListening() {
    if (isNative) {
      try {
        await Promise.race([
          SpeechRecognition.stop(),
          new Promise((_, reject) =>
            setTimeout(() => reject(new Error('stop timeout')), 2000)
          )
        ])
        console.log('[Companion] stop() succeeded')
      } catch (err) {
        if (!err.message?.includes('stop timeout')) {
          console.error('[Companion] stop() error:', err)
        }
        // else: expected timeout when engine already stopped — silent
      } finally {
        if (_speechTimeout) {
          clearTimeout(_speechTimeout)
          _speechTimeout = null
        }
        if (_nativeListener) {
          _nativeListener.remove()
          _nativeListener = null
        }
        if (_nativeFinalListener) {
          _nativeFinalListener.remove()
          _nativeFinalListener = null
        }
        companionStore.setListening(false)
      }
      return
    }
    _webRecognition?.stop()
    _webRecognition = null
    companionStore.setListening(false)
  }

  async function _processTranscript(transcript) {
    console.log('[Companion] _processTranscript called with:', transcript)
    companionStore.setTranscript(transcript)
    companionStore.setListening(false)
    companionStore.setProcessing(true)

    try {
      console.log('[Companion] calling companionService...')
      const result = await sendTranscript(transcript)
      console.log('[Companion] service returned:', JSON.stringify(result))
      console.log('[Companion] INTENT:', result.intent, '| speech_response:', result.speech_response)
      console.log('[Companion] data:', JSON.stringify(result.data))
      companionStore.setIntent(result.intent)
      companionStore.setSpeechResponse(result.speech_response)
      companionStore.setIsExecutingIntent(true)
      await executeIntent(result.intent, result.data)
      console.log('[Companion] executeIntent called for:', result.intent)
      if (result.intent !== 'predict_conditions') {
        speak(result.speech_response) // fire-and-forget — TTS must not block app actions
      }
    } catch (err) {
      console.error('[Companion] _processTranscript error:', err)
      companionStore.setError(err.message || 'Failed to process voice request')
    } finally {
      companionStore.setTranscript('')
      companionStore.setProcessing(false)
      companionStore.setIsExecutingIntent(false)
    }
  }

  async function speak(text) {
    if (!text) return

    // Feature 2 (Whisper Mode): skip TTS entirely, toast still shows via lastSpeechResponse
    if (companionStore.isWhisperMode) return

    companionStore.setSpeaking(true)
    try {
      if (isNative) {
        await TextToSpeech.speak({
          text,
          lang: 'en-US',
          rate: 1.0,
          pitch: 1.0,
          volume: 1.0,
          category: 'ambient',
        })
      } else {
        await new Promise((resolve) => {
          const utterance = new SpeechSynthesisUtterance(text)
          utterance.lang = 'en-US'
          utterance.rate = 1.0
          const timeout = setTimeout(resolve, 5000)
          utterance.onend = () => { clearTimeout(timeout); resolve() }
          utterance.onerror = () => { clearTimeout(timeout); resolve() }
          window.speechSynthesis.cancel()
          window.speechSynthesis.speak(utterance)
        })
      }
    } catch {
      // Speech failure must not interrupt app flow
    } finally {
      companionStore.setSpeaking(false)
    }
  }

  async function _getOriginPlace(originText, mapStore) {
    const useCurrent =
      !originText ||
      originText === 'current_location' ||
      originText.toLowerCase().includes('current') ||
      originText.toLowerCase().includes('here') ||
      originText.toLowerCase().includes('my location') ||
      originText.toLowerCase().includes('where i am')

    if (useCurrent) {
      const pos = mapStore.userPosition
      if (!pos) {
        companionStore.setError('location_unavailable')
        await speak("I couldn't get your location. Please say your starting point.")
        return null
      }
      return { name: 'My Location', latLng: { lat: pos.lat, lng: pos.lng } }
    }

    return await _geocodePlace(originText)
  }

  async function executeIntent(intent, data) {
    const mapStore = useMapStore()

    if (intent === 'plan_route') {
      const [originPlace, destPlace] = await Promise.all([
        _getOriginPlace(data?.origin, mapStore),
        data?.destination ? _geocodePlace(data.destination) : Promise.resolve(null),
      ])
      if (destPlace) mapStore.setDestination(destPlace)
      if (originPlace) mapStore.setOrigin(originPlace)
      if (destPlace) {
        await mapStore.searchRoutes()
      }
    } else if (intent === 'track_friend') {
      await router.push('/live')
    } else if (intent === 'nearby_help') {
      await router.push('/data')
    } else if (intent === 'safety_tip') {
      // speech_response from Groq already contains the tip — spoken by speak() in _processTranscript
    } else if (intent === 'emergency') {
      // Show the emergency overlay. Do NOT place any phone call or use tel: URIs.
      companionStore.setShowEmergency(true)
    } else if (intent === 'predict_conditions') {
      console.log('[Companion] PREDICT_CONDITIONS START')
      console.log('[Companion] Time from Groq:', data?.time)
      console.log('[Companion] Origin from Groq:', data?.origin)
      console.log('[Companion] Destination from Groq:', data?.destination)

      // Parse HH:MM from Groq (default to 22:00 if missing/malformed)
      const timeParts = (data?.time || '22:00').split(':').map(Number)
      const hrs = isNaN(timeParts[0]) ? 22 : timeParts[0]
      const mins = isNaN(timeParts[1]) ? 0 : timeParts[1]

      const targetTime = new Date()
      targetTime.setHours(hrs, mins, 0, 0)
      if (targetTime <= new Date()) {
        targetTime.setDate(targetTime.getDate() + 1)
      }
      console.log('[Companion] Target time built:', targetTime.toString())
      console.log('[Companion] Hours:', hrs, '| Minutes:', mins)

      // Geocode BOTH origin and destination in parallel
      const [originPlace, destPlace] = await Promise.all([
        data?.origin && data.origin !== 'current_location'
          ? _geocodePlace(data.origin)
          : Promise.resolve(null),
        data?.destination ? _geocodePlace(data.destination) : Promise.resolve(null),
      ])
      console.log('[Companion] Origin place geocoded:', originPlace)
      console.log('[Companion] Dest place geocoded:', destPlace)

      if (originPlace) mapStore.setOrigin(originPlace)
      if (destPlace) mapStore.setDestination(destPlace)

      // If we have both endpoints, search routes so:
      //   (a) routes array is populated for applyTimeOverlay
      //   (b) hasRoute becomes true so the AI Path Plan chip activates
      if (mapStore.origin && mapStore.destination) {
        await mapStore.searchRoutes()
        mapStore.setAiAutoLoadedRoutes(true)
      }
      console.log('[Companion] Routes after search:', mapStore.routes.length)
      console.log('[Companion] Map origin:', JSON.stringify(mapStore.origin))
      console.log('[Companion] Map destination:', JSON.stringify(mapStore.destination))

      // Determine prediction center — midpoint of route (mirrors FutureTimePicker.getCenter)
      const o = mapStore.origin?.latLng
      const d = mapStore.destination?.latLng
      const fallbackPos = mapStore.userPosition
        ? { lat: mapStore.userPosition.lat, lng: mapStore.userPosition.lng }
        : null

      let lat, lng
      if (o && d) {
        lat = (o.lat + d.lat) / 2
        lng = (o.lng + d.lng) / 2
      } else if (d) {
        lat = d.lat; lng = d.lng
      } else if (o) {
        lat = o.lat; lng = o.lng
      } else if (fallbackPos) {
        lat = fallbackPos.lat; lng = fallbackPos.lng
      } else {
        await speak('Please say a destination so I can check conditions for that area.')
        return
      }
      console.log('[Companion] Calling fetchPrediction with:', targetTime.toString(), lat, lng)

      // Fetch prediction — PredictionPanel shows automatically via hasPrediction
      await predictionStore.fetchPrediction(targetTime, lat, lng)

      console.log('[Companion] Prediction result:', JSON.stringify(predictionStore.prediction))
      console.log('[Companion] hasPrediction:', predictionStore.hasPrediction)

      // Build and speak the result
      const p = predictionStore.prediction
      if (p && !p.insufficient_data) {
        const score = p.comfort_score
        const compLabel = p.activity_detail?.comparison_label ?? ''
        const lightLabel = p.breakdown?.lighting?.label ?? ''
        const barScore = p.breakdown?.bar_risk?.score ?? 0

        const displayHour = hrs === 0
          ? 'midnight'
          : hrs > 12
            ? `${hrs - 12} pm`
            : hrs === 12
              ? '12 pm'
              : `${hrs} am`

        let spoken = `At ${displayHour}, the comfort score is ${score} out of 100.`
        if (compLabel) spoken += ` ${compLabel}.`
        if (lightLabel) spoken += ` ${lightLabel}.`
        if (barScore > 50) spoken += ' High bar activity in this area. Stay on well lit streets.'

        console.log('[Companion] Speaking prediction:', spoken)
        await speak(spoken)
      } else {
        console.log('[Companion] No prediction or insufficient data:', p)
        await speak('Predicted conditions are not available for this location.')
      }
    } else {
      // unknown intent — CompanionModal shows feature list automatically
      // because lastIntent === 'unknown' was set before executeIntent was called
      companionStore.setError('show_feature_list')
    }
  }

  async function briefRoute(routeData) {
    if (!routeData) return

    // Wait for intent execution (executeIntent + confirmation TTS) to fully
    // complete before speaking the briefing, so the two don't collide.
    await new Promise((resolve) => {
      if (!companionStore.isExecutingIntent && !companionStore.isSpeaking) {
        resolve()
        return
      }
      const interval = setInterval(() => {
        if (!companionStore.isExecutingIntent && !companionStore.isSpeaking) {
          clearInterval(interval)
          resolve()
        }
      }, 300)
      // Hard ceiling — never block longer than 15 seconds
      setTimeout(() => {
        clearInterval(interval)
        resolve()
      }, 15000)
    })

    // Small pause for natural feel between the two utterances
    await new Promise((resolve) => setTimeout(resolve, 500))

    console.log('BRIEFROUTE CALLED with:', routeData)
    console.log('Score:', routeData?.shieldwalk_score)
    console.log('Duration:', routeData?.duration_text)
    console.log('Sections:', routeData?.sections?.length)

    // Defensive field reading — handle all known API field name variants
    const score =
      routeData?.shieldwalk_score ??
      routeData?.score ??
      routeData?.comfort_score ??
      null

    const duration =
      routeData?.duration_text ??
      routeData?.legs?.[0]?.duration?.text ??
      routeData?.steps?.[0]?.duration_text ??
      null

    const sections =
      routeData?.sections ??
      routeData?.route_sections ??
      []

    const parts = []

    // Part 1: Duration
    if (duration) {
      parts.push(`Your route is ${duration} walking`)
    } else {
      // Fall back to summing step duration_value fields
      const totalSeconds = (routeData?.steps ?? []).reduce(
        (sum, s) => sum + (s.duration_value || 0),
        0,
      )
      if (totalSeconds > 0) {
        const minutes = Math.round(totalSeconds / 60)
        parts.push(`Your route is ${minutes} minutes walking`)
      }
    }

    // Part 2: Score + comfort level
    if (score !== null && score > 0) {
      parts.push(`It scores ${Math.round(score)} out of 100`)
      if (score >= 80) {
        parts.push('This is a very comfortable route')
      } else if (score >= 60) {
        parts.push('This route is reasonably comfortable')
      } else {
        parts.push('This route has some areas to be aware of')
      }
    }

    // Part 3: Worst-dimension warning from sections
    if (sections.length > 0) {
      let minLightScore = null
      let maxBarRiskScore = null
      let minCrowdScore = null
      for (const sec of sections) {
        if (sec.light_score != null) {
          if (minLightScore === null || sec.light_score < minLightScore) minLightScore = sec.light_score
        }
        if (sec.bar_risk_score != null) {
          if (maxBarRiskScore === null || sec.bar_risk_score > maxBarRiskScore) maxBarRiskScore = sec.bar_risk_score
        }
        if (sec.crowd_score != null) {
          if (minCrowdScore === null || sec.crowd_score < minCrowdScore) minCrowdScore = sec.crowd_score
        }
      }
      if (minLightScore !== null && minLightScore < 50) {
        parts.push('Some sections have poor lighting')
      } else if (maxBarRiskScore !== null && maxBarRiskScore > 70) {
        parts.push('High bar activity on this route')
      } else if (minCrowdScore !== null && minCrowdScore < 50) {
        parts.push('This route is quieter than usual')
      }
    }

    // Part 4: Always add safety tip
    parts.push('Stay on well lit streets and keep your phone in your pocket')

    const briefText = parts.join('. ')
    console.log('SPEAKING:', briefText)
    speak(briefText)
  }

  // Feature 1: Smart Safety Greeting — speaks only during evening or late night
  function greetIfNightTime() {
    const hour = new Date().getHours()
    if (hour >= 20 || hour < 6) {
      const greeting =
        hour >= 20
          ? "Hi, it's evening. Stay safe tonight. Tap the mic anytime you need me."
          : "Hi, it's late. I'm here to help you stay safe. Tap the mic anytime."
      setTimeout(() => { speak(greeting) }, 2000)
    }
  }

  // Feature 3: Arrival Confirmation
  function speakArrival() {
    speak("You've arrived safely. Well done for choosing the safer route.")
  }

  async function _geocodePlace(text) {
    try {
      await initGoogleMaps()
      const { Geocoder } = await window.google.maps.importLibrary('geocoding')
      const geocoder = new Geocoder()
      return new Promise((resolve) => {
        geocoder.geocode(
          { address: `${text}, Melbourne, Victoria, Australia` },
          (results, status) => {
            if (status === 'OK' && results[0]) {
              const loc = results[0].geometry.location
              resolve({
                name: results[0].formatted_address,
                latLng: { lat: loc.lat(), lng: loc.lng() },
              })
            } else {
              resolve(null)
            }
          },
        )
      })
    } catch {
      return null
    }
  }

  return {
    startListening,
    stopListening,
    speak,
    executeIntent,
    briefRoute,
    greetIfNightTime,
    speakArrival,
  }
}
