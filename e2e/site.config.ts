import { moduleSiteE2eConfig } from '@shadestack/e2e/module-config'

// SHADE's built site with this module installed and on (SHADE's e2e/module-config.ts); it needs no content of its own. Its pages are the website module's (decision 0012), installed first from the SHADE
// workspace's plugins/website, with its content.
export default moduleSiteE2eConfig(new URL('..', import.meta.url), { plugins: [new URL('../../website', import.meta.url)] })
