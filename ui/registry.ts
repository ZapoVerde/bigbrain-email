/**
 * @file ui/registry.ts
 * @stamp 2026-11-13
 * @architectural-role Pure Presentation — this package's view and Extensions-panel declarations
 * @description
 * The package-local half of the plugin-UI seam: the shell globs every `ui/registry.ts` at build
 * time (`frontend/src/lib/pluginViews.ts`), so moving the Email view or its classifier panel needs
 * no core edit. The panel is the bespoke part of the Extensions entry (long prompt, model select,
 * run controls); everything else about that entry is core's, from `GET /v1/extensions`.
 *
 * @api-declaration
 *   pluginUi (default) — id, view and panel
 *
 * @contract
 *   assertions:
 *     purity:          pure (a lookup table; the components it names are not)
 *     state_ownership: []
 *     external_io:     []
 */

import type { PluginUiModule } from '@bigbrain/frontend/lib/pluginUiTypes';
import EmailView from './EmailView';
import EmailExtensionPanel from './ExtensionPanel';

const pluginUi: PluginUiModule = {
  id: 'email',
  views: { email: EmailView },
  panel: EmailExtensionPanel,
};

export default pluginUi;
