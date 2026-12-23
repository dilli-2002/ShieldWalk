<script setup>
import { computed } from 'vue'
import { useRouter } from 'vue-router'
import AppHeader from '@/components/AppHeader.vue'
import { useSavedRoutesStore } from '@/stores/savedRoutes'

const router = useRouter()
const savedRoutesStore = useSavedRoutesStore()

const savedCount = computed(() => savedRoutesStore.routes.length)

// The primary "Pick up where you left off" card surfaces the user's
// MOST FREQUENTLY walked saved route — not the most recently saved.
// Picks the top of byFrequency, which sorts by useCount desc and
// breaks ties on lastUsed. New users (no saved routes yet) just see
// the hero CTA + the three quick tiles — the primary card hides
// itself, keeping the home clean.
const mostUsedRoute = computed(() => savedRoutesStore.byFrequency[0] ?? null)
const hasUsualWalk = computed(() => mostUsedRoute.value !== null)

function formatLastWalked(ts) {
  if (!ts) return ''
  const diffMs = Date.now() - ts
  const minute = 60_000
  const hour = 60 * minute
  const day = 24 * hour
  if (diffMs < minute) return 'just now'
  if (diffMs < hour) {
    const m = Math.round(diffMs / minute)
    return `${m} min${m === 1 ? '' : 's'} ago`
  }
  if (diffMs < day) {
    const h = Math.round(diffMs / hour)
    return `${h} hour${h === 1 ? '' : 's'} ago`
  }
  if (diffMs < 7 * day) {
    const d = Math.round(diffMs / day)
    return `${d} day${d === 1 ? '' : 's'} ago`
  }
  return new Date(ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}

// Renders something like "Walked 5 times · last 2 days ago" so the
// usual-walk card communicates BOTH the frequency (why it's surfaced)
// and the recency (when it was last walked). For brand-new saves with
// no recorded walks yet, falls back to a plainer "Saved X ago" since
// "Walked 0 times" reads as a bug.
function formatUsage(route) {
  const count = route?.useCount ?? 0
  const when = formatLastWalked(route?.lastUsed)
  if (count === 0) return `Saved ${when}`
  if (count === 1) return `Walked once · ${when}`
  if (count === 2) return `Walked twice · ${when}`
  return `Walked ${count} times · last ${when}`
}

function openUsualWalk() {
  if (!mostUsedRoute.value) return
  router.push({ path: '/map', query: { savedRouteId: mostUsedRoute.value.id } })
}

const quickTiles = [
  {
    key: 'saved',
    label: 'Saved routes',
    sub: 'Reload your usual walks',
    path: '/saved-routes',
    // bookmark
    iconPath:
      'M17 3H5a2 2 0 0 0-2 2v16l9-3.86 9 3.86V5a2 2 0 0 0-2-2zM5 18.97V5h12v13.97L12 16.81 5 18.97z',
  },
  {
    key: 'friend',
    label: 'Walk with a friend',
    sub: 'Share a live link',
    path: '/live',
    // eye
    iconPath:
      'M12 4.5C7 4.5 2.73 7.61 1 12c1.73 4.39 6 7.5 11 7.5s9.27-3.11 11-7.5c-1.73-4.39-6-7.5-11-7.5zM12 17c-2.76 0-5-2.24-5-5s2.24-5 5-5 5 2.24 5 5-2.24 5-5 5zm0-8c-1.66 0-3 1.34-3 3s1.34 3 3 3 3-1.34 3-3-1.34-3-3-3z',
  },
  {
    key: 'help',
    label: 'Help nearby',
    sub: 'Police, hospitals, 24h spots',
    path: '/data',
    // shield
    iconPath: 'M12 1L3 5v6c0 5.55 3.84 10.74 9 12 5.16-1.26 9-6.45 9-12V5l-9-4z',
  },
]

// All six dimensions the routing Lambda uses to compute the comfort
// score. The first four are user-tunable in the gear panel; the last
// two (eyes-on-street + nightlife) are backend-fixed weights so the
// safety floor can't be turned off. Showing all six on home builds
// trust (no black-box scoring) and explains the unique value vs a
// generic walking-route service.
const scoringDimensions = [
  {
    key: 'lighting',
    title: 'Street lighting',
    desc: 'Lamp coverage along every section of the path.',
    iconPath:
      'M9 21h6v-2H9v2zm3-19C8.14 2 5 5.14 5 9c0 2.38 1.19 4.47 3 5.74V17c0 .55.45 1 1 1h6c.55 0 1-.45 1-1v-2.26c1.81-1.27 3-3.36 3-5.74 0-3.86-3.14-7-7-7z',
  },
  {
    key: 'crowd',
    title: 'Foot traffic',
    desc: 'Live pedestrian sensors across central Melbourne.',
    iconPath:
      'M16 11c1.66 0 2.99-1.34 2.99-3S17.66 5 16 5c-1.66 0-3 1.34-3 3s1.34 3 3 3zm-8 0c1.66 0 2.99-1.34 2.99-3S9.66 5 8 5C6.34 5 5 6.34 5 8s1.34 3 3 3zm0 2c-2.33 0-7 1.17-7 3.5V19h14v-2.5c0-2.33-4.67-3.5-7-3.5zm8 0c-.29 0-.62.02-.97.05 1.16.84 1.97 1.97 1.97 3.45V19h6v-2.5c0-2.33-4.67-3.5-7-3.5z',
  },
  {
    key: 'distance',
    title: 'Walk length',
    desc: 'Shorter routes when it makes sense for comfort.',
    // ruler / straighten icon
    iconPath:
      'M21 6H3c-1.1 0-2 .9-2 2v8c0 1.1.9 2 2 2h18c1.1 0 2-.9 2-2V8c0-1.1-.9-2-2-2zm0 10H3V8h2v4h2V8h2v4h2V8h2v4h2V8h2v4h2V8h2v8z',
  },
  {
    key: 'amenities',
    title: 'Amenities',
    desc: 'Toilets, transport stops and 24-hour services within reach.',
    iconPath:
      'M12 2L4 5v6.09c0 5.05 3.41 9.76 8 10.91 4.59-1.15 8-5.86 8-10.91V5l-8-3zm-2 15l-4-4 1.41-1.41L10 14.17l6.59-6.59L18 9l-8 8z',
  },
  {
    key: 'eyes',
    title: 'Eyes on street',
    desc: 'Active businesses and residences nearby.',
    iconPath:
      'M12 4.5C7 4.5 2.73 7.61 1 12c1.73 4.39 6 7.5 11 7.5s9.27-3.11 11-7.5c-1.73-4.39-6-7.5-11-7.5zM12 17c-2.76 0-5-2.24-5-5s2.24-5 5-5 5 2.24 5 5-2.24 5-5 5zm0-8c-1.66 0-3 1.34-3 3s1.34 3 3 3 3-1.34 3-3-1.34-3-3-3z',
  },
  {
    key: 'nightlife',
    title: 'Nightlife venues',
    desc: 'Bars and pubs nearby — weighed more heavily after dark.',
    // local_bar / cocktail icon
    iconPath:
      'M21 5V3H3v2l8 9v5H6v2h12v-2h-5v-5l8-9zM7.43 7L5.66 5h12.69l-1.78 2H7.43z',
  },
]
</script>

<template>
  <div class="home-screen">
    <div class="page-scroll">

      <!-- hero -->
      <div class="hero" role="banner">
        <AppHeader :logo="true" variant="transparent" />

        <div class="hero-body">
          <div class="hero-glow" aria-hidden="true" />

          <p class="hero-eyebrow">For women in Melbourne</p>

          <h1 class="hero-heading">
            Feel comfortable<br>
            on every <em class="walk-word">walk</em><br>
            home.
          </h1>

          <p class="hero-sub">
            Walk routes ranked by comfort, not speed.
            <span class="hero-sub__source">Real time data from the City of Melbourne</span>
          </p>

          <button class="hero-cta" @click="router.push('/map')">
            <span>Plan my walk</span>
            <span class="hero-cta-dot" aria-hidden="true">→</span>
          </button>
        </div>
      </div>

      <!-- what you can do — primary card + 3 quick tiles -->
      <div class="sheet-white">
        <p class="eyebrow eyebrow--dark">What you can do</p>

        <!-- Primary "Pick up where you left off" card. Only renders for
             returning users with at least one saved route — for new users
             the hero CTA is the single primary action and the three quick
             tiles below are the only secondary entries. -->
        <button
          v-if="hasUsualWalk"
          class="primary-card"
          :aria-label="`Reload your most-walked route: ${mostUsedRoute.name}`"
          @click="openUsualWalk"
        >
          <div class="primary-card__copy">
            <span class="primary-card__eyebrow">Your usual walk</span>
            <h2 class="primary-card__title">{{ mostUsedRoute.name }}</h2>
            <p class="primary-card__desc">{{ formatUsage(mostUsedRoute) }}</p>
            <span class="primary-card__cta">
              <span>Pick up here</span>
              <span class="primary-card__arrow" aria-hidden="true">→</span>
            </span>
          </div>
          <div class="primary-card__visual" aria-hidden="true">
            <svg viewBox="0 0 120 120" width="120" height="120" fill="none">
              <!-- start dot -->
              <circle cx="20" cy="22" r="7" fill="var(--sw-brand)" />
              <circle cx="20" cy="22" r="3" fill="var(--sw-app-surface)" />
              <!-- dashed walking path that curves through the tile -->
              <path
                d="M20 22 C 50 30, 30 60, 60 70 S 90 100, 102 96"
                stroke="var(--sw-brand)"
                stroke-width="2.5"
                stroke-linecap="round"
                stroke-dasharray="4 7"
                fill="none"
                opacity="0.85"
              />
              <!-- end pin -->
              <path
                d="M102 78 C 95 78 90 83 90 90 C 90 99 102 110 102 110 C 102 110 114 99 114 90 C 114 83 109 78 102 78 Z"
                fill="var(--sw-brand)"
              />
              <circle cx="102" cy="90" r="4" fill="var(--sw-app-surface)" />
            </svg>
          </div>
        </button>

        <!-- 3 small icon shortcuts -->
        <div class="quick-grid" role="list">
          <button
            v-for="tile in quickTiles"
            :key="tile.key"
            class="quick-tile"
            role="listitem"
            :aria-label="tile.label"
            @click="router.push(tile.path)"
          >
            <span class="quick-tile__icon-wrap">
              <svg
                class="quick-tile__icon"
                width="22"
                height="22"
                viewBox="0 0 24 24"
                fill="currentColor"
                aria-hidden="true"
              >
                <path :d="tile.iconPath" />
              </svg>
              <span
                v-if="tile.key === 'saved' && savedCount > 0"
                class="quick-tile__badge"
                :aria-label="`${savedCount} saved routes`"
              >{{ savedCount > 99 ? '99+' : savedCount }}</span>
            </span>
            <span class="quick-tile__text">
              <span class="quick-tile__label">{{ tile.label }}</span>
              <span class="quick-tile__sub">{{ tile.sub }}</span>
            </span>
          </button>
        </div>
      </div>

      <!-- how we score comfort — replaces the old "How it works" steps
           that just paraphrased the features above. These four are the
           actual scoring dimensions the routing engine uses, so showing
           them builds trust without repeating any feature. -->
      <div class="sheet-tint">
        <p class="eyebrow eyebrow--dark">How we score comfort</p>

        <div class="score-grid">
          <div
            v-for="dim in scoringDimensions"
            :key="dim.key"
            class="score-tile"
          >
            <span class="score-tile__icon" aria-hidden="true">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor">
                <path :d="dim.iconPath" />
              </svg>
            </span>
            <span class="score-tile__title">{{ dim.title }}</span>
            <span class="score-tile__desc">{{ dim.desc }}</span>
          </div>
        </div>

        <!-- stats strip -->
        <div class="stats-row">
          <div class="stat">
            <span class="stat-val">120+</span>
            <span class="stat-label">Sensors across Melbourne</span>
          </div>
          <div class="stat-div" aria-hidden="true" />
          <div class="stat">
            <span class="stat-val stat-val--live">Live</span>
            <span class="stat-label">Real-time updates</span>
          </div>
          <div class="stat-div" aria-hidden="true" />
          <div class="stat">
            <span class="stat-val">Free</span>
            <span class="stat-label">No account needed</span>
          </div>
        </div>

        <p class="disclaimer">Routes are suggestions. Always trust your instincts and stay aware of your surroundings.</p>
      </div>

    </div>
  </div>
</template>

<style scoped>
/* outer shell — page background uses bg-tint so the area BELOW the
   hero (where the rounded cards sit, with bg showing through their
   gutters) matches the colour the hero gradient ends on. Without
   this the page bg was the gradient's START colour, creating a
   visible darker seam where the hero's lighter bottom met the
   darker page bg. Now: hero fades smoothly into the page bg with
   no transition line. */
.home-screen {
  height: 100vh;
  height: 100dvh;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  background: var(--sw-app-bg-tint);
  color: var(--sw-app-ink);
  transition: background-color 0.25s ease, color 0.25s ease;
}

.page-scroll {
  flex: 1;
  overflow-y: auto;
  -webkit-overflow-scrolling: touch;
}

/* hero — soft warm gradient in day mode, layered dark navy at night */
.hero {
  position: relative;
  background: var(--sw-app-hero-bg);
  overflow: hidden;
  color: var(--sw-app-ink);
  transition: background 0.25s ease, color 0.25s ease;
}

/* coral glow in the top-right corner — sits behind the hero text */
.hero-glow {
  position: absolute;
  top: -60px; right: -80px;
  width: 340px; height: 340px;
  border-radius: 50%;
  background: var(--sw-app-hero-glow);
  filter: blur(10px);
  pointer-events: none;
}

.hero-body {
  position: relative;
  z-index: 1;
  padding: 28px 24px 40px;
}

/* small caps label above the heading */
.hero-eyebrow {
  font-family: var(--sw-app-font-display);
  font-size: 12px;
  font-weight: 600;
  letter-spacing: 0.12em;
  text-transform: uppercase;
  color: var(--sw-brand);
  /* Tiny optical-alignment indent — Plus Jakarta 800 at 48px sits a
     few pixels in from the visual edge due to its heavy left strokes,
     so the small uppercase eyebrow looks like it leaks left of the
     heading without this nudge. 4px lands the eyebrow's first letter
     under the heading's optical edge. */
  margin: 0 0 18px 4px;
}

.hero-heading {
  font-family: var(--sw-app-font-body);
  font-weight: 800;
  font-size: 48px;
  line-height: 1.05;
  letter-spacing: -0.03em;
  color: var(--sw-app-ink-strong);
  margin: 0;
}

.walk-word {
  font-style: normal;
  font-weight: 800;
  color: var(--sw-brand);
}

.hero-sub {
  margin: 22px 0 0;
  font-family: var(--sw-app-font-body);
  font-size: 15px;
  line-height: 1.5;
  color: var(--sw-app-ink-sub);
  max-width: 340px;
}

/* Italic source attribution. Switched to Georgia (system-installed on
   essentially every OS) because Plus Jakarta Sans's italic variant is
   geometric and very subtle at small sizes — the user couldn't tell
   it apart from the upright body. Georgia is a proper serif italic
   with cursive letterforms ('a' becomes single-story, 'e' tilts), so
   the credit line reads unmistakably italic against the sans-serif
   subtitle above. Visual contrast = obvious "citation / source"
   hierarchy. */
.hero-sub__source {
  display: block;
  margin-top: 4px;
  font-family: Georgia, 'Times New Roman', serif;
  font-style: italic;
  font-weight: 400;
  font-size: 13px;
  letter-spacing: 0.005em;
  color: var(--sw-app-ink-faint);
}

/* full-width pill CTA */
.hero-cta {
  /* Tightened from 36 → 26: the new longer subtitle bumped vertical
     rhythm so a smaller gap reads cleaner without the sub-and-button
     pair feeling separated. */
  margin-top: 26px;
  width: 100%;
  height: 60px;
  border-radius: 999px;
  border: none;
  background: var(--sw-brand);
  color: var(--sw-app-ink-on-brand);
  font-family: var(--sw-app-font-body);
  font-size: 16px;
  font-weight: 700;
  letter-spacing: -0.005em;
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 10px;
  box-shadow: 0 14px 32px -14px rgba(226, 137, 143, 0.45);
  -webkit-tap-highlight-color: transparent;
  touch-action: manipulation;
  transition: filter 0.15s, transform 0.1s;
}

.hero-cta:hover  { filter: brightness(1.06); }
.hero-cta:active { transform: scale(0.98); }

/* dark circle with coral arrow inside the button */
.hero-cta-dot {
  width: 28px; height: 28px;
  border-radius: 50%;
  background: var(--sw-brand-deep);
  color: var(--sw-brand);
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 14px;
}

/* Section labels for "What you can do" / "How we score comfort". Switched
   away from JetBrains Mono — the monospaced caps felt too technical /
   cold against the soft warm palette. Bricolage Grotesque has a friendlier
   warmth that matches the rest of the page. */
.eyebrow {
  font-family: var(--sw-app-font-display);
  font-size: 12px;
  font-weight: 600;
  letter-spacing: 0.12em;
  text-transform: uppercase;
  /* Nudge right by 8px so the eyebrow shifts toward the cards' inner
     content edge without going all the way — fully aligned (14px)
     read as a deliberate indent rather than a subtle adjustment.
     8px lands halfway: visually no longer drifting left, still feels
     like part of the section header rather than indented copy. */
  margin: 0 0 20px 8px;
}

/* Eyebrow tint bumped from ink-faint (42% opacity, near-invisible on the
   warm cream surface) to ink-sub (66%) so the section labels actually
   announce the section. Still subdued enough to read as an eyebrow, not
   a heading. */
.eyebrow--dark { color: var(--sw-app-ink-sub); }

/* "What you can do" sheet — now a fully-rounded card so the bottom
   matches the rounded top instead of slamming a hard right-angle into
   the next section. Negative top margin still pulls it slightly under
   the hero so the top corners feel like a continuation; a small bottom
   margin lets the page bg show as a thin gap before the "How we score
   comfort" sheet, framing the two as discrete cards. */
.sheet-white {
  background: var(--sw-app-surface);
  border-radius: 28px;
  margin: -16px 12px 12px;
  padding: 40px 24px 28px;
  color: var(--sw-app-ink);
  position: relative;
  z-index: 1;
}

/* ── Primary feature card ── */
.primary-card {
  width: 100%;
  display: flex;
  align-items: stretch;
  gap: 12px;
  padding: 22px 18px 22px 22px;
  background: linear-gradient(135deg, var(--sw-brand-soft) 0%, var(--sw-app-surface-2) 100%);
  border: 1px solid var(--sw-app-border);
  border-radius: 22px;
  text-align: left;
  cursor: pointer;
  -webkit-tap-highlight-color: transparent;
  touch-action: manipulation;
  transition: transform 0.15s ease, box-shadow 0.2s ease, border-color 0.2s ease;
  position: relative;
  overflow: hidden;
  color: var(--sw-app-ink);
}

.primary-card:hover {
  border-color: color-mix(in srgb, var(--sw-brand) 38%, transparent);
  transform: translateY(-1px);
  box-shadow: 0 14px 32px -18px rgba(226, 137, 143, 0.55);
}

.primary-card:active {
  transform: scale(0.99);
}

.primary-card__copy {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
}

.primary-card__eyebrow {
  font-family: var(--sw-app-font-display);
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.12em;
  text-transform: uppercase;
  color: var(--sw-brand-strong);
}

.primary-card__title {
  margin: 2px 0 0;
  font-family: var(--sw-app-font-body);
  font-size: 22px;
  font-weight: 800;
  line-height: 1.18;
  letter-spacing: -0.02em;
  color: var(--sw-app-ink-strong);
}

.primary-card__desc {
  margin: 4px 0 0;
  font-family: var(--sw-app-font-body);
  font-size: 13px;
  line-height: 1.5;
  color: var(--sw-app-ink-sub);
  max-width: 220px;
}

.primary-card__cta {
  margin-top: 12px;
  display: inline-flex;
  align-items: center;
  gap: 8px;
  /* Prevents the CTA wrapping into an awkward two-liner on phones
     where the side visual eats into the copy column. */
  white-space: nowrap;
  font-family: var(--sw-app-font-body);
  font-size: 13.5px;
  font-weight: 700;
  color: var(--sw-brand-strong);
}

.primary-card__arrow {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  border-radius: 50%;
  background: var(--sw-brand);
  color: var(--sw-app-ink-inverted);
  font-size: 13px;
  font-weight: 700;
  line-height: 1;
  transition: transform 0.2s ease;
}

.primary-card:hover .primary-card__arrow {
  transform: translateX(2px);
}

.primary-card__visual {
  flex-shrink: 0;
  width: 110px;
  align-self: center;
  display: flex;
  align-items: center;
  justify-content: center;
  pointer-events: none;
}

/* On narrow phones, hide the visual to give the copy more room. */
@media (max-width: 360px) {
  .primary-card__visual {
    display: none;
  }
}

/* ── Quick tile grid (3 small shortcuts) ── */
.quick-grid {
  margin-top: 14px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.quick-tile {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 14px;
  padding: 14px 16px;
  background: var(--sw-app-surface-2);
  border: 1px solid var(--sw-app-border);
  border-radius: 16px;
  cursor: pointer;
  text-align: left;
  -webkit-tap-highlight-color: transparent;
  touch-action: manipulation;
  transition: background-color 0.15s, border-color 0.15s, transform 0.1s;
  color: var(--sw-app-ink);
}

.quick-tile:hover {
  background: var(--sw-brand-soft);
  border-color: color-mix(in srgb, var(--sw-brand) 32%, transparent);
}

.quick-tile:active {
  transform: scale(0.99);
}

.quick-tile__icon-wrap {
  position: relative;
  flex-shrink: 0;
  width: 42px;
  height: 42px;
  border-radius: 12px;
  background: var(--sw-brand-soft);
  color: var(--sw-brand-strong);
  display: flex;
  align-items: center;
  justify-content: center;
}

/* Saved-routes count badge — appears only when there's at least one saved
   route. Sits on the icon corner so it reads at a glance: "you have N
   saved routes". */
.quick-tile__badge {
  position: absolute;
  top: -6px;
  right: -6px;
  min-width: 20px;
  height: 20px;
  padding: 0 6px;
  border-radius: 999px;
  background: var(--sw-brand);
  color: var(--sw-app-ink-inverted);
  font-family: var(--sw-app-font-body);
  font-size: 11px;
  font-weight: 800;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 2px solid var(--sw-app-surface-2);
  line-height: 1;
}

.quick-tile__text {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.quick-tile__label {
  font-family: var(--sw-app-font-body);
  font-size: 14.5px;
  font-weight: 700;
  color: var(--sw-app-ink-strong);
  letter-spacing: -0.005em;
}

.quick-tile__sub {
  font-family: var(--sw-app-font-body);
  font-size: 12px;
  color: var(--sw-app-ink-sub);
}

/* "How we score comfort" sheet — paired card below sheet-white. Sits a
   notch warmer/darker than sheet-white (#FBF2E8) so the two cards read
   as a visibly distinct pair, but only by ~3 lightness steps so neither
   feels muddy. Final value lands roughly 60% of the way from
   surface-2 (#F4E6D6) toward surface (#FBF2E8) — brighter than the
   previous #F7ECDB pass without crossing into "same as sheet-white". */
.sheet-tint {
  background: #F9EFE1;
  border-radius: 28px;
  margin: 0 12px 16px;
  padding: 36px 24px 36px;
  color: var(--sw-app-ink);
}

/* Night mirror: sheet-tint sits one step *darker* than sheet-white
   (#232348) so the relative ordering stays consistent across themes
   (sheet-white = brighter primary, sheet-tint = recessed secondary).
   #1F1F44 is between page-bg-tint (#1A1A3F) and the sheet-white
   surface — distinct from both. */
[data-theme='night'] .sheet-tint {
  background: #1F1F44;
}

/* 2-column grid (2×3 with the six scoring dimensions). On narrow phones
   it collapses to a single column so the titles never wrap awkwardly. */
.score-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 12px;
  margin-bottom: 24px;
}

@media (max-width: 360px) {
  .score-grid {
    grid-template-columns: 1fr;
  }
}

.score-tile {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 16px 14px;
  background: var(--sw-app-surface);
  border: 1px solid var(--sw-app-border);
  border-radius: 14px;
}

.score-tile__icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 36px;
  height: 36px;
  border-radius: 10px;
  background: var(--sw-brand-soft);
  color: var(--sw-brand-strong);
  flex-shrink: 0;
}

.score-tile__title {
  font-family: var(--sw-app-font-display);
  font-size: 15px;
  font-weight: 700;
  letter-spacing: -0.01em;
  color: var(--sw-app-ink-strong);
}

.score-tile__desc {
  font-family: var(--sw-app-font-body);
  font-size: 12.5px;
  line-height: 1.45;
  color: var(--sw-app-ink-sub);
}

.stats-row {
  background: var(--sw-app-surface);
  border: 1px solid var(--sw-app-border);
  border-radius: 16px;
  padding: 22px 14px;
  display: grid;
  grid-template-columns: 1fr auto 1fr auto 1fr;
  align-items: center;
  margin-top: 10px;
}

.stat {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  padding: 0 4px;
}

.stat-val {
  font-family: var(--sw-app-font-body);
  font-size: 26px;
  font-weight: 700;
  letter-spacing: -0.02em;
  line-height: 1;
  color: var(--sw-app-ink-strong);
}

.stat-val--live {
  font-style: normal;
  color: var(--sw-brand);
}

.stat-label {
  font-family: var(--sw-app-font-body);
  font-size: 11px;
  line-height: 1.4;
  color: var(--sw-app-ink-sub);
  text-align: center;
}

.stat-div {
  width: 1px;
  height: 44px;
  background: var(--sw-app-border);
}

.disclaimer {
  margin-top: 22px;
  font-family: var(--sw-app-font-body);
  font-style: normal;
  font-size: 12px;
  line-height: 1.6;
  color: var(--sw-app-ink-faint);
  text-align: center;
  padding: 0 20px 12px;
}
</style>
