import fs from 'fs';
import path from 'path';

// Storage for the daily Coastal surreal set ideas (lib/surrealIdeas.js), kept apart from that module
// so lib/surreal.js can look up an idea being tried without a circular import.
// { lastBatchAt, ideas: [{ id, at, status: 'new' | 'added' | 'tossed', set, why, sources }] }
const IDEAS_FILE = path.join(process.cwd(), 'surreal-ideas.json');

export function readIdeas() {
  try {
    const data = JSON.parse(fs.readFileSync(IDEAS_FILE, 'utf8'));
    return { lastBatchAt: data.lastBatchAt || 0, ideas: Array.isArray(data.ideas) ? data.ideas : [] };
  } catch {
    return { lastBatchAt: 0, ideas: [] };
  }
}

export function writeIdeas(data) {
  fs.writeFileSync(IDEAS_FILE, JSON.stringify(data, null, 2));
}

/** The set of an idea still waiting for a decision, by set name (for Try it). */
export function ideaSet(name) {
  const lower = String(name || '').toLowerCase();
  return readIdeas().ideas.find((i) => i.status === 'new' && i.set?.name?.toLowerCase() === lower)?.set || null;
}
