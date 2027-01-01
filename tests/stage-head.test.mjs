/**
 * The stage header's message rule (src/shell/stage-head.mjs solveMessage,
 * experience.md §4.3) and the message slot's priorities with the mode kind
 * (src/ui/ui-toast.mjs). The DOM half runs in tests/stage-chrome.browser.mjs.
 */
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {solveMessage, MESSAGE_GAP, DROP_GAP} from '../src/shell/stage-head.mjs';
import {createMessageQueue, MESSAGE_PRIORITY} from '../src/ui/ui-toast.mjs';

const rect = (left, top, width, height) => ({left, top, width, height, right: left + width, bottom: top + height});
// A 1000px stage header at y 44, its end (view cluster, zoom and Fit) 260px wide, the crumb ending at 220.
const head = rect(100, 44, 1000, 40);
const end = rect(832, 50, 260, 28);

test('a message that clears the start and the view cluster is centred in the header', () => {
  assert.deepEqual(solveMessage({head, keep: end, startRight: 220, width: 300}), {x: 600, top: 64, place: 'head'});
});

test('a message off centre sits in the room between the two: it never covers a control', () => {
  for (const startRight of [220, 480, 560]) for (const width of [120, 200, 250, 560]) {
    const spot = solveMessage({head, keep: end, startRight, width});
    if (spot.place === 'drop') { assert.ok(width > end.left - startRight - 2 * MESSAGE_GAP); continue; }
    assert.ok(spot.x - width / 2 >= startRight + MESSAGE_GAP && spot.x + width / 2 <= end.left - MESSAGE_GAP, `${startRight} ${width}: ${JSON.stringify(spot)}`);
  }
});

test('a message wider than that room takes a line of its own under the header, over no control', () => {
  assert.deepEqual(solveMessage({head, keep: end, startRight: 220, width: 800}), {x: 600, top: head.bottom + DROP_GAP, place: 'drop'});
  // Draw's brush options fill the header: every message goes under it.
  assert.equal(solveMessage({head, keep: end, startRight: 820, width: 60}).place, 'drop');
  // Under a bar that floats at the top of the canvas, too (Layout view's).
  assert.equal(solveMessage({head, keep: end, startRight: 820, width: 60, under: 48}).top, head.bottom + 48 + DROP_GAP);
});

test('a pick mode outranks updates and toasts, and gives way to recovery and errors', () => {
  assert.ok(MESSAGE_PRIORITY.error > MESSAGE_PRIORITY.recovery && MESSAGE_PRIORITY.recovery > MESSAGE_PRIORITY.mode
    && MESSAGE_PRIORITY.mode > MESSAGE_PRIORITY.update && MESSAGE_PRIORITY.update > MESSAGE_PRIORITY.toast && MESSAGE_PRIORITY.toast > MESSAGE_PRIORITY.hint);
  const queue = createMessageQueue();
  const toast = {id: 't', key: 't', slot: 'toast', persistent: false};
  const mode = {id: 'm', key: 'm', slot: 'mode', persistent: true};
  const error = {id: 'e', key: 'e', slot: 'error', persistent: true};
  assert.equal(queue.push(toast).show, toast);
  assert.equal(queue.push(mode).show, mode, 'the mode takes the slot from a toast');
  assert.equal(queue.push(error).show, error, 'an error takes it from the mode');
  assert.deepEqual(queue.waiting.map(message => message.id), ['m'], 'the persistent mode waits; the toast was dropped');
  assert.equal(queue.remove('e'), mode, 'the mode returns when the error goes');
});
