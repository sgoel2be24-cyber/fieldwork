import { inExtension } from './storage';
import { handleCommand, type Command } from './commands';
export async function dispatch<T = unknown>(command: Command): Promise<T> {
  if (inExtension()) {
    const response = await chrome.runtime.sendMessage(command);
    if (!response?.ok) throw new Error(response?.error || 'Extension worker did not respond.');
    return response.data;
  }
  if (['RUN', 'CAPTURE', 'CAPTURE_PORTAL', 'QUEUE_START', 'QUEUE_STOP'].includes(command.type))
    throw new Error(
      'This action needs the installed Chrome extension. Load dist/extension in chrome://extensions.',
    );
  return (await handleCommand(command)) as T;
}
