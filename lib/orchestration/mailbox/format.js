import { extractLocalPaneId } from './router.js';

const SEPARATOR = '─'.repeat(56);

export function formatMessageBanner(msg, { cliCommand = 'anymux' } = {}) {
  const priority = String(msg.priority || 'normal').toLowerCase();
  const priorityTag = priority === 'urgent' ? ' [URGENT]' : priority === 'high' ? ' [HIGH]' : '';
  const senderLabel = String(msg.from_addr || 'unknown').toUpperCase();
  const header = `──── From: ${senderLabel}${priorityTag} (${msg.type || 'status'}) ────`;

  const lines = [header];
  if (msg.subject) lines.push(`Subject: ${msg.subject}`);
  if (msg.body) lines.push(msg.body);
  if (msg.payload_json && msg.payload_json !== '{}') {
    lines.push(`[Payload: ${msg.payload_json}]`);
  }

  const recipientPane = extractLocalPaneId(msg.to_addr);
  const fromFlag = recipientPane
    ? `--pane ${recipientPane}`
    : (msg.to_addr ? `--from ${msg.to_addr}` : '');
  const replyParts = [cliCommand, 'mail', 'reply', '--id', msg.id];
  if (fromFlag) replyParts.push(fromFlag);
  replyParts.push('--body', '"..."');
  lines.push(`[Reply: ${replyParts.join(' ')}]`);
  lines.push(SEPARATOR);
  return lines.join('\n');
}

export function formatMessagesBatch(messages, options = {}) {
  if (!Array.isArray(messages) || messages.length === 0) return '';
  const banners = messages.map((msg) => formatMessageBanner(msg, options)).join('\n\n');
  return `--- Anymux Messages (${messages.length}) ---\n${banners}\n---`;
}

export function formatPointerLine({ count, mailboxAddr, cliCommand = 'anymux', heldBatchId = '' } = {}) {
  const safeCount = Math.max(1, Number(count) || 1);
  const paneId = extractLocalPaneId(mailboxAddr);
  const targetFlag = paneId ? `--pane ${paneId}` : `--addr ${String(mailboxAddr || '').trim()}`;
  const checkCmd = `${cliCommand} mail check ${targetFlag}`.replace(/\s+/g, ' ').trim();
  const noun = safeCount === 1 ? 'unread message' : 'unread messages';

  const rawLine = heldBatchId
    ? `You have ${safeCount} new ${noun} after batch ${heldBatchId}. Run \`${checkCmd} --ack ${heldBatchId}\`.`
    : `You have ${safeCount} ${noun}. Run \`${checkCmd}\`.`;

  return rawLine.replace(/[\r\n]+/g, ' ').trim();
}
