import { describe, expect, it } from 'bun:test';
import { parseBookId } from '../utils/book-id';

describe('parseBookId', () => {
  it('keeps a bare volume id', () => {
    expect(parseBookId('AbCdEf123')).toBe('AbCdEf123');
    expect(parseBookId('  AbCdEf123  ')).toBe('AbCdEf123');
  });

  it('extracts the id from a reader URL', () => {
    expect(parseBookId('https://play.google.com/books/reader?id=AbCdEf123&hl=en')).toBe('AbCdEf123');
  });

  it('extracts the id from a malformed URL', () => {
    expect(parseBookId('play.google.com/books/reader?id=AbCdEf123')).toBe('AbCdEf123');
  });

  it('returns an empty string for blank input', () => {
    expect(parseBookId('   ')).toBe('');
  });
});
