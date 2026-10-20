// The site part, compiled with the site (SHADE's @shadestack/astro fetches it from SHADE before every build): no
// blocks, only the head part that sends each page view while the plugin is on (decision 0018).
import Head from './Head.astro'

export const head = Head
