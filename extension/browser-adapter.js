import { runAgent } from './agent.js';
import { observeDocument } from './observe.js';

/** Chrome APIs are passed explicitly so the permission boundary is testable. */
export async function inspectActiveTab(chromeApi, { userInitiated, rulePack, onStage = () => {} } = {}) {
  if (userInitiated !== true) return { status: 'blocked', reason: 'A direct user request is required.' };
  const [tab] = await chromeApi.tabs.query({ active: true, currentWindow: true });
  if (!Number.isInteger(tab?.id) || !tab.url) throw new Error('No inspectable active tab.');
  const initialUrl = tab.url;
  return runAgent({
    pageUrl: initialUrl, userInitiated, rulePack, onStage,
    observe: async () => {
      const [execution] = await chromeApi.scripting.executeScript({
        target: { tabId: tab.id },
        func: observeDocument,
        args: [null, null, initialUrl],
        world: 'ISOLATED'
      });
      const current = await chromeApi.tabs.get(tab.id);
      if (current.url !== initialUrl) throw new Error('The page changed; inspect again.');
      if (!execution?.result) throw new Error('Observation unavailable.');
      return execution.result;
    }
  });
}
