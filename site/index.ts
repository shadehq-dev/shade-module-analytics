// The site part, compiled with the site (SHADE's @shadestack/astro fetches it from SHADE before every build): no
// blocks, only the head part that sends each page view while the module is on (decision 0017).
import Head from './Head.astro'

export const head = Head
