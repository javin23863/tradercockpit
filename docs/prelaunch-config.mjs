const SERVICE_STATUSES = new Set(['off', 'active'])
const ANALYTICS_PROVIDERS = new Set(['plausible', 'ga4'])
const GA4_ID_PATTERN = /^G-[A-Z0-9]{6,16}$/
const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]'])

function text(value, field) {
  if (typeof value !== 'string' || !value.trim()) throw new TypeError(`${field} must be a non-empty string`)
  return value.trim()
}

function status(value, field) {
  if (!SERVICE_STATUSES.has(value)) throw new TypeError(`${field} is unsupported`)
  return value
}

export function validatePrelaunchConfig(value) {
  if (!value || typeof value !== 'object' || value.schema !== 'prelaunch-config/v1') {
    throw new TypeError('unsupported prelaunch config schema')
  }
  const analytics = {
    provider: text(value.analytics?.provider, 'analytics.provider'),
    status: status(value.analytics?.status, 'analytics.status'),
    domain: typeof value.analytics?.domain === 'string' ? value.analytics.domain.trim() : '',
    measurementId: typeof value.analytics?.measurementId === 'string' ? value.analytics.measurementId.trim() : '',
    scriptSrc: typeof value.analytics?.scriptSrc === 'string' ? value.analytics.scriptSrc.trim() : '',
  }
  if (!ANALYTICS_PROVIDERS.has(analytics.provider)) throw new TypeError('analytics.provider must be plausible or ga4')
  if (analytics.status === 'active') {
    if (!analytics.domain) throw new TypeError('active analytics requires a domain')
    const script = new URL(analytics.scriptSrc)
    if (analytics.provider === 'plausible') {
      if (script.protocol !== 'https:' ||
          (script.hostname !== 'plausible.io' && !script.hostname.endsWith('.plausible.io'))) {
        throw new TypeError('analytics.scriptSrc must be the HTTPS snippet supplied by Plausible')
      }
    } else if (analytics.provider === 'ga4') {
      if (!GA4_ID_PATTERN.test(analytics.measurementId)) {
        throw new TypeError('active GA4 analytics requires a valid G- measurementId')
      }
      if (script.protocol !== 'https:' ||
          script.hostname !== 'www.googletagmanager.com' ||
          script.pathname !== '/gtag/js' ||
          script.searchParams.get('id') !== analytics.measurementId) {
        throw new TypeError('analytics.scriptSrc must be the HTTPS snippet supplied by Google Analytics')
      }
    }
  }
  return { schema: value.schema, analytics }
}

export async function loadPrelaunchConfig(url = 'prelaunch-config.v1.json') {
  const response = await fetch(url, { cache: 'no-store' })
  if (!response.ok) throw new Error(`prelaunch config HTTP ${response.status}`)
  return validatePrelaunchConfig(await response.json())
}

function trackEvent(analytics, name, params) {
  if (analytics.provider === 'ga4' && typeof globalThis.gtag === 'function') {
    globalThis.gtag('event', name, params)
  } else if (analytics.provider === 'plausible' && typeof globalThis.plausible === 'function') {
    globalThis.plausible(name === 'guide_click' ? 'Guide Click' : name, { props: params })
  }
}

function enableAnalytics(analytics) {
  if (analytics.status !== 'active') return
  const host = typeof location === 'object' && location?.hostname ? location.hostname.toLowerCase() : ''
  if (LOOPBACK_HOSTS.has(host)) return
  if (analytics.provider === 'ga4') {
    globalThis.dataLayer = globalThis.dataLayer || []
    globalThis.gtag = globalThis.gtag || function gtag() { globalThis.dataLayer.push(arguments) }
    globalThis.gtag('js', new Date())
    globalThis.gtag('config', analytics.measurementId)
    const script = document.createElement('script')
    script.async = true
    script.src = analytics.scriptSrc
    document.head.appendChild(script)
  } else {
    globalThis.plausible = globalThis.plausible || function plausible() {
      ;(globalThis.plausible.q = globalThis.plausible.q || []).push(arguments)
    }
    globalThis.plausible.init = globalThis.plausible.init || function init(options) { globalThis.plausible.o = options || {} }
    globalThis.plausible.init()
    const script = document.createElement('script')
    script.defer = true
    script.src = analytics.scriptSrc
    script.dataset.domain = analytics.domain
    document.head.appendChild(script)
  }
  document.addEventListener('click', event => {
    const link = event.target.closest('a[href]')
    if (!link || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    const target = new URL(link.href)
    if (target.pathname.endsWith('/TraderCockpit-Setup.exe')) {
      trackEvent(analytics, 'download_click', { destination: target.pathname })
      return
    }
    if (target.origin !== location.origin || target.pathname === location.pathname) return
    if (/\/(learn|methods|how-to|examples|tools)\//.test(target.pathname) || target.pathname.endsWith('/strategy-claim-audit-checklist.html')) {
      trackEvent(analytics, 'guide_click', { destination: target.pathname })
    }
  })
  window.addEventListener('hashchange', event => {
    if (!event.oldURL || !event.newURL || !document.querySelector('#journey-main')) return
    const target = new URL(event.newURL)
    const route = target.hash.split('?')[0]
    if (route === new URL(event.oldURL).hash.split('?')[0]) return
    if (['#/learn', '#/learn/monte-carlo', '#/learn/checklist'].includes(route)) {
      trackEvent(analytics, 'guide_click', { destination: target.pathname + route })
    }
  })
}

export function activatePrelaunch(config) {
  enableAnalytics(config.analytics)
  document.documentElement.dataset.prelaunch = 'configured'
}
