// The Astro components the site part (site/index.ts) imports: tsc cannot read .astro files, so it only needs to know
// what they are. The site's own build checks the components (SHADE's @shadestack/astro compiles the part).
declare module '*.astro' {
  const component: (props: Record<string, unknown>) => unknown
  export default component
}
