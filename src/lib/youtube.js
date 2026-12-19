const youtubeHosts = new Set(['youtube.com', 'www.youtube.com', 'm.youtube.com'])
const embedHosts = new Set(['youtube-nocookie.com', 'www.youtube-nocookie.com'])

export function youtubeVideoId(value) {
  try {
    const url = new URL(value)
    if (url.protocol !== 'https:' || url.username || url.password || url.port) return null
    const [, kind, pathId, extra] = url.pathname.split('/')
    let id
    if (url.hostname === 'youtu.be' && !pathId) id = kind
    else if (youtubeHosts.has(url.hostname) && url.pathname === '/watch') id = url.searchParams.get('v')
    else if (!extra && ((youtubeHosts.has(url.hostname) && ['embed', 'shorts', 'live'].includes(kind)) ||
      (embedHosts.has(url.hostname) && kind === 'embed'))) id = pathId
    return /^[A-Za-z0-9_-]{11}$/.test(id ?? '') ? id : null
  } catch {
    return null
  }
}

let pending
export function loadYouTubePlayer() {
  if (window.YT?.Player) return Promise.resolve(window.YT)
  if (pending) return pending
  pending = new Promise((resolve, reject) => {
    const previousReady = window.onYouTubeIframeAPIReady
    const script = document.createElement('script')
    const timer = setTimeout(fail, 12000)
    function fail() {
      clearTimeout(timer)
      window.onYouTubeIframeAPIReady = previousReady
      script.remove()
      pending = undefined
      reject(new Error('YouTube player unavailable'))
    }
    window.onYouTubeIframeAPIReady = () => {
      clearTimeout(timer)
      window.onYouTubeIframeAPIReady = previousReady
      resolve(window.YT)
      previousReady?.()
    }
    script.async = true
    script.src = 'https://www.youtube.com/iframe_api'
    script.addEventListener('error', fail, { once: true })
    document.head.append(script)
  })
  return pending
}
