import assert from 'node:assert/strict';
import test from 'node:test';
import { createDictation, dictationError, speechConstructor } from '../src/lib/dictation.ts';

class Recognition {
  static last;
  continuous = false; interimResults = false; lang = '';
  onstart = null; onresult = null; onerror = null; onend = null;
  starts = 0; stops = 0; aborts = 0;
  constructor() { Recognition.last = this; }
  start() { this.starts++; }
  stop() { this.stops++; }
  abort() { this.aborts++; }
}

function setup(text = 'Typed context.') {
  const texts = [], states = [], errors = [];
  const controller = createDictation(Recognition, { text, language: 'en-US',
    onText: value => texts.push(value), onState: value => states.push(value),
    onError: value => errors.push(value) });
  return { controller, engine: Recognition.last, texts, states, errors };
}
const results = (...values) => ({ results: values.map(transcript => [{ transcript }]) });

test('microphone is requested only on explicit start and existing text is retained', () => {
  const { controller, engine, states, texts } = setup();
  assert.equal(engine.starts, 0);
  controller.start(); controller.start();
  assert.equal(engine.starts, 1);
  assert.equal(engine.lang, 'en-US');
  assert.equal(engine.continuous, true);
  assert.equal(engine.interimResults, true);
  assert.deepEqual(states, ['starting']);
  engine.onstart();
  engine.onresult(results('I built a tool'));
  engine.onresult(results('I built a tool', 'with TypeScript'));
  engine.onresult(results('I built a tool', 'with TypeScript and Python.'));
  assert.equal(texts.at(-1), 'Typed context. I built a tool with TypeScript and Python.');
  assert.equal(texts.at(-1).match(/I built a tool/g).length, 1);
  controller.cancel();
  assert.equal(states.at(-1), 'idle');
});

test('stop allows a final transcript before releasing the microphone', () => {
  const { controller, engine, states, texts } = setup('');
  controller.start(); engine.onstart(); controller.stop(); controller.stop();
  assert.equal(engine.stops, 1);
  assert.equal(states.at(-1), 'stopping');
  engine.onresult(results('The final sentence.'));
  engine.onend();
  assert.equal(texts.at(-1), 'The final sentence.');
  assert.equal(states.at(-1), 'idle');
  assert.equal(engine.aborts, 1);
});

test('cancel ignores late speech callbacks and releases capture', () => {
  const { controller, engine, texts } = setup();
  controller.start();
  const lateResult = engine.onresult;
  controller.cancel(); controller.cancel();
  lateResult(results('This must not overwrite the draft.'));
  assert.equal(texts.length, 0);
  assert.equal(engine.aborts, 1);
  assert.equal(engine.onresult, null);
});

test('starting another item cancels the previous microphone session', () => {
  const first = setup(), second = setup();
  first.controller.start(); second.controller.start();
  assert.equal(first.engine.aborts, 1);
  assert.equal(first.states.at(-1), 'idle');
  assert.equal(second.engine.starts, 1);
  second.controller.cancel();
});

test('permission denial and browser errors preserve the draft and return to idle', () => {
  for (const error of ['not-allowed', 'service-not-allowed', 'audio-capture', 'no-speech', 'network', 'other']) {
    const { controller, engine, states, texts, errors } = setup();
    controller.start(); engine.onerror({ error });
    assert.equal(states.at(-1), 'idle');
    assert.equal(texts.length, 0);
    assert.equal(errors.length, 1);
    assert.equal(engine.aborts, 1);
  }
  assert.match(dictationError('not-allowed'), /site settings/);
});

test('a failed start and a normal abort do not leave the microphone active', () => {
  const failed = setup();
  failed.engine.start = () => { throw Error('start failed'); };
  failed.controller.start();
  assert.equal(failed.states.at(-1), 'idle');
  assert.equal(failed.errors.length, 1);
  const aborted = setup();
  aborted.controller.start(); aborted.engine.onerror({ error: 'aborted' });
  assert.equal(aborted.states.at(-1), 'idle');
  assert.equal(aborted.errors.length, 0);
});

test('dictation obeys the discussion length limit', () => {
  const { controller, engine, texts, states } = setup('x'.repeat(1990));
  controller.start(); engine.onresult(results('too many additional words to fit'));
  assert.equal(texts.at(-1).length, 2000);
  assert.equal(states.at(-1), 'stopping');
  controller.cancel();
});

test('capture times out without restarting or sending anything', context => {
  context.mock.timers.enable({ apis: ['setTimeout'] });
  const { controller, engine, states, errors } = setup();
  controller.start();
  context.mock.timers.tick(60_000);
  assert.equal(states.at(-1), 'idle');
  assert.equal(engine.aborts, 1);
  assert.equal(engine.starts, 1);
  assert.match(errors[0], /one minute/);
});

test('stop still releases capture when the browser never signals end', context => {
  context.mock.timers.enable({ apis: ['setTimeout'] });
  const { controller, engine, states } = setup();
  controller.start(); controller.stop(); context.mock.timers.tick(1500);
  assert.equal(states.at(-1), 'idle');
  assert.equal(engine.aborts, 1);
});

test('feature detection supports Chrome prefixes and fails closed outside secure contexts', () => {
  assert.equal(speechConstructor(), undefined);
  globalThis.window = { isSecureContext: false, webkitSpeechRecognition: Recognition };
  assert.equal(speechConstructor(), undefined);
  globalThis.window.isSecureContext = true;
  assert.equal(speechConstructor(), Recognition);
  globalThis.window = { isSecureContext: true, SpeechRecognition: Recognition };
  assert.equal(speechConstructor(), Recognition);
  delete globalThis.window;
});
