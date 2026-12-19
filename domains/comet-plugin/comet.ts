/** Comet application assembly, including the default memory and knowledge plugins. */
export {
  readTaskSources,
  CometPluginBridge,
  createDefaultCometPluginBridge,
} from './integration.js';
export type {
  CometPluginBridgeOptions,
  CometPluginContextContribution,
  CometPluginContextRequest,
  TaskContextBudget,
} from './integration.js';
