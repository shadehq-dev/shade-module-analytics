// The site part, compiled with the site (SHADE's @shadecms/astro fetches it from the CMS before every build): no
// blocks, only the head part that sends each page view while the plugin is on (decision 0047).
import Head from './Head.astro'

export const head = Head
