import { pluginSiteE2eConfig } from '@shadestack/e2e/plugin-config'

// SHADE's built site with this plugin installed and on (SHADE's e2e/plugin-config.ts); it needs no content of its own. Its pages are the website plugin's (decision 0012), installed first from the SHADE
// workspace's plugins/website, with its content.
export default pluginSiteE2eConfig(new URL('..', import.meta.url), { plugins: [new URL('../../website', import.meta.url)] })
