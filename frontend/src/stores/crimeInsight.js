import { ref, reactive } from 'vue'
import { defineStore } from 'pinia'

const API_BASE_URL = import.meta.env.VITE_API_BASE_URL
const BATCH_CAP = 25

export const useCrimeInsightStore = defineStore('crimeInsight', () => {
  const insights = reactive({}) // key `${table}:${id}` → InsightResponse | null
  const notified = ref(new Set())
  const activeToast = ref(null)
  const sheetOpen = ref(false)
  const sheetInsight = ref(null)
  let toastTimer = null

  function _key(table, id) {
    return `${table}:${id}`
  }

  function clearAll() {
    for (const k of Object.keys(insights)) delete insights[k]
    notified.value = new Set()
    activeToast.value = null
    sheetOpen.value = false
    sheetInsight.value = null
    if (toastTimer) {
      clearTimeout(toastTimer)
      toastTimer = null
    }
  }

  function clearNotified() {
    notified.value = new Set()
  }

  async function prefetchBatch(refs) {
    if (!refs?.length) return
    const unique = []
    const seen = new Set()
    for (const r of refs) {
      const k = _key(r.table, r.id)
      if (seen.has(k) || k in insights) continue
      seen.add(k)
      unique.push(r)
    }
    if (!unique.length) return

    for (let i = 0; i < unique.length; i += BATCH_CAP) {
      const slice = unique.slice(i, i + BATCH_CAP)
      try {
        const resp = await fetch(`${API_BASE_URL}/crime-insight/batch`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ refs: slice }),
        })
        if (!resp.ok) continue
        const data = await resp.json().catch(() => ({}))
        const results = data.results || {}
        for (const r of slice) {
          const k = _key(r.table, r.id)
          insights[k] = results[k] ?? null
        }
      } catch {
        /* silent — fallback path will fetch single later */
      }
    }
  }

  async function fetchSingle(table, id) {
    const k = _key(table, id)
    try {
      const resp = await fetch(
        `${API_BASE_URL}/crime-insight?ref_table=${table}&ref_id=${id}`,
      )
      if (resp.status === 204) {
        insights[k] = null
        return null
      }
      if (!resp.ok) return null
      const data = await resp.json()
      insights[k] = data
      return data
    } catch {
      return null
    }
  }

  async function showInsightFor(table, id) {
    const k = _key(table, id)
    if (notified.value.has(k)) return
    let insight = insights[k]
    if (insight === undefined) {
      insight = await fetchSingle(table, id)
    }
    if (!insight || !insight.display_sentence) {
      // eslint-disable-next-line no-console
      console.log('[crime-insight] no data for', k)
      return
    }
    notified.value.add(k)
    activeToast.value = insight
    if (toastTimer) clearTimeout(toastTimer)
    toastTimer = setTimeout(() => {
      activeToast.value = null
      toastTimer = null
    }, 6000)
  }

  function dismissToast() {
    activeToast.value = null
    if (toastTimer) {
      clearTimeout(toastTimer)
      toastTimer = null
    }
  }

  function openSheet(insight) {
    sheetInsight.value = insight || activeToast.value
    sheetOpen.value = true
    dismissToast()
  }

  function closeSheet() {
    sheetOpen.value = false
    sheetInsight.value = null
  }

  return {
    insights,
    notified,
    activeToast,
    sheetOpen,
    sheetInsight,
    prefetchBatch,
    fetchSingle,
    showInsightFor,
    dismissToast,
    openSheet,
    closeSheet,
    clearAll,
    clearNotified,
  }
})
