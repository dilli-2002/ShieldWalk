const API_BASE_URL = import.meta.env.VITE_API_BASE_URL

export async function sendTranscript(transcript) {
  const url = `${API_BASE_URL}/companion-ai`
  console.log('[CompanionService] sending transcript:', transcript)
  console.log('[CompanionService] API URL:', url)

  const controller = new AbortController()
  const timeoutId = setTimeout(() => controller.abort(), 15000)

  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ transcript }),
      signal: controller.signal,
    })
    clearTimeout(timeoutId)

    if (!response.ok) {
      console.error('[CompanionService] HTTP error:', response.status)
      throw new Error('HTTP ' + response.status)
    }

    const data = await response.json()
    const result = {
      intent: data.intent ?? 'unknown',
      data: data.data ?? { origin: null, destination: null, time: null },
      speech_response: data.speech_response ?? '',
    }
    console.log('[CompanionService] result:', JSON.stringify(result))
    return result
  } catch (error) {
    clearTimeout(timeoutId)
    console.error('[CompanionService] error:', error)
    return {
      intent: 'unknown',
      data: { origin: null, destination: null, time: null },
      speech_response: 'Sorry I could not understand that',
    }
  }
}
