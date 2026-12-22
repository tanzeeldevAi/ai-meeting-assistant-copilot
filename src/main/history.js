'use strict';

// A renderer may still have the copy it opened before recording started.
function mergeBrief(latest, edited) {
  if (!latest || latest.id !== edited.id) throw new Error('Meeting unavailable');
  return { ...latest, brief: edited.brief };
}

// Bind requests to the meeting that started them. IDs are local to one Brain.
function recordHistory(brain, meeting, save) {
  const pending = new Map();
  const answers = meeting.answers ||= [];
  let closed = false;

  brain.on('start', ({ id, kind, theySaid }) => {
    if (closed || (kind !== 'ask' && kind !== 'answer')) return;
    const entry = { kind, forText: theySaid, text: '', at: Date.now(), usedIt: null };
    pending.set(id, entry);
    if (kind === 'ask') {
      // Keep the question even if the app exits before the reply arrives.
      entry.partial = true;
      answers.push(entry);
      save();
    }
  });

  brain.on('delta', ({ id, full }) => {
    const entry = pending.get(id);
    if (entry?.kind === 'ask') entry.text = full;
  });

  function finish({ id, text, skipped }) {
    const entry = pending.get(id);
    if (!entry) return;
    pending.delete(id);
    if (skipped || !text?.trim() || text.trim() === '---') {
      if (entry.kind === 'ask') save();
      return;
    }
    entry.text = text;
    delete entry.partial;
    if (entry.kind === 'answer') answers.push(entry);
    save();
  }

  brain.on('done', finish);
  brain.on('superseded', ({ id }) => finish({ id }));
  brain.on('error', ({ id }) => finish({ id }));
  return () => {
    closed = true;
    pending.clear();
  };
}

module.exports = { mergeBrief, recordHistory };
