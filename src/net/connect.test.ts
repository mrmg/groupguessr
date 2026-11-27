import { describe, expect, it } from 'vitest';
import { isHostId, makeHostId } from '../util/ids';
import { joinIdFromHash, joinLink, transportKind } from './connect';

const loc = (search: string) => ({ origin: 'https://mrmg.github.io', pathname: '/groupguessr/', search });

describe('join links', () => {
  it('builds a plain link', () => {
    expect(joinLink('gg-abcd2345', loc(''))).toBe('https://mrmg.github.io/groupguessr/#join=gg-abcd2345');
  });
  it('keeps local and debug flags but drops others', () => {
    expect(joinLink('gg-abcd2345', loc('?local&debug&x=1'))).toBe(
      'https://mrmg.github.io/groupguessr/?local&debug#join=gg-abcd2345',
    );
  });
  it('parses the hash', () => {
    expect(joinIdFromHash('#join=gg-abcd2345')).toBe('gg-abcd2345');
    expect(joinIdFromHash('#join=nope')).toBeNull();
    expect(joinIdFromHash('')).toBeNull();
  });
  it('makes valid host ids', () => {
    for (let i = 0; i < 50; i++) expect(isHostId(makeHostId())).toBe(true);
  });
  it('picks the transport from the query', () => {
    expect(transportKind('?local')).toBe('local');
    expect(transportKind('?debug')).toBe('peerjs');
  });
});
