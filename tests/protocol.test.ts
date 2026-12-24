import { expect, it } from 'vitest';
import { CHANNEL, unwrap, wrap } from '../src/protocol';
import { VERSION } from '../src/version';

it('hears its own release line only: not 0.1.0, whose host has no rule for who may see ads', () => {
  expect(CHANNEL).toBe(`playgama-consent/${/^\d+\.\d+/.exec(VERSION)![0]}`);
  expect(unwrap(wrap('job', { type: 'hello' }), 'job')).toMatchObject({ type: 'hello' });
  expect(unwrap(wrap('other', { type: 'hello' }), 'job')).toBeNull();
  for (const channel of ['playgama-consent/1', 'playgama-consent/0.1', undefined]) expect(unwrap({ channel, id: 'job', type: 'hello' }, 'job')).toBeNull();
});
