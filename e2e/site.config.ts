import { pluginSiteE2eConfig } from '@shadestack/e2e/plugin-config'

// SHADE's built site with this plugin installed and on (SHADE's e2e/plugin-config.ts); it needs no content of its own.
export default pluginSiteE2eConfig(new URL('..', import.meta.url))
